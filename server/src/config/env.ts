import 'dotenv/config'
import { z } from 'zod'

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  MONGODB_URI: z.string().min(1),
  JWT_SECRET: z.string().min(32).refine((value) => new Set(value).size >= 16),
  CLIENT_ORIGIN: z.string().url().default('http://localhost:5173'),
  GROQ_API_KEY: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.string().min(1).optional(),
  ),
  GROQ_MODEL: z.string().min(1).default('llama-3.1-8b-instant'),
  CHAT_MODERATION_TIMEOUT_MS: z.coerce.number().int().min(500).max(15_000).default(5_000),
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
  groqApiKey: parsedEnv.data.GROQ_API_KEY,
  groqModel: parsedEnv.data.GROQ_MODEL,
  chatModerationTimeoutMs: parsedEnv.data.CHAT_MODERATION_TIMEOUT_MS,
  adminProvisioningEnabled: parsedEnv.data.ADMIN_PROVISIONING_ENABLED,
}
