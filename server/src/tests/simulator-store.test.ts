import mongoose from 'mongoose'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Ball } from '../models/ball.model.js'
import { BallCommentary } from '../models/ball-commentary.model.js'
import { Match, type MatchRecord } from '../models/match.model.js'
import {
  initializeDemoMatch,
  persistNextDelivery,
  startNextDemoMatchCycle,
} from '../services/simulator-store.js'
import { selectLiveCommentary } from '../services/live-commentary-templates.js'
import {
  scoreCompletedOver,
  voidUnfinishedInningsPredictions,
} from '../services/prediction.service.js'

vi.mock('mongoose', () => ({
  default: { startSession: vi.fn() },
}))

vi.mock('../models/ball.model.js', () => ({
  Ball: { create: vi.fn(), findOne: vi.fn() },
}))

vi.mock('../models/ball-commentary.model.js', () => ({
  BallCommentary: { updateOne: vi.fn() },
  getCommentaryPriority: (ball: {
    wicket: boolean
    batsmanRuns: number
    legalDelivery: boolean
    ball: number
  }) => (ball.wicket
    ? 'wicket'
    : ball.batsmanRuns === 4 || ball.batsmanRuns === 6
      ? 'boundary'
      : ball.legalDelivery && ball.ball === 6
        ? 'over-completion'
        : 'normal'),
}))

vi.mock('../models/match.model.js', () => ({
  Match: {
    findById: vi.fn(),
    updateOne: vi.fn(),
  },
}))

vi.mock('../services/prediction.service.js', () => ({
  scoreCompletedOver: vi.fn(async () => null),
  voidUnfinishedInningsPredictions: vi.fn(async () => 0),
}))

function makeMatch(overrides: Partial<MatchRecord> = {}) {
  const match: MatchRecord & { save: ReturnType<typeof vi.fn> } = {
    _id: 'demo',
    title: 'Krikbuzz Live Demo',
    format: 'T20',
    inningsPerMatch: 2,
    teams: [
      { name: 'New Zealand', shortName: 'NZ' },
      { name: 'Sri Lanka', shortName: 'SL' },
    ],
    innings: [
      { number: 1, battingTeamIndex: 0, runs: 0, wickets: 0, legalBalls: 0 },
    ],
    currentInnings: 1,
    status: 'live',
    oversPerInnings: 20,
    nextSeq: 0,
    predictionLockVersion: 0,
    simulatorLeaseOwner: 'owner-1',
    simulatorLeaseExpiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    updatedAt: new Date(),
    save: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  }
  return match
}

function mockFindById(match: ReturnType<typeof makeMatch>) {
  vi.mocked(Match.findById).mockReturnValue({
    session: vi.fn().mockResolvedValue(match),
    then: (resolve: (value: typeof match) => unknown) =>
      Promise.resolve(match).then(resolve),
  } as never)
}

