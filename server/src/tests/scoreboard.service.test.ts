import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Ball } from '../models/ball.model.js'
import type { MatchRecord } from '../models/match.model.js'
import { getScoreboard } from '../services/scoreboard.service.js'

vi.mock('../models/ball.model.js', () => ({
  Ball: {
    aggregate: vi.fn(),
    find: vi.fn(),
  },
}))

function makeMatch(): MatchRecord {
  return {
    _id: 'demo',
    title: 'Krikbuzz Live Demo',
    format: 'T20',
    inningsPerMatch: 2,
    teams: [
      { name: 'New Zealand', shortName: 'NZ' },
      { name: 'Sri Lanka', shortName: 'SL' },
    ],
    innings: [
      { number: 1, battingTeamIndex: 0, runs: 999, wickets: 9, legalBalls: 59 },
    ],
    currentInnings: 1,
    status: 'live',
    oversPerInnings: 20,
    nextSeq: 3,
    predictionLockVersion: 0,
    simulatorLeaseOwner: null,
    simulatorLeaseExpiresAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }
}

describe('scoreboard service', () => {
  beforeEach(() => vi.clearAllMocks())

  it('calculates innings and over totals from persisted ball aggregates', async () => {
    vi.mocked(Ball.aggregate).mockResolvedValue([
      {
        _id: { innings: 1, over: 0 },
        runs: 5,
        wickets: 1,
        legalBalls: 3,
      },
      {
        _id: { innings: 1, over: 1 },
        runs: 2,
        wickets: 0,
        legalBalls: 2,
      },
    ] as never)
    const query = {
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([
        {
          matchId: 'demo',
          seq: 3,
          innings: 1,
          over: 1,
          ball: 2,
          batsmanRuns: 0,
          extras: 1,
          extraTypes: ['bye'],
          totalRuns: 1,
          wicket: false,
          wicketType: null,
          legalDelivery: true,
          timestamp: new Date(),
        },
      ]),
    }
    vi.mocked(Ball.find).mockReturnValue(query as never)

    const scoreboard = await getScoreboard(makeMatch())

    expect(scoreboard.currentScore).toMatchObject({
      runs: 7,
      wickets: 1,
      legalBalls: 5,
      overs: '0.5',
      runRate: 8.4,
    })
    expect(scoreboard.overTotals).toEqual([
      { innings: 1, over: 0, runs: 5, wickets: 1, legalBalls: 3 },
      { innings: 1, over: 1, runs: 2, wickets: 0, legalBalls: 2 },
    ])
    expect(scoreboard.recentDeliveries).toHaveLength(1)
  })
})
