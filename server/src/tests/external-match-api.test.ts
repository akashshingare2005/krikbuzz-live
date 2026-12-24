import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../app.js'

const mocks = vi.hoisted(() => ({
  listExternalMatches: vi.fn(),
  getExternalMatchDetails: vi.fn(),
  getExternalMatchCommentary: vi.fn(),
  getExternalMatchOvers: vi.fn(),
  answerExternalMatchQuestion: vi.fn(),
  persistNextDelivery: vi.fn(),
}))

vi.mock('../services/apish-cricbuzz.service.js', () => ({
  ApiShProviderError: class ApiShProviderError extends Error {
    constructor(
      public readonly status: number,
      public readonly code: string,
      public readonly endpoint: string,
    ) {
      super('External match data is temporarily unavailable')
    }
  },
  listExternalMatches: mocks.listExternalMatches,
  getExternalMatchDetails: mocks.getExternalMatchDetails,
  getExternalMatchCommentary: mocks.getExternalMatchCommentary,
  getExternalMatchOvers: mocks.getExternalMatchOvers,
}))

vi.mock('../services/external-match-ask.service.js', () => ({
  answerExternalMatchQuestion: mocks.answerExternalMatchQuestion,
}))

vi.mock('../services/simulator-store.js', () => ({
  initializeDemoMatch: vi.fn(),
  claimSimulatorLease: vi.fn(),
  renewSimulatorLease: vi.fn(),
  releaseSimulatorLease: vi.fn(),
  persistNextDelivery: mocks.persistNextDelivery,
  getLatestSequence: vi.fn(),
  getBallsAfter: vi.fn(),
  matchExists: vi.fn(),
}))

describe('read-only API.SH match API', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listExternalMatches.mockResolvedValue({
      status: 'live',
      type: 'international',
      count: 1,
      series: [],
      matches: [{ match_id: 151657 }],
      freshness: {
        source: 'api.sh-cricbuzz',
        fetchedAt: '2026-12-23T22:00:45.926Z',
        cached: false,
        stale: false,
      },
    })
    mocks.getExternalMatchDetails.mockResolvedValue({ match: { match_id: 151657 } })
    mocks.getExternalMatchCommentary.mockResolvedValue({
      value: { innings: 1, items: [], next_cursor: null },
      freshness: {
        source: 'api.sh-cricbuzz',
        fetchedAt: '2026-12-23T22:00:45.926Z',
        cached: false,
        stale: false,
      },
    })
    mocks.getExternalMatchOvers.mockResolvedValue({
      value: { innings: 1, items: [], next_cursor: null },
      freshness: {
        source: 'api.sh-cricbuzz',
        fetchedAt: '2026-12-23T22:00:45.926Z',
        cached: false,
        stale: false,
      },
    })
  })

  it('passes documented list status and category filters through', async () => {
    const response = await request(app)
      .get('/api/external/matches?status=recent&type=women')

    expect(response.status).toBe(200)
    expect(response.body.matches).toEqual([{ match_id: 151657 }])
    expect(mocks.listExternalMatches).toHaveBeenCalledWith('recent', 'women')
  })

  it('rejects unsupported filters before calling the provider', async () => {
    const response = await request(app)
      .get('/api/external/matches?status=tomorrow&type=all')

    expect(response.status).toBe(400)
    expect(mocks.listExternalMatches).not.toHaveBeenCalled()
  })

  it('routes external details and commentary without touching demo persistence', async () => {
    const details = await request(app).get('/api/external/matches/151657')
    const commentary = await request(app)
      .get('/api/external/matches/151657/commentary?innings=1&cursor=older-page')
    const overs = await request(app)
      .get('/api/external/matches/151657/overs?innings=1&cursor=older-page')

    expect(details.status).toBe(200)
    expect(mocks.getExternalMatchDetails).toHaveBeenCalledWith(151657)
    expect(commentary.status).toBe(200)
    expect(mocks.getExternalMatchCommentary).toHaveBeenCalledWith(
      151657,
      1,
      'older-page',
    )
    expect(overs.status).toBe(200)
    expect(mocks.getExternalMatchOvers).toHaveBeenCalledWith(
      151657,
      1,
      'older-page',
    )
    expect(mocks.persistNextDelivery).not.toHaveBeenCalled()
  })

  it('requires authentication for external Ask the Match', async () => {
    const response = await request(app)
      .post('/api/external/matches/151657/ask')
      .send({ question: 'What is the current score?' })

    expect(response.status).toBe(401)
    expect(mocks.answerExternalMatchQuestion).not.toHaveBeenCalled()
  })
})
