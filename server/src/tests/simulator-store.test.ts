import mongoose from 'mongoose'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Ball } from '../models/ball.model.js'
import { Match, type MatchRecord } from '../models/match.model.js'
import {
  initializeDemoMatch,
  persistNextDelivery,
} from '../services/simulator-store.js'

vi.mock('mongoose', () => ({
  default: { startSession: vi.fn() },
}))

vi.mock('../models/ball.model.js', () => ({
  Ball: { create: vi.fn(), findOne: vi.fn() },
}))

vi.mock('../models/match.model.js', () => ({
  Match: {
    findById: vi.fn(),
    updateOne: vi.fn(),
  },
}))

function makeMatch(overrides: Partial<MatchRecord> = {}) {
  const match: MatchRecord & { save: ReturnType<typeof vi.fn> } = {
    _id: 'demo',
    title: 'Krikbuzz Live Demo',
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

  it('allocates increasing sequences and persists each delivery in the transaction', async () => {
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

    const first = await persistNextDelivery('owner-1', () => 0.99)
    const second = await persistNextDelivery('owner-1', () => 0.99)

    expect(first?.seq).toBe(41)
    expect(second?.seq).toBe(42)
    expect(Ball.create).toHaveBeenCalledTimes(2)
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
    expect(match.save).not.toHaveBeenCalled()
  })
})
