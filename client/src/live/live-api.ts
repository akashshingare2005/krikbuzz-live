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

export type ExternalMatchStatus = 'live' | 'recent' | 'upcoming'
export type ExternalMatchType = 'all' | 'international' | 'league' | 'domestic' | 'women'

export interface ExternalFreshness {
  source: 'api.sh-cricbuzz'
  fetchedAt: string
  cached: boolean
  stale: boolean
  creditsUsed?: number
}

export interface ExternalInningsSummary {
  innings_id?: number
  runs?: number | null
  wickets?: number | null
  overs?: number | string | null
}

export interface ExternalTeam {
  id?: number
  name?: string | null
  short_name?: string | null
  image?: string | null
  innings?: ExternalInningsSummary[]
}

export interface ExternalMatch {
  match_id: number
  series_id?: number | null
  series_name?: string | null
  description?: string | null
  format?: string | null
  match_type?: string | null
  start_time?: string | null
  state?: string | null
  state_title?: string | null
  status?: string | null
  team1?: ExternalTeam
  team2?: ExternalTeam
  venue?: { ground?: string | null; city?: string | null } | null
  url?: string | null
}

export interface ExternalMatchList {
  status: ExternalMatchStatus
  type: ExternalMatchType
  count: number
  series: Array<{
    seriesId: number
    seriesName: string
    matchType: string | null
    matchIds: number[]
  }>
  matches: ExternalMatch[]
  freshness: ExternalFreshness
}

export interface ExternalScorecardInnings {
  innings_id?: number
  batting_team?: { id?: number; name?: string | null; short_name?: string | null }
  bowling_team?: { id?: number; name?: string | null; short_name?: string | null }
  score?: number | null
  wickets?: number | null
  overs?: number | string | null
  run_rate?: number | null
  extras?: Record<string, number | null | undefined>
  batting?: Array<{
    player_id?: number
    name?: string | null
    runs?: number | null
    balls?: number | null
    fours?: number | null
    sixes?: number | null
    dismissal?: string | null
  }>
  bowling?: Array<{
    player_id?: number
    name?: string | null
    overs?: number | string | null
    maidens?: number | null
    runs?: number | null
    wickets?: number | null
    economy?: number | null
  }>
}

export interface ExternalCommentaryItem {
  type?: string | null
  innings_id?: number | null
  over?: number | string | null
  time?: string | null
  text?: string | null
  events?: string[]
  team?: string | null
}

export interface ExternalOverItem {
  innings_id?: number
  over?: number
  runs?: number | null
  score?: number | null
  wickets?: number | null
  summary?: string | null
  team?: string | null
}

export interface ExternalSquadTeam {
  id?: number
  name?: string | null
  short_name?: string | null
  players?: {
    playing_xi?: Array<{ id?: number; name?: string | null; role?: string | null; image?: string | null }>
    bench?: Array<{ id?: number; name?: string | null; role?: string | null; image?: string | null }>
    support_staff?: Array<{ id?: number; name?: string | null; role?: string | null; image?: string | null }>
  }
}

export interface ExternalMatchDetails {
  match: ExternalMatch & {
    mini_score?: Record<string, unknown> | null
  } | null
  scorecard: {
    status?: string | null
    innings: ExternalScorecardInnings[]
  } | null
  commentary: {
    items: ExternalCommentaryItem[]
    next_cursor?: string | null
  } | null
  overs: {
    items: ExternalOverItem[]
    next_cursor?: string | null
  } | null
  squads: { teams: ExternalSquadTeam[] } | null
  freshness: ExternalFreshness
}

export type PredictionBucket = '0-5' | '6-10' | '11+'

export interface MyPrediction {
  id: string
  innings: number
  over: number
  bucket: PredictionBucket
  points: number
  status: 'pending' | 'scored' | 'void'
  actualRuns: number | null
  createdAt: string
}

