import mongoose, { Types } from 'mongoose'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Ball } from '../models/ball.model.js'
import { Match } from '../models/match.model.js'
import { Prediction } from '../models/prediction.model.js'
import {
  createPrediction,
  getLeaderboard,
  scoreCompletedOver,
  scorePrediction,
  voidUnfinishedInningsPredictions,
} from '../services/prediction.service.js'

vi.mock('mongoose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('mongoose')>()
  return {
    ...actual,
    default: {
      ...actual.default,
      startSession: vi.fn(),
    },
  }
})

vi.mock('../models/ball.model.js', () => ({
  Ball: { exists: vi.fn(), aggregate: vi.fn() },
}))

vi.mock('../models/match.model.js', () => ({
  Match: {
    findById: vi.fn(),
    updateOne: vi.fn(),
  },
}))

vi.mock('../models/prediction.model.js', () => ({
  Prediction: {
    aggregate: vi.fn(),
    bulkWrite: vi.fn(),
    create: vi.fn(),
    find: vi.fn(),
    findOne: vi.fn(),
    updateMany: vi.fn(),
  },
}))

const userId = '507f1f77bcf86cd799439011'

function makeMatch(overrides: Record<string, unknown> = {}) {
  return {
    _id: 'demo',
    status: 'live',
    currentInnings: 1,
    oversPerInnings: 20,
    nextSeq: 4,
    predictionLockVersion: 0,
    innings: [{ number: 1, legalBalls: 0, runs: 0, wickets: 0 }],
    ...overrides,
  }
}

function setupSession(callbackResult?: unknown) {
  const session = {
    withTransaction: vi.fn(async (callback: () => Promise<void>) => {
      await callback()
      return callbackResult
    }),
    endSession: vi.fn().mockResolvedValue(undefined),
  }
  vi.mocked(mongoose.startSession).mockResolvedValue(session as never)
  return session
}

function setupMatch(match: ReturnType<typeof makeMatch>) {
  vi.mocked(Match.findById).mockReturnValue({
    session: vi.fn().mockResolvedValue(match),
  } as never)
  vi.mocked(Match.updateOne).mockResolvedValue({ modifiedCount: 1 } as never)
}

