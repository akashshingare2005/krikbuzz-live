import { z } from 'zod'
import { env } from '../config/env.js'
import { HttpError } from '../middleware/error-handler.js'
import {
  GroqQueueError,
  groqRequestScheduler,
  type GroqRequestPriority,
  type GroqSchedulerDiagnostics,
} from './groq-request-scheduler.js'

export interface GroqMessage {
  role: 'system' | 'user'
  content: string
}

export interface GroqRequestOptions {
  timeoutMs?: number
  priority?: GroqRequestPriority
}

interface GroqProviderDetail {
  type?: string
  code?: string
  param?: string
  requestId?: string
  remainingRequests?: string
  remainingTokens?: string
}

export type GroqProviderErrorCode =
  | 'provider-unconfigured'
  | 'provider-model-not-found'
  | 'provider-authentication-failed'
  | 'provider-rate-limited'
  | 'provider-request-rejected'
  | 'provider-http-error'
  | 'provider-timeout'
  | 'provider-network-error'
  | 'provider-invalid-response'
  | 'provider-queue-full'
  | 'provider-queue-timeout'

export class GroqProviderError extends HttpError {
  constructor(
    public readonly providerCode: GroqProviderErrorCode,
    public readonly providerStatus?: number,
    public readonly retryAfterMs?: number,
    public readonly diagnostics?: GroqSchedulerDiagnostics,
    public readonly providerDetail?: GroqProviderDetail,
  ) {
    super(503, 'AI provider is unavailable')
    this.name = 'GroqProviderError'
  }
}

function safeProviderField(value: unknown): string | undefined {
  return typeof value === 'string'
    && value.length <= 100
    && /^[A-Za-z0-9_./:-]+$/.test(value)
    ? value
    : undefined
}

async function readProviderDetail(response: Response): Promise<GroqProviderDetail | undefined> {
  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    payload = undefined
  }
  const providerError = typeof payload === 'object'
    && payload !== null
    && 'error' in payload
    && typeof payload.error === 'object'
    && payload.error !== null
    ? payload.error
    : undefined
  const errorRecord = providerError as Record<string, unknown> | undefined
  const requestId = safeProviderField(response.headers.get('x-request-id'))
  const type = safeProviderField(errorRecord?.type)
  const code = safeProviderField(errorRecord?.code)
  const param = safeProviderField(errorRecord?.param)
  const remainingRequests = safeProviderField(
    response.headers.get('x-ratelimit-remaining-requests'),
  )
  const remainingTokens = safeProviderField(
    response.headers.get('x-ratelimit-remaining-tokens'),
  )
  const detail: GroqProviderDetail = {
    ...(type ? { type } : {}),
    ...(code ? { code } : {}),
    ...(param ? { param } : {}),
    ...(requestId ? { requestId } : {}),
    ...(remainingRequests ? { remainingRequests } : {}),
    ...(remainingTokens ? { remainingTokens } : {}),
  }
  return Object.keys(detail).length > 0 ? detail : undefined
}

const groqResponseSchema = z.object({
  choices: z.array(
    z.object({
      message: z.object({ content: z.string().nullable() }),
    }),
  ),
})

function providerErrorCode(status: number): GroqProviderErrorCode {
  if (status === 400) return 'provider-request-rejected'
  if (status === 401 || status === 403) return 'provider-authentication-failed'
  if (status === 404) return 'provider-model-not-found'
  if (status === 429) return 'provider-rate-limited'
  return 'provider-http-error'
}

function parseDuration(value: string | null): number | undefined {
  if (!value) return undefined
  const parsed = Number(value)
  if (Number.isFinite(parsed) && parsed >= 0) {
    return Math.min(parsed * 1_000, 24 * 60 * 60 * 1_000)
  }

  const duration = value.match(
    /^\s*(?:(\d+(?:\.\d+)?)h)?\s*(?:(\d+(?:\.\d+)?)m)?\s*(?:(\d+(?:\.\d+)?)s)?\s*$/i,
  )
  if (!duration || !duration[0].trim()) return undefined
  const milliseconds =
    Number(duration[1] ?? 0) * 3_600_000 +
    Number(duration[2] ?? 0) * 60_000 +
    Number(duration[3] ?? 0) * 1_000
  return Math.min(milliseconds, 24 * 60 * 60 * 1_000)
}

