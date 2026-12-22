import { z } from 'zod'

export const matchIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)

const nonNegativeIntegerQuery = z
  .string()
  .regex(/^(0|[1-9]\d*)$/)
  .transform(Number)
  .refine(Number.isSafeInteger)

export const ballHistoryQuerySchema = z
  .object({
    since: z.preprocess(
      (value) => (value === undefined ? '0' : value),
      nonNegativeIntegerQuery,
    ),
    limit: z.preprocess(
      (value) => (value === undefined ? '100' : value),
      nonNegativeIntegerQuery.pipe(z.number().min(1).max(500)),
    ),
  })
  .strict()
