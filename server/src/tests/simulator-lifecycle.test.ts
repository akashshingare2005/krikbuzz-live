import { Types } from 'mongoose'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BallRecord } from '../models/ball.model.js'
import type { BallCommentaryRecord } from '../models/ball-commentary.model.js'
import type { PersistedDelivery } from '../services/simulator-store.js'
import {
  LiveSimulator,
  startSimulator,
  type SimulatorStore,
} from '../simulator/live-simulator.js'
import {
  BallCommentaryWorker,
  type CommentaryWorkerStore,
} from '../simulator/commentary-worker.js'

function makeBall(seq: number): BallRecord {
  return {
    matchId: 'demo',
    seq,
    innings: 1,
    over: 0,
    ball: seq,
    batsmanRuns: 0,
    extras: 0,
    extraTypes: [],
    totalRuns: 0,
    wicket: false,
    wicketType: null,
    legalDelivery: true,
    timestamp: new Date(),
  }
}

afterEach(async () => {
  for (const resolve of pendingCommentary.splice(0)) {
    resolve([{ seq: 1, commentary: 'A dot ball; the batter is kept scoreless.' }])
  }
  await Promise.all(commentaryWorkers.splice(0).map((worker) => worker.stop()))
  vi.useRealTimers()
})

const commentaryWorkers: BallCommentaryWorker[] = []
const pendingCommentary: Array<
  (results: Array<{ seq: number; commentary: string }>) => void
> = []

