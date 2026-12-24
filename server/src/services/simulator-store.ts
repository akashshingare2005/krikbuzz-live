import mongoose from 'mongoose'
import { env } from '../config/env.js'
import { withMongoTransaction } from '../middleware/mongo-diagnostics.js'
import { Ball, type BallRecord } from '../models/ball.model.js'
import {
  BallCommentary,
  getCommentaryPriority,
} from '../models/ball-commentary.model.js'
import {
  Match,
  type InningsRecord,
  type MatchFormat,
  type MatchRecord,
} from '../models/match.model.js'
import {
  scoreCompletedOver,
  voidUnfinishedInningsPredictions,
  type ScoringResult,
} from './prediction.service.js'
import { DEMO_MATCH_ID } from './demo-match.js'
import {
  generateDelivery,
  makeBallRecord,
} from './delivery-engine.js'
import { selectLiveCommentary } from './live-commentary-templates.js'
import type { CommentaryView } from './commentary.service.js'

const DEMO_MATCH: Omit<MatchRecord, 'createdAt' | 'updatedAt'> = {
  _id: DEMO_MATCH_ID,
  title: 'Krikbuzz Live Demo',
  format: env.demoMatchFormat,
  inningsPerMatch: env.demoMatchInningsPerMatch,
  teams: [
    { name: 'New Zealand', shortName: 'NZ' },
    { name: 'Sri Lanka', shortName: 'SL' },
  ],
  innings: [
    { number: 1, battingTeamIndex: 0, runs: 0, wickets: 0, legalBalls: 0 },
  ],
  currentInnings: 1,
  status: 'live',
  oversPerInnings: env.demoMatchOversPerInnings,
  nextSeq: 0,
  predictionLockVersion: 0,
  simulatorLeaseOwner: null,
  simulatorLeaseExpiresAt: null,
}

export interface PersistedDelivery {
  ball: BallRecord
  scoring: ScoringResult | null
  commentary: CommentaryView
  matchCompleted?: boolean
}

function isDuplicateKey(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 11000
  )
}

export async function initializeDemoMatch(): Promise<void> {
  try {
    await Match.updateOne(
      { _id: DEMO_MATCH_ID },
      { $setOnInsert: DEMO_MATCH },
      { upsert: true },
    )
  } catch (error) {
    if (!isDuplicateKey(error)) throw error
  }

  const [match, latestBall] = await Promise.all([
    Match.findById(DEMO_MATCH_ID),
    Ball.findOne({ matchId: DEMO_MATCH_ID }).sort({ seq: -1 }).select('seq').lean(),
  ])
  if (!match) {
    throw new Error('Demo match initialization did not create a match')
  }

  if (latestBall && match.nextSeq < latestBall.seq) {
    await Match.updateOne(
      { _id: DEMO_MATCH_ID, nextSeq: { $lt: latestBall.seq } },
      { $set: { nextSeq: latestBall.seq } },
    )
  }

  const hasValidFormat =
    match.format === 'T20' || match.format === 'ODI' || match.format === 'Test'
  const format: MatchFormat = hasValidFormat ? match.format : DEMO_MATCH.format
  const inningsPerMatch =
    Number.isInteger(match.inningsPerMatch) &&
    match.inningsPerMatch >= 1 &&
    match.inningsPerMatch <= 4
      ? match.inningsPerMatch
      : hasValidFormat
        ? format === 'Test' ? 4 : 2
        : DEMO_MATCH.inningsPerMatch
  const oversPerInnings =
    Number.isInteger(match.oversPerInnings) &&
    match.oversPerInnings >= 1 &&
    match.oversPerInnings <= 500
      ? match.oversPerInnings
      : format === 'Test' ? 90 : format === 'ODI' ? 50 : 20
  const configurationUpdate: Partial<MatchRecord> = {}
  if (match.format !== format) configurationUpdate.format = format
  if (match.inningsPerMatch !== inningsPerMatch) {
    configurationUpdate.inningsPerMatch = inningsPerMatch
  }
  if (match.oversPerInnings !== oversPerInnings) {
    configurationUpdate.oversPerInnings = oversPerInnings
  }
  if (match.status === 'live' && match.currentInnings > inningsPerMatch) {
    configurationUpdate.status = 'completed'
    configurationUpdate.simulatorLeaseOwner = null
    configurationUpdate.simulatorLeaseExpiresAt = null
  }
  if (Object.keys(configurationUpdate).length > 0) {
    await Match.updateOne(
      { _id: DEMO_MATCH_ID },
      { $set: configurationUpdate },
    )
  }
}

export async function claimSimulatorLease(
  owner: string,
  leaseMs: number,
  now = new Date(),
): Promise<boolean> {
  const leaseExpiresAt = new Date(now.getTime() + leaseMs)
  const match = await Match.findOneAndUpdate(
    {
      _id: DEMO_MATCH_ID,
      status: 'live',
      $or: [
        { simulatorLeaseExpiresAt: null },
        { simulatorLeaseExpiresAt: { $lte: now } },
        { simulatorLeaseOwner: owner },
      ],
    },
    { $set: { simulatorLeaseOwner: owner, simulatorLeaseExpiresAt: leaseExpiresAt } },
    { returnDocument: 'after' },
  )

  return Boolean(match)
}

export async function renewSimulatorLease(
  owner: string,
  leaseMs: number,
): Promise<boolean> {
  const result = await Match.updateOne(
    { _id: DEMO_MATCH_ID, simulatorLeaseOwner: owner, status: 'live' },
    { $set: { simulatorLeaseExpiresAt: new Date(Date.now() + leaseMs) } },
  )

  return result.matchedCount === 1
}