describe('prediction service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    ['0-5', 3, 10],
    ['6-10', 3, 3],
    ['11+', 3, 0],
    ['0-5', 8, 3],
    ['6-10', 8, 10],
    ['11+', 8, 3],
    ['0-5', 12, 0],
    ['6-10', 12, 3],
    ['11+', 12, 10],
  ] as const)('scores bucket %s against %i actual runs as %i points', (bucket, runs, points) => {
    expect(scorePrediction(bucket, runs)).toBe(points)
  })

  it('creates a prediction before the requested over begins', async () => {
    const match = makeMatch()
    setupMatch(match)
    vi.mocked(Ball.exists).mockReturnValue({ session: vi.fn().mockResolvedValue(false) } as never)
    const created = {
      _id: new Types.ObjectId(),
      innings: 1,
      over: 0,
      bucket: '6-10',
      points: 0,
      status: 'pending',
      actualRuns: null,
      createdAt: new Date(),
    }
    vi.mocked(Prediction.create).mockResolvedValue([created] as never)
    const session = setupSession()

    const result = await createPrediction({
      matchId: 'demo',
      userId,
      innings: 1,
      over: 0,
      bucket: '6-10',
    })

    expect(result).toMatchObject({
      innings: 1,
      over: 0,
      bucket: '6-10',
      status: 'pending',
    })
    expect(Prediction.create).toHaveBeenCalledWith(
      [expect.objectContaining({ userId: new Types.ObjectId(userId), bucket: '6-10' })],
      { session },
    )
    expect(Match.updateOne).toHaveBeenCalledWith(
      {
        _id: 'demo',
        nextSeq: 4,
        currentInnings: 1,
        status: 'live',
      },
      { $inc: { predictionLockVersion: 1 } },
      { session },
    )
  })

  it('rejects a locked over when a ball has already started it', async () => {
    setupMatch(makeMatch())
    vi.mocked(Ball.exists).mockReturnValue({ session: vi.fn().mockResolvedValue(true) } as never)
    setupSession()

    await expect(
      createPrediction({
        matchId: 'demo',
        userId,
        innings: 1,
        over: 0,
        bucket: '0-5',
      }),
    ).rejects.toMatchObject({ statusCode: 409 })
    expect(Prediction.create).not.toHaveBeenCalled()
  })

  it('rejects old innings and overs after the authoritative match advances', async () => {
    setupMatch(makeMatch({
      currentInnings: 2,
      innings: [
        { number: 1, legalBalls: 120 },
        { number: 2, legalBalls: 7 },
      ],
    }))
    setupSession()

    await expect(
      createPrediction({
        matchId: 'demo',
        userId,
        innings: 1,
        over: 0,
        bucket: '0-5',
      }),
    ).rejects.toMatchObject({ statusCode: 409 })
  })

  it('converts a unique-index race into conflict and never reports duplicate success', async () => {
    const createdId = new Types.ObjectId()
    setupMatch(makeMatch())
    vi.mocked(Ball.exists).mockReturnValue({ session: vi.fn().mockResolvedValue(false) } as never)
    vi.mocked(Prediction.create)
      .mockResolvedValueOnce([{
        _id: createdId,
        innings: 1,
        over: 1,
        bucket: '0-5',
        points: 0,
        status: 'pending',
        actualRuns: null,
        createdAt: new Date(),
      }] as never)
      .mockRejectedValueOnce({ code: 11000 })
    setupSession()

    const input = {
      matchId: 'demo',
      userId,
      innings: 1,
      over: 1,
      bucket: '0-5' as const,
    }
    const results = await Promise.allSettled([
      createPrediction(input),
      createPrediction(input),
    ])

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1)
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { statusCode: 409 },
    })
  })

  it('scores completed overs from team totals including extras exactly once', async () => {
    const session = setupSession()
    const pending = [
      { _id: 'p1', bucket: '6-10', status: 'pending' },
      { _id: 'p2', bucket: '0-5', status: 'pending' },
    ]
    vi.mocked(Prediction.find).mockReturnValue({
      session: vi.fn().mockResolvedValue(pending),
    } as never)
    vi.mocked(Ball.aggregate).mockReturnValue({
      session: vi.fn().mockResolvedValue([{ actualRuns: 8 }]),
    } as never)
    vi.mocked(Prediction.bulkWrite).mockResolvedValue({ modifiedCount: 2 } as never)

    const result = await scoreCompletedOver('demo', 1, 0, session as never)

    expect(result).toEqual({ innings: 1, over: 0, actualRuns: 8, awarded: 2 })
    expect(Prediction.bulkWrite).toHaveBeenCalledWith(
      [
        {
          updateOne: {
            filter: { _id: 'p1', status: 'pending' },
            update: { $set: { status: 'scored', actualRuns: 8, points: 10 } },
          },
        },
        {
          updateOne: {
            filter: { _id: 'p2', status: 'pending' },
            update: { $set: { status: 'scored', actualRuns: 8, points: 3 } },
          },
        },
      ],
      { session },
    )
    expect(vi.mocked(Ball.aggregate).mock.calls[0]?.[0]).toContainEqual({
      $group: { _id: null, actualRuns: { $sum: '$totalRuns' } },
    })
  })

  it('does not re-award predictions after they are scored', async () => {
    const session = setupSession()
    vi.mocked(Prediction.find).mockReturnValue({
      session: vi.fn().mockResolvedValue([]),
    } as never)

    const result = await scoreCompletedOver('demo', 1, 0, session as never)

    expect(result).toBeNull()
    expect(Ball.aggregate).not.toHaveBeenCalled()
    expect(Prediction.bulkWrite).not.toHaveBeenCalled()
  })

  it('uses the database unique index for concurrent inserts even if they race the precheck', async () => {
    setupMatch(makeMatch())
    vi.mocked(Ball.exists).mockReturnValue({ session: vi.fn().mockResolvedValue(false) } as never)
    vi.mocked(Prediction.create).mockRejectedValue({ code: 11000 })
    setupSession()

    await expect(
      createPrediction({
        matchId: 'demo',
        userId,
        innings: 1,
        over: 2,
        bucket: '11+',
      }),
    ).rejects.toMatchObject({ statusCode: 409 })
  })

  it('voids pending predictions for an innings that ends before their overs complete', async () => {
    const session = setupSession()
    vi.mocked(Prediction.updateMany).mockResolvedValue({ modifiedCount: 4 } as never)

    const count = await voidUnfinishedInningsPredictions('demo', 2, session as never)

    expect(count).toBe(4)
    expect(Prediction.updateMany).toHaveBeenCalledWith(
      { matchId: 'demo', innings: 2, status: 'pending' },
      { $set: { status: 'void', points: 0 } },
      { session },
    )
  })

  it('ranks leaderboard entries by points and then deterministic user id', async () => {
    vi.mocked(Prediction.aggregate).mockResolvedValue([
      {
        _id: new Types.ObjectId('507f1f77bcf86cd799439012'),
        points: 20,
        predictions: 3,
        scored: 2,
        correct: 2,
        user: { name: 'Ari' },
      },
      {
        _id: new Types.ObjectId('507f1f77bcf86cd799439013'),
        points: 20,
        predictions: 4,
        scored: 3,
        correct: 1,
        user: { name: 'Bo' },
      },
    ] as never)

    const leaderboard = await getLeaderboard('demo')

    expect(leaderboard).toEqual([
      {
        rank: 1,
        userId: '507f1f77bcf86cd799439012',
        name: 'Ari',
        points: 20,
        predictions: 3,
        scored: 2,
        correct: 2,
      },
      {
        rank: 2,
        userId: '507f1f77bcf86cd799439013',
        name: 'Bo',
        points: 20,
        predictions: 4,
        scored: 3,
        correct: 1,
      },
    ])
    const pipeline = vi.mocked(Prediction.aggregate).mock.calls[0]?.[0]
    expect(pipeline).toContainEqual({ $sort: { points: -1, correct: -1, _id: 1 } })
  })
})