describe('simulator lifecycle', () => {
  it('caps the configured interval at 3 seconds and publishes while AI is pending', async () => {
    vi.useFakeTimers()

    const commentaryJob: BallCommentaryRecord = {
      _id: new Types.ObjectId(),
      matchId: 'demo',
      seq: 1,
      priority: 'normal',
      status: 'processing',
      fallbackText: 'A scoreless delivery; the total holds.',
      text: null,
      attempts: 1,
      nextAttemptAt: null,
      workerId: null,
      leaseUntil: null,
      generatedAt: null,
      lastErrorCode: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    let beginGeneration: (() => void) | undefined
    const generationStarted = new Promise<void>((resolve) => {
      beginGeneration = resolve
    })
    const generation = new Promise<Array<{ seq: number; commentary: string }>>((resolve) => {
      pendingCommentary.push(resolve)
    })
    const workerStore: CommentaryWorkerStore = {
      claimBatch: vi.fn().mockResolvedValueOnce([commentaryJob]).mockResolvedValue([]),
      generateBatch: vi.fn(() => {
        beginGeneration?.()
        return generation
      }),
      complete: vi.fn().mockResolvedValue(true),
      fail: vi.fn().mockResolvedValue({ final: false, updatedAt: new Date() }),
      markExpiredExhausted: vi.fn().mockResolvedValue(undefined),
      backfill: vi.fn().mockResolvedValue(undefined),
    }
    const worker = new BallCommentaryWorker(vi.fn(), workerStore, 1)
    commentaryWorkers.push(worker)
    worker.start()
    await generationStarted

    let sequence = 0
    const simulatorStore: SimulatorStore = {
      initialize: vi.fn().mockResolvedValue(undefined),
      claim: vi.fn().mockResolvedValue(true),
      renew: vi.fn().mockResolvedValue(true),
      release: vi.fn().mockResolvedValue(undefined),
      persist: vi.fn(async (): Promise<PersistedDelivery> => ({
        ball: makeBall(++sequence),
        scoring: null,
        commentary: {
          matchId: 'demo',
          seq: sequence,
          status: 'pending',
          source: 'live',
          commentary: 'A scoreless delivery; the total holds.',
          updatedAt: new Date(),
        },
      })),
    }
    const publish = vi.fn()
    const simulator = new LiveSimulator(publish, {
      store: simulatorStore,
      leaseIntervalMs: 60_000,
      leaseDurationMs: 120_000,
    })

    await simulator.start()
    expect(publish).toHaveBeenCalledTimes(1)
    expect(publish.mock.calls[0]?.[0].commentary).toMatchObject({
      source: 'live',
      status: 'pending',
      commentary: expect.any(String),
    })
    await vi.advanceTimersByTimeAsync(2_999)
    expect(publish).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(publish).toHaveBeenCalledTimes(2)
    expect(workerStore.complete).not.toHaveBeenCalled()

    pendingCommentary[0]?.([
      { seq: 1, commentary: 'A dot ball; the batter is kept scoreless.' },
    ])
    await vi.waitFor(() => expect(workerStore.complete).toHaveBeenCalledOnce())
    await simulator.stop()
    await worker.stop()
  })

  it('initializes, persists before publishing, ticks, and releases its lease on stop', async () => {
    vi.useFakeTimers()
    let sequence = 0
    const calls: string[] = []
    const store: SimulatorStore = {
      initialize: vi.fn(async () => {
        calls.push('initialize')
      }),
      claim: vi.fn(async () => true),
      renew: vi.fn(async () => true),
      release: vi.fn(async () => {
        calls.push('release')
      }),
      persist: vi.fn(async (): Promise<PersistedDelivery> => {
        calls.push('persist')
        sequence += 1
        return {
          ball: makeBall(sequence),
          scoring: null,
          commentary: {
            matchId: 'demo',
            seq: sequence,
            status: 'pending',
            source: 'live',
            commentary: 'A scoreless delivery; the total holds.',
            updatedAt: new Date(),
          },
        }
      }),
    }
    const publish = vi.fn(() => calls.push('publish'))
    const simulator = new LiveSimulator(publish, {
      store,
      deliveryIntervalMs: 3_000,
      leaseIntervalMs: 5_000,
      leaseDurationMs: 15_000,
    })

    await simulator.start()
    await Promise.resolve()
    expect(store.initialize).toHaveBeenCalledOnce()
    expect(publish).toHaveBeenCalledTimes(1)
    expect(calls.indexOf('persist')).toBeLessThan(calls.indexOf('publish'))

    await vi.advanceTimersByTimeAsync(3_000)
    expect(publish).toHaveBeenCalledTimes(2)

    await simulator.stop()
    expect(store.release).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(publish).toHaveBeenCalledTimes(2)
  })

  it('stops ticking when it cannot renew or reacquire the database lease', async () => {
    vi.useFakeTimers()
    let sequence = 0
    const store: SimulatorStore = {
      initialize: vi.fn(async () => undefined),
      claim: vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false),
      renew: vi.fn(async () => false),
      release: vi.fn(async () => undefined),
      persist: vi.fn(async (): Promise<PersistedDelivery> => ({
        ball: makeBall(++sequence),
        scoring: null,
        commentary: {
          matchId: 'demo',
          seq: sequence,
          status: 'pending',
          source: 'live',
          commentary: 'A scoreless delivery; the total holds.',
          updatedAt: new Date(),
        },
      })),
    }
    const publish = vi.fn()
    const simulator = new LiveSimulator(publish, {
      store,
      deliveryIntervalMs: 1_000,
      leaseIntervalMs: 2_000,
      leaseDurationMs: 6_000,
    })

    await simulator.start()
    await Promise.resolve()
    expect(publish).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(2_000)
    const deliveriesAfterLeaseLoss = publish.mock.calls.length
    await vi.advanceTimersByTimeAsync(5_000)
    expect(publish).toHaveBeenCalledTimes(deliveriesAfterLeaseLoss)
    await simulator.stop()
  })

  it('starts another match cycle after publishing the final delivery', async () => {
    vi.useFakeTimers()
    const store: SimulatorStore = {
      initialize: vi.fn().mockResolvedValue(undefined),
      claim: vi.fn().mockResolvedValue(true),
      renew: vi.fn().mockResolvedValue(true),
      release: vi.fn().mockResolvedValue(undefined),
      persist: vi.fn()
        .mockResolvedValueOnce({
          ball: { ...makeBall(42), innings: 2 },
          scoring: null,
          commentary: {
            matchId: 'demo',
            seq: 42,
            status: 'pending',
            source: 'live',
            commentary: 'The final delivery has been recorded.',
            updatedAt: new Date(),
          },
          matchCompleted: true,
        })
        .mockResolvedValue({
          ball: { ...makeBall(43), innings: 3 },
          scoring: null,
          commentary: {
            matchId: 'demo',
            seq: 43,
            status: 'pending',
            source: 'live',
            commentary: 'The next match cycle has started.',
            updatedAt: new Date(),
          },
        }),
      startNextCycle: vi.fn().mockResolvedValue(true),
    }
    const publish = vi.fn()
    const simulator = new LiveSimulator(publish, {
      store,
      deliveryIntervalMs: 1_000,
      leaseIntervalMs: 5_000,
      leaseDurationMs: 15_000,
    })

    await simulator.start()
    await vi.advanceTimersByTimeAsync(1_000)

    expect(publish).toHaveBeenCalledTimes(2)
    expect(publish.mock.calls[0]?.[0].ball.seq).toBe(42)
    expect(publish.mock.calls[1]?.[0].ball.seq).toBe(43)
    expect(store.persist).toHaveBeenCalledTimes(2)
    expect(store.startNextCycle).toHaveBeenCalledOnce()
    expect(store.release).not.toHaveBeenCalled()
    await simulator.stop()
    expect(store.release).toHaveBeenCalledOnce()
  })

  it('starts a new cycle when another simulator has completed the match', async () => {
    vi.useFakeTimers()
    const store: SimulatorStore = {
      initialize: vi.fn().mockResolvedValue(undefined),
      claim: vi.fn().mockResolvedValue(true),
      renew: vi.fn().mockResolvedValue(true),
      release: vi.fn().mockResolvedValue(undefined),
      persist: vi.fn().mockResolvedValueOnce(null).mockResolvedValue({
        ball: makeBall(1),
        scoring: null,
        commentary: {
          matchId: 'demo',
          seq: 1,
          status: 'pending',
          source: 'live',
          commentary: 'The new cycle has begun.',
          updatedAt: new Date(),
        },
      }),
      startNextCycle: vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false),
    }
    const publish = vi.fn()
    const simulator = new LiveSimulator(publish, {
      store,
      deliveryIntervalMs: 1_000,
      leaseIntervalMs: 5_000,
      leaseDurationMs: 15_000,
    })

    await simulator.start()
    await vi.advanceTimersByTimeAsync(1_000)

    expect(store.persist).toHaveBeenCalledTimes(2)
    expect(store.startNextCycle).toHaveBeenCalledOnce()
    expect(publish).toHaveBeenCalledOnce()
    expect(store.release).not.toHaveBeenCalled()
    await simulator.stop()
  })

  it('publishes the persisted final ball if lease refresh races with match completion', async () => {
    vi.useFakeTimers()
    let resolveDelivery: ((delivery: PersistedDelivery) => void) | undefined
    const delivery = new Promise<PersistedDelivery>((resolve) => {
      resolveDelivery = resolve
    })
    const store: SimulatorStore = {
      initialize: vi.fn().mockResolvedValue(undefined),
      claim: vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false),
      renew: vi.fn().mockResolvedValue(false),
      release: vi.fn().mockResolvedValue(undefined),
      persist: vi.fn(() => delivery),
      startNextCycle: vi.fn().mockResolvedValue(true),
    }
    const publish = vi.fn()
    const simulator = new LiveSimulator(publish, {
      store,
      deliveryIntervalMs: 1_000,
      leaseIntervalMs: 2_000,
      leaseDurationMs: 6_000,
    })

    const starting = simulator.start()
    await vi.waitFor(() => expect(store.persist).toHaveBeenCalledOnce())
    await vi.advanceTimersByTimeAsync(2_000)
    resolveDelivery?.({
      ball: { ...makeBall(43), innings: 2 },
      scoring: null,
      commentary: {
        matchId: 'demo',
        seq: 43,
        status: 'pending',
        source: 'live',
        commentary: 'The final delivery has been recorded.',
        updatedAt: new Date(),
      },
      matchCompleted: true,
    })
    await starting

    expect(publish).toHaveBeenCalledOnce()
    expect(publish.mock.calls[0]?.[0].ball.seq).toBe(43)
    expect(store.startNextCycle).toHaveBeenCalled()
    await simulator.stop()
  })

  it('releases a lease claimed concurrently with shutdown', async () => {
    vi.useFakeTimers()
    let resolveClaim: ((claimed: boolean) => void) | undefined
    const claimPromise = new Promise<boolean>((resolve) => {
      resolveClaim = resolve
    })
    const store: SimulatorStore = {
      initialize: vi.fn(async () => undefined),
      claim: vi.fn(() => claimPromise),
      renew: vi.fn(async () => true),
      release: vi.fn(async () => undefined),
      persist: vi.fn(async (): Promise<PersistedDelivery> => ({
        ball: makeBall(1),
        scoring: null,
        commentary: {
          matchId: 'demo',
          seq: 1,
          status: 'pending',
          source: 'live',
          commentary: 'A scoreless delivery; the total holds.',
          updatedAt: new Date(),
        },
      })),
    }
    const simulator = new LiveSimulator(vi.fn(), { store })
    const starting = simulator.start()
    await Promise.resolve()
    const stopping = simulator.stop()
    resolveClaim?.(true)

    await Promise.all([starting, stopping])
    expect(store.release).toHaveBeenCalledOnce()
    expect(store.persist).not.toHaveBeenCalled()
  })

  it('does not initialize the simulator in the test environment', async () => {
    const publish = vi.fn()
    const stop = await startSimulator(publish)

    await stop.stop()
    expect(publish).not.toHaveBeenCalled()
  })
})
