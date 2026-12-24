import { Schema, model } from 'mongoose'

export type MatchStatus = 'live' | 'completed'
export type MatchFormat = 'T20' | 'ODI' | 'Test'

export interface MatchTeam {
  name: string
  shortName: string
}

export interface InningsRecord {
  number: number
  battingTeamIndex: number
  runs: number
  wickets: number
  legalBalls: number
}

export interface MatchRecord {
  _id: string
  title: string
  format: MatchFormat
  inningsPerMatch: number
  teams: MatchTeam[]
  innings: InningsRecord[]
  currentInnings: number
  status: MatchStatus
  oversPerInnings: number
  nextSeq: number
  predictionLockVersion: number
  simulatorLeaseOwner: string | null
  simulatorLeaseExpiresAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const teamSchema = new Schema<MatchTeam>(
  {
    name: { type: String, required: true },
    shortName: { type: String, required: true },
  },
  { _id: false },
)

const inningsSchema = new Schema<InningsRecord>(
  {
    number: { type: Number, required: true, min: 1 },
    battingTeamIndex: { type: Number, required: true, min: 0, max: 1 },
    runs: { type: Number, required: true, min: 0, default: 0 },
    wickets: { type: Number, required: true, min: 0, max: 10, default: 0 },
    legalBalls: { type: Number, required: true, min: 0, default: 0 },
  },
  { _id: false },
)

const matchSchema = new Schema<MatchRecord>(
  {
    _id: { type: String, required: true },
    title: { type: String, required: true },
    format: { type: String, enum: ['T20', 'ODI', 'Test'], required: true },
    inningsPerMatch: { type: Number, required: true, min: 1, max: 4 },
    teams: { type: [teamSchema], required: true },
    innings: { type: [inningsSchema], required: true },
    currentInnings: { type: Number, required: true, min: 1 },
    status: { type: String, enum: ['live', 'completed'], required: true },
    oversPerInnings: { type: Number, required: true, min: 1, max: 500 },
    nextSeq: { type: Number, required: true, min: 0, default: 0 },
    predictionLockVersion: { type: Number, required: true, min: 0, default: 0 },
    simulatorLeaseOwner: { type: String, default: null },
    simulatorLeaseExpiresAt: { type: Date, default: null },
  },
  { timestamps: true },
)

export const Match = model<MatchRecord>('Match', matchSchema)
