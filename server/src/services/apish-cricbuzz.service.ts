import { env } from '../config/env.js'
import { HttpError } from '../middleware/error-handler.js'
import {
  commentarySchema,
  matchInfoSchema,
  matchListSchema,
  oversSchema,
  scorecardSchema,
  squadsSchema,
  type ApiShCommentary,
  type ApiShMatch,
  type ApiShMatchInfo,
  type ApiShOvers,
  type ApiShScorecard,
  type ApiShSquads,
} from './apish-cricbuzz.schemas.js'

export type ExternalMatchStatus = 'live' | 'recent' | 'upcoming'
export type ExternalMatchType = 'all' | 'international' | 'league' | 'domestic' | 'women'

export interface ExternalFreshness {
  source: 'api.sh-cricbuzz'
  fetchedAt: string
  cached: boolean
  stale: boolean
  creditsUsed?: number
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
  matches: ApiShMatch[]
  freshness: ExternalFreshness
}

export interface ExternalMatchDetails {
  match: ApiShMatchInfo | null
  scorecard: ApiShScorecard | null
  commentary: ApiShCommentary | null
  overs: ApiShOvers | null
  squads: ApiShSquads | null
  freshness: ExternalFreshness
  sections: Record<string, ExternalFreshness | null>
}

export class ApiShProviderError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly endpoint: string,
  ) {
    super('External match data is temporarily unavailable')
    this.name = 'ApiShProviderError'
  }
}

interface ApiShCacheEntry {
  value: unknown
  fetchedAt: string
  expiresAt: number
  staleUntil: number
  providerCached?: boolean
  creditsUsed?: number
}

interface ApiShClientOptions {
  apiKey?: string
  baseUrl?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
  now?: () => number
  sleep?: (milliseconds: number) => Promise<void>
  random?: () => number
  cache?: Map<string, ApiShCacheEntry>
}

interface LoadedResource<T> {
  value: T
  freshness: ExternalFreshness
}

type Schema<T> = {
  safeParse(value: unknown): { success: true; data: T } | { success: false }
}

const BASE_URL = 'https://api.api.sh/cricbuzz/v1'
const CACHE_LIMIT = 300
const STALE_RETENTION_MS = 24 * 60 * 60 * 1000
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504])

function parseRetryAfter(value: string | null, now: number): number | undefined {
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, 5_000)
  }
  const date = Date.parse(value)
  return Number.isNaN(date) ? undefined : Math.max(0, Math.min(date - now, 5_000))
}

function errorCodeForStatus(status: number): string {
  if (status === 401 || status === 403) return 'provider-auth'
  if (status === 402) return 'provider-credits'
  if (status === 404) return 'provider-not-found'
  if (status === 429) return 'provider-rate-limit'
  if (status >= 500) return 'provider-server-error'
  return 'provider-request-error'
}

function normalizedParams(params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params).sort(([left], [right]) =>
    left.localeCompare(right),
  )) {
    if (value !== undefined) query.set(key, String(value))
  }
  return query.toString()
}

function providerFetchedAt(value: unknown, fallback: string): string {
  if (
    typeof value === 'object' &&
    value !== null &&
    'fetched_at' in value &&
    typeof value.fetched_at === 'string' &&
    !Number.isNaN(Date.parse(value.fetched_at))
  ) {
    return value.fetched_at
  }
  return fallback
}

function providerCredits(value: unknown): number | undefined {
  if (
    typeof value === 'object' &&
    value !== null &&
    'credits_used' in value &&
    typeof value.credits_used === 'number'
  ) {
    return value.credits_used
  }
  return undefined
}

function providerCached(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'cached' in value &&
    value.cached === true
  )
}

function removeRawFields<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => removeRawFields(item)) as T
  }
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'raw')
      .map(([key, item]) => [key, removeRawFields(item)]),
  ) as T
}

export class ApiShCricbuzzClient {
  private readonly cache: Map<string, ApiShCacheEntry>
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number
  private readonly sleep: (milliseconds: number) => Promise<void>
  private readonly random: () => number

  constructor(private readonly options: ApiShClientOptions = {}) {
    this.cache = options.cache ?? new Map()
    this.fetchImpl = options.fetchImpl ?? fetch
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? ((milliseconds) =>
      new Promise((resolve) => setTimeout(resolve, milliseconds)))
    this.random = options.random ?? Math.random
  }

  async listMatches(
    status: ExternalMatchStatus,
    type: ExternalMatchType,
  ): Promise<ExternalMatchList> {
    const resource = await this.load(
      'matches',
      { status, type },
      matchListSchema,
      status === 'live' ? 10_000 : 60_000,
    )
    const byId = new Map<number, ApiShMatch>()
    for (const match of resource.value.matches) byId.set(match.match_id, match)
    const seriesById = new Map<number, ExternalMatchList['series'][number]>()
    for (const series of resource.value.series ?? []) {
      seriesById.set(series.series_id, {
        seriesId: series.series_id,
        seriesName: series.series_name,
        matchType: series.match_type ?? null,
        matchIds: [...new Set(series.match_ids)],
      })
    }
    return {
      status,
      type,
      count: byId.size,
      series: [...seriesById.values()],
      matches: [...byId.values()],
      freshness: {
        ...resource.freshness,
      },
    }
  }