describe('persistent simulator store', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('initializes the fixed demo match and recovers its sequence from stored balls', async () => {
    const match = makeMatch({ nextSeq: 4 })
    mockFindById(match)
    const latestQuery = {
      sort: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue({ seq: 9 }),
    }
    vi.mocked(Ball.findOne).mockReturnValue(latestQuery as never)

    await initializeDemoMatch()

    expect(Match.updateOne).toHaveBeenNthCalledWith(
      1,
      { _id: 'demo' },
      expect.objectContaining({
        $setOnInsert: expect.objectContaining({
          _id: 'demo',
          status: 'live',
          format: 'T20',
          inningsPerMatch: 2,
          oversPerInnings: 20,
          nextSeq: 0,
        }),
      }),
      { upsert: true },
    )
    expect(Match.updateOne).toHaveBeenNthCalledWith(
      2,
      { _id: 'demo', nextSeq: { $lt: 9 } },
      { $set: { nextSeq: 9 } },
    )
  })

  it('migrates legacy unbounded innings configuration and completes matches beyond the configured limit', async () => {
    const match = makeMatch({
      currentInnings: 19,
      innings: [
        { number: 1, battingTeamIndex: 0, runs: 10, wickets: 10, legalBalls: 20 },
        { number: 19, battingTeamIndex: 0, runs: 3, wickets: 0, legalBalls: 2 },
      ],
      simulatorLeaseOwner: 'old-owner',
      simulatorLeaseExpiresAt: new Date(Date.now() + 60_000),
    })
    Reflect.deleteProperty(match, 'format')
    Reflect.deleteProperty(match, 'inningsPerMatch')
    mockFindById(match)
    const latestQuery = {
      sort: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue(null),
    }
    vi.mocked(Ball.findOne).mockReturnValue(latestQuery as never)

    await initializeDemoMatch()

    expect(Match.updateOne).toHaveBeenNthCalledWith(
      2,
      { _id: 'demo' },
      {
        $set: {
          format: 'T20',
          inningsPerMatch: 2,
          status: 'completed',
          simulatorLeaseOwner: null,
          simulatorLeaseExpiresAt: null,
        },
      },
    )
  })

  it('derives missing legacy innings and overs limits from its persisted Test format', async () => {
    const match = makeMatch({ format: 'Test' })
    Reflect.deleteProperty(match, 'inningsPerMatch')
    Reflect.deleteProperty(match, 'oversPerInnings')
    mockFindById(match)
    const latestQuery = {
      sort: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue(null),
    }
    vi.mocked(Ball.findOne).mockReturnValue(latestQuery as never)

    await initializeDemoMatch()

    expect(Match.updateOne).toHaveBeenNthCalledWith(
      2,
      { _id: 'demo' },
      { $set: { inningsPerMatch: 4, oversPerInnings: 90 } },
    )
  })

  it('allocates increasing sequences and creates one commentary job per persisted ball', async () => {
    const match = makeMatch({
      nextSeq: 40,
      simulatorLeaseOwner: 'owner-1',
      simulatorLeaseExpiresAt: new Date(Date.now() + 60_000),
    })
    mockFindById(match)
    const session = {
      withTransaction: vi.fn(async (callback: () => Promise<void>) => callback()),
      endSession: vi.fn().mockResolvedValue(undefined),
    }
    vi.mocked(mongoose.startSession).mockResolvedValue(session as never)
    vi.mocked(Ball.create).mockResolvedValue([] as never)

    const first = await persistNextDelivery('owner-1', () => 0.99, () => 0)
    const second = await persistNextDelivery('owner-1', () => 0.99, () => 0)

    expect(first?.ball.seq).toBe(41)
    expect(second?.ball.seq).toBe(42)
    expect(Ball.create).toHaveBeenCalledTimes(2)
    expect(BallCommentary.updateOne).toHaveBeenCalledTimes(2)
    expect(BallCommentary.updateOne).toHaveBeenNthCalledWith(
      1,
      { matchId: 'demo', seq: 41 },
      {
        $setOnInsert: expect.objectContaining({
          matchId: 'demo',
          seq: 41,
          priority: 'normal',
          status: 'pending',
          fallbackText: selectLiveCommentary(first!.ball, () => 0),
          attempts: 0,
        }),
      },
      { upsert: true, session },
    )
    expect(first?.commentary).toMatchObject({
      seq: 41,
      source: 'live',
      status: 'pending',
      commentary: selectLiveCommentary(first!.ball, () => 0),
    })
    expect(BallCommentary.updateOne).toHaveBeenNthCalledWith(
      2,
      { matchId: 'demo', seq: 42 },
      expect.any(Object),
      { upsert: true, session },
    )
    expect(match.save).toHaveBeenCalledTimes(2)
    expect(match.nextSeq).toBe(42)
    expect(session.endSession).toHaveBeenCalledTimes(2)
  })

  it('does not persist or broadcast a delivery without the active simulator lease', async () => {
    const match = makeMatch({ simulatorLeaseOwner: 'other-owner' })
    mockFindById(match)
    const session = {
      withTransaction: vi.fn(async (callback: () => Promise<void>) => callback()),
      endSession: vi.fn().mockResolvedValue(undefined),
    }
    vi.mocked(mongoose.startSession).mockResolvedValue(session as never)

    const result = await persistNextDelivery('owner-1')

    expect(result).toBeNull()
    expect(Ball.create).not.toHaveBeenCalled()
    expect(BallCommentary.updateOne).not.toHaveBeenCalled()
    expect(match.save).not.toHaveBeenCalled()
  })

  it('voids uncompleted-innings predictions and initializes the next innings', async () => {
    const match = makeMatch({
      innings: [
        { number: 1, battingTeamIndex: 0, runs: 40, wickets: 9, legalBalls: 35 },
      ],
      currentInnings: 1,
      oversPerInnings: 20,
    })
    mockFindById(match)
    const session = {
      withTransaction: vi.fn(async (callback: () => Promise<void>) => callback()),
      endSession: vi.fn().mockResolvedValue(undefined),
    }
    vi.mocked(mongoose.startSession).mockResolvedValue(session as never)
    vi.mocked(Ball.create).mockResolvedValue([] as never)
    vi.mocked(scoreCompletedOver).mockResolvedValue(null)
    vi.mocked(voidUnfinishedInningsPredictions).mockResolvedValue(2)
    const randomValues = [0, 0]
    const random = () => randomValues.shift() ?? 0

    const result = await persistNextDelivery('owner-1', random)

    expect(result?.ball.wicket).toBe(true)
    expect(result?.ball.legalDelivery).toBe(true)
    expect(voidUnfinishedInningsPredictions).toHaveBeenCalledWith(
      'demo',
      1,
      session,
    )
    expect(match.currentInnings).toBe(2)
    expect(match.innings[1]).toMatchObject({
      number: 2,
      battingTeamIndex: 1,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
    })
    expect(match.status).toBe('live')
  })

  it('completes a two-innings match without creating a third innings or persisting another ball', async () => {
    const match = makeMatch({
      currentInnings: 2,
      innings: [
        { number: 1, battingTeamIndex: 0, runs: 40, wickets: 10, legalBalls: 35 },
        { number: 2, battingTeamIndex: 1, runs: 12, wickets: 9, legalBalls: 35 },
      ],
      nextSeq: 90,
      simulatorLeaseOwner: 'owner-1',
      simulatorLeaseExpiresAt: new Date(Date.now() + 60_000),
    })
    mockFindById(match)
    const session = {
      withTransaction: vi.fn(async (callback: () => Promise<void>) => callback()),
      endSession: vi.fn().mockResolvedValue(undefined),
    }
    vi.mocked(mongoose.startSession).mockResolvedValue(session as never)
    vi.mocked(Ball.create).mockResolvedValue([] as never)
    const randomValues = [0, 0]
    const random = () => randomValues.shift() ?? 0

    const finalDelivery = await persistNextDelivery('owner-1', random)
    const nextDelivery = await persistNextDelivery('owner-1', random)

    expect(finalDelivery?.ball.innings).toBe(2)
    expect(finalDelivery?.ball.wicket).toBe(true)
    expect(finalDelivery?.matchCompleted).toBe(true)
    expect(match.status).toBe('completed')
    expect(match.currentInnings).toBe(2)
    expect(match.innings).toHaveLength(2)
    expect(match.simulatorLeaseOwner).toBeNull()
    expect(nextDelivery).toBeNull()
    expect(Ball.create).toHaveBeenCalledOnce()
    expect(match.nextSeq).toBe(91)
  })

  it('starts a fresh bounded cycle with unique innings numbers and preserves the ball sequence', async () => {
    const match = makeMatch({
      status: 'completed',
      currentInnings: 2,
      innings: [
        { number: 1, battingTeamIndex: 0, runs: 40, wickets: 10, legalBalls: 35 },
        { number: 2, battingTeamIndex: 1, runs: 12, wickets: 10, legalBalls: 35 },
      ],
      nextSeq: 91,
      simulatorLeaseOwner: null,
      simulatorLeaseExpiresAt: null,
    })
    mockFindById(match)
    const session = {
      withTransaction: vi.fn(async (callback: () => Promise<void>) => callback()),
      endSession: vi.fn().mockResolvedValue(undefined),
    }
    const deliverySession = {
      withTransaction: vi.fn(async (callback: () => Promise<void>) => callback()),
      endSession: vi.fn().mockResolvedValue(undefined),
    }
    vi.mocked(mongoose.startSession)
      .mockResolvedValueOnce(session as never)
      .mockResolvedValueOnce(deliverySession as never)
    vi.mocked(Ball.create).mockResolvedValue([] as never)

    const started = await startNextDemoMatchCycle('owner-2', 15_000)
    expect(started).toBe(true)
    expect(match.status).toBe('live')
    expect(match.currentInnings).toBe(3)
    expect(match.innings).toHaveLength(3)
    expect(match.innings[2]).toMatchObject({
      number: 3,
      battingTeamIndex: 0,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
    })
    const nextBall = await persistNextDelivery('owner-2', () => 0.99, () => 0)

    expect(nextBall?.ball).toMatchObject({ matchId: 'demo', seq: 92, innings: 3 })
    expect(match.nextSeq).toBe(92)
    expect(match.simulatorLeaseOwner).toBe('owner-2')
    expect(match.save).toHaveBeenCalledWith({ session })
    expect(session.endSession).toHaveBeenCalledOnce()
    expect(deliverySession.endSession).toHaveBeenCalledOnce()
  })

  it('honors four configured innings and completes only after the fourth innings', async () => {
    const match = makeMatch({
      format: 'Test',
      inningsPerMatch: 4,
      currentInnings: 1,
      innings: [
        { number: 1, battingTeamIndex: 0, runs: 0, wickets: 9, legalBalls: 0 },
      ],
      oversPerInnings: 90,
      simulatorLeaseOwner: 'owner-1',
      simulatorLeaseExpiresAt: new Date(Date.now() + 60_000),
    })
    mockFindById(match)
    const session = {
      withTransaction: vi.fn(async (callback: () => Promise<void>) => callback()),
      endSession: vi.fn().mockResolvedValue(undefined),
    }
    vi.mocked(mongoose.startSession).mockResolvedValue(session as never)
    vi.mocked(Ball.create).mockResolvedValue([] as never)

    for (let inningsNumber = 1; inningsNumber <= 4; inningsNumber += 1) {
      const current = match.innings.find((innings) => innings.number === match.currentInnings)!
      current.wickets = 9
      const result = await persistNextDelivery('owner-1', () => 0, () => 0)
      expect(result?.ball.innings).toBe(inningsNumber)
      expect(result?.matchCompleted).toBe(inningsNumber === 4)
      if (inningsNumber < 4) {
        expect(match.currentInnings).toBe(inningsNumber + 1)
        expect(match.status).toBe('live')
      }
    }

    expect(match.currentInnings).toBe(4)
    expect(match.status).toBe('completed')
    expect(match.innings).toHaveLength(4)
  })
})
