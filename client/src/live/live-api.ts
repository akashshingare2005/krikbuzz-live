export type ExtraType = 'wide' | 'no-ball' | 'bye' | 'leg-bye'
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'run-out' | 'stumped'

export interface LiveBall {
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
  timestamp: string
}

export interface Team {
  name: string
  shortName: string
}

export interface InningsScore {
  number: number
  battingTeamIndex: number
  runs: number
  wickets: number
  legalBalls: number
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

export interface MatchScoreboard {
  matchId: string
  title: string
  teams: Team[]
  currentInnings: number
  battingTeamIndex: number
  status: string
  oversPerInnings: number
  lastSeq: number
  inningsScores: InningsScore[]
  currentScore: InningsScore
  overTotals: OverTotal[]
  recentDeliveries: LiveBall[]
}

export function isLiveBall(value: unknown): value is LiveBall {
  if (!value || typeof value !== 'object') return false
  const ball = value as Record<string, unknown>
  return (
    typeof ball.matchId === 'string' &&
    Number.isSafeInteger(ball.seq) &&
    Number.isSafeInteger(ball.innings) &&
    Number.isSafeInteger(ball.over) &&
    Number.isSafeInteger(ball.ball) &&
    Number.isSafeInteger(ball.batsmanRuns) &&
    Number.isSafeInteger(ball.extras) &&
    Array.isArray(ball.extraTypes) &&
    ball.extraTypes.every((type) =>
      ['wide', 'no-ball', 'bye', 'leg-bye'].includes(String(type)),
    ) &&
    Number.isSafeInteger(ball.totalRuns) &&
    typeof ball.wicket === 'boolean' &&
    (ball.wicketType === null ||
      ['bowled', 'caught', 'lbw', 'run-out', 'stumped'].includes(
        String(ball.wicketType),
      )) &&
    typeof ball.legalDelivery === 'boolean' &&
    typeof ball.timestamp === 'string'
  )
}

class LiveApiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LiveApiError'
  }
}

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? ''

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${API_BASE_URL}/api${path}`)
  const body = (await response.json().catch(() => null)) as
    | ({ error?: string } & T)
    | null

  if (!response.ok) {
    throw new LiveApiError(
      body && typeof body.error === 'string'
        ? body.error
        : `Request failed (${response.status})`,
    )
  }
  if (!body) throw new LiveApiError('The server returned an invalid response')
  return body
}

export async function fetchMatches(): Promise<MatchScoreboard[]> {
  const result = await getJson<{ matches: MatchScoreboard[] }>('/matches')
  return result.matches
}

export async function fetchBalls(
  matchId: string,
  since: number,
  limit = 500,
): Promise<LiveBall[]> {
  const query = new URLSearchParams({
    since: String(since),
    limit: String(limit),
  })
  const result = await getJson<{ balls: LiveBall[] }>(
    `/matches/${encodeURIComponent(matchId)}/balls?${query.toString()}`,
  )
  return result.balls
}

export function createMatchSocketUrl(matchId: string, since: number): string {
  const url = new URL(API_BASE_URL || window.location.origin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = '/ws'
  url.search = new URLSearchParams({
    matchId,
    since: String(since),
  }).toString()
  return url.toString()
}

export function formatBallLabel(ball: LiveBall): string {
  return `${ball.over}.${ball.ball}`
}

export function describeDelivery(ball: LiveBall): string {
  if (ball.wicket) return `Wicket · ${ball.wicketType ?? 'out'}`
  if (ball.extraTypes.includes('wide')) return `Wide · ${ball.totalRuns} extras`
  if (ball.extraTypes.includes('no-ball')) {
    const additional = ball.extraTypes
      .filter((type) => type !== 'no-ball')
      .map((type) => type.replace('-', ' '))
      .join(' + ')
    return additional
      ? `No-ball · ${additional} · ${ball.totalRuns} extras`
      : `No-ball · ${ball.totalRuns} extra`
  }
  if (ball.extraTypes.length > 0) {
    return `${ball.extraTypes[0]!.replace('-', ' ')} · ${ball.totalRuns} extras`
  }
  return ball.totalRuns === 0 ? 'Dot ball' : `${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'}`
}