function parseRetryAfter(
  value: string | null,
  now: number,
): number | undefined {
  if (!value) return undefined
  const duration = parseDuration(value)
  if (duration !== undefined) return duration
  const date = Date.parse(value)
  if (Number.isNaN(date)) return undefined
  return Math.min(Math.max(0, date - now), 24 * 60 * 60 * 1_000)
}

export function getGroqRetryAfterMs(
  headers: Headers,
  now = Date.now(),
): number | undefined {
  const retryAfter = parseRetryAfter(headers.get('retry-after'), now)
  const requestRemainingHeader = headers.get('x-ratelimit-remaining-requests')
  const tokenRemainingHeader = headers.get('x-ratelimit-remaining-tokens')
  const requestRemaining =
    requestRemainingHeader === null ? undefined : Number(requestRemainingHeader)
  const tokenRemaining =
    tokenRemainingHeader === null ? undefined : Number(tokenRemainingHeader)
  const requestReset = parseDuration(headers.get('x-ratelimit-reset-requests'))
  const tokenReset = parseDuration(headers.get('x-ratelimit-reset-tokens'))
  const quotaResets = [
    ...(requestRemaining === 0 && requestReset !== undefined
      ? [requestReset]
      : []),
    ...(tokenRemaining === 0 && tokenReset !== undefined ? [tokenReset] : []),
  ]
  const fallbackResets =
    quotaResets.length > 0
      ? quotaResets
      : [requestReset, tokenReset].filter(
          (reset): reset is number => reset !== undefined,
        )
  const headerDelay =
    fallbackResets.length === 0
      ? undefined
      : quotaResets.length > 0
        ? Math.max(...fallbackResets)
        : Math.min(...fallbackResets)
  if (retryAfter === undefined) return headerDelay
  return headerDelay === undefined
    ? retryAfter
    : Math.max(retryAfter, headerDelay)
}

export function getGroqRetryDelayMs(
  attempt: number,
  retryAfterMs = 0,
  random = Math.random(),
): number {
  const ceiling = Math.min(30_000, 1_000 * 2 ** Math.max(0, attempt - 1))
  const jitteredBackoff = Math.floor(ceiling * (0.5 + random * 0.5))
  return Math.max(jitteredBackoff, retryAfterMs)
}

function reportProviderFailure(error: GroqProviderError): void {
  console.error('Groq request failed', {
    code: error.providerCode,
    ...(error.providerStatus === undefined
      ? {}
      : { httpStatus: error.providerStatus }),
    ...(error.diagnostics?.timeoutMs === undefined
      ? {}
      : { timeoutMs: error.diagnostics.timeoutMs }),
    ...(error.diagnostics?.queueDepth === undefined
      ? {}
      : { queueDepth: error.diagnostics.queueDepth }),
    ...(error.diagnostics?.queuedCommentary === undefined
      ? {}
      : { queuedCommentary: error.diagnostics.queuedCommentary }),
    ...(error.diagnostics?.requestStartsLastMinute === undefined
      ? {}
      : { requestStartsLastMinute: error.diagnostics.requestStartsLastMinute }),
    ...(error.diagnostics?.commentaryStartsLastMinute === undefined
      ? {}
      : { commentaryStartsLastMinute: error.diagnostics.commentaryStartsLastMinute }),
    ...(error.diagnostics?.activeRequests === undefined
      ? {}
      : { activeRequests: error.diagnostics.activeRequests }),
    ...(error.diagnostics?.queueWaitMs === undefined
      ? {}
      : { queueWaitMs: error.diagnostics.queueWaitMs }),
    ...(error.diagnostics?.requestDurationMs === undefined
      ? {}
      : { requestDurationMs: error.diagnostics.requestDurationMs }),
    ...(error.providerDetail?.type ? { providerErrorType: error.providerDetail.type } : {}),
    ...(error.providerDetail?.code ? { providerErrorCode: error.providerDetail.code } : {}),
    ...(error.providerDetail?.param ? { providerErrorParameter: error.providerDetail.param } : {}),
    ...(error.providerDetail?.requestId ? { providerRequestId: error.providerDetail.requestId } : {}),
    ...(error.providerDetail?.remainingRequests
      ? { remainingRequests: error.providerDetail.remainingRequests }
      : {}),
    ...(error.providerDetail?.remainingTokens
      ? { remainingTokens: error.providerDetail.remainingTokens }
      : {}),
  })
}

