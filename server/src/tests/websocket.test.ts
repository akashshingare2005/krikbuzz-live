import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { afterEach, describe, expect, it } from 'vitest'
import type { BallRecord } from '../models/ball.model.js'
import {
  createWebSocketHub,
  type RealtimeStore,
  type WebSocketHub,
} from '../websocket/live-websocket.js'
import { publishApprovedChatMessage } from '../services/chat-events.js'

interface TestMessage extends Omit<Partial<BallRecord>, 'timestamp'> {
  type: string
  id?: string
  matchId?: string
  text?: string
  commentary?: string | null
  status?: string
  source?: string
  user?: { id: string; name: string }
  boundary?: number
  receivedAt?: number
  timestamp?: Date | string
}

interface TestClient {
  socket: WebSocket
  messages: TestMessage[]
  waitFor: (predicate: (message: TestMessage) => boolean) => Promise<TestMessage>
}

const servers: Array<{ server: ReturnType<typeof createServer>; hub: WebSocketHub }> = []
const clients: TestClient[] = []

function makeBall(seq: number): BallRecord {
  return {
    matchId: 'demo',
    seq,
    innings: 1,
    over: 0,
    ball: seq,
    batsmanRuns: 1,
    extras: 0,
    extraTypes: [],
    totalRuns: 1,
    wicket: false,
    wicketType: null,
    legalDelivery: true,
    timestamp: new Date(),
  }
}

function memoryStore(balls: BallRecord[]): RealtimeStore {
  return {
    exists: async (matchId) => matchId === 'demo' || matchId === 'other',
    latestSequence: async () => balls.at(-1)?.seq ?? 0,
    ballsAfter: async (matchId, since, through, limit) =>
      balls
        .filter(
          (ball) =>
            ball.matchId === matchId && ball.seq > since && ball.seq <= through,
        )
        .sort((left, right) => left.seq - right.seq)
        .slice(0, limit),
  }
}

async function createHub(store: RealtimeStore) {
  const server = createServer()
  const hub = createWebSocketHub(server, store)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo
  const entry = { server, hub }
  servers.push(entry)

  return {
    hub,
    url: `ws://127.0.0.1:${address.port}/ws`,
  }
}

async function connect(
  url: string,
  since: number,
  matchId = 'demo',
): Promise<TestClient> {
  const socket = new WebSocket(
    `${url}?matchId=${encodeURIComponent(matchId)}&since=${since}`,
  )
  const messages: TestMessage[] = []
  const waiters: Array<{
    predicate: (message: TestMessage) => boolean
    resolve: (message: TestMessage) => void
  }> = []

  socket.on('message', (raw) => {
    const message = {
      ...(JSON.parse(raw.toString()) as TestMessage),
      receivedAt: Date.now(),
    }
    messages.push(message)
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      const waiter = waiters[index]!
      if (waiter.predicate(message)) {
        waiters.splice(index, 1)
        waiter.resolve(message)
      }
    }
  })
  await once(socket, 'open')
  const client: TestClient = {
    socket,
    messages,
    waitFor(predicate) {
      const existing = messages.find(predicate)
      if (existing) return Promise.resolve(existing)
      return new Promise((resolve) => waiters.push({ predicate, resolve }))
    },
  }
  clients.push(client)
  return client
}