export interface PredictionState {
  prediction: MyPrediction | null
  locked: boolean
  lockReason: string | null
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

export interface ChatMessage {
  id: string
  matchId: string
  user: { id: string; name: string }
  text: string
  timestamp: string
}

export interface ChatHistoryPage {
  messages: ChatMessage[]
  nextCursor: string | null
}

export interface BallCommentary {
  matchId: string
  seq: number
  status: 'pending' | 'processing' | 'generated' | 'failed'
  source: 'live' | 'ai'
  commentary: string | null
  updatedAt: string
}

export interface CommentaryEvent
  extends Omit<BallCommentary, 'updatedAt'> {
  type: 'commentary'
  timestamp: string
}

export class LiveApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'LiveApiError'
    this.status = status
  }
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

export function isChatMessage(value: unknown): value is ChatMessage & { type: 'chat' } {
  if (!value || typeof value !== 'object') return false
  const message = value as Record<string, unknown>
  if (!message.user || typeof message.user !== 'object') return false
  const user = message.user as Record<string, unknown>
  return (
    message.type === 'chat' &&
    typeof message.id === 'string' &&
    typeof message.matchId === 'string' &&
    typeof message.text === 'string' &&
    typeof message.timestamp === 'string' &&
    typeof user.id === 'string' &&
    typeof user.name === 'string'
  )
}

export function isCommentaryEvent(
  value: unknown,
): value is CommentaryEvent {
  if (!value || typeof value !== 'object') return false
  const commentary = value as Record<string, unknown>
  return (
    commentary.type === 'commentary' &&
    typeof commentary.matchId === 'string' &&
    Number.isSafeInteger(commentary.seq) &&
    ['pending', 'processing', 'generated', 'failed'].includes(
      String(commentary.status),
    ) &&
    ['live', 'ai'].includes(String(commentary.source)) &&
    (commentary.commentary === null ||
      typeof commentary.commentary === 'string') &&
    typeof commentary.timestamp === 'string'
  )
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
      response.status,
    )
  }
  if (!body) throw new LiveApiError('The server returned an invalid response', response.status)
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

export async function fetchPredictionState(
  matchId: string,
  innings: number,
  over: number,
  token: string,
): Promise<PredictionState> {
  const query = new URLSearchParams({
    innings: String(innings),
    over: String(over),
  })
  const response = await fetch(
    `${API_BASE_URL}/api/matches/${encodeURIComponent(matchId)}/predictions/me?${query}`,
    { headers: { Authorization: `Bearer ${token}` } },
  )
  const body = (await response.json().catch(() => null)) as
    | (PredictionState & { error?: string })
    | null
  if (!response.ok || !body) {
    throw new LiveApiError(
      body?.error ?? `Request failed (${response.status})`,
      response.status,
    )
  }
  return body
}

export async function fetchMyPredictions(
  matchId: string,
  token: string,
): Promise<MyPrediction[]> {
  const response = await fetch(
    `${API_BASE_URL}/api/matches/${encodeURIComponent(matchId)}/predictions/mine`,
    { headers: { Authorization: `Bearer ${token}` } },
  )
  const body = (await response.json().catch(() => null)) as
    | ({ predictions: MyPrediction[]; error?: string })
    | null
  if (!response.ok || !body) {
    throw new LiveApiError(
      body?.error ?? `Request failed (${response.status})`,
      response.status,
    )
  }
  return body.predictions
}

export async function submitPrediction(
  matchId: string,
  innings: number,
  over: number,
  bucket: PredictionBucket,
  token: string,
): Promise<MyPrediction> {
  const response = await fetch(
    `${API_BASE_URL}/api/matches/${encodeURIComponent(matchId)}/predictions`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ innings, over, bucket }),
    },
  )
  const body = (await response.json().catch(() => null)) as
    | ({ prediction: MyPrediction; error?: string })
    | null
  if (!response.ok || !body) {
    throw new LiveApiError(
      body?.error ?? `Request failed (${response.status})`,
      response.status,
    )
  }
  return body.prediction
}

