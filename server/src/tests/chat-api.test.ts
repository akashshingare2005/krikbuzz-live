import express from 'express'
import request from 'supertest'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../app.js'
import { HttpError } from '../middleware/error-handler.js'
import { Match } from '../models/match.model.js'
import { publishApprovedChatMessage } from '../services/chat-events.js'
import {
  createChatMessage,
  getChatHistory,
} from '../services/chat.service.js'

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

vi.mock('../services/chat.service.js', () => ({
  createChatMessage: vi.fn(),
  getChatHistory: vi.fn(),
}))

vi.mock('../services/chat-events.js', () => ({
  publishApprovedChatMessage: vi.fn(),
}))

describe('chat APIs', () => {
  beforeEach(() => vi.clearAllMocks())

  it('requires authentication before accepting messages or exposing history', async () => {
    const post = await request(app)
      .post('/api/matches/demo/chat')
      .send({ text: 'Hello' })
    const get = await request(app).get('/api/matches/demo/chat')

    expect(post.status).toBe(401)
    expect(get.status).toBe(401)
    expect(createChatMessage).not.toHaveBeenCalled()
    expect(getChatHistory).not.toHaveBeenCalled()
  })

  it('validates, sanitizes and persists a submitted message', async () => {
    vi.mocked(createChatMessage).mockResolvedValue({
      id: 'message-1',
      matchId: 'demo',
      user: { id: '507f1f77bcf86cd799439011', name: 'Akash' },
      text: 'Hi fans',
      timestamp: new Date('2026-12-23T00:00:00.000Z'),
    })

    const response = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', 'Bearer fan-token')
      .send({ text: '  Hi\u0000   fans  ' })

    expect(response.status).toBe(201)
    expect(response.body.message).toMatchObject({
      id: 'message-1',
      matchId: 'demo',
      text: 'Hi fans',
      user: { name: 'Akash' },
    })
    expect(createChatMessage).toHaveBeenCalledWith({
      matchId: 'demo',
      userId: '507f1f77bcf86cd799439011',
      userName: 'Akash',
      text: 'Hi fans',
    })
    expect(publishApprovedChatMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'message-1', text: 'Hi fans' }),
    )
  })

  it('rejects invalid or empty input before moderation', async () => {
    const response = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', 'Bearer fan-token')
      .send({ text: ' \u0000 \t ' })

    expect(response.status).toBe(400)
    expect(createChatMessage).not.toHaveBeenCalled()
  })

  it.each([
    [404, 'Match not found'],
    [422, 'Message was rejected by chat moderation'],
    [429, 'Chat rate limit exceeded'],
    [503, 'Chat moderation is unavailable'],
  ])('returns HTTP %i for the corresponding chat failure', async (status, message) => {
    vi.mocked(createChatMessage).mockRejectedValue(
      new HttpError(status, message),
    )

    const response = await request(app)
      .post('/api/matches/demo/chat')
      .set('Authorization', 'Bearer fan-token')
      .send({ text: 'A valid message' })

    expect(response.status).toBe(status)
    expect(response.body.error).toContain(message)
    expect(publishApprovedChatMessage).not.toHaveBeenCalled()
  })

  it('serves authenticated chronological history and rejects unknown matches', async () => {
    vi.mocked(Match.exists)
      .mockResolvedValueOnce({ _id: 'demo' } as never)
      .mockResolvedValueOnce(null)
    vi.mocked(getChatHistory).mockResolvedValue({
      messages: [
        {
          id: 'message-1',
          matchId: 'demo',
          user: { id: '507f1f77bcf86cd799439011', name: 'Akash' },
          text: 'Hello',
          timestamp: new Date('2026-12-23T00:00:00.000Z'),
        },
      ],
      nextCursor: null,
    })

    const response = await request(app)
      .get('/api/matches/demo/chat?limit=20')
      .set('Authorization', 'Bearer fan-token')
    const missing = await request(app)
      .get('/api/matches/missing/chat')
      .set('Authorization', 'Bearer fan-token')

    expect(response.status).toBe(200)
    expect(response.body.messages[0].text).toBe('Hello')
    expect(getChatHistory).toHaveBeenCalledWith({ matchId: 'demo', limit: 20 })
    expect(missing.status).toBe(404)
  })

  it('validates history pagination cursors', async () => {
    const response = await request(app)
      .get('/api/matches/demo/chat?before=not-an-id')
      .set('Authorization', 'Bearer fan-token')

    expect(response.status).toBe(400)
    expect(getChatHistory).not.toHaveBeenCalled()
  })
})