export async function releaseSimulatorLease(owner: string): Promise<void> {
  await Match.updateOne(
    { _id: DEMO_MATCH_ID, simulatorLeaseOwner: owner },
    { $set: { simulatorLeaseOwner: null, simulatorLeaseExpiresAt: null } },
  )
}

export async function startNextDemoMatchCycle(
  owner: string,
  leaseMs: number,
): Promise<boolean> {
  const session = await mongoose.startSession()
  let started = false

  try {
    await withMongoTransaction(session, async () => {
      const match = await Match.findById(DEMO_MATCH_ID).session(session)
      if (!match || match.status !== 'completed') return

      const inningsInCycle = match.currentInnings % match.inningsPerMatch
      const nextInningsNumber =
        match.currentInnings +
        (inningsInCycle === 0
          ? 1
          : match.inningsPerMatch - inningsInCycle + 1)
      match.currentInnings = nextInningsNumber
      match.innings.push({
        number: nextInningsNumber,
        battingTeamIndex: (nextInningsNumber - 1) % match.teams.length,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
      })
      match.status = 'live'
      match.simulatorLeaseOwner = owner
      match.simulatorLeaseExpiresAt = new Date(Date.now() + leaseMs)
      await match.save({ session })
      started = true
    })

    return started
  } finally {
    await session.endSession()
  }
}

function advanceInnings(match: MatchRecord, innings: InningsRecord): boolean {
  const isInningsOver =
    innings.wickets >= 10 ||
    innings.legalBalls >= match.oversPerInnings * 6

  if (!isInningsOver) return false

  if (match.currentInnings % match.inningsPerMatch === 0) {
    match.status = 'completed'
    match.simulatorLeaseOwner = null
    match.simulatorLeaseExpiresAt = null
    return true
  }

  const nextInnings = match.currentInnings + 1
  match.currentInnings = nextInnings
  match.innings.push({
    number: nextInnings,
    battingTeamIndex: (nextInnings - 1) % match.teams.length,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
  })
  return false
}

export async function persistNextDelivery(
  owner: string,
  random: () => number = Math.random,
  commentaryRandom: () => number = Math.random,
): Promise<PersistedDelivery | null> {
  const session = await mongoose.startSession()
  let persisted: PersistedDelivery | null = null

  try {
    await withMongoTransaction(session, async () => {
      persisted = null
      const match = await Match.findById(DEMO_MATCH_ID).session(session)
      const leaseExpiresAt = match?.simulatorLeaseExpiresAt

      if (
        !match ||
        match.status !== 'live' ||
        match.simulatorLeaseOwner !== owner ||
        !leaseExpiresAt ||
        leaseExpiresAt.getTime() <= Date.now()
      ) {
        return
      }

      const innings = match.innings.find(
        (entry) => entry.number === match.currentInnings,
      )
      if (!innings) {
        throw new Error('Active demo innings is missing')
      }

      const ball = makeBallRecord(
        {
          matchId: match._id,
          seq: match.nextSeq + 1,
          innings: innings.number,
          legalBallsBefore: innings.legalBalls,
        },
        generateDelivery(random),
      )
      const fallbackText = selectLiveCommentary(ball, commentaryRandom)
      await Ball.create([ball], { session })
      await BallCommentary.updateOne(
        { matchId: ball.matchId, seq: ball.seq },
        {
          $setOnInsert: {
            matchId: ball.matchId,
            seq: ball.seq,
            priority: getCommentaryPriority(ball),
            status: 'pending',
            fallbackText,
            text: null,
            attempts: 0,
            nextAttemptAt: new Date(),
            workerId: null,
            leaseUntil: null,
            generatedAt: null,
            lastErrorCode: null,
          },
        },
        { upsert: true, session },
      )

      match.nextSeq = ball.seq
      innings.runs += ball.totalRuns
      innings.wickets += Number(ball.wicket)
      innings.legalBalls += Number(ball.legalDelivery)
      const inningsEnded =
        innings.wickets >= 10 ||
        innings.legalBalls >= match.oversPerInnings * 6
      const overCompleted =
        ball.legalDelivery && innings.legalBalls % 6 === 0
      const scoring = overCompleted
        ? await scoreCompletedOver(
            match._id,
            ball.innings,
            ball.over,
            session,
          )
        : null
      if (inningsEnded) {
        await voidUnfinishedInningsPredictions(
          match._id,
          innings.number,
          session,
        )
      }
      const matchCompleted = advanceInnings(match, innings)
      await match.save({ session })
      persisted = {
        ball,
        scoring,
        matchCompleted,
        commentary: {
          matchId: ball.matchId,
          seq: ball.seq,
          status: 'pending',
          source: 'live',
          commentary: fallbackText,
          updatedAt: ball.timestamp,
        },
      }
    })

    return persisted
  } finally {
    await session.endSession()
  }
}

export async function getLatestSequence(matchId: string): Promise<number | null> {
  const match = await Match.findById(matchId).select('nextSeq').lean()
  return match?.nextSeq ?? null
}

export async function getBallsAfter(
  matchId: string,
  since: number,
  through: number,
  limit: number,
): Promise<BallRecord[]> {
  return Ball.find({
    matchId,
    seq: { $gt: since, $lte: through },
  })
    .sort({ seq: 1 })
    .limit(limit)
    .select('-_id -__v')
    .lean() as Promise<BallRecord[]>
}

export async function matchExists(matchId: string): Promise<boolean> {
  return (await Match.exists({ _id: matchId })) !== null
}