  async getMatchDetails(matchId: number): Promise<ExternalMatchDetails> {
    const resources = await Promise.all([
      this.optionalResource('match', { match_id: matchId }, matchInfoSchema, 30_000),
      this.optionalResource('scorecard', { match_id: matchId }, scorecardSchema, 30_000),
      this.optionalResource('commentary', { match_id: matchId }, commentarySchema, 10_000),
      this.optionalResource('overs', { match_id: matchId }, oversSchema, 30_000),
      this.optionalResource('squads', { match_id: matchId }, squadsSchema, 60 * 60_000),
    ])
    const [match, scorecard, commentary, overs, squads] = resources
    const sectionList = [match, scorecard, commentary, overs, squads]
    const available = sectionList.filter((section) => section !== null)
    if (available.length === 0) {
      throw new ApiShProviderError(404, 'provider-not-found', 'match')
    }
    const fetchedAt = available
      .map((section) => section.freshness.fetchedAt)
      .sort()
      .at(-1)!
    return {
      match: match?.value as ApiShMatchInfo | null,
      scorecard: scorecard?.value as ApiShScorecard | null,
      commentary: commentary?.value as ApiShCommentary | null,
      overs: overs?.value as ApiShOvers | null,
      squads: squads?.value as ApiShSquads | null,
      freshness: {
        source: 'api.sh-cricbuzz',
        fetchedAt,
        cached: available.every((section) => section.freshness.cached),
        stale: available.some((section) => section.freshness.stale),
        creditsUsed: available.reduce(
          (total, section) => total + (section.freshness.creditsUsed ?? 0),
          0,
        ),
      },
      sections: {
        match: match?.freshness ?? null,
        scorecard: scorecard?.freshness ?? null,
        commentary: commentary?.freshness ?? null,
        overs: overs?.freshness ?? null,
        squads: squads?.freshness ?? null,
      },
    }
  }

  async getCommentary(
    matchId: number,
    innings?: number,
    cursor?: string,
  ): Promise<LoadedResource<ApiShCommentary>> {
    return this.load(
      'commentary',
      { match_id: matchId, innings, cursor },
      commentarySchema,
      cursor ? 60 * 60_000 : 10_000,
    )
  }

  async getOvers(
    matchId: number,
    innings?: number,
    cursor?: string,
  ): Promise<LoadedResource<ApiShOvers>> {
    return this.load(
      'overs',
      { match_id: matchId, innings, cursor },
      oversSchema,
      cursor ? 60 * 60_000 : 30_000,
    )
  }

  clearCache(): void {
    this.cache.clear()
  }

  private async optionalResource<T>(
    endpoint: string,
    params: Record<string, string | number | undefined>,
    schema: Schema<T>,
    ttlMs: number,
  ): Promise<LoadedResource<T> | null> {
    try {
      return await this.load(endpoint, params, schema, ttlMs)
    } catch (error) {
      if (error instanceof ApiShProviderError && error.status === 404) return null
      throw error
    }
  }

  private async load<T>(
    endpoint: string,
    params: Record<string, string | number | undefined>,
    schema: Schema<T>,
    ttlMs: number,
  ): Promise<LoadedResource<T>> {
    const key = `${endpoint}?${normalizedParams(params)}`
    const cached = this.cache.get(key)
    const now = this.now()
    if (cached && cached.expiresAt > now) {
      const parsedCache = schema.safeParse(cached.value)
      if (parsedCache.success) {
        return {
          value: removeRawFields(parsedCache.data),
          freshness: this.freshness(cached, true, false),
        }
      }
      this.cache.delete(key)
    }

    try {
      const response = await this.request(endpoint, params)
      const body: unknown = await response.json().catch(() => {
        throw new ApiShProviderError(502, 'provider-invalid-json', endpoint)
      })
      const parsed = schema.safeParse(body)
      if (!parsed.success) {
        throw new ApiShProviderError(502, 'provider-invalid-response', endpoint)
      }
      if (
        typeof parsed.data === 'object' &&
        parsed.data !== null &&
        'match_id' in parsed.data &&
        typeof params.match_id === 'number' &&
        parsed.data.match_id !== params.match_id
      ) {
        throw new ApiShProviderError(502, 'provider-match-id-mismatch', endpoint)
      }
      const receivedAt = new Date(this.now()).toISOString()
      const creditsUsed = providerCredits(body)
      const entry: ApiShCacheEntry = {
        value: body,
        fetchedAt: providerFetchedAt(body, receivedAt),
        expiresAt: this.now() + ttlMs,
        staleUntil: this.now() + STALE_RETENTION_MS,
        ...(providerCached(body) ? { providerCached: true } : {}),
        ...(creditsUsed !== undefined ? { creditsUsed } : {}),
      }
      this.saveCache(key, entry)
      return {
        value: removeRawFields(parsed.data),
        freshness: this.freshness(entry, false, false),
      }
    } catch (error) {
      if (cached && cached.staleUntil > this.now()) {
        const parsedCache = schema.safeParse(cached.value)
        if (parsedCache.success) {
          return {
            value: parsedCache.data,
            freshness: this.freshness(cached, true, true),
          }
        }
      }
      if (error instanceof HttpError) throw error
      if (error instanceof ApiShProviderError) throw error
      throw new ApiShProviderError(503, 'provider-network-error', endpoint)
    }
  }

