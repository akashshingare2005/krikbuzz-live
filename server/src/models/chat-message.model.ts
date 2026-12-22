import { Schema, model, Types } from 'mongoose'

export type ChatModerationStatus = 'approved' | 'rejected'

export interface ChatMessageRecord {
  _id: Types.ObjectId
  matchId: string
  userId: Types.ObjectId
  text: string
  moderationStatus: ChatModerationStatus
  createdAt: Date
  updatedAt: Date
}

const chatMessageSchema = new Schema<ChatMessageRecord>(
  {
    matchId: { type: String, ref: 'Match', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, required: true, maxlength: 500 },
    moderationStatus: {
      type: String,
      enum: ['approved', 'rejected'],
      required: true,
    },
  },
  { timestamps: true },
)

chatMessageSchema.index({
  matchId: 1,
  moderationStatus: 1,
  createdAt: -1,
  _id: -1,
})
chatMessageSchema.index({ userId: 1, createdAt: -1 })

export const ChatMessage = model<ChatMessageRecord>(
  'ChatMessage',
  chatMessageSchema,
)
