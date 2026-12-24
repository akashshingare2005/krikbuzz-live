import { Types } from 'mongoose'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ChatMessage } from '../models/chat-message.model.js'
import { ChatRateLimit } from '../models/chat-rate-limit.model.js'
import { Match } from '../models/match.model.js'
import { moderateChatText } from '../services/chat-moderation.js'
import {
  consumeChatRateLimit,
  createChatMessage,
  getChatHistory,
} from '../services/chat.service.js'

vi.mock('../models/chat-message.model.js', () => ({
  ChatMessage: {
    create: vi.fn(),
    find: vi.fn(),
    findOne: vi.fn(),
  },
}))

vi.mock('../models/chat-rate-limit.model.js', () => ({
  ChatRateLimit: { findOneAndUpdate: vi.fn() },
}))

vi.mock('../models/match.model.js', () => ({
  Match: { exists: vi.fn() },
}))

vi.mock('../services/chat-moderation.js', () => ({
  moderateChatText: vi.fn(),
}))

const userId = '507f1f77bcf86cd799439011'

function setupApprovedMessage() {
  const message = {
    _id: new Types.ObjectId(),
    matchId: 'demo',
    userId: new Types.ObjectId(userId),
    text: 'Great shot!',
    moderationStatus: 'approved',
    createdAt: new Date('2026-12-23T00:00:00.000Z'),
    updatedAt: new Date('2026-12-23T00:00:00.000Z'),
  }
  vi.mocked(Match.exists).mockResolvedValue({ _id: 'demo' } as never)
  vi.mocked(ChatRateLimit.findOneAndUpdate).mockResolvedValue({
    lastRequestAccepted: true,
  } as never)
  vi.mocked(moderateChatText).mockResolvedValue('approved')
  vi.mocked(ChatMessage.create).mockResolvedValue([message] as never)
  return message
}

