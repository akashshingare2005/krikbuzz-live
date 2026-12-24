import { randomUUID } from 'node:crypto'
import { env } from '../config/env.js'
import {
  claimSimulatorLease,
  initializeDemoMatch,
  persistNextDelivery,
  releaseSimulatorLease,
  renewSimulatorLease,
  startNextDemoMatchCycle,
} from '../services/simulator-store.js'
import type { PersistedDelivery } from '../services/simulator-store.js'

const DELIVERY_INTERVAL_MS = Math.min(env.simulatorIntervalMs, 3_000)
const LEASE_INTERVAL_MS = 5_000
const LEASE_DURATION_MS = 15_000

export interface SimulatorStore {
  initialize(): Promise<void>
  claim(owner: string, durationMs: number): Promise<boolean>
  renew(owner: string, durationMs: number): Promise<boolean>
  release(owner: string): Promise<void>
  persist(owner: string, random: () => number): Promise<PersistedDelivery | null>
  startNextCycle?(owner: string, durationMs: number): Promise<boolean>
}

export interface SimulatorOptions {
  store?: SimulatorStore
  publish: (delivery: PersistedDelivery) => void
  random?: () => number
  deliveryIntervalMs?: number
  leaseIntervalMs?: number
  leaseDurationMs?: number
}

const defaultStore: SimulatorStore = {
  initialize: initializeDemoMatch,
  claim: claimSimulatorLease,
  renew: renewSimulatorLease,
  release: releaseSimulatorLease,
  persist: persistNextDelivery,
  startNextCycle: startNextDemoMatchCycle,
}

export class LiveSimulator {
  private readonly owner = randomUUID()
  private readonly store: SimulatorStore
  private readonly random: () => number
  private readonly deliveryIntervalMs: number
  private readonly leaseIntervalMs: number
  private readonly leaseDurationMs: number
  private deliveryTimer: NodeJS.Timeout | undefined
  private leaseTimer: NodeJS.Timeout | undefined
  private started = false
  private stopped = false
  private ownsLease = false
  private ticking = false
  private refreshingLease = false
  private leaseRefreshPromise: Promise<void> = Promise.resolve()
  private deliveryPromise: Promise<void> = Promise.resolve()

  constructor(
    private readonly publish: (delivery: PersistedDelivery) => void,
    options: Omit<SimulatorOptions, 'publish'> = {},
  ) {
    this.store = options.store ?? defaultStore
    this.random = options.random ?? Math.random
    this.deliveryIntervalMs = options.deliveryIntervalMs ?? DELIVERY_INTERVAL_MS
    this.leaseIntervalMs = options.leaseIntervalMs ?? LEASE_INTERVAL_MS
    this.leaseDurationMs = options.leaseDurationMs ?? LEASE_DURATION_MS
  }

  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    this.stopped = false

    try {
      await this.store.initialize()
      this.leaseTimer = setInterval(
        () => void this.refreshLease(),
        this.leaseIntervalMs,
      )
      await this.refreshLease()
      await this.deliveryPromise
    } catch (error) {
      this.started = false
      this.clearTimers()
      throw error
    }
  }

  async stop(): Promise<void> {
    if (this.stopped) {
      await this.leaseRefreshPromise
      await this.deliveryPromise
      return
    }
    this.stopped = true
    this.started = false
    this.clearTimers()
    await this.leaseRefreshPromise
    await this.deliveryPromise

    const shouldRelease = this.ownsLease
    this.ownsLease = false
    if (shouldRelease) {
      try {
        await this.store.release(this.owner)
      } catch (error) {
        console.error(
          'Failed to release simulator lease',
          error instanceof Error ? error.name : 'UnknownError',
        )
      }
    }
  }

  private refreshLease(): Promise<void> {
    if (this.stopped || this.refreshingLease) return this.leaseRefreshPromise
    this.refreshingLease = true
    this.leaseRefreshPromise = this.performLeaseRefresh().finally(() => {
      this.refreshingLease = false
    })
    return this.leaseRefreshPromise
  }

  private async performLeaseRefresh(): Promise<void> {
    if (this.stopped) return

    try {
      let active = this.ownsLease
        ? await this.store.renew(this.owner, this.leaseDurationMs)
        : false

      if (!active) {
        this.ownsLease = false
        this.clearDeliveryTimer()
        active = await this.store.claim(this.owner, this.leaseDurationMs)
      }

      if (!active && !this.stopped && this.store.startNextCycle) {
        active = await this.store.startNextCycle(
          this.owner,
          this.leaseDurationMs,
        )
      }

      this.ownsLease = active
      if (this.stopped) {
        this.ownsLease = false
        if (active) await this.store.release(this.owner)
        return
      }
      if (active) this.startDeliveryTimer()
    } catch (error) {
      this.ownsLease = false
      this.clearDeliveryTimer()
      console.error(
        'Simulator lease refresh failed',
        error instanceof Error ? error.name : 'UnknownError',
      )
    }
  }

  private startDeliveryTimer(): void {
    if (this.deliveryTimer || this.stopped) return
    this.deliveryTimer = setInterval(
      () => void this.deliverOne(),
      this.deliveryIntervalMs,
    )
    void this.deliverOne()
  }

  private deliverOne(): Promise<void> {
    if (!this.ownsLease || this.stopped || this.ticking) {
      return this.deliveryPromise
    }
    this.ticking = true
    this.deliveryPromise = this.performDelivery().finally(() => {
      this.ticking = false
    })
    return this.deliveryPromise
  }

  private async performDelivery(): Promise<void> {
    try {
      const ball = await this.store.persist(this.owner, this.random)
      if (!ball) {
        if (this.store.startNextCycle) {
          this.ownsLease = false
          const started = await this.store.startNextCycle(
            this.owner,
            this.leaseDurationMs,
          )
          if (started && !this.stopped) this.ownsLease = true
        }
        return
      }
      try {
        if (
          (this.ownsLease && !this.stopped) ||
          ball.matchCompleted
        ) {
          this.publish(ball)
        }
      } finally {
        if (ball.matchCompleted && this.store.startNextCycle) {
          this.ownsLease = false
          const started = await this.store.startNextCycle(
            this.owner,
            this.leaseDurationMs,
          )
          if (started && !this.stopped) this.ownsLease = true
        }
      }
    } catch (error) {
      console.error(
        'Simulator delivery failed',
        error instanceof Error ? error.name : 'UnknownError',
      )
    }
  }

  private clearDeliveryTimer(): void {
    if (this.deliveryTimer) clearInterval(this.deliveryTimer)
    this.deliveryTimer = undefined
  }

  private clearTimers(): void {
    this.clearDeliveryTimer()
    if (this.leaseTimer) clearInterval(this.leaseTimer)
    this.leaseTimer = undefined
  }
}

let activeSimulator: LiveSimulator | undefined

export async function startSimulator(
  publish: (delivery: PersistedDelivery) => void,
): Promise<{ stop: () => Promise<void> }> {
  if (env.nodeEnv === 'test') {
    return { stop: async () => undefined }
  }

  if (!activeSimulator) {
    activeSimulator = new LiveSimulator(publish)
    try {
      await activeSimulator.start()
    } catch (error) {
      activeSimulator = undefined
      throw error
    }
  }

  const simulator = activeSimulator
  return {
    stop: async () => {
      await simulator.stop()
      if (activeSimulator === simulator) activeSimulator = undefined
    },
  }
}
