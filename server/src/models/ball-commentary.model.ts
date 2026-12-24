import { Schema, model, Types } from 'mongoose'
import type { BallRecord } from './ball.model.js'

export type CommentaryStatus =
  | 'pending'
  | 'processing'
  | 'generated'
  | 'failed'

export type CommentaryPriority =
  | 'normal'
  | 'over-completion'
  | 'boundary'
  | 'wicket'

export function getCommentaryPriority(
  ball: Pick<BallRecord, 'wicket' | 'batsmanRuns' | 'legalDelivery' | 'ball'>,
): CommentaryPriority {
  if (ball.wicket) return 'wicket'
  if (ball.batsmanRuns === 4 || ball.batsmanRuns === 6) return 'boundary'
  if (ball.legalDelivery && ball.ball === 6) return 'over-completion'
  return 'normal'
}

export interface BallCommentaryRecord {
  _id: Types.ObjectId
  matchId: string
  seq: number
  priority: CommentaryPriority
  status: CommentaryStatus
  fallbackText: string | null
  text: string | null
  attempts: number
  nextAttemptAt: Date | null
  workerId: string | null
  leaseUntil: Date | null
  generatedAt: Date | null
  lastErrorCode: string | null
  createdAt: Date
  updatedAt: Date
}

const ballCommentarySchema = new Schema<BallCommentaryRecord>(
  {
    matchId: { type: String, ref: 'Match', required: true },
    seq: { type: Number, required: true, min: 1 },
    priority: {
      type: String,
      enum: ['normal', 'over-completion', 'boundary', 'wicket'],
      required: true,
      default: 'normal',
    },
    status: {
      type: String,
      enum: ['pending', 'processing', 'generated', 'failed'],
      required: true,
      default: 'pending',
    },
    fallbackText: { type: String, maxlength: 180, default: null },
    text: { type: String, maxlength: 180, default: null },
    attempts: { type: Number, min: 0, required: true, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    workerId: { type: String, default: null },
    leaseUntil: { type: Date, default: null },
    generatedAt: { type: Date, default: null },
    lastErrorCode: { type: String, default: null },
  },
  { timestamps: true },
)

ballCommentarySchema.index({ matchId: 1, seq: 1 }, { unique: true })
ballCommentarySchema.index({ status: 1, matchId: 1, seq: 1 })
ballCommentarySchema.index({ status: 1, nextAttemptAt: 1, leaseUntil: 1, createdAt: 1 })

export const BallCommentary = model<BallCommentaryRecord>(
  'BallCommentary',
  ballCommentarySchema,
)
