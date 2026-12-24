import { z } from 'zod'
import { matchIdSchema } from './match.schemas.js'

export const aiMatchIdSchema = matchIdSchema

export const askMatchQuestionSchema = z.object({
  question: z.string().max(500)
    .transform((value) => value.normalize('NFC').trim())
    .pipe(z.string().min(3).max(500)),
}).strict()