describe('chat service', () => {
  beforeEach(() => vi.clearAllMocks())

  it('moderates and persists an approved message with only safe author data', async () => {
    const stored = setupApprovedMessage()

    const result = await createChatMessage({
      matchId: 'demo',
      userId,
      userName: 'Akash',
      text: 'Great shot!',
    })

    expect(result).toEqual({
      id: stored._id.toString(),
      matchId: 'demo',
      user: { id: userId, name: 'Akash' },
      text: 'Great shot!',
      timestamp: stored.createdAt,
    })
    expect(ChatMessage.create).toHaveBeenCalledWith([
      expect.objectContaining({
        matchId: 'demo',
        userId: new Types.ObjectId(userId),
        moderationStatus: 'approved',
        text: 'Great shot!',
      }),
    ])
    expect(moderateChatText).toHaveBeenCalledWith('Great shot!')
  })

  it('does not rate-limit or moderate messages for a missing match', async () => {
    vi.mocked(Match.exists).mockResolvedValue(null)

    await expect(
      createChatMessage({
        matchId: 'missing',
        userId,
        userName: 'Akash',
        text: 'Hello',
      }),
    ).rejects.toMatchObject({ statusCode: 404 })

    expect(ChatRateLimit.findOneAndUpdate).not.toHaveBeenCalled()
    expect(moderateChatText).not.toHaveBeenCalled()
    expect(ChatMessage.create).not.toHaveBeenCalled()
  })

  it('rejects rate-limited requests before calling the moderation provider', async () => {
    vi.mocked(Match.exists).mockResolvedValue({ _id: 'demo' } as never)
    vi.mocked(ChatRateLimit.findOneAndUpdate).mockResolvedValue({
      lastRequestAccepted: false,
    } as never)

    await expect(
      createChatMessage({
        matchId: 'demo',
        userId,
        userName: 'Akash',
        text: 'Hello',
      }),
    ).rejects.toMatchObject({ statusCode: 429 })

    expect(moderateChatText).not.toHaveBeenCalled()
    expect(ChatMessage.create).not.toHaveBeenCalled()
  })

  it('accepts normal requests while the user is under the rolling limit', async () => {
    vi.mocked(ChatRateLimit.findOneAndUpdate).mockResolvedValue({
      lastRequestAccepted: true,
    } as never)

    const results: boolean[] = []
    for (let attempt = 0; attempt < 5; attempt += 1) {
      results.push(await consumeChatRateLimit(userId, 'demo'))
    }

    expect(results).toEqual([true, true, true, true, true])
    expect(ChatRateLimit.findOneAndUpdate).toHaveBeenCalledTimes(5)
    expect(ChatRateLimit.findOneAndUpdate.mock.calls[0]?.[2]).toMatchObject({
      returnDocument: 'after',
      upsert: true,
      updatePipeline: true,
    })
  })

  it('rejects the sixth request in the same rolling ten-second window', async () => {
    let requestCount = 0
    vi.mocked(ChatRateLimit.findOneAndUpdate).mockImplementation(async () => {
      requestCount += 1
      return { lastRequestAccepted: requestCount <= 5 } as never
    })

    const results: boolean[] = []
    for (let attempt = 0; attempt < 6; attempt += 1) {
      results.push(await consumeChatRateLimit(userId, 'demo'))
    }

    expect(results).toEqual([true, true, true, true, true, false])
    expect(ChatRateLimit.findOneAndUpdate).toHaveBeenCalledTimes(6)
  })

  it('does not persist content rejected by moderation', async () => {
    vi.mocked(Match.exists).mockResolvedValue({ _id: 'demo' } as never)
    vi.mocked(ChatRateLimit.findOneAndUpdate).mockResolvedValue({
      lastRequestAccepted: true,
    } as never)
    vi.mocked(moderateChatText).mockResolvedValue('rejected')

    await expect(
      createChatMessage({
        matchId: 'demo',
        userId,
        userName: 'Akash',
        text: 'harmful content',
      }),
    ).rejects.toMatchObject({ statusCode: 422 })
    expect(ChatMessage.create).not.toHaveBeenCalled()
  })

  it('fails closed and does not persist when the provider is unavailable', async () => {
    vi.mocked(Match.exists).mockResolvedValue({ _id: 'demo' } as never)
    vi.mocked(ChatRateLimit.findOneAndUpdate).mockResolvedValue({
      lastRequestAccepted: true,
    } as never)
    vi.mocked(moderateChatText).mockRejectedValue(
      new Error('moderation provider timeout'),
    )

    await expect(
      createChatMessage({
        matchId: 'demo',
        userId,
        userName: 'Akash',
        text: 'Hello',
      }),
    ).rejects.toThrow('moderation provider timeout')
    expect(ChatMessage.create).not.toHaveBeenCalled()
  })

  it('enforces a rolling ten-second cap atomically across concurrent requests', async () => {
    let atomicCount = 0
    vi.mocked(ChatRateLimit.findOneAndUpdate).mockImplementation(async () => {
      atomicCount += 1
      return { lastRequestAccepted: atomicCount <= 5 } as never
    })

    const results = await Promise.all(
      Array.from({ length: 8 }, () => consumeChatRateLimit(userId, 'demo')),
    )

    expect(results.filter(Boolean)).toHaveLength(5)
    expect(results.filter((accepted) => !accepted)).toHaveLength(3)
    const [filter, pipeline, options] =
      vi.mocked(ChatRateLimit.findOneAndUpdate).mock.calls[0]!
    expect(filter).toEqual({ userId: new Types.ObjectId(userId), matchId: 'demo' })
    expect(pipeline).toEqual([
      {
        $set: expect.objectContaining({
          recentMessageAttempts: expect.objectContaining({
            $cond: [
              expect.any(Object),
              expect.objectContaining({ $concatArrays: expect.any(Array) }),
              expect.any(Object),
            ],
          }),
          lastRequestAccepted: expect.any(Object),
          expiresAt: {
            $dateAdd: { startDate: '$$NOW', unit: 'hour', amount: 1 },
          },
        }),
      },
    ])
    expect(options).toMatchObject({
      upsert: true,
      returnDocument: 'after',
      updatePipeline: true,
    })
  })

  it('returns approved history in chronological order with a stable cursor', async () => {
    const earlier = {
      _id: new Types.ObjectId('507f1f77bcf86cd799439012'),
      matchId: 'demo',
      userId: { _id: new Types.ObjectId(userId), name: 'Akash' },
      text: 'Earlier',
      createdAt: new Date('2026-12-23T00:00:00.000Z'),
    }
    const middle = {
      ...earlier,
      _id: new Types.ObjectId('507f1f77bcf86cd799439013'),
      text: 'Middle',
      createdAt: new Date('2026-12-23T00:00:01.000Z'),
    }
    const later = {
      ...earlier,
      _id: new Types.ObjectId('507f1f77bcf86cd799439014'),
      text: 'Later',
      createdAt: new Date('2026-12-23T00:00:02.000Z'),
    }
    const query = {
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      populate: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([later, middle, earlier]),
    }
    vi.mocked(ChatMessage.find).mockReturnValue(query as never)

    const result = await getChatHistory({ matchId: 'demo', limit: 2 })

    expect(result.messages.map((message) => message.text)).toEqual(['Middle', 'Later'])
    expect(result.nextCursor).toBe(middle._id.toString())
    expect(ChatMessage.find).toHaveBeenCalledWith({
      matchId: 'demo',
      moderationStatus: 'approved',
    })
  })
})
