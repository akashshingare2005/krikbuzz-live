import { Ball, type BallRecord } from '../models/ball.model.js'
import {
  Match,
  type InningsRecord,
  type MatchRecord,
  type MatchTeam,
} from '../models/match.model.js'

export interface InningsScore extends InningsRecord {
  overs: string
  runRate: number
}

export interface OverTotal {
  innings: number
  over: number
  runs: number
  wickets: number
  legalBalls: number
}

export interface Scoreboard {
  matchId: string
  title: string
  teams: MatchTeam[]
  currentInnings: number
  battingTeamIndex: number
  status: string
  oversPerInnings: number
  lastSeq: number
  inningsScores: InningsScore[]
  currentScore: InningsScore
  overTotals: OverTotal[]
  recentDeliveries: BallRecord[]
}

interface OverAggregate {
  _id: { innings: number; over: number }
  runs: number
  wickets: number
  legalBalls: number
}

export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`
}

export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls === 0) return 0
  return Number(((runs * 6) / legalBalls).toFixed(2))
}

export function toInningsScore(innings: InningsRecord): InningsScore {
  return {
    ...innings,
    overs: formatOvers(innings.legalBalls),
    runRate: calculateRunRate(innings.runs, innings.legalBalls),
  }
}

export async function getScoreboard(match: MatchRecord): Promise<Scoreboard> {
  const [aggregates, recentDescending] = await Promise.all([
    Ball.aggregate<OverAggregate>([
      { $match: { matchId: match._id } },
      {
        $group: {
          _id: { innings: '$innings', over: '$over' },
          runs: { $sum: '$totalRuns' },
          wickets: { $sum: { $cond: ['$wicket', 1, 0] } },
          legalBalls: { $sum: { $cond: ['$legalDelivery', 1, 0] } },
        },
      },
      { $sort: { '_id.innings': 1, '_id.over': 1 } },
    ]),
    Ball.find({ matchId: match._id })
      .sort({ seq: -1 })
      .limit(12)
      .select('-_id -__v')
      .lean(),
  ])

  const overTotals = aggregates.map((aggregate) => ({
    innings: aggregate._id.innings,
    over: aggregate._id.over,
    runs: aggregate.runs,
    wickets: aggregate.wickets,
    legalBalls: aggregate.legalBalls,
  }))
  const inningsByNumber = new Map<number, InningsRecord>()
  for (const metadata of match.innings) {
    inningsByNumber.set(metadata.number, {
      ...metadata,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
    })
  }
  for (const over of overTotals) {
    const innings = inningsByNumber.get(over.innings)
    if (!innings) continue
    innings.runs += over.runs
    innings.wickets += over.wickets
    innings.legalBalls += over.legalBalls
  }
  const activeInnings = inningsByNumber.get(match.currentInnings) ?? {
    number: match.currentInnings,
    battingTeamIndex: (match.currentInnings - 1) % match.teams.length,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
  }
  const inningsScores = [...inningsByNumber.values()].map(toInningsScore)
  const currentScore = toInningsScore(activeInnings)

  return {
    matchId: match._id,
    title: match.title,
    teams: match.teams,
    currentInnings: match.currentInnings,
    battingTeamIndex: currentScore.battingTeamIndex,
    status: match.status,
    oversPerInnings: match.oversPerInnings,
    lastSeq: match.nextSeq,
    inningsScores,
    currentScore,
    overTotals,
    recentDeliveries: recentDescending.reverse() as BallRecord[],
  }
}

export async function listScoreboards(): Promise<Scoreboard[]> {
  const matches = await Match.find().sort({ _id: 1 }).lean()
  return Promise.all(matches.map((match) => getScoreboard(match as MatchRecord)))
}
