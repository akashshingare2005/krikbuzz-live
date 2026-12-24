import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiShCricbuzzClient,
  ApiShProviderError,
  type ExternalMatchStatus,
  type ExternalMatchType,
} from '../services/apish-cricbuzz.service.js'

function jsonResponse(body: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

function matchList(matches: unknown[] = []) {
  return {
    status: 'live',
    type: 'all',
    count: matches.length,
    series: [],
    matches,
    cached: false,
    fetched_at: '2026-12-23T22:00:45.926Z',
    credits_used: 1,
  }
}

const sampleMatch = {
  match_id: 151657,
  series_id: 11913,
  series_name: 'India v Sri Lanka',
  description: '2nd T20I',
  format: 'T20',
  match_type: 'International',
  state: 'Preview',
  status: 'Match starts soon',
  team1: { id: 2, name: 'India', short_name: 'IND', innings: [] },
  team2: { id: 5, name: 'Sri Lanka', short_name: 'SL', innings: [] },
  venue: { id: 103, ground: 'Barabati Stadium', city: 'Cuttack' },
  raw: { privateLikePayload: 'must not be returned' },
}

describe('API.SH Cricbuzz adapter', () => {
  beforeEach(() => vi.restoreAllMocks())

  it.each(
    (['live', 'recent', 'upcoming'] as ExternalMatchStatus[])
      .flatMap((status) =>
        (['all', 'international', 'league', 'domestic', 'women'] as ExternalMatchType[])
          .map((type) => [status, type] as const),
      ),
  )('requests documented status=%s and type=%s filters', async (status, type) => {
    const calls: string[] = []
    const client = new ApiShCricbuzzClient({
      apiKey: 'test-key',
      fetchImpl: (async (input, init) => {
        calls.push(String(input))
        expect(new Headers(init?.headers).get('x-api-key')).toBe('test-key')
        return jsonResponse(matchList([sampleMatch]))
      }) as typeof fetch,
      sleep: async () => {},
    })

    const result = await client.listMatches(status, type)

    expect(result.status).toBe(status)
    expect(result.type).toBe(type)
    expect(result.matches).toHaveLength(1)
    const url = new URL(calls[0]!)
    expect(url.searchParams.get('status')).toBe(status)
    expect(url.searchParams.get('type')).toBe(type)
  })

  it('deduplicates matches by provider id and omits the provider raw payload', async () => {
    const client = new ApiShCricbuzzClient({
      apiKey: 'test-key',
      fetchImpl: (async () => jsonResponse(matchList([sampleMatch, sampleMatch]))) as typeof fetch,
      sleep: async () => {},
    })

    const result = await client.listMatches('live', 'international')

    expect(result.count).toBe(1)
    expect(result.matches[0]?.match_id).toBe(151657)
    expect(result.matches[0]).not.toHaveProperty('raw')
  })

  it('accepts empty match lists and optional provider fields', async () => {
    const client = new ApiShCricbuzzClient({
      apiKey: 'test-key',
      fetchImpl: (async () => jsonResponse(matchList([]))) as typeof fetch,
      sleep: async () => {},
    })

    const result = await client.listMatches('upcoming', 'women')

    expect(result.count).toBe(0)
    expect(result.matches).toEqual([])
  })

  it('fails clearly when the server-side API key is absent without making a request', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch
    const client = new ApiShCricbuzzClient({
      apiKey: '',
      fetchImpl,
    })

    await expect(client.listMatches('live', 'all')).rejects.toMatchObject({
      statusCode: 503,
      message: 'External Cricbuzz data is not configured',
    })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('caches the same response and serves it as stale if refresh fails', async () => {
    let now = Date.parse('2026-12-23T22:00:00.000Z')
    let requestCount = 0
    const client = new ApiShCricbuzzClient({
      apiKey: 'test-key',
      now: () => now,
      sleep: async () => {},
      fetchImpl: (async () => {
        requestCount += 1
        if (requestCount === 1) return jsonResponse(matchList([sampleMatch]))
        throw new Error('network unavailable')
      }) as typeof fetch,
    })

    const first = await client.listMatches('live', 'all')
    const cached = await client.listMatches('live', 'all')
    expect(first.freshness.cached).toBe(false)
    expect(cached.freshness.cached).toBe(true)
    expect(requestCount).toBe(1)

    now += 11_000
    const stale = await client.listMatches('live', 'all')
    expect(stale.freshness.stale).toBe(true)
    expect(stale.matches[0]?.match_id).toBe(151657)
    expect(requestCount).toBe(4)
  })

  it('honors Retry-After for a rate-limited response and then recovers', async () => {
    const delays: number[] = []
    let calls = 0
    const client = new ApiShCricbuzzClient({
      apiKey: 'test-key',
      fetchImpl: (async () => {
        calls += 1
        return calls === 1
          ? jsonResponse({ error: 'rate limited' }, 429, { 'Retry-After': '2' })
          : jsonResponse(matchList([sampleMatch]))
      }) as typeof fetch,
      sleep: async (milliseconds) => { delays.push(milliseconds) },
    })

    const result = await client.listMatches('live', 'all')

    expect(result.matches).toHaveLength(1)
    expect(calls).toBe(2)
    expect(delays).toEqual([2_000])
  })

  it('uses bounded exponential backoff with jitter for transient network failures', async () => {
    let calls = 0
    const delays: number[] = []
    const client = new ApiShCricbuzzClient({
      apiKey: 'test-key',
      random: () => 0.5,
      sleep: async (milliseconds) => { delays.push(milliseconds) },
      fetchImpl: (async () => {
        calls += 1
        if (calls < 3) throw new Error('network error')
        return jsonResponse(matchList([sampleMatch]))
      }) as typeof fetch,
    })

    await client.listMatches('live', 'all')

    expect(calls).toBe(3)
    expect(delays).toEqual([250, 450])
  })

  it('does not retry invalid 400 requests or expose provider error text', async () => {
    let calls = 0
    const client = new ApiShCricbuzzClient({
      apiKey: 'test-key',
      fetchImpl: (async () => {
        calls += 1
        return jsonResponse({ error: 'contains provider details' }, 400)
      }) as typeof fetch,
      sleep: async () => {},
    })

    await expect(client.listMatches('live', 'all')).rejects.toMatchObject({
      status: 400,
      code: 'provider-request-error',
      message: 'External match data is temporarily unavailable',
    })
    expect(calls).toBe(1)
  })

  it('bounds timeouts and reports a sanitized provider timeout', async () => {
    let calls = 0
    const client = new ApiShCricbuzzClient({
      apiKey: 'test-key',
      timeoutMs: 2,
      fetchImpl: (async () => {
        calls += 1
        return new Promise<Response>(() => {})
      }) as typeof fetch,
      sleep: async () => {},
    })

    await expect(client.listMatches('live', 'all')).rejects.toMatchObject({
      status: 504,
      code: 'provider-timeout',
    } satisfies Partial<ApiShProviderError>)
    expect(calls).toBe(3)
  })

  it('uses the documented match_id for all match detail endpoints', async () => {
    const calls: string[] = []
    const responses: Record<string, unknown> = {
      'match?match_id=151657': {
        match_id: 151657,
        team1: { id: 2, name: 'India' },
        raw: { hidden: true },
      },
      'scorecard?match_id=151657': {
        match_id: 151657,
        innings: [{
          innings_id: 2,
          batting_team: { id: 5, name: 'Sri Lanka' },
          score: 76,
          wickets: 1,
          overs: 6.4,
          run_rate: 11.25,
          batting: [{ player_id: 10, name: 'Batter', runs: 48, balls: 30, fours: 5, sixes: 2 }],
        }],
        raw: { hidden: true },
      },
      'commentary?match_id=151657': {
        match_id: 151657,
        items: [{ type: 'commentary', over: 6, text: 'Provider commentary text' }],
        next_cursor: 'older',
      },
      'overs?match_id=151657': {
        match_id: 151657,
        items: [{ innings_id: 2, over: 6, runs: 12, score: 76 }],
        next_cursor: 'older',
      },
      'squads?match_id=151657': {
        match_id: 151657,
        teams: [{ id: 5, name: 'Sri Lanka', players: { playing_xi: [{ id: 10, name: 'Batter' }] } }],
      },
    }
    const client = new ApiShCricbuzzClient({
      apiKey: 'test-key',
      fetchImpl: (async (input) => {
        const url = new URL(String(input))
        calls.push(url.pathname + url.search)
        const key = `${url.pathname.slice(url.pathname.lastIndexOf('/') + 1)}${url.search}`
        return jsonResponse(responses[key])
      }) as typeof fetch,
      sleep: async () => {},
    })

    const details = await client.getMatchDetails(151657)

    expect(details.match?.match_id).toBe(151657)
    expect(details.match).not.toHaveProperty('raw')
    expect(details.scorecard?.innings[0]?.batting?.[0]?.runs).toBe(48)
    expect(details.scorecard).not.toHaveProperty('raw')
    expect(details.commentary?.items[0]?.text).toBe('Provider commentary text')
    expect(details.overs?.items[0]?.runs).toBe(12)
    expect(details.squads?.teams[0]?.players?.playing_xi?.[0]?.name).toBe('Batter')
    expect(calls).toHaveLength(5)
    expect(calls.every((call) => call.includes('match_id=151657'))).toBe(true)
  })

  it('uses the returned commentary cursor for the next page request', async () => {
    let requestedUrl = ''
    const client = new ApiShCricbuzzClient({
      apiKey: 'test-key',
      fetchImpl: (async (input) => {
        requestedUrl = String(input)
        return jsonResponse({ match_id: 151657, innings: 1, items: [], next_cursor: null })
      }) as typeof fetch,
      sleep: async () => {},
    })

    await client.getCommentary(151657, 1, '2-1700410227474')

    const url = new URL(requestedUrl)
    expect(url.searchParams.get('match_id')).toBe('151657')
    expect(url.searchParams.get('innings')).toBe('1')
    expect(url.searchParams.get('cursor')).toBe('2-1700410227474')
  })

  it('uses the returned over-summary cursor for the next page request', async () => {
    let requestedUrl = ''
    const client = new ApiShCricbuzzClient({
      apiKey: 'test-key',
      fetchImpl: (async (input) => {
        requestedUrl = String(input)
        return jsonResponse({ match_id: 151657, innings: 2, items: [], next_cursor: null })
      }) as typeof fetch,
      sleep: async () => {},
    })

    await client.getOvers(151657, 2, '2-1700410227474')

    const url = new URL(requestedUrl)
    expect(url.searchParams.get('match_id')).toBe('151657')
    expect(url.searchParams.get('innings')).toBe('2')
    expect(url.searchParams.get('cursor')).toBe('2-1700410227474')
  })

  it('rejects a provider detail response for a different match id', async () => {
    const client = new ApiShCricbuzzClient({
      apiKey: 'test-key',
      fetchImpl: (async () =>
        jsonResponse({ match_id: 999, items: [], next_cursor: null })) as typeof fetch,
      sleep: async () => {},
    })

    await expect(client.getCommentary(151657)).rejects.toMatchObject({
      status: 502,
      code: 'provider-match-id-mismatch',
    })
  })
})