function toProviderError(error: unknown): GroqProviderError {
  if (error instanceof GroqProviderError) return error
  if (error instanceof GroqQueueError) {
    return new GroqProviderError(error.code, undefined, undefined, error.diagnostics)
  }
  return new GroqProviderError('provider-network-error')
}

async function requestGroqJsonOnce(
  messages: GroqMessage[],
  timeoutMs: number,
  schedulerDiagnostics: GroqSchedulerDiagnostics,
): Promise<string> {
  let response: Response
  const requestStartedAt = Date.now()
  const withDuration = (): GroqSchedulerDiagnostics => ({
    ...schedulerDiagnostics,
    timeoutMs,
    requestDurationMs: Math.max(0, Date.now() - requestStartedAt),
  })
  try {
    response = await fetch(
      'https://api.groq.com/openai/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.groqApiKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          model: env.groqModel,
          temperature: 0.6,
          max_completion_tokens: 512,
          reasoning_effort: 'low',
          response_format: { type: 'json_object' },
          messages,
        }),
      },
    )
  } catch (error) {
    const isTimeout =
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
    const providerError = new GroqProviderError(
      isTimeout ? 'provider-timeout' : 'provider-network-error',
      undefined,
      undefined,
      withDuration(),
    )
    reportProviderFailure(providerError)
    throw providerError
  }

  if (!response.ok) {
    const providerDetail = await readProviderDetail(response)
    const retryAfterMs = response.status === 429
      ? getGroqRetryAfterMs(response.headers)
      : response.status >= 500
        ? parseRetryAfter(response.headers.get('retry-after'), Date.now())
        : undefined
    const providerError = new GroqProviderError(
      providerErrorCode(response.status),
      response.status,
      retryAfterMs,
      withDuration(),
      providerDetail,
    )
    reportProviderFailure(providerError)
    throw providerError
  }

  try {
    const payload: unknown = await response.json()
    const parsed = groqResponseSchema.safeParse(payload)
    const content = parsed.success ? parsed.data.choices[0]?.message.content : null
    if (!content) throw new Error('Invalid response envelope')
    return content
  } catch {
    const providerError = new GroqProviderError(
      'provider-invalid-response',
      undefined,
      undefined,
      withDuration(),
    )
    reportProviderFailure(providerError)
    throw providerError
  }
}

export async function requestGroqJson(
  messages: GroqMessage[],
  options: GroqRequestOptions = {},
): Promise<string> {
  if (!env.groqApiKey) {
    const error = new GroqProviderError('provider-unconfigured')
    reportProviderFailure(error)
    throw error
  }

  const timeoutMs = options.timeoutMs ?? env.groqTimeoutMs
  const priority = options.priority ?? 'interactive'
  try {
    return await groqRequestScheduler.schedule(
      {
        priority,
        timeoutMs,
        maxRetries: priority === 'interactive' ? 2 : 0,
        retryDecision: (error, attempt) => {
          if (
            !(error instanceof GroqProviderError) ||
            (error.providerStatus !== 429 &&
              (error.providerStatus === undefined ||
                error.providerStatus < 500))
          ) {
            return null
          }
          const delayMs = getGroqRetryDelayMs(
            attempt,
            error.retryAfterMs ?? 0,
          )
          return {
            delayMs,
            blockAllRequests: error.providerStatus === 429,
            retry: delayMs <= 5_000,
          }
        },
      },
      (requestTimeoutMs, diagnostics) =>
        requestGroqJsonOnce(messages, requestTimeoutMs, diagnostics),
    )
  } catch (caught) {
    const error = toProviderError(caught)
    if (!(caught instanceof GroqProviderError)) reportProviderFailure(error)
    throw error
  }
}

export type { GroqRequestPriority } from './groq-request-scheduler.js'
