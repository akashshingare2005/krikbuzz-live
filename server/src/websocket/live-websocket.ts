import type { IncomingMessage, Server } from 'node:http'
import { URL } from 'node:url'
import {
  WebSocket,
  WebSocketServer,
  type RawData,
} from 'ws'
import type { BallRecord } from '../models/ball.model.js'
import {
  getBallsAfter,
  getLatestSequence,
  matchExists,
} from '../services/simulator-store.js'
import { subscribeToChatEvents } from '../services/chat-events.js'
import type { ChatMessageView } from '../services/chat.service.js'
import type { CommentaryView } from '../services/commentary.service.js'
import { matchIdSchema } from '../schemas/match.schemas.js'

const REPLAY_PAGE_SIZE = 500
const MAX_BUFFERED_EVENTS = 2_000
const MAX_SEEN_CHAT_IDS = 2_000
const MAX_SOCKET_BUFFER_BYTES = 1_048_576
const HEARTBEAT_INTERVAL_MS = 30_000

export interface RealtimeStore {
  exists(matchId: string): Promise<boolean>
  latestSequence(matchId: string): Promise<number | null>
  ballsAfter(
    matchId: string,
    since: number,
    through: number,
    limit: number,
  ): Promise<BallRecord[]>
}

interface Subscription {
  socket: WebSocket
  matchId: string
  lastSentSeq: number
  replaying: boolean
  buffered: Map<number, BallRecord>
  chatMessageIds: Set<string>
  isAlive: boolean
  closed: boolean
}

export interface WebSocketHub {
  publishBall(ball: BallRecord): void
  publishLeaderboard(matchId: string, innings: number, over: number): void
  publishChat(message: ChatMessageView): void
  publishCommentary(commentary: CommentaryView): void
  close(): Promise<void>
}

const defaultStore: RealtimeStore = {
  exists: matchExists,
  latestSequence: getLatestSequence,
  ballsAfter: getBallsAfter,
}

function rawDataToString(data: RawData): string {
  if (typeof data === 'string') return data
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8')
  return data.toString('utf8')
}

function toChatSocketMessage(message: ChatMessageView): Record<string, unknown> {
  return {
    type: 'chat',
    id: message.id,
    matchId: message.matchId,
    user: message.user,
    text: message.text,
    timestamp: message.timestamp,
  }
}

function rejectUpgrade(
  socket: import('node:stream').Duplex,
  status: 400 | 404,
  message: string,
): void {
  const phrase = status === 400 ? 'Bad Request' : 'Not Found'
  socket.write(
    `HTTP/1.1 ${status} ${phrase}\r\nConnection: close\r\nContent-Type: text/plain\r\n\r\n${message}`,
  )
  socket.destroy()
}