afterEach(async () => {
  for (const client of clients.splice(0)) {
    if (client.socket.readyState < WebSocket.CLOSING) {
      client.socket.close()
      await once(client.socket, 'close')
    }
  }

  for (const { hub, server } of servers.splice(0)) {
    await hub.close()
    if (server.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  }
})

describe('native WebSocket live feed', () => {
  it('replays balls after the supplied sequence in ascending order', async () => {
    const { url } = await createHub(memoryStore([makeBall(1), makeBall(2), makeBall(3)]))
    const client = await connect(url, 1)

    await client.waitFor((message) => message.type === 'ready')
    expect(
      client.messages
        .filter((message) => message.type === 'ball')
        .map((message) => message.seq),
    ).toEqual([2, 3])
  })

  it('broadcasts each live ball to multiple clients once and in order', async () => {
    const store = memoryStore([])
    const { hub, url } = await createHub(store)
    const first = await connect(url, 0)
    const second = await connect(url, 0)
    await Promise.all([
      first.waitFor((message) => message.type === 'ready'),
      second.waitFor((message) => message.type === 'ready'),
    ])

    const ball = makeBall(1)
    const startedAt = Date.now()
    hub.publishBall(ball)
    hub.publishBall(ball)
    await Promise.all([
      first.waitFor((message) => message.type === 'ball'),
      second.waitFor((message) => message.type === 'ball'),
    ])

    expect(Date.now() - startedAt).toBeLessThan(1_000)
    expect(first.messages.filter((message) => message.type === 'ball')).toHaveLength(1)
    expect(second.messages.filter((message) => message.type === 'ball')).toHaveLength(1)
  })

  it('broadcasts fallback commentary immediately and allows the AI event to replace it', async () => {
    const { hub, url } = await createHub(memoryStore([]))
    const client = await connect(url, 0)
    await client.waitFor((message) => message.type === 'ready')

    hub.publishCommentary({
      matchId: 'demo',
      seq: 1,
      status: 'pending',
      source: 'live',
      commentary: 'A single keeps the score moving.',
      updatedAt: new Date('2026-12-24T00:00:00.000Z'),
    })
    const fallback = await client.waitFor(
      (message) => message.type === 'commentary',
    )
    expect(fallback).toMatchObject({
      seq: 1,
      source: 'live',
      status: 'pending',
      commentary: 'A single keeps the score moving.',
    })

    hub.publishCommentary({
      matchId: 'demo',
      seq: 1,
      status: 'generated',
      source: 'ai',
      commentary: 'A neat single nudges the total along.',
      updatedAt: new Date('2026-12-24T00:00:01.000Z'),
    })
    const generated = await client.waitFor(
      (message) => message.type === 'commentary' && message.source === 'ai',
    )
    expect(generated).toMatchObject({
      seq: 1,
      source: 'ai',
      status: 'generated',
    })
  })

  it('sends leaderboard refresh events without changing ball messages', async () => {
    const { hub, url } = await createHub(memoryStore([]))
    const client = await connect(url, 0)
    await client.waitFor((message) => message.type === 'ready')

    hub.publishLeaderboard('demo', 1, 0)
    const message = await client.waitFor(
      (entry) => entry.type === 'leaderboard',
    )
    expect(message).toMatchObject({
      type: 'leaderboard',
      matchId: 'demo',
      innings: 1,
      over: 0,
    })
  })

  it('broadcasts approved chat once to subscribers of only its match', async () => {
    const { url } = await createHub(memoryStore([]))
    const first = await connect(url, 0)
    const second = await connect(url, 0)
    const otherMatch = await connect(url, 0, 'other')
    await Promise.all([
      first.waitFor((message) => message.type === 'ready'),
      second.waitFor((message) => message.type === 'ready'),
      otherMatch.waitFor((message) => message.type === 'ready'),
    ])

    const message = {
      id: 'chat-message-1',
      matchId: 'demo',
      user: { id: 'user-1', name: 'Akash' },
      text: 'Great shot!',
      timestamp: new Date('2026-12-23T00:00:00.000Z'),
    }
    publishApprovedChatMessage(message)
    publishApprovedChatMessage(message)
    await Promise.all([
      first.waitFor((entry) => entry.type === 'chat'),
      second.waitFor((entry) => entry.type === 'chat'),
    ])
    await new Promise((resolve) => setTimeout(resolve, 20))

    for (const client of [first, second]) {
      const received = client.messages.filter((entry) => entry.type === 'chat')
      expect(received).toHaveLength(1)
      expect(received[0]).toMatchObject({
        type: 'chat',
        id: 'chat-message-1',
        matchId: 'demo',
        user: { id: 'user-1', name: 'Akash' },
        text: 'Great shot!',
      })
    }
    expect(otherMatch.messages.filter((entry) => entry.type === 'chat')).toHaveLength(0)
  })

  it('buffers live events during replay, then flushes without duplication', async () => {
    const balls = [makeBall(1)]
    let beginReplay: (() => void) | undefined
    let releaseReplay: (() => void) | undefined
    const replayStarted = new Promise<void>((resolve) => {
      beginReplay = resolve
    })
    const replayGate = new Promise<void>((resolve) => {
      releaseReplay = resolve
    })
    const baseStore = memoryStore(balls)
    const store: RealtimeStore = {
      ...baseStore,
      ballsAfter: async (...args) => {
        beginReplay?.()
        await replayGate
        return baseStore.ballsAfter(...args)
      },
    }
    const { hub, url } = await createHub(store)
    const client = await connect(url, 0)
    await replayStarted

    balls.push(makeBall(2))
    hub.publishBall(balls[1]!)
    releaseReplay?.()
    await client.waitFor((message) => message.type === 'ready')

    expect(
      client.messages
        .filter((message) => message.type === 'ball')
        .map((message) => message.seq),
    ).toEqual([1, 2])
  })

  it('delivers every ordered ball to 50 clients in under one second', async () => {
    const { hub, url } = await createHub(memoryStore([]))
    const loadClients = await Promise.all(
    Array.from({ length: 50 }, () => connect(url, 0)),
    )
    await Promise.all(
    loadClients.map((client) =>
      client.waitFor((message) => message.type === 'ready'),
    ),
    )

    const balls = [makeBall(1), makeBall(2), makeBall(3)].map((ball) => ({
    ...ball,
    timestamp: new Date(),
    }))
    const broadcastStarted = Date.now()
    for (const ball of balls) hub.publishBall(ball)

    await Promise.all(
    loadClients.map((client) =>
      client.waitFor((message) => message.type === 'ball' && message.seq === 3),
    ),
    )
    const elapsed = Date.now() - broadcastStarted

    for (const client of loadClients) {
    expect(
      client.messages
        .filter((message) => message.type === 'ball')
        .map((message) => message.seq),
    ).toEqual([1, 2, 3])
    }
    expect(elapsed).toBeLessThan(1_000)
    const latencies = loadClients.flatMap((client) =>
      client.messages
        .filter(
          (message) =>
            message.type === 'ball' &&
            (message.timestamp instanceof Date ||
              typeof message.timestamp === 'string') &&
            typeof message.receivedAt === 'number',
        )
        .map(
          (message) =>
            message.receivedAt! - new Date(message.timestamp!).getTime(),
        ),
    )
    expect(Math.max(...latencies)).toBeLessThan(1_000)
    console.info(
      'WS_50_CLIENT_LOAD_RESULT',
      JSON.stringify({
        clients: loadClients.length,
        balls: balls.length,
        p95LatencyMs: [...latencies].sort((a, b) => a - b)[
          Math.ceil(latencies.length * 0.95) - 1
        ],
        maxLatencyMs: Math.max(...latencies),
      }),
    )
  })
})
