import { Schema, model, Types } from 'mongoose'

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const
export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number]
export type PredictionStatus = 'pending' | 'scored' | 'void'

export interface PredictionRecord {
  userId: Types.ObjectId
  matchId: string
  innings: number
  over: number
  bucket: PredictionBucket
  points: number
  status: PredictionStatus
  actualRuns: number | null
  createdAt: Date
  updatedAt: Date
}

const predictionSchema = new Schema<PredictionRecord>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: false,
    },
    matchId: { type: String, ref: 'Match', required: true },
    innings: { type: Number, required: true, min: 1 },
    over: { type: Number, required: true, min: 0 },
    bucket: { type: String, enum: PREDICTION_BUCKETS, required: true },
    points: { type: Number, required: true, min: 0, default: 0 },
    status: {
      type: String,
      enum: ['pending', 'scored', 'void'],
      required: true,
      default: 'pending',
    },
    actualRuns: { type: Number, min: 0, default: null },
  },
  { timestamps: true },
)

predictionSchema.index(
  { userId: 1, matchId: 1, innings: 1, over: 1 },
  { unique: true },
)
predictionSchema.index({ matchId: 1, innings: 1, over: 1, status: 1 })

export const Prediction = model<PredictionRecord>(
  'Prediction',
  predictionSchema,
)