export function createWebSocketHub(
  server: Server,
  store: RealtimeStore = defaultStore,
): WebSocketHub {
  const webSocketServer = new WebSocketServer({
    noServer: true,
    maxPayload: 1_024,
    perMessageDeflate: false,
  })
  const subscriptions = new Map<string, Set<Subscription>>()

  function removeSubscription(subscription: Subscription): void {
    if (subscription.closed) return
    subscription.closed = true
    subscription.buffered.clear()
    const matchSubscriptions = subscriptions.get(subscription.matchId)
    matchSubscriptions?.delete(subscription)
    if (matchSubscriptions?.size === 0) subscriptions.delete(subscription.matchId)
  }

  function sendJson(
    subscription: Subscription,
    message: Record<string, unknown>,
  ): boolean {
    if (
      subscription.closed ||
      subscription.socket.readyState !== WebSocket.OPEN
    ) {
      return false
    }

    if (subscription.socket.bufferedAmount > MAX_SOCKET_BUFFER_BYTES) {
      subscription.socket.close(1013, 'Slow consumer')
      removeSubscription(subscription)
      return false
    }

    subscription.socket.send(JSON.stringify(message), (error) => {
      if (error) subscription.socket.terminate()
    })
    return true
  }

  function sendBall(subscription: Subscription, ball: BallRecord): void {
    if (ball.seq <= subscription.lastSentSeq) return
    if (sendJson(subscription, { type: 'ball', ...ball })) {
      subscription.lastSentSeq = ball.seq
    }
  }

  async function replay(subscription: Subscription): Promise<void> {
    const boundary = await store.latestSequence(subscription.matchId)
    if (boundary === null) {
      subscription.socket.close(1008, 'Unknown match')
      removeSubscription(subscription)
      return
    }
    if (subscription.lastSentSeq > boundary) {
      subscription.socket.close(1008, 'Invalid replay cursor')
      removeSubscription(subscription)
      return
    }

    let cursor = subscription.lastSentSeq
    while (!subscription.closed && cursor < boundary) {
      const balls = await store.ballsAfter(
        subscription.matchId,
        cursor,
        boundary,
        REPLAY_PAGE_SIZE,
      )
      if (balls.length === 0) break

      for (const ball of balls) {
        sendBall(subscription, ball)
        cursor = Math.max(cursor, ball.seq)
        if (subscription.closed) return
      }

      if (balls.length < REPLAY_PAGE_SIZE) break
    }

    const buffered = [...subscription.buffered.values()].sort(
      (left, right) => left.seq - right.seq,
    )
    subscription.buffered.clear()
    for (const ball of buffered) {
      sendBall(subscription, ball)
      if (subscription.closed) return
    }

    subscription.replaying = false
    sendJson(subscription, { type: 'ready', boundary })
  }

  function subscribe(socket: WebSocket, matchId: string, since: number): void {
    const subscription: Subscription = {
      socket,
      matchId,
      lastSentSeq: since,
      replaying: true,
      buffered: new Map(),
      chatMessageIds: new Set(),
      isAlive: true,
      closed: false,
    }
    const matchSubscriptions = subscriptions.get(matchId) ?? new Set()
    matchSubscriptions.add(subscription)
    subscriptions.set(matchId, matchSubscriptions)

    socket.on('pong', () => {
      subscription.isAlive = true
    })
    socket.on('close', () => removeSubscription(subscription))
    socket.on('error', () => removeSubscription(subscription))
    socket.on('message', (data) => {
      const payload = rawDataToString(data)
      if (payload.length > 128 || payload !== '{"type":"ping"}') {
        socket.close(1008, 'Unsupported client message')
        removeSubscription(subscription)
        return
      }
      sendJson(subscription, { type: 'pong' })
    })

    void replay(subscription).catch((error: unknown) => {
      console.error(
        'WebSocket replay failed',
        error instanceof Error ? error.name : 'UnknownError',
      )
      socket.close(1011, 'Replay failed')
      removeSubscription(subscription)
    })
  }

  async function handleUpgrade(
    request: IncomingMessage,
    socket: import('node:stream').Duplex,
    head: Buffer,
  ): Promise<void> {
    let url: URL
    try {
      url = new URL(request.url ?? '/', 'http://localhost')
    } catch {
      rejectUpgrade(socket, 400, 'Invalid request URL')
      return
    }

    if (url.pathname !== '/ws') {
      rejectUpgrade(socket, 404, 'WebSocket endpoint not found')
      return
    }

    const matchIds = url.searchParams.getAll('matchId')
    const sinceValues = url.searchParams.getAll('since')
    const matchId = matchIdSchema.safeParse(matchIds[0])
    const sinceValue =
      sinceValues.length === 0 ? '0' : sinceValues[0]
    const since =
      typeof sinceValue === 'string' && /^(0|[1-9]\d*)$/.test(sinceValue)
        ? Number(sinceValue)
        : Number.NaN

    if (
      matchIds.length !== 1 ||
      sinceValues.length > 1 ||
      !matchId.success ||
      !Number.isSafeInteger(since) ||
      since < 0
    ) {
      rejectUpgrade(socket, 400, 'Invalid WebSocket subscription')
      return
    }

    if (!(await store.exists(matchId.data))) {
      rejectUpgrade(socket, 404, 'Match not found')
      return
    }

    webSocketServer.handleUpgrade(request, socket, head, (client) => {
      webSocketServer.emit('connection', client, request)
      subscribe(client, matchId.data, since)
    })
  }

  const onUpgrade = (request: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
    void handleUpgrade(request, socket, head).catch((error: unknown) => {
      console.error(
        'WebSocket upgrade failed',
        error instanceof Error ? error.name : 'UnknownError',
      )
      rejectUpgrade(socket, 400, 'Unable to establish WebSocket connection')
    })
  }
  server.on('upgrade', onUpgrade)

  const heartbeat = setInterval(() => {
    for (const matchSubscriptions of subscriptions.values()) {
      for (const subscription of matchSubscriptions) {
        if (!subscription.isAlive) {
          subscription.socket.terminate()
          removeSubscription(subscription)
          continue
        }
        subscription.isAlive = false
        subscription.socket.ping()
      }
    }
  }, HEARTBEAT_INTERVAL_MS)
  heartbeat.unref()
  function broadcastChat(message: ChatMessageView): void {
    const matchSubscriptions = subscriptions.get(message.matchId)
    if (!matchSubscriptions) return

    for (const subscription of matchSubscriptions) {
      if (subscription.chatMessageIds.has(message.id)) continue
      if (!sendJson(subscription, toChatSocketMessage(message))) continue
      subscription.chatMessageIds.add(message.id)
      if (subscription.chatMessageIds.size > MAX_SEEN_CHAT_IDS) {
        const oldest = subscription.chatMessageIds.values().next().value
        if (oldest) subscription.chatMessageIds.delete(oldest)
      }
    }
  }
  const unsubscribeChatEvents = subscribeToChatEvents(broadcastChat)

  return {
    publishBall(ball) {
      const matchSubscriptions = subscriptions.get(ball.matchId)
      if (!matchSubscriptions) return

      for (const subscription of matchSubscriptions) {
        if (subscription.replaying) {
          if (ball.seq > subscription.lastSentSeq) {
            subscription.buffered.set(ball.seq, ball)
          }
          if (subscription.buffered.size > MAX_BUFFERED_EVENTS) {
            subscription.socket.close(1013, 'Replay buffer exceeded')
            removeSubscription(subscription)
          }
          continue
        }

        sendBall(subscription, ball)
      }
    },
    publishLeaderboard(matchId, innings, over) {
      const matchSubscriptions = subscriptions.get(matchId)
      if (!matchSubscriptions) return

      for (const subscription of matchSubscriptions) {
        sendJson(subscription, {
          type: 'leaderboard',
          matchId,
          innings,
          over,
        })
      }
    },
    publishChat(message) {
      broadcastChat(message)
    },
    publishCommentary(commentary) {
      const matchSubscriptions = subscriptions.get(commentary.matchId)
      if (!matchSubscriptions) return

      for (const subscription of matchSubscriptions) {
        sendJson(subscription, {
          type: 'commentary',
          matchId: commentary.matchId,
          seq: commentary.seq,
          status: commentary.status,
          source: commentary.source,
          commentary: commentary.commentary,
          timestamp: commentary.updatedAt,
        })
      }
    },
    close() {
      clearInterval(heartbeat)
      server.off('upgrade', onUpgrade)
      unsubscribeChatEvents()
      for (const matchSubscriptions of subscriptions.values()) {
        for (const subscription of matchSubscriptions) {
          subscription.socket.close(1001, 'Server shutting down')
          removeSubscription(subscription)
        }
      }
      return new Promise((resolve) => {
        webSocketServer.close(() => resolve())
      })
    },
  }
}