export async function fetchLeaderboard(
  matchId: string,
): Promise<LeaderboardEntry[]> {
  const result = await getJson<{ leaderboard: LeaderboardEntry[] }>(
    `/matches/${encodeURIComponent(matchId)}/leaderboard`,
  )
  return result.leaderboard
}

export async function fetchChatHistory(
  matchId: string,
  token: string,
  before?: string,
): Promise<ChatHistoryPage> {
  const query = new URLSearchParams({ limit: '50' })
  if (before) query.set('before', before)
  const response = await fetch(
    `${API_BASE_URL}/api/matches/${encodeURIComponent(matchId)}/chat?${query}`,
    { headers: { Authorization: `Bearer ${token}` } },
  )
  const body = (await response.json().catch(() => null)) as
    | (ChatHistoryPage & { error?: string })
    | null
  if (!response.ok || !body) {
    throw new LiveApiError(
      body?.error ?? `Request failed (${response.status})`,
      response.status,
    )
  }
  return body
}

export async function sendChatMessage(
  matchId: string,
  text: string,
  token: string,
): Promise<ChatMessage> {
  const response = await fetch(
    `${API_BASE_URL}/api/matches/${encodeURIComponent(matchId)}/chat`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ text }),
    },
  )
  const body = (await response.json().catch(() => null)) as
    | ({ message: ChatMessage; error?: string })
    | null
  if (!response.ok || !body) {
    throw new LiveApiError(
      body?.error ?? `Request failed (${response.status})`,
      response.status,
    )
  }
  return body.message
}

export async function fetchCommentary(
  matchId: string,
  since: number,
  limit = 100,
): Promise<BallCommentary[]> {
  const query = new URLSearchParams({
    since: String(since),
    limit: String(limit),
  })
  const result = await getJson<{ commentary: BallCommentary[] }>(
    `/matches/${encodeURIComponent(matchId)}/commentary?${query}`,
  )
  return result.commentary
}

export async function askMatch(
  matchId: string,
  question: string,
  token: string,
): Promise<string> {
  const response = await fetch(
    `${API_BASE_URL}/api/matches/${encodeURIComponent(matchId)}/ask`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ question }),
    },
  )
  const body = (await response.json().catch(() => null)) as
    | ({ answer: string; error?: string })
    | null
  if (!response.ok || !body || typeof body.answer !== 'string') {
    throw new LiveApiError(
      body?.error ?? `Request failed (${response.status})`,
      response.status,
    )
  }
  return body.answer
}

export async function fetchExternalMatches(
  status: ExternalMatchStatus,
  type: ExternalMatchType,
): Promise<ExternalMatchList> {
  const query = new URLSearchParams({ status, type })
  return getJson<ExternalMatchList>(`/external/matches?${query}`)
}

export async function fetchExternalMatchDetails(
  matchId: number,
): Promise<ExternalMatchDetails> {
  return getJson<ExternalMatchDetails>(`/external/matches/${matchId}`)
}

export async function fetchExternalCommentary(
  matchId: number,
  cursor: string,
): Promise<{
  commentary: ExternalCommentaryItem[]
  nextCursor: string | null
}> {
  const query = new URLSearchParams({ cursor })
  return getJson(`/external/matches/${matchId}/commentary?${query}`)
}

export async function fetchExternalOvers(
  matchId: number,
  cursor: string,
): Promise<{ overs: ExternalOverItem[]; nextCursor: string | null }> {
  const query = new URLSearchParams({ cursor })
  return getJson(`/external/matches/${matchId}/overs?${query}`)
}

export async function askExternalMatch(
  matchId: string,
  question: string,
  token: string,
): Promise<string> {
  const response = await fetch(
    `${API_BASE_URL}/api/external/matches/${encodeURIComponent(matchId)}/ask`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ question }),
    },
  )
  const body = (await response.json().catch(() => null)) as
    | ({ answer: string; error?: string })
    | null
  if (!response.ok || !body || typeof body.answer !== 'string') {
    throw new LiveApiError(
      body?.error ?? `Request failed (${response.status})`,
      response.status,
    )
  }
  return body.answer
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
