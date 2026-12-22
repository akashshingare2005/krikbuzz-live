import { WebSocket } from 'ws'
import type { BallRecord } from '../models/ball.model.js'
import type { Scoreboard } from '../services/scoreboard.service.js'

const CLIENT_COUNT = 50
const API_URL = process.env.LOAD_TEST_API_URL ?? 'http://localhost:3000'
const WS_URL = process.env.LOAD_TEST_WS_URL ?? 'ws://localhost:3000/ws'
const DURATION_MS = Number(process.env.LOAD_TEST_DURATION_MS ?? 18_000)

interface ApiResponse {
  matches: Scoreboard[]
}

interface LoadClient {
  socket: WebSocket
  ready: Promise<void>
  events: Array<{ seq: number; latencyMs: number }>
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function connectClient(since: number): LoadClient {
  const socket = new WebSocket(
    `${WS_URL}?matchId=demo&since=${since}`,
  )
  const events: LoadClient['events'] = []
  let resolveReady: (() => void) | undefined
  let rejectReady: ((error: Error) => void) | undefined
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })

  socket.on('message', (raw) => {
    let message: unknown
    try {
      message = JSON.parse(raw.toString())
    } catch {
      rejectReady?.(new Error('Server sent malformed JSON'))
      return
    }

    if (!isObject(message)) return
    if (message.type === 'ready') {
      resolveReady?.()
      return
    }
    if (
      message.type === 'ball' &&
      Number.isSafeInteger(message.seq) &&
      typeof message.seq === 'number' &&
      typeof message.timestamp === 'string'
    ) {
      events.push({
        seq: message.seq,
        latencyMs: Date.now() - new Date(message.timestamp).getTime(),
      })
    }
  })
  socket.on('error', (error) => rejectReady?.(error))

  return { socket, ready, events }
}

async function closeClients(clients: LoadClient[]): Promise<void> {
  await Promise.all(
    clients.map(
      (client) =>
        new Promise<void>((resolve) => {
          if (client.socket.readyState === WebSocket.CLOSED) {
            resolve()
            return
          }
          client.socket.once('close', () => resolve())
          client.socket.close()
        }),
    ),
  )
}

async function main(): Promise<void> {
  if (!Number.isSafeInteger(DURATION_MS) || DURATION_MS < 3_000) {
    throw new Error('LOAD_TEST_DURATION_MS must be at least 3000.')
  }

  const response = await fetch(`${API_URL}/api/matches`)
  if (!response.ok) {
    throw new Error(`Could not load match scoreboard (HTTP ${response.status}).`)
  }
  const body = (await response.json()) as ApiResponse
  const match = body.matches.find((entry) => entry.matchId === 'demo')
  if (!match) throw new Error('The demo match is not available.')
  const startingSequence = match.lastSeq

  const clients = Array.from(
    { length: CLIENT_COUNT },
    () => connectClient(startingSequence),
  )

  try {
    await Promise.all(clients.map((client) => client.ready))
    await new Promise((resolve) => setTimeout(resolve, DURATION_MS))
    await new Promise((resolve) => setTimeout(resolve, 250))

    const persistedBalls = await fetch(
      `${API_URL}/api/matches/demo/balls?since=${startingSequence}&limit=500`,
    )
    if (!persistedBalls.ok) {
      throw new Error(`Could not load persisted balls (HTTP ${persistedBalls.status}).`)
    }
    const persistedBody = (await persistedBalls.json()) as { balls: BallRecord[] }
    const expectedSequences = persistedBody.balls.map((ball) => ball.seq)
    if (expectedSequences.length === 0) {
      throw new Error('No ball events arrived during the load-test window.')
    }

    for (const [index, client] of clients.entries()) {
      const received = client.events.map((event) => event.seq)
      const hasDuplicates = received.some(
        (seq, eventIndex) => eventIndex > 0 && received[eventIndex - 1]! >= seq,
      )
      if (
        hasDuplicates ||
        JSON.stringify(received) !== JSON.stringify(expectedSequences)
      ) {
        throw new Error(`Client ${index + 1} missed, duplicated, or reordered balls.`)
      }
    }

    const latencies = clients
      .flatMap((client) => client.events.map((event) => event.latencyMs))
      .sort((left, right) => left - right)
    const maxLatency = Math.max(...latencies)
    const p95Latency = latencies[Math.ceil(latencies.length * 0.95) - 1]!

    console.log(
      JSON.stringify(
        {
          clients: CLIENT_COUNT,
          balls: expectedSequences.length,
          orderAndDelivery: 'passed',
          p95LatencyMs: p95Latency,
          maxLatencyMs: maxLatency,
          underOneSecond: maxLatency < 1_000,
        },
        null,
        2,
      ),
    )
    if (maxLatency >= 1_000) {
      throw new Error('Ball delivery exceeded the one-second latency target.')
    }
  } finally {
    await closeClients(clients)
  }
}

main().catch((error: unknown) => {
  console.error(
    'WebSocket load test failed',
    error instanceof Error ? error.message : 'UnknownError',
  )
  process.exitCode = 1
})
