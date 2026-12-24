import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from '../config/env.js'
import {
  getGroqRetryAfterMs,
  GroqProviderError,
  requestGroqJson,
} from '../services/groq-client.js'

vi.mock('../config/env.js', () => ({
  env: {
    groqApiKey: 'test-groq-key',
    groqModel: 'openai/gpt-oss-20b',
    groqTimeoutMs: 30_000,
    chatModerationTimeoutMs: 20_000,
  },
}))

vi.mock('../services/groq-request-scheduler.js', async (importOriginal) => {
  const scheduler = await importOriginal<
    typeof import('../services/groq-request-scheduler.js')
  >()
  return {
    ...scheduler,
    groqRequestScheduler: new scheduler.GroqRequestScheduler({
      maxRequestsPerMinute: 100,
    }),
  }
})

function successfulResponse(content: string): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content } }] }),
    { status: 200 },
  )
}

describe('Groq client', () => {
  beforeEach(() => {
    env.groqApiKey = 'test-groq-key'
    env.groqModel = 'openai/gpt-oss-20b'
    env.groqTimeoutMs = 30_000
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('uses the configured model, timeout, and GPT-OSS-compatible JSON parameters', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    vi.mocked(fetch).mockResolvedValue(successfulResponse('{"ok":true}'))

    await expect(
      requestGroqJson([{ role: 'user', content: 'Test request' }]),
    ).resolves.toBe('{"ok":true}')

    const [url, options] = vi.mocked(fetch).mock.calls[0]!
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions')
    expect(options).toMatchObject({
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-groq-key',
        'Content-Type': 'application/json',
      },
    })
    expect(timeout).toHaveBeenCalledOnce()
    expect(timeout.mock.calls[0]?.[0]).toBeGreaterThan(0)
    expect(timeout.mock.calls[0]?.[0]).toBe(30_000)
    const body = JSON.parse(String(options?.body)) as {
      model: string
      temperature: number
      max_completion_tokens: number
      reasoning_effort: string
      response_format: { type: string }
    }
    expect(body).toMatchObject({
      model: 'openai/gpt-oss-20b',
      temperature: 0.6,
      max_completion_tokens: 512,
      reasoning_effort: 'low',
      response_format: { type: 'json_object' },
    })
  })

  it.each([
    [400, 'provider-request-rejected'],
    [401, 'provider-authentication-failed'],
    [404, 'provider-model-not-found'],
    [429, 'provider-rate-limited'],
    [502, 'provider-http-error'],
  ] as const)(
    'classifies HTTP %i without exposing provider response details',
    async (status, providerCode) => {
      const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      vi.mocked(fetch).mockResolvedValue(
        new Response('sensitive provider response body', { status }),
      )

      const error = await requestGroqJson([], {
        priority: 'commentary',
      }).catch((caught: unknown) => caught)

      expect(error).toBeInstanceOf(GroqProviderError)
      expect(error).toMatchObject({
        statusCode: 503,
        message: 'AI provider is unavailable',
        providerCode,
        providerStatus: status,
      })
      expect(logger).toHaveBeenCalledWith('Groq request failed', expect.objectContaining({
        code: providerCode,
        httpStatus: status,
        timeoutMs: 30_000,
        queueDepth: expect.any(Number),
        queuedCommentary: expect.any(Number),
        activeRequests: expect.any(Number),
        queueWaitMs: expect.any(Number),
        requestDurationMs: expect.any(Number),
      }))
      expect(JSON.stringify(logger.mock.calls)).not.toContain(
        'sensitive provider response body',
      )
    },
  )

  it('logs only safe structured details for invalid provider requests and never retries HTTP 400', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({
        error: {
          message: 'provider message must not be logged',
          type: 'invalid_request_error',
          code: 'unsupported_parameter',
          param: 'temperature',
        },
      }), {
        status: 400,
        headers: { 'x-request-id': 'req_safe-id-01' },
      }),
    )

    await expect(requestGroqJson([])).rejects.toMatchObject({
      providerCode: 'provider-request-rejected',
      providerStatus: 400,
      providerDetail: {
        type: 'invalid_request_error',
        code: 'unsupported_parameter',
        param: 'temperature',
        requestId: 'req_safe-id-01',
      },
    })
    expect(fetch).toHaveBeenCalledOnce()
    expect(logger).toHaveBeenCalledWith(
      'Groq request failed',
      expect.objectContaining({
        httpStatus: 400,
        providerErrorType: 'invalid_request_error',
        providerErrorCode: 'unsupported_parameter',
        providerErrorParameter: 'temperature',
      }),
    )
    expect(JSON.stringify(logger.mock.calls)).not.toContain(
      'provider message must not be logged',
    )
  })

  it('honors Retry-After before retrying and resolves after provider recovery', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.mocked(fetch)
      .mockResolvedValueOnce(
        new Response('rate limited', {
          status: 429,
          headers: { 'Retry-After': '0.75' },
        }),
      )
      .mockResolvedValueOnce(successfulResponse('{"ok":true}'))

    const result = requestGroqJson([
      { role: 'user', content: 'Retry test' },
    ])
    expect(fetch).toHaveBeenCalledTimes(1)

    await new Promise((resolve) => setTimeout(resolve, 600))
    expect(fetch).toHaveBeenCalledTimes(1)
    await expect(result).resolves.toBe('{"ok":true}')
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(logger).toHaveBeenCalledWith('Groq request failed', expect.objectContaining({
      code: 'provider-rate-limited',
      httpStatus: 429,
      timeoutMs: 30_000,
    }))
  })

  it('uses rate-limit reset headers when determining the retry delay', () => {
    const headers = new Headers({
      'Retry-After': '2',
      'x-ratelimit-remaining-requests': '3',
      'x-ratelimit-remaining-tokens': '0',
      'x-ratelimit-reset-requests': '2m59.56s',
      'x-ratelimit-reset-tokens': '4.5s',
    })

    expect(getGroqRetryAfterMs(headers, 1_000)).toBe(4_500)
  })

  it('backs off and recovers from a transient 5xx response', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response('temporary failure', { status: 503 }))
      .mockResolvedValueOnce(successfulResponse('{"ok":true}'))

    const result = requestGroqJson([
      { role: 'user', content: 'Recovery test' },
    ])
    expect(fetch).toHaveBeenCalledTimes(1)
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(fetch).toHaveBeenCalledTimes(1)
    await expect(result).resolves.toBe('{"ok":true}')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('classifies timeout failures without exposing low-level error messages', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.mocked(fetch).mockRejectedValue(
      Object.assign(new Error('request aborted'), { name: 'TimeoutError' }),
    )

    await expect(requestGroqJson([])).rejects.toMatchObject({
      statusCode: 503,
      message: 'AI provider is unavailable',
      providerCode: 'provider-timeout',
    })
    expect(logger).toHaveBeenCalledWith('Groq request failed', expect.objectContaining({
      code: 'provider-timeout',
      timeoutMs: 30_000,
      queueDepth: expect.any(Number),
      activeRequests: expect.any(Number),
      queueWaitMs: expect.any(Number),
      requestDurationMs: expect.any(Number),
    }))
  })

  it('classifies malformed provider envelopes', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ choices: [] }), { status: 200 }),
    )

    await expect(requestGroqJson([])).rejects.toMatchObject({
      statusCode: 503,
      providerCode: 'provider-invalid-response',
    })
    expect(logger).toHaveBeenCalledWith('Groq request failed', expect.objectContaining({
      code: 'provider-invalid-response',
      timeoutMs: 30_000,
      requestDurationMs: expect.any(Number),
    }))
  })
})
