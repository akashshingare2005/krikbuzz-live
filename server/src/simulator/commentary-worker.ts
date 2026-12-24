import { randomUUID } from 'node:crypto'
import type { QueryFilter, UpdateQuery } from 'mongoose'
import { env } from '../config/env.js'
import { logServerError } from '../middleware/mongo-diagnostics.js'
import { Ball, type BallRecord } from '../models/ball.model.js'
import {
  BallCommentary,
  getCommentaryPriority,
} from '../models/ball-commentary.model.js'
import type { BallCommentaryRecord } from '../models/ball-commentary.model.js'
import {
  generateBallCommentaryBatch,
  type CommentaryGenerationResult,
  type CommentaryView,
} from '../services/commentary.service.js'
import { AIProviderError } from '../services/ai-provider.js'
import { groqRequestScheduler } from '../services/groq-request-scheduler.js'
import { selectLiveCommentary } from '../services/live-commentary-templates.js'

const POLL_INTERVAL_MS = 1_000
const CLAIM_LEASE_MS = 60_000
const BACKFILL_BATCH_SIZE = 500

export function getCommentaryRetryDelayMs(
  attempt: number,
  retryAfterMs = 0,
  random = Math.random(),
): number {
  const ceiling = Math.min(30_000, 1_000 * 2 ** Math.max(0, attempt - 1))
  const jitteredBackoff = Math.floor(ceiling * (0.5 + random * 0.5))
  return Math.max(jitteredBackoff, retryAfterMs)
}

export interface CommentaryWorkerStore {
  claimBatch(workerId: string, limit: number): Promise<BallCommentaryRecord[]>
  generateBatch(matchId: string, seqs: number[]): Promise<CommentaryGenerationResult[]>
  complete(
    job: BallCommentaryRecord,
    workerId: string,
    commentary: string,
  ): Promise<boolean>
  fail(
    job: BallCommentaryRecord,
    workerId: string,
    errorCode: string,
    retryAfterMs?: number,
    retryable?: boolean,
  ): Promise<{
    final: boolean
    updatedAt: Date
  } | null>
  markExpiredExhausted(): Promise<void>
  backfill(shouldStop: () => boolean): Promise<void>
}

