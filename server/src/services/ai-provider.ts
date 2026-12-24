import { HttpError } from '../middleware/error-handler.js'
import { env } from '../config/env.js'
import { GroqProviderError, requestGroqJson } from './groq-client.js'

export interface AIMessage {
  role: 'system' | 'user'
  content: string
}

export type AIRequestPriority = 'interactive' | 'background'

export class AIProviderError extends HttpError {
  constructor(
    public readonly code: string,
    public readonly retryable: boolean,
    public readonly retryAfterMs?: number,
  ) {
    super(503, 'AI provider is unavailable')
    this.name = 'AIProviderError'
  }
}

export interface AIRequestOptions {
  timeoutMs?: number
  priority?: AIRequestPriority
}

export interface AIProvider {
  isConfigured(): boolean
  generateJson(
    messages: AIMessage[],
    options?: AIRequestOptions,
  ): Promise<string>
}

export const aiProvider: AIProvider = {
  isConfigured() {
    return Boolean(env.groqApiKey)
  },
  generateJson(messages, options = {}) {
    return requestGroqJson(messages, {
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      priority: options.priority === 'background' ? 'commentary' : 'interactive',
    }).catch((error: unknown) => {
      if (!(error instanceof GroqProviderError)) throw error
      const retryable = new Set([
        'provider-rate-limited',
        'provider-http-error',
        'provider-timeout',
        'provider-network-error',
        'provider-queue-full',
        'provider-queue-timeout',
      ]).has(error.providerCode)
      throw new AIProviderError(
        error.providerCode,
        retryable,
        error.retryAfterMs,
      )
    })
  },
}
