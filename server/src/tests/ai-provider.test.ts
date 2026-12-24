import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GroqProviderError,
  requestGroqJson,
} from '../services/groq-client.js'
import { AIProviderError } from '../services/ai-provider.js'
import { aiProvider } from '../services/ai-provider.js'

vi.mock('../services/groq-client.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../services/groq-client.js')>(),
  requestGroqJson: vi.fn(),
}))

describe('configured AI provider adapter', () => {
  beforeEach(() => vi.clearAllMocks())

  it('maps feature-level background priority to the provider scheduler', async () => {
    vi.mocked(requestGroqJson).mockResolvedValue('{"ok":true}')

    await expect(aiProvider.generateJson(
      [{ role: 'user', content: 'synthetic input' }],
      { priority: 'background', timeoutMs: 12_000 },
    )).resolves.toBe('{"ok":true}')

    expect(requestGroqJson).toHaveBeenCalledWith(
      [{ role: 'user', content: 'synthetic input' }],
      { timeoutMs: 12_000, priority: 'commentary' },
    )
  })

  it('maps interactive requests to the configured provider without leaking provider details', async () => {
    vi.mocked(requestGroqJson).mockResolvedValue('{"ok":true}')

    await aiProvider.generateJson(
      [{ role: 'user', content: 'synthetic question' }],
      { priority: 'interactive' },
    )

    expect(requestGroqJson).toHaveBeenCalledWith(
      [{ role: 'user', content: 'synthetic question' }],
      { priority: 'interactive' },
    )
  })

  it('marks invalid provider requests as terminal but keeps rate limits retryable', async () => {
    vi.mocked(requestGroqJson).mockRejectedValueOnce(
      new GroqProviderError('provider-request-rejected', 400),
    )
    await expect(aiProvider.generateJson([])).rejects.toMatchObject({
      code: 'provider-request-rejected',
      retryable: false,
    } satisfies Partial<AIProviderError>)

    vi.mocked(requestGroqJson).mockRejectedValueOnce(
      new GroqProviderError('provider-rate-limited', 429, 4_000),
    )
    await expect(aiProvider.generateJson([])).rejects.toMatchObject({
      code: 'provider-rate-limited',
      retryable: true,
      retryAfterMs: 4_000,
    } satisfies Partial<AIProviderError>)
  })
})
