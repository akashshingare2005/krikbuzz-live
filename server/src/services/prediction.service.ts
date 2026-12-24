import mongoose, { Types } from 'mongoose'
import { Ball } from '../models/ball.model.js'
import { Match } from '../models/match.model.js'
import {
  Prediction,
  type PredictionBucket,
  type PredictionRecord,
  type PredictionStatus,
} from '../models/prediction.model.js'
import { User } from '../models/user.model.js'
import { HttpError } from '../middleware/error-handler.js'
import { withMongoTransaction } from '../middleware/mongo-diagnostics.js'

export interface PredictionView {
  id: string
  innings: number
  over: number
  bucket: PredictionBucket
  points: number
  status: PredictionStatus
  actualRuns: number | null
  createdAt: Date
}

export interface LeaderboardEntry {
  rank: number
  userId: string
  name: string
  points: number
  predictions: number
  scored: number
  correct: number
}

export interface ScoringResult {
  innings: number
  over: number
  actualRuns: number
  awarded: number
}

export interface PredictionState {
  prediction: PredictionView | null
  locked: boolean
  lockReason: string | null
}

function isDuplicateKey(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 11000
  )
}

function toPredictionView(prediction: PredictionRecord & { _id?: unknown }): PredictionView {
  return {
    id: String(prediction._id ?? ''),
    innings: prediction.innings,
    over: prediction.over,
    bucket: prediction.bucket,
    points: prediction.points,
    status: prediction.status,
    actualRuns: prediction.actualRuns,
    createdAt: prediction.createdAt,
  }
}

function bucketIndex(bucket: PredictionBucket): number {
  if (bucket === '0-5') return 0
  if (bucket === '6-10') return 1
  return 2
}

function actualBucket(actualRuns: number): PredictionBucket {
  if (actualRuns <= 5) return '0-5'
  if (actualRuns <= 10) return '6-10'
  return '11+'
}

export function scorePrediction(
  bucket: PredictionBucket,
  actualRuns: number,
): number {
  const distance = Math.abs(bucketIndex(bucket) - bucketIndex(actualBucket(actualRuns)))
  if (distance === 0) return 10
  if (distance === 1) return 3
  return 0
}

export async function createPrediction(
  input: {
    matchId: string
    userId: string
    innings: number
    over: number
    bucket: PredictionBucket
  },
): Promise<PredictionView> {
  const session = await mongoose.startSession()
  let created: (PredictionRecord & { _id?: unknown }) | undefined

  try {
    await withMongoTransaction(session, async () => {
      created = undefined
      const match = await Match.findById(input.matchId).session(session)
      if (!match) throw new HttpError(404, 'Match not found')
      if (match.status !== 'live') {
        throw new HttpError(409, 'Predictions are closed for this match')
      }
      if (input.innings !== match.currentInnings) {
        throw new HttpError(409, 'Predictions are only open for the current innings')
      }
      if (input.over >= match.oversPerInnings) {
        throw new HttpError(400, 'Over is outside this match format')
      }

      const innings = match.innings.find(
        (entry) => entry.number === input.innings,
      )
      if (!innings || innings.legalBalls > input.over * 6) {
        throw new HttpError(409, 'Predictions are locked for this over')
      }

      const overHasStarted = await Ball.exists({
        matchId: input.matchId,
        innings: input.innings,
        over: input.over,
      }).session(session)
      if (overHasStarted) {
        throw new HttpError(409, 'Predictions are locked for this over')
      }

      const prediction = await Prediction.create(
        [
          {
            userId: new Types.ObjectId(input.userId),
            matchId: input.matchId,
            innings: input.innings,
            over: input.over,
            bucket: input.bucket,
            points: 0,
            status: 'pending',
            actualRuns: null,
          },
        ],
        { session },
      )

      const guard = await Match.updateOne(
        {
          _id: input.matchId,
          nextSeq: match.nextSeq,
          currentInnings: input.innings,
          status: 'live',
        },
        { $inc: { predictionLockVersion: 1 } },
        { session },
      )
      if (guard.modifiedCount !== 1) {
        throw new HttpError(409, 'Match state changed; retry your prediction')
      }
      created = prediction[0] as PredictionRecord & { _id?: unknown }
    })
  } catch (error) {
    if (isDuplicateKey(error)) {
      throw new HttpError(409, 'You have already predicted this over')
    }
    throw error
  } finally {
    await session.endSession()
  }

  if (!created) throw new Error('Prediction transaction completed without a result')
  return toPredictionView(created)
}

