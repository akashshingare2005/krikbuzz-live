import { Types } from 'mongoose'
import { ChatMessage } from '../models/chat-message.model.js'
import { ChatRateLimit } from '../models/chat-rate-limit.model.js'
import { Match } from '../models/match.model.js'
import { HttpError } from '../middleware/error-handler.js'
import { moderateChatText } from './chat-moderation.js'

const CHAT_WINDOW_MS = 10_000
const CHAT_WINDOW_LIMIT = 5

export interface ChatMessageView {
  id: string
  matchId: string
  user: { id: string; name: string }
  text: string
  timestamp: Date
}

export interface ChatHistoryPage {
  messages: ChatMessageView[]
  nextCursor: string | null
}

interface ChatHistoryDocument {
  _id: Types.ObjectId
  matchId: string
  userId: { _id: Types.ObjectId; name: string } | null
  text: string
  createdAt: Date
}

function isDuplicateKey(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 11000
  )
}

export async function consumeChatRateLimit(
  userId: string,
  matchId: string,
): Promise<boolean> {
  const activeAttempts = {
    $filter: {
      input: { $ifNull: ['$recentMessageAttempts', []] },
      as: 'attempt',
      cond: {
        $gt: [
          '$$attempt',
          {
            $dateSubtract: {
              startDate: '$$NOW',
              unit: 'millisecond',
              amount: CHAT_WINDOW_MS,
            },
          },
        ],
      },
    },
  }
  const underLimit = { $lt: [{ $size: activeAttempts }, CHAT_WINDOW_LIMIT] }
  const updatePipeline = [
    {
      $set: {
        userId: new Types.ObjectId(userId),
        matchId,
        recentMessageAttempts: {
          $cond: [
            underLimit,
            { $concatArrays: [activeAttempts, ['$$NOW']] },
            activeAttempts,
          ],
        },
        lastRequestAccepted: underLimit,
        expiresAt: {
          $dateAdd: { startDate: '$$NOW', unit: 'hour', amount: 1 },
        },
      },
    },
  ]

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const state = await ChatRateLimit.findOneAndUpdate(
        { userId: new Types.ObjectId(userId), matchId },
        updatePipeline,
        {
          returnDocument: 'after',
          upsert: true,
          updatePipeline: true,
        },
      )
      if (!state) throw new Error('Chat rate limit update returned no state')
      return state.lastRequestAccepted
    } catch (error) {
      if (!isDuplicateKey(error) || attempt === 4) throw error
    }
  }

  throw new Error('Chat rate limit update failed')
}

function toChatMessageView(
  message: {
    _id: Types.ObjectId
    matchId: string
    userId: ChatHistoryDocument['userId']
    text: string
    createdAt: Date
  },
): ChatMessageView {
  if (!message.userId) {
    throw new Error('Chat message author is missing')
  }
  return {
    id: message._id.toString(),
    matchId: message.matchId,
    user: {
      id: message.userId._id.toString(),
      name: message.userId.name,
    },
    text: message.text,
    timestamp: message.createdAt,
  }
}

export async function createChatMessage(input: {
  matchId: string
  userId: string
  userName: string
  text: string
}): Promise<ChatMessageView> {
  if (!(await Match.exists({ _id: input.matchId }))) {
    throw new HttpError(404, 'Match not found')
  }
  if (!(await consumeChatRateLimit(input.userId, input.matchId))) {
    throw new HttpError(429, 'Chat rate limit exceeded; try again shortly')
  }

  const moderationStatus = await moderateChatText(input.text)
  if (moderationStatus !== 'approved') {
    throw new HttpError(422, 'Message was rejected by chat moderation')
  }

  const [message] = await ChatMessage.create([
    {
      matchId: input.matchId,
      userId: new Types.ObjectId(input.userId),
      text: input.text,
      moderationStatus: 'approved',
    },
  ])
  if (!message) throw new Error('Chat message insert returned no document')
  return {
    id: message._id.toString(),
    matchId: message.matchId,
    user: { id: input.userId, name: input.userName },
    text: message.text,
    timestamp: message.createdAt,
  }
}

export async function getChatHistory(input: {
  matchId: string
  before?: string
  limit: number
}): Promise<ChatHistoryPage> {
  const filter: Record<string, unknown> = {
    matchId: input.matchId,
    moderationStatus: 'approved',
  }
  if (input.before) {
    const cursor = await ChatMessage.findOne({
      _id: new Types.ObjectId(input.before),
      matchId: input.matchId,
      moderationStatus: 'approved',
    }).select('_id createdAt').lean()
    if (!cursor) throw new HttpError(400, 'Invalid chat history cursor')
    filter.$or = [
      { createdAt: { $lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, _id: { $lt: cursor._id } },
    ]
  }

  const documents = await ChatMessage.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(input.limit + 1)
    .populate<{ userId: ChatHistoryDocument['userId'] }>(
      'userId',
      'name',
    )
    .lean<ChatHistoryDocument[]>()
  const hasMore = documents.length > input.limit
  const page = documents.slice(0, input.limit).reverse()
  return {
    messages: page.map(toChatMessageView),
    nextCursor: hasMore && page[0] ? page[0]._id.toString() : null,
  }
}
