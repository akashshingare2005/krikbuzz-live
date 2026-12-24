import { Types } from 'mongoose'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BallCommentaryRecord } from '../models/ball-commentary.model.js'
import { AIProviderError } from '../services/ai-provider.js'
import {
  BallCommentaryWorker,
  getCommentaryRetryDelayMs,
  type CommentaryWorkerStore,
} from '../simulator/commentary-worker.js'

const job: BallCommentaryRecord = {
  _id: new Types.ObjectId(),
  matchId: 'demo',
  seq: 7,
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

const workers: BallCommentaryWorker[] = []

function createStore(
  overrides: Partial<CommentaryWorkerStore> = {},
): CommentaryWorkerStore {
  return {
    claimBatch: vi.fn().mockResolvedValue([]),
    generateBatch: vi.fn().mockImplementation(async (_matchId, seqs: number[]) =>
      seqs.map((seq) => ({
        seq,
        commentary: 'A dot ball; the batter is kept scoreless.',
      })),
    ),
    complete: vi.fn().mockResolvedValue(true),
    fail: vi.fn().mockResolvedValue({ final: false, updatedAt: new Date() }),
    markExpiredExhausted: vi.fn().mockResolvedValue(undefined),
    backfill: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  }
}

afterEach(async () => {
  await Promise.all(workers.splice(0).map((worker) => worker.stop()))
})

describe('ball commentary worker', () => {
  it('uses jittered exponential backoff but never retries before Retry-After', () => {
    expect(getCommentaryRetryDelayMs(1, 0, 0)).toBe(500)
    expect(getCommentaryRetryDelayMs(3, 5_000, 0)).toBe(5_000)
  })

  it('generates one batch and persists and publishes every item in sequence order', async () => {
    const later = { ...job, seq: 8, _id: new Types.ObjectId() }
    const store = createStore({
      claimBatch: vi.fn().mockResolvedValueOnce([later, job]).mockResolvedValue([]),
      generateBatch: vi.fn().mockResolvedValue([
        { seq: 7, commentary: 'A dot ball; the batter is kept scoreless.' },
        { seq: 8, commentary: 'A dot ball; the batter is kept scoreless.' },
      ]),
    })
    const publish = vi.fn()
    const worker = new BallCommentaryWorker(publish, store, 1)
    workers.push(worker)
    worker.start()

    await vi.waitFor(() => expect(store.complete).toHaveBeenCalledTimes(2))

    expect(store.generateBatch).toHaveBeenCalledOnce()
    expect(store.generateBatch).toHaveBeenCalledWith('demo', [7, 8])
    expect(store.complete.mock.calls.map(([record]) => record.seq)).toEqual([7, 8])
    expect(publish.mock.calls.map(([record]) => record.seq)).toEqual([7, 8])
  })

  it('deduplicates duplicate claimed sequence numbers before provider work', async () => {
    const duplicate = { ...job, _id: new Types.ObjectId() }
    const store = createStore({
      claimBatch: vi.fn().mockResolvedValueOnce([job, duplicate]).mockResolvedValue([]),
    })
    const publish = vi.fn()
    const worker = new BallCommentaryWorker(publish, store, 1)
    workers.push(worker)
    worker.start()

    await vi.waitFor(() => expect(store.complete).toHaveBeenCalledOnce())

    expect(store.generateBatch).toHaveBeenCalledWith('demo', [7])
    expect(store.complete).toHaveBeenCalledOnce()
    expect(publish).toHaveBeenCalledOnce()
  })

  it('does not wait for a pending LLM batch before simulator delivery', async () => {
    let finishGeneration: (results: Array<{ seq: number; commentary: string }>) => void
      = () => undefined
    const generation = new Promise<Array<{ seq: number; commentary: string }>>((resolve) => {
      finishGeneration = resolve
    })
    const store = createStore({
      claimBatch: vi.fn().mockResolvedValueOnce([job]).mockResolvedValue([]),
      generateBatch: vi.fn(() => generation),
    })
    const worker = new BallCommentaryWorker(vi.fn(), store, 1)
    workers.push(worker)

    worker.start()
    await vi.waitFor(() => expect(store.generateBatch).toHaveBeenCalledOnce())
    expect(store.complete).not.toHaveBeenCalled()

    finishGeneration([{ seq: 7, commentary: 'A dot ball; the batter is kept scoreless.' }])
    await vi.waitFor(() => expect(store.complete).toHaveBeenCalledOnce())
  })

  it('pauses database claims while the Groq commentary queue is under pressure', async () => {
    let markQueueChecked: (() => void) | undefined
    const queueChecked = new Promise<void>((resolve) => {
      markQueueChecked = resolve
    })
    const store = createStore()
    const worker = new BallCommentaryWorker(
      vi.fn(),
      store,
      1,
      () => {
        markQueueChecked?.()
        return false
      },
    )
    workers.push(worker)

    worker.start()
    await queueChecked
    await Promise.resolve()

    expect(store.claimBatch).not.toHaveBeenCalled()
    expect(store.generateBatch).not.toHaveBeenCalled()
  })

  it('retries transient batch failures and persists a later success', async () => {
    const retryJob = { ...job, attempts: 2 }
    const store = createStore({
      claimBatch: vi.fn()
        .mockResolvedValueOnce([job])
        .mockResolvedValueOnce([retryJob])
        .mockResolvedValue([]),
      generateBatch: vi.fn()
        .mockRejectedValueOnce(new Error('temporary provider outage'))
        .mockResolvedValueOnce([
          { seq: 7, commentary: 'A dot ball; the batter is kept scoreless.' },
        ]),
    })
    const publish = vi.fn()
    const worker = new BallCommentaryWorker(publish, store, 1)
    workers.push(worker)
    worker.start()

    await vi.waitFor(() => expect(store.complete).toHaveBeenCalledOnce())
    expect(store.fail).toHaveBeenCalledWith(
      job,
      expect.any(String),
      'generation-failed',
      undefined,
      true,
    )
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        matchId: 'demo',
        seq: 7,
        status: 'generated',
        source: 'ai',
        commentary: 'A dot ball; the batter is kept scoreless.',
      }),
    )
  })

  it('does not retry an invalid Groq request and records an explicit failed state', async () => {
    const store = createStore({
      claimBatch: vi.fn().mockResolvedValueOnce([job]).mockResolvedValue([]),
      generateBatch: vi.fn().mockRejectedValue(
        new AIProviderError('provider-request-rejected', false),
      ),
      fail: vi.fn().mockResolvedValue({ final: true, updatedAt: new Date() }),
    })
    const publish = vi.fn()
    const worker = new BallCommentaryWorker(publish, store, 1)
    workers.push(worker)
    worker.start()

    await vi.waitFor(() => expect(store.fail).toHaveBeenCalledOnce())
    expect(store.fail).toHaveBeenCalledWith(
      job,
      expect.any(String),
      'provider-request-rejected',
      undefined,
      false,
    )
    expect(store.generateBatch).toHaveBeenCalledOnce()
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        seq: 7,
        status: 'failed',
        source: 'live',
        commentary: job.fallbackText,
      }),
    )
  })

  it('records and broadcasts an explicit failed status after retries are exhausted', async () => {
    const exhaustedJob = { ...job, attempts: 3 }
    const store = createStore({
      claimBatch: vi.fn().mockResolvedValueOnce([exhaustedJob]).mockResolvedValue([]),
      generateBatch: vi.fn().mockRejectedValue(new Error('provider unavailable')),
      fail: vi.fn().mockResolvedValue({ final: true, updatedAt: new Date() }),
    })
    const publish = vi.fn()
    const worker = new BallCommentaryWorker(publish, store, 1)
    workers.push(worker)
    worker.start()

    await vi.waitFor(() =>
      expect(publish).toHaveBeenCalledWith(
        expect.objectContaining({
          matchId: 'demo',
          seq: 7,
          status: 'failed',
          source: 'live',
          commentary: exhaustedJob.fallbackText,
        }),
      ),
    )
    expect(store.fail).toHaveBeenCalledWith(
      exhaustedJob,
      expect.any(String),
      'generation-failed',
      undefined,
      true,
    )
  })

  it('passes provider Retry-After into persistent batch retry scheduling', async () => {
    const store = createStore({
      claimBatch: vi.fn().mockResolvedValueOnce([job]).mockResolvedValue([]),
      generateBatch: vi.fn().mockRejectedValue(
        new AIProviderError('provider-rate-limited', true, 8_000),
      ),
    })
    const worker = new BallCommentaryWorker(vi.fn(), store, 1)
    workers.push(worker)
    worker.start()

    await vi.waitFor(() =>
      expect(store.fail).toHaveBeenCalledWith(
        job,
        expect.any(String),
        'provider-rate-limited',
        8_000,
        true,
      ),
    )
  })
})
