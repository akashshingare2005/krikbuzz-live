import { z } from 'zod'
import { matchIdSchema } from './match.schemas.js'

export const chatMatchIdSchema = matchIdSchema

function sanitizeChatText(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export const createChatMessageSchema = z.object({
  text: z.string().max(500).transform(sanitizeChatText).pipe(z.string().min(1).max(500)),
}).strict()

export const chatHistoryQuerySchema = z.object({
  before: z.string().regex(/^[a-fA-F0-9]{24}$/).optional(),
  limit: z.preprocess(
    (value) => (value === undefined ? '50' : value),
    z.string().regex(/^(0|[1-9]\d*)$/).transform(Number)
      .pipe(z.number().int().min(1).max(100)),
  ),
}).strict()
