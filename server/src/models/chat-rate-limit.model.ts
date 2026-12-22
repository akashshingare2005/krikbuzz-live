import { Schema, model, Types } from 'mongoose'

export interface ChatRateLimitRecord {
  userId: Types.ObjectId
  matchId: string
  recentMessageAttempts: Date[]
  lastRequestAccepted: boolean
  expiresAt: Date
}

const chatRateLimitSchema = new Schema<ChatRateLimitRecord>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    matchId: { type: String, ref: 'Match', required: true },
    recentMessageAttempts: { type: [Date], default: [] },
    lastRequestAccepted: { type: Boolean, default: true },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
)

chatRateLimitSchema.index({ userId: 1, matchId: 1 }, { unique: true })
chatRateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export const ChatRateLimit = model<ChatRateLimitRecord>(
  'ChatRateLimit',
  chatRateLimitSchema,
)