const defaultStore: CommentaryWorkerStore = {
  async claimBatch(workerId, limit) {
    const now = new Date()
    const head = await BallCommentary.findOne({
      status: { $in: ['pending', 'processing'] },
    })
      .sort({ matchId: 1, seq: 1 })
      .exec()
    if (!head || head.attempts >= env.aiCommentaryMaxAttempts) return []
    if (head.status === 'pending' && head.nextAttemptAt && head.nextAttemptAt > now) {
      return []
    }
    if (head.status === 'processing' && head.leaseUntil && head.leaseUntil > now) {
      return []
    }

    const batchLimit = Math.min(5, Math.max(1, limit))
    const candidates = batchLimit === 1
      ? []
      : await BallCommentary.find({
          matchId: head.matchId,
          seq: { $gt: head.seq, $lte: head.seq + batchLimit - 1 },
          status: 'pending',
          attempts: { $lt: env.aiCommentaryMaxAttempts },
          nextAttemptAt: { $lte: now },
        })
          .sort({ seq: 1 })
          .limit(batchLimit - 1)
          .exec()

    const orderedCandidates = [head]
    let expectedSeq = head.seq + 1
    for (const candidate of candidates) {
      if (candidate.seq !== expectedSeq) break
      orderedCandidates.push(candidate)
      expectedSeq += 1
    }
    const hasPriorityDelivery = orderedCandidates.some(
      (candidate) => candidate.priority !== 'normal',
    )
    const ageMs = now.getTime() - head.createdAt.getTime()
    if (
      orderedCandidates.length < batchLimit
      && !hasPriorityDelivery
      && ageMs < env.aiCommentaryBatchWindowMs
    ) {
      return []
    }

    const claim = async (
      candidate: BallCommentaryRecord,
      allowExpiredProcessing: boolean,
    ): Promise<BallCommentaryRecord | null> => {
      const eligibility: QueryFilter<BallCommentaryRecord> =
        candidate.status === 'processing' && allowExpiredProcessing
          ? { status: 'processing', leaseUntil: { $lte: now } }
          : { status: 'pending', nextAttemptAt: { $lte: now } }
      const filter: QueryFilter<BallCommentaryRecord> = {
        _id: candidate._id,
        attempts: { $lt: env.aiCommentaryMaxAttempts },
        ...eligibility,
      }
      const update: UpdateQuery<BallCommentaryRecord> = {
        $set: {
          status: 'processing',
          workerId,
          leaseUntil: new Date(now.getTime() + CLAIM_LEASE_MS),
        },
        $inc: { attempts: 1 },
      }
      return BallCommentary.findOneAndUpdate(
        filter,
        update,
        { returnDocument: 'after' },
      ).lean().exec()
    }

    const claimed: BallCommentaryRecord[] = []
    const first = await claim(head, true)
    if (!first) return []
    claimed.push(first)
    for (const candidate of orderedCandidates.slice(1)) {
      const next = await claim(candidate, false)
      if (!next) break
      claimed.push(next)
    }
    return claimed
  },
  generateBatch: generateBallCommentaryBatch,
  async complete(job, workerId, commentary) {
    const now = new Date()
    const result = await BallCommentary.updateOne(
      { _id: job._id, status: 'processing', workerId },
      {
        $set: {
          status: 'generated',
          text: commentary,
          generatedAt: now,
          nextAttemptAt: null,
          workerId: null,
          leaseUntil: null,
          lastErrorCode: null,
        },
      },
    )
    return result.modifiedCount === 1
  },
  async fail(job, workerId, errorCode, retryAfterMs, retryable = true) {
    const final = !retryable || job.attempts >= env.aiCommentaryMaxAttempts
    const now = new Date()
    const retryDelay = getCommentaryRetryDelayMs(
      job.attempts,
      retryAfterMs,
    )
    const result = await BallCommentary.updateOne(
      { _id: job._id, status: 'processing', workerId },
      {
        $set: {
          status: final ? 'failed' : 'pending',
          text: null,
          nextAttemptAt: final ? null : new Date(now.getTime() + retryDelay),
          workerId: null,
          leaseUntil: null,
          lastErrorCode: errorCode,
        },
      },
    )
    return result.modifiedCount === 1 ? { final, updatedAt: now } : null
  },
  async markExpiredExhausted() {
    await BallCommentary.updateMany(
      {
        status: 'processing',
        attempts: { $gte: env.aiCommentaryMaxAttempts },
        leaseUntil: { $lte: new Date() },
      },
      {
        $set: {
          status: 'failed',
          text: null,
          nextAttemptAt: null,
          workerId: null,
          leaseUntil: null,
          lastErrorCode: 'worker-interrupted',
        },
      },
    )
  },
  async backfill(shouldStop) {
    const cursor = Ball.aggregate<{
      matchId: string
      seq: number
      wicket: boolean
      batsmanRuns: number
      totalRuns: number
      extraTypes: BallRecord['extraTypes']
      legalDelivery: boolean
      ball: number
    }>([
      {
        $lookup: {
          from: BallCommentary.collection.name,
          let: { matchId: '$matchId', seq: '$seq' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ['$matchId', '$$matchId'] },
                    { $eq: ['$seq', '$$seq'] },
                  ],
                },
              },
            },
            { $limit: 1 },
          ],
          as: 'commentary',
        },
      },
      {
        $match: {
          $or: [
            { commentary: { $size: 0 } },
            { 'commentary.fallbackText': { $exists: false } },
            { 'commentary.fallbackText': null },
          ],
        },
      },
      {
        $project: {
          _id: 0,
          matchId: 1,
          seq: 1,
          wicket: 1,
          batsmanRuns: 1,
          totalRuns: 1,
          extraTypes: 1,
          legalDelivery: 1,
          ball: 1,
        },
      },
    ]).cursor({ batchSize: BACKFILL_BATCH_SIZE })

    let batch: Array<{
      updateOne: {
        filter: { matchId: string; seq: number }
        update: {
          $set: { fallbackText: string }
          $setOnInsert: Partial<BallCommentaryRecord>
        }
        upsert: true
      }
    }> = []
    try {
      for await (const ball of cursor) {
        if (shouldStop()) break
        batch.push({
          updateOne: {
            filter: { matchId: ball.matchId, seq: ball.seq },
            update: {
              $set: {
                fallbackText: selectLiveCommentary(ball),
              },
              $setOnInsert: {
                matchId: ball.matchId,
                seq: ball.seq,
                priority: getCommentaryPriority(ball),
                status: 'pending',
                text: null,
                attempts: 0,
                nextAttemptAt: new Date(),
                workerId: null,
                leaseUntil: null,
                generatedAt: null,
                lastErrorCode: null,
              },
            },
            upsert: true,
          },
        })
        if (batch.length >= BACKFILL_BATCH_SIZE) {
          await BallCommentary.bulkWrite(batch, { ordered: false })
          batch = []
        }
      }
      if (batch.length > 0) {
        await BallCommentary.bulkWrite(batch, { ordered: false })
      }
    } finally {
      await cursor.close()
    }
  },
}

export class BallCommentaryWorker {
  private readonly workerId = randomUUID()
  private readonly activeJobs = new Set<Promise<void>>()
  private interval: NodeJS.Timeout | undefined
  private backfillPromise: Promise<void> = Promise.resolve()
  private backfillRetryTimer: NodeJS.Timeout | undefined
  private pumping = false
  private stopped = true
  private lastExhaustedSweepAt = 0
  private pausedForProviderQueue = false
  private readonly concurrency: number

  constructor(
    private readonly publish: (commentary: CommentaryView) => void,
    private readonly store: CommentaryWorkerStore = defaultStore,
    concurrency = 1,
    private readonly canClaimCommentary: () => boolean = () =>
      groqRequestScheduler.canAcceptCommentary,
  ) {
    this.concurrency = Math.min(4, Math.max(1, concurrency))
  }

