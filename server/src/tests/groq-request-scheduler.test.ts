import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GroqQueueError,
  GroqRequestScheduler,
  type GroqRequestPriority,
} from '../services/groq-request-scheduler.js'

function options(priority: GroqRequestPriority) {
  return {
    priority,
    timeoutMs: 120_000,
    maxRetries: 0,
    retryDecision: () => null,
  }
}

afterEach(() => vi.useRealTimers())

describe('Groq request scheduler', () => {
  it('limits concurrency, caps commentary queueing, and prioritizes interactive work', async () => {
    const scheduler = new GroqRequestScheduler({
      maxConcurrency: 1,
      maxPending: 4,
      maxCommentaryPending: 1,
      maxRequestsPerMinute: 100,
    })
    const order: string[] = []
    let releaseFirst: ((value: string) => void) | undefined
    let markFirstStarted: (() => void) | undefined
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve
    })

    const first = scheduler.schedule(options('commentary'), () => {
      order.push('active-commentary')
      markFirstStarted?.()
      return new Promise<string>((resolve) => {
        releaseFirst = resolve
      })
    })
    await firstStarted

    const queuedCommentary = scheduler.schedule(
      options('commentary'),
      async () => {
        order.push('queued-commentary')
        return 'commentary'
      },
    )
    await expect(
      scheduler.schedule(options('commentary'), async () => 'overflow'),
    ).rejects.toBeInstanceOf(GroqQueueError)

    const interactive = scheduler.schedule(
      options('interactive'),
      async () => {
        order.push('interactive')
        return 'interactive'
      },
    )

    releaseFirst?.('active')
    await expect(first).resolves.toBe('active')
    await expect(interactive).resolves.toBe('interactive')
    await expect(queuedCommentary).resolves.toBe('commentary')
    expect(order).toEqual([
      'active-commentary',
      'interactive',
      'queued-commentary',
    ])
  })

  it('reserves an execution slot for interactive requests while commentary is active', async () => {
    const scheduler = new GroqRequestScheduler({
      maxConcurrency: 2,
      maxCommentaryConcurrency: 1,
      maxRequestsPerMinute: 100,
    })
    let releaseCommentary: (() => void) | undefined
    let markCommentaryStarted: (() => void) | undefined
    const commentaryStarted = new Promise<void>((resolve) => {
      markCommentaryStarted = resolve
    })
    const commentary = scheduler.schedule(options('commentary'), () => {
      markCommentaryStarted?.()
      return new Promise<void>((resolve) => {
        releaseCommentary = resolve
      })
    })
    await commentaryStarted

    const queuedCommentary = scheduler.schedule(options('commentary'), async () => 'queued')
    const interactive = scheduler.schedule(options('interactive'), async () => 'interactive')

    await expect(interactive).resolves.toBe('interactive')
    expect(scheduler.diagnostics.activeRequests).toBe(1)
    expect(scheduler.diagnostics.queuedCommentary).toBe(1)

    releaseCommentary?.()
    await expect(commentary).resolves.toBeUndefined()
    await expect(queuedCommentary).resolves.toBe('queued')
  })

  it('pauses commentary acceptance under queue pressure and resumes after drain', async () => {
    const scheduler = new GroqRequestScheduler({
      maxConcurrency: 1,
      maxPending: 8,
      maxCommentaryPending: 4,
      commentaryPauseThreshold: 2,
      maxRequestsPerMinute: 100,
    })
    let releaseFirst: (() => void) | undefined
    let markFirstStarted: (() => void) | undefined
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve
    })
    const first = scheduler.schedule(options('commentary'), () => {
      markFirstStarted?.()
      return new Promise<void>((resolve) => {
        releaseFirst = resolve
      })
    })
    await firstStarted
    expect(scheduler.canAcceptCommentary).toBe(false)

    releaseFirst?.()
    await expect(first).resolves.toBeUndefined()
    expect(scheduler.canAcceptCommentary).toBe(true)
  })

  it('reports queue expiry separately from provider request timeout', async () => {
    vi.useFakeTimers()
    const scheduler = new GroqRequestScheduler({
      maxConcurrency: 1,
      maxPending: 2,
      maxRequestsPerMinute: 100,
      maxQueueWaitMs: 10,
    })
    let release: (() => void) | undefined
    const active = scheduler.schedule(options('interactive'), () =>
      new Promise<void>((resolve) => {
        release = resolve
      }),
    )
    const queued = scheduler.schedule(options('interactive'), async () => 'queued')
    const queuedResult = expect(queued).rejects.toMatchObject({
      name: 'GroqQueueError',
      code: 'provider-queue-timeout',
      diagnostics: {
        timeoutMs: 120_000,
        queueWaitMs: 10,
      },
    })

    await vi.advanceTimersByTimeAsync(10)
    await queuedResult
    release?.()
    await expect(active).resolves.toBeUndefined()
  })

  it('enforces a rolling request start limit and resumes after its window', async () => {
    vi.useFakeTimers()
    const scheduler = new GroqRequestScheduler({
      maxConcurrency: 1,
      maxPending: 2,
      maxRequestsPerMinute: 1,
      maxQueueWaitMs: 60_001,
    })
    const first = scheduler.schedule(options('interactive'), async () => 'first')
    await expect(first).resolves.toBe('first')

    const second = scheduler.schedule(options('interactive'), async () => 'second')
    await vi.advanceTimersByTimeAsync(59_999)
    expect(await Promise.race([second, Promise.resolve('pending')])).toBe(
      'pending',
    )
    await vi.advanceTimersByTimeAsync(1)
    await expect(second).resolves.toBe('second')
  })

  it('reserves request-start capacity for interactive work', async () => {
    vi.useFakeTimers()
    const scheduler = new GroqRequestScheduler({
      maxConcurrency: 1,
      maxPending: 4,
      maxRequestsPerMinute: 2,
      maxCommentaryRequestsPerMinute: 1,
      maxQueueWaitMs: 60_001,
    })
    const first = scheduler.schedule(options('commentary'), async () => 'first')
    await expect(first).resolves.toBe('first')

    const order: string[] = []
    const commentary = scheduler.schedule(
      options('commentary'),
      async () => {
        order.push('commentary')
        return 'commentary'
      },
    )
    const interactive = scheduler.schedule(
      options('interactive'),
      async () => {
        order.push('interactive')
        return 'interactive'
      },
    )

    await expect(interactive).resolves.toBe('interactive')
    expect(order).toEqual(['interactive'])
    await vi.advanceTimersByTimeAsync(60_000)
    await expect(commentary).resolves.toBe('commentary')
    expect(order).toEqual(['interactive', 'commentary'])
  })

  it('returns a bounded error when the shared pending queue is full', async () => {
    const scheduler = new GroqRequestScheduler({
      maxConcurrency: 1,
      maxPending: 1,
      maxRequestsPerMinute: 100,
    })
    let release: ((value: string) => void) | undefined
    const active = scheduler.schedule(options('interactive'), () =>
      new Promise<string>((resolve) => {
        release = resolve
      }),
    )
    const queued = scheduler.schedule(options('interactive'), async () => 'queued')

    await expect(
      scheduler.schedule(options('interactive'), async () => 'rejected'),
    ).rejects.toMatchObject({ code: 'provider-queue-full' })

    release?.('active')
    await expect(active).resolves.toBe('active')
    await expect(queued).resolves.toBe('queued')
  })
})
