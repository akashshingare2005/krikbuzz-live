import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BallRecord } from '../models/ball.model.js'
import type { PersistedDelivery } from '../services/simulator-store.js'
import {
  LiveSimulator,
  startSimulator,
  type SimulatorStore,
} from '../simulator/live-simulator.js'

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

afterEach(() => {
  vi.useRealTimers()
})

describe('simulator lifecycle', () => {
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
        return { ball: makeBall(sequence), scoring: null }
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
