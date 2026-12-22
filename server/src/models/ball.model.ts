import { Schema, model } from 'mongoose'

export const EXTRA_TYPES = ['wide', 'no-ball', 'bye', 'leg-bye'] as const
export type ExtraType = (typeof EXTRA_TYPES)[number]

export const WICKET_TYPES = [
  'bowled',
  'caught',
  'lbw',
  'run-out',
  'stumped',
] as const
export type WicketType = (typeof WICKET_TYPES)[number]

export interface BallRecord {
  matchId: string
  seq: number
  innings: number
  over: number
  ball: number
  batsmanRuns: number
  extras: number
  extraTypes: ExtraType[]
  totalRuns: number
  wicket: boolean
  wicketType: WicketType | null
  legalDelivery: boolean
  timestamp: Date
}

const ballSchema = new Schema<BallRecord>(
  {
    matchId: { type: String, required: true },
    seq: { type: Number, required: true, min: 1 },
    innings: { type: Number, required: true, min: 1 },
    over: { type: Number, required: true, min: 0 },
    ball: { type: Number, required: true, min: 1, max: 6 },
    batsmanRuns: { type: Number, required: true, min: 0, max: 6 },
    extras: { type: Number, required: true, min: 0 },
    extraTypes: {
      type: [{ type: String, enum: EXTRA_TYPES }],
      required: true,
      default: [],
    },
    totalRuns: { type: Number, required: true, min: 0 },
    wicket: { type: Boolean, required: true, default: false },
    wicketType: { type: String, enum: [...WICKET_TYPES, null], default: null },
    legalDelivery: { type: Boolean, required: true },
    timestamp: { type: Date, required: true, default: Date.now },
  },
  { versionKey: false },
)

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true })
ballSchema.index({ matchId: 1, innings: 1, over: 1, seq: 1 })

export const Ball = model<BallRecord>('Ball', ballSchema)
