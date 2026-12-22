import express from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../app.js'
import { Match } from '../models/match.model.js'
import { HttpError } from '../middleware/error-handler.js'
import {
  createPrediction,
  getLeaderboard,
  getPredictionState,
  listMyPredictions,
} from '../services/prediction.service.js'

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

vi.mock('../services/prediction.service.js', () => ({
  createPrediction: vi.fn(),
  getLeaderboard: vi.fn(),
  getPredictionState: vi.fn(),
  listMyPredictions: vi.fn(),
}))

describe('prediction APIs', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('requires authentication before accepting predictions', async () => {
    const response = await request(app)
      .post('/api/matches/demo/predictions')
      .send({ innings: 1, over: 0, bucket: '0-5' })

    expect(response.status).toBe(401)
    expect(createPrediction).not.toHaveBeenCalled()
  })

  it('validates prediction bucket and input shape', async () => {
    const response = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', 'Bearer fan-token')
      .send({ innings: 1, over: 0, bucket: '5-10' })

    expect(response.status).toBe(400)
    expect(createPrediction).not.toHaveBeenCalled()
  })

  it('creates an authenticated fan prediction', async () => {
    vi.mocked(createPrediction).mockResolvedValue({
      id: 'prediction-1',
      innings: 1,
      over: 0,
      bucket: '0-5',
      points: 0,
      status: 'pending',
      actualRuns: null,
      createdAt: new Date('2026-12-23T00:00:00.000Z'),
    })

    const response = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', 'Bearer fan-token')
      .send({ innings: 1, over: 0, bucket: '0-5' })

    expect(response.status).toBe(201)
    expect(response.body.prediction).toMatchObject({
      innings: 1,
      over: 0,
      bucket: '0-5',
      status: 'pending',
    })
    expect(createPrediction).toHaveBeenCalledWith({
      matchId: 'demo',
      userId: '507f1f77bcf86cd799439011',
      innings: 1,
      over: 0,
      bucket: '0-5',
    })
  })

  it('returns conflict for duplicate or locked submissions', async () => {
    vi.mocked(createPrediction).mockRejectedValue(
      new HttpError(409, 'You have already predicted this over'),
    )

    const response = await request(app)
      .post('/api/matches/demo/predictions')
      .set('Authorization', 'Bearer fan-token')
      .send({ innings: 1, over: 0, bucket: '0-5' })

    expect(response.status).toBe(409)
  })

  it('returns the authenticated user prediction and server-calculated lock state', async () => {
    vi.mocked(Match.exists).mockResolvedValue({ _id: 'demo' } as never)
    vi.mocked(getPredictionState).mockResolvedValue({
      prediction: null,
      locked: true,
      lockReason: 'This over has already begun',
    })

    const response = await request(app)
      .get('/api/matches/demo/predictions/me?innings=1&over=0')
      .set('Authorization', 'Bearer fan-token')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      prediction: null,
      locked: true,
      lockReason: 'This over has already begun',
    })
  })

  it('returns a public match leaderboard and 404 for an unknown match', async () => {
    vi.mocked(Match.exists)
      .mockResolvedValueOnce({ _id: 'demo' } as never)
      .mockResolvedValueOnce(null)
    vi.mocked(getLeaderboard).mockResolvedValue([
      {
        rank: 1,
        userId: 'user-1',
        name: 'Akash',
        points: 13,
        predictions: 2,
        scored: 2,
        correct: 1,
      },
    ])

    const success = await request(app).get('/api/matches/demo/leaderboard')
    const missing = await request(app).get('/api/matches/nope/leaderboard')

    expect(success.status).toBe(200)
    expect(success.body.leaderboard[0]).toMatchObject({ rank: 1, points: 13 })
    expect(missing.status).toBe(404)
  })

  it('serves a user prediction history for scoring feedback', async () => {
    vi.mocked(Match.exists).mockResolvedValue({ _id: 'demo' } as never)
    vi.mocked(listMyPredictions).mockResolvedValue([])

    const response = await request(app)
      .get('/api/matches/demo/predictions/mine')
      .set('Authorization', 'Bearer fan-token')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ predictions: [] })
  })
})