  private async request(
    endpoint: string,
    params: Record<string, string | number | undefined>,
  ): Promise<Response> {
    const apiKey = this.options.apiKey ?? env.apishApiKey
    if (!apiKey) throw new HttpError(503, 'External Cricbuzz data is not configured')

    const baseUrl = this.options.baseUrl ?? BASE_URL
    const url = `${baseUrl}/${endpoint}?${normalizedParams(params)}`
    const timeoutMs = this.options.timeoutMs ?? env.apishTimeoutMs

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const controller = new AbortController()
      let timeoutId: ReturnType<typeof setTimeout> | undefined
      try {
        const timeout = new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            controller.abort()
            reject(new ApiShProviderError(504, 'provider-timeout', endpoint))
          }, timeoutMs)
        })
        const response = await Promise.race([
          this.fetchImpl(url, {
            headers: { 'x-api-key': apiKey, Accept: 'application/json' },
            signal: controller.signal,
          }),
          timeout,
        ])
        if (response.ok) return response
        const providerError = new ApiShProviderError(
          response.status,
          errorCodeForStatus(response.status),
          endpoint,
        )
        if (!RETRYABLE_STATUSES.has(response.status) || attempt === 2) {
          this.logProviderFailure(providerError)
          throw providerError
        }
        const retryAfter = parseRetryAfter(
          response.headers.get('retry-after'),
          this.now(),
        )
        await this.sleep(retryAfter ?? this.backoffMs(attempt))
      } catch (error) {
        if (error instanceof ApiShProviderError) {
          if (error.code === 'provider-timeout' && attempt < 2) {
            await this.sleep(this.backoffMs(attempt))
            continue
          }
          this.logProviderFailure(error)
          throw error
        }
        const networkError = new ApiShProviderError(503, 'provider-network-error', endpoint)
        if (attempt === 2) {
          this.logProviderFailure(networkError)
          throw networkError
        }
        await this.sleep(this.backoffMs(attempt))
      } finally {
        if (timeoutId) clearTimeout(timeoutId)
      }
    }
    throw new ApiShProviderError(503, 'provider-server-error', endpoint)
  }

  private freshness(
    entry: ApiShCacheEntry,
    cached: boolean,
    stale: boolean,
  ): ExternalFreshness {
    return {
      source: 'api.sh-cricbuzz',
      fetchedAt: entry.fetchedAt,
      cached: cached || entry.providerCached === true,
      stale,
      ...(entry.creditsUsed !== undefined
        ? { creditsUsed: entry.creditsUsed }
        : {}),
    }
  }

  private backoffMs(attempt: number): number {
    const exponential = Math.min(200 * 2 ** attempt, 1_000)
    return exponential + Math.floor(this.random() * 101)
  }

  private saveCache(key: string, entry: ApiShCacheEntry): void {
    if (this.cache.size >= CACHE_LIMIT) {
      const firstKey = this.cache.keys().next().value
      if (firstKey !== undefined) this.cache.delete(firstKey)
    }
    this.cache.set(key, entry)
  }

  private logProviderFailure(error: ApiShProviderError): void {
    if (env.nodeEnv === 'test') return
    console.warn('[api.sh] Cricbuzz request failed', {
      endpoint: error.endpoint,
      status: error.status,
      code: error.code,
    })
  }
}

export const apiShCricbuzz = new ApiShCricbuzzClient()

export async function listExternalMatches(
  status: ExternalMatchStatus,
  type: ExternalMatchType,
): Promise<ExternalMatchList> {
  return apiShCricbuzz.listMatches(status, type)
}

export async function getExternalMatchDetails(
  matchId: number,
): Promise<ExternalMatchDetails> {
  return apiShCricbuzz.getMatchDetails(matchId)
}

export async function getExternalMatchCommentary(
  matchId: number,
  innings?: number,
  cursor?: string,
): Promise<LoadedResource<ApiShCommentary>> {
  return apiShCricbuzz.getCommentary(matchId, innings, cursor)
}

export async function getExternalMatchOvers(
  matchId: number,
  innings?: number,
  cursor?: string,
): Promise<LoadedResource<ApiShOvers>> {
  return apiShCricbuzz.getOvers(matchId, innings, cursor)
}