  start(): void {
    if (!this.stopped) return
    this.stopped = false
    this.interval = setInterval(() => void this.pump(), POLL_INTERVAL_MS)
    this.interval.unref()
    this.runBackfill()
    void this.pump()
  }

  async stop(): Promise<void> {
    if (this.stopped) return
    this.stopped = true
    if (this.interval) clearInterval(this.interval)
    this.interval = undefined
    if (this.backfillRetryTimer) clearTimeout(this.backfillRetryTimer)
    this.backfillRetryTimer = undefined
    await this.backfillPromise
    await Promise.all(this.activeJobs)
  }

  private async pump(): Promise<void> {
    if (this.pumping || this.stopped) return
    this.pumping = true
    try {
      if (Date.now() - this.lastExhaustedSweepAt >= 10_000) {
        await this.store.markExpiredExhausted()
        this.lastExhaustedSweepAt = Date.now()
      }
      while (!this.stopped && this.activeJobs.size < this.concurrency) {
        if (!this.checkCommentaryQueue()) break
        const jobs = await this.store.claimBatch(
          this.workerId,
          env.aiCommentaryBatchSize,
        )
        if (jobs.length === 0) break
        const task = this.process(jobs).finally(() => {
          this.activeJobs.delete(task)
          void this.pump()
        })
        this.activeJobs.add(task)
      }
    } catch (error) {
      logServerError('Commentary worker poll failed', error)
    } finally {
      this.pumping = false
    }
  }

  private async process(jobs: BallCommentaryRecord[]): Promise<void> {
    const orderedJobs = [...new Map(jobs.map((job) => [job.seq, job])).values()]
      .sort((left, right) => left.seq - right.seq)
    if (orderedJobs.length === 0) return

    try {
      const results = await this.store.generateBatch(
        orderedJobs[0]!.matchId,
        orderedJobs.map((job) => job.seq),
      )
      const resultBySeq = new Map(results.map((result) => [result.seq, result]))
      for (const job of orderedJobs) {
        const result = resultBySeq.get(job.seq)
        if (result && 'commentary' in result) {
          if (await this.store.complete(job, this.workerId, result.commentary)) {
            this.publishSafely({
              matchId: job.matchId,
              seq: job.seq,
              status: 'generated',
              source: 'ai',
              commentary: result.commentary,
              updatedAt: new Date(),
            })
          }
          continue
        }

        const errorCode = result?.errorCode ?? 'invalid-provider-response'
        const retryable = errorCode === 'invalid-provider-response'
        const failure = await this.store.fail(
          job,
          this.workerId,
          errorCode,
          undefined,
          retryable,
        )
        if (failure?.final) {
          this.publishSafely({
            matchId: job.matchId,
            seq: job.seq,
            status: 'failed',
            source: 'live',
            commentary: job.fallbackText ?? null,
            updatedAt: failure.updatedAt,
          })
        }
      }
    } catch (error) {
      if (error instanceof Error && /^(Mongoose|Mongo)/.test(error.name)) {
        logServerError('Commentary job operation failed', error)
      }
      const errorCode =
        error instanceof AIProviderError
          ? error.code
          : error instanceof SyntaxError
            ? 'invalid-provider-response'
            : 'generation-failed'
      const retryable = error instanceof AIProviderError ? error.retryable : true
      for (const job of orderedJobs) {
        try {
          const result = await this.store.fail(
            job,
            this.workerId,
            errorCode,
            error instanceof AIProviderError ? error.retryAfterMs : undefined,
            retryable,
          )
          if (result?.final) {
            this.publishSafely({
              matchId: job.matchId,
              seq: job.seq,
              status: 'failed',
              source: 'live',
              commentary: job.fallbackText ?? null,
              updatedAt: result.updatedAt,
            })
          }
        } catch (failureError) {
          logServerError('Commentary job failure could not be recorded', failureError)
        }
      }
    }
  }

  private checkCommentaryQueue(): boolean {
    const canClaim = this.canClaimCommentary()
    if (canClaim === this.pausedForProviderQueue) {
      this.pausedForProviderQueue = !canClaim
      console.info(
        canClaim
          ? 'Commentary worker resumed'
          : 'Commentary worker paused by AI queue pressure',
        groqRequestScheduler.diagnostics,
      )
    }
    return canClaim
  }

  private publishSafely(commentary: CommentaryView): void {
    try {
      this.publish(commentary)
    } catch (error) {
      logServerError('Commentary notification failed', error)
    }
  }

  private runBackfill(): void {
    this.backfillPromise = this.store.backfill(() => this.stopped).catch(
      (error: unknown) => {
        logServerError('Commentary job backfill failed', error)
        if (!this.stopped) {
          this.backfillRetryTimer = setTimeout(
            () => this.runBackfill(),
            5_000,
          )
          this.backfillRetryTimer.unref()
        }
      },
    )
  }
}

export function startBallCommentaryWorker(
  publish: (commentary: CommentaryView) => void,
): { stop: () => Promise<void> } {
  if (env.nodeEnv === 'test') return { stop: async () => undefined }
  const worker = new BallCommentaryWorker(publish)
  worker.start()
  return { stop: () => worker.stop() }
}