export async function getMyPrediction(
  input: { matchId: string; userId: string; innings: number; over: number },
): Promise<PredictionView | null> {
  const prediction = await Prediction.findOne({
    matchId: input.matchId,
    userId: input.userId,
    innings: input.innings,
    over: input.over,
  }).lean()
  return prediction ? toPredictionView(prediction as PredictionRecord & { _id?: unknown }) : null
}

export async function listMyPredictions(
  matchId: string,
  userId: string,
): Promise<PredictionView[]> {
  const predictions = await Prediction.find({ matchId, userId })
    .sort({ innings: -1, over: -1 })
    .limit(10)
    .lean()
  return predictions.map((prediction) =>
    toPredictionView(prediction as PredictionRecord & { _id?: unknown }),
  )
}

export async function getPredictionState(input: {
  matchId: string
  userId: string
  innings: number
  over: number
}): Promise<PredictionState> {
  const [match, prediction] = await Promise.all([
    Match.findById(input.matchId),
    getMyPrediction(input),
  ])
  if (!match) throw new HttpError(404, 'Match not found')

  if (prediction) {
    return { prediction, locked: true, lockReason: 'Prediction submitted' }
  }
  if (match.status !== 'live') {
    return { prediction: null, locked: true, lockReason: 'Match is not live' }
  }
  if (match.currentInnings !== input.innings) {
    return {
      prediction: null,
      locked: true,
      lockReason: 'Predictions are only open for the current innings',
    }
  }
  const innings = match.innings.find((entry) => entry.number === input.innings)
  if (!innings || innings.legalBalls > input.over * 6) {
    return { prediction: null, locked: true, lockReason: 'This over has already begun' }
  }
  const overHasStarted = await Ball.exists({
    matchId: input.matchId,
    innings: input.innings,
    over: input.over,
  })
  return overHasStarted
    ? { prediction: null, locked: true, lockReason: 'This over has already begun' }
    : { prediction: null, locked: false, lockReason: null }
}

export async function getLeaderboard(matchId: string): Promise<LeaderboardEntry[]> {
  const grouped = await Prediction.aggregate<{
    _id: Types.ObjectId
    points: number
    predictions: number
    scored: number
    correct: number
  }>([
    { $match: { matchId } },
    {
      $group: {
        _id: '$userId',
        points: { $sum: '$points' },
        predictions: { $sum: 1 },
        scored: { $sum: { $cond: [{ $eq: ['$status', 'scored'] }, 1, 0] } },
        correct: {
          $sum: {
            $cond: [
              {
                $and: [
                  { $eq: ['$status', 'scored'] },
                  { $eq: ['$points', 10] },
                ],
              },
              1,
              0,
            ],
          },
        },
      },
    },
    {
      $lookup: {
        from: User.collection.name,
        localField: '_id',
        foreignField: '_id',
        pipeline: [{ $project: { name: 1 } }],
        as: 'user',
      },
    },
    { $unwind: '$user' },
    { $sort: { points: -1, correct: -1, _id: 1 } },
  ])

  return grouped.map((entry, index) => ({
    rank: index + 1,
    userId: entry._id.toString(),
    name: String((entry as typeof entry & { user: { name: string } }).user.name),
    points: entry.points,
    predictions: entry.predictions,
    scored: entry.scored,
    correct: entry.correct,
  }))
}

export async function scoreCompletedOver(
  matchId: string,
  innings: number,
  over: number,
  session: mongoose.ClientSession,
): Promise<ScoringResult | null> {
  const predictions = await Prediction.find({
    matchId,
    innings,
    over,
    status: 'pending',
  }).session(session)
  if (predictions.length === 0) return null

  const [aggregate] = await Ball.aggregate<{ actualRuns: number }>([
    { $match: { matchId, innings, over } },
    { $group: { _id: null, actualRuns: { $sum: '$totalRuns' } } },
  ]).session(session)
  const actualRuns = aggregate?.actualRuns ?? 0
  const operations = predictions.map((prediction) => ({
    updateOne: {
      filter: { _id: prediction._id, status: 'pending' as const },
      update: {
        $set: {
          status: 'scored' as const,
          actualRuns,
          points: scorePrediction(prediction.bucket, actualRuns),
        },
      },
    },
  }))
  const result = await Prediction.bulkWrite(operations, { session })

  return result.modifiedCount > 0
    ? { innings, over, actualRuns, awarded: result.modifiedCount }
    : null
}

export async function voidUnfinishedInningsPredictions(
  matchId: string,
  innings: number,
  session: mongoose.ClientSession,
): Promise<number> {
  const result = await Prediction.updateMany(
    { matchId, innings, status: 'pending' },
    { $set: { status: 'void', points: 0 } },
    { session },
  )
  return result.modifiedCount
}
