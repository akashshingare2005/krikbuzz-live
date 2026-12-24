import express from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../app.js'
import { HttpError } from '../middleware/error-handler.js'
import { Match } from '../models/match.model.js'
import { getCommentaryAfter } from '../services/commentary.service.js'
import { answerMatchQuestion } from '../services/match-ai.service.js'

vi.mock('../middleware/authenticate.js', () => ({
  authenticate: (
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    if (req.get('authorization') !== 'Bearer fan-token') {
      res.status(401).json({ error: 'Authentication required' })
      return
    }
    req.authUser = {
      id: '507f1f77bcf86cd799439011',
      name: 'Akash',
      email: 'akash@example.com',
      role: 'fan',
    }
    next()
  },
}))

vi.mock('../models/match.model.js', () => ({
  Match: { exists: vi.fn() },
}))

vi.mock('../services/commentary.service.js', () => ({
  getCommentaryAfter: vi.fn(),
}))

vi.mock('../services/match-ai.service.js', () => ({
  answerMatchQuestion: vi.fn(),
}))

describe('AI APIs', () => {
  beforeEach(() => vi.clearAllMocks())

  it('requires authentication for Ask the Match', async () => {
    const response = await request(app)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the score?' })

    expect(response.status).toBe(401)
    expect(answerMatchQuestion).not.toHaveBeenCalled()
  })

  it('validates questions and returns a grounded answer', async () => {
    vi.mocked(answerMatchQuestion).mockResolvedValue(
      'Stored match data: Current score: 18 runs.',
    )

    const response = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', 'Bearer fan-token')
      .send({ question: '  What is the current score?  ' })

    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      answer: 'Stored match data: Current score: 18 runs.',
    })
    expect(answerMatchQuestion).toHaveBeenCalledWith(
      'demo',
      'What is the current score?',
    )
  })

  it('returns provider unavailability rather than a fabricated answer', async () => {
    vi.mocked(answerMatchQuestion).mockRejectedValue(
      new HttpError(503, 'AI provider is unavailable'),
    )

    const response = await request(app)
      .post('/api/matches/demo/ask')
      .set('Authorization', 'Bearer fan-token')
      .send({ question: 'What is the score?' })

    expect(response.status).toBe(503)
    expect(response.body).toEqual({ error: 'AI provider is unavailable' })
  })

  it('serves persisted commentary statuses after the requested sequence', async () => {
    vi.mocked(Match.exists).mockResolvedValue({ _id: 'demo' } as never)
    vi.mocked(getCommentaryAfter).mockResolvedValue([
      {
        matchId: 'demo',
        seq: 5,
        status: 'generated',
        source: 'ai',
        commentary: 'A crisp boundary races to the rope!',
        updatedAt: new Date('2026-12-23T00:00:00.000Z'),
      },
    ])

    const response = await request(app)
      .get('/api/matches/demo/commentary?since=4&limit=10')

    expect(response.status).toBe(200)
    expect(response.body.commentary[0]).toMatchObject({
      seq: 5,
      status: 'generated',
      source: 'ai',
      commentary: 'A crisp boundary races to the rope!',
    })
    expect(getCommentaryAfter).toHaveBeenCalledWith('demo', 4, 10)
  })
})
