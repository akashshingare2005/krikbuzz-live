import 'dotenv/config'
import { z } from 'zod'

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  MONGODB_URI: z.string().min(1),
  JWT_SECRET: z.string().min(32).refine((value) => new Set(value).size >= 16),
  CLIENT_ORIGIN: z.string().url().default('http://localhost:5173'),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(1_000).max(60_000).default(3_000),
  DEMO_MATCH_FORMAT: z.enum(['T20', 'ODI', 'Test']).default('T20'),
  DEMO_MATCH_INNINGS_PER_MATCH: z.coerce.number().int().min(1).max(4).optional(),
  DEMO_MATCH_OVERS_PER_INNINGS: z.coerce.number().int().min(1).max(500).optional(),
  GROQ_API_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().min(1).optional(),
  ),
  GROQ_MODEL: z.string().min(1).default('openai/gpt-oss-20b'),
  GROQ_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(20_000),
  APISH_API_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().min(1).optional(),
  ),
  APISH_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),
  CHAT_MODERATION_TIMEOUT_MS: z.coerce.number().int().min(500).max(20_000).default(20_000),
  AI_COMMENTARY_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(5).default(3),
  AI_COMMENTARY_BATCH_SIZE: z.coerce.number().int().min(1).max(5).default(3),
  AI_COMMENTARY_BATCH_WINDOW_MS: z.coerce.number().int().min(0).max(30_000).default(11_000),
  ADMIN_PROVISIONING_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
})

const parsedEnv = envSchema.safeParse(process.env)

if (!parsedEnv.success) {
  const invalidVariables = parsedEnv.error.issues
    .map((issue) => issue.path.join('.'))
    .join(', ')
  throw new Error(`Invalid environment configuration: ${invalidVariables}`)
}

export const env = {
  nodeEnv: parsedEnv.data.NODE_ENV,
  port: parsedEnv.data.PORT,
  mongoUri: parsedEnv.data.MONGODB_URI,
  jwtSecret: parsedEnv.data.JWT_SECRET,
  clientOrigin: parsedEnv.data.CLIENT_ORIGIN,
  simulatorIntervalMs: parsedEnv.data.SIMULATOR_INTERVAL_MS,
  demoMatchFormat: parsedEnv.data.DEMO_MATCH_FORMAT,
  demoMatchInningsPerMatch:
    parsedEnv.data.DEMO_MATCH_INNINGS_PER_MATCH ??
    (parsedEnv.data.DEMO_MATCH_FORMAT === 'Test' ? 4 : 2),
  demoMatchOversPerInnings:
    parsedEnv.data.DEMO_MATCH_OVERS_PER_INNINGS ??
    (parsedEnv.data.DEMO_MATCH_FORMAT === 'Test'
      ? 90
      : parsedEnv.data.DEMO_MATCH_FORMAT === 'ODI' ? 50 : 20),
  groqApiKey: parsedEnv.data.GROQ_API_KEY,
  groqModel: parsedEnv.data.GROQ_MODEL,
  groqTimeoutMs: parsedEnv.data.GROQ_TIMEOUT_MS,
  apishApiKey: parsedEnv.data.APISH_API_KEY,
  apishTimeoutMs: parsedEnv.data.APISH_TIMEOUT_MS,
  chatModerationTimeoutMs: parsedEnv.data.CHAT_MODERATION_TIMEOUT_MS,
  aiCommentaryMaxAttempts: parsedEnv.data.AI_COMMENTARY_MAX_ATTEMPTS,
  aiCommentaryBatchSize: parsedEnv.data.AI_COMMENTARY_BATCH_SIZE,
  aiCommentaryBatchWindowMs: parsedEnv.data.AI_COMMENTARY_BATCH_WINDOW_MS,
  adminProvisioningEnabled: parsedEnv.data.ADMIN_PROVISIONING_ENABLED,
}
