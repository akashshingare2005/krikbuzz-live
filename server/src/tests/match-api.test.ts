import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../app.js'
import {
  getBallsAfter,
  matchExists,
} from '../services/simulator-store.js'
import { listScoreboards } from '../services/scoreboard.service.js'

vi.mock('../models/match.model.js', () => ({
  Match: {
    exists: vi.fn(),
    find: vi.fn(),
    findById: vi.fn(),
  },
}))

vi.mock('../services/scoreboard.service.js', () => ({
  getScoreboard: vi.fn(),
  listScoreboards: vi.fn(),
}))

vi.mock('../services/simulator-store.js', () => ({
  getBallsAfter: vi.fn(),
  getLatestSequence: vi.fn(),
  matchExists: vi.fn(),
}))

const sampleBall = {
  matchId: 'demo',
  seq: 6,
  innings: 1,
  over: 0,
  ball: 6,
  batsmanRuns: 1,
  extras: 0,
  extraTypes: [],
  totalRuns: 1,
  wicket: false,
  wicketType: null,
  legalDelivery: true,
  timestamp: '2026-12-22T00:00:00.000Z',
}

describe('match scoreboard REST APIs', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns scoreboard data from the match service', async () => {
    vi.mocked(listScoreboards).mockResolvedValue([
      { matchId: 'demo', lastSeq: 6 } as never,
    ])

    const response = await request(app).get('/api/matches')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ matches: [{ matchId: 'demo', lastSeq: 6 }] })
  })

  it('returns balls after the sequence cursor in the requested page size', async () => {
    vi.mocked(matchExists).mockResolvedValue(true)
    vi.mocked(getBallsAfter).mockResolvedValue([sampleBall] as never)

    const response = await request(app).get(
      '/api/matches/demo/balls?since=5&limit=2',
    )

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ balls: [sampleBall] })
    expect(getBallsAfter).toHaveBeenCalledWith(
      'demo',
      5,
      Number.MAX_SAFE_INTEGER,
      2,
    )
  })

  it('uses the safe default cursor and page size', async () => {
    vi.mocked(matchExists).mockResolvedValue(true)
    vi.mocked(getBallsAfter).mockResolvedValue([])

    const response = await request(app).get('/api/matches/demo/balls')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ balls: [] })
    expect(getBallsAfter).toHaveBeenCalledWith(
      'demo',
      0,
      Number.MAX_SAFE_INTEGER,
      100,
    )
  })

  it('returns 404 for an unknown match', async () => {
    vi.mocked(matchExists).mockResolvedValue(false)

    const response = await request(app).get('/api/matches/unknown/balls')

    expect(response.status).toBe(404)
    expect(response.body).toEqual({ error: 'Match not found' })
    expect(getBallsAfter).not.toHaveBeenCalled()
  })

  it('rejects invalid cursors and unsafe page sizes', async () => {
    const invalidCursor = await request(app).get(
      '/api/matches/demo/balls?since=-1',
    )
    const unsafeLimit = await request(app).get(
      '/api/matches/demo/balls?limit=501',
    )

    expect(invalidCursor.status).toBe(400)
    expect(unsafeLimit.status).toBe(400)
    expect(matchExists).not.toHaveBeenCalled()
  })
})
