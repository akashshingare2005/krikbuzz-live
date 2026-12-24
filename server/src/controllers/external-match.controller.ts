import type { RequestHandler } from 'express'
import { z } from 'zod'
import { HttpError } from '../middleware/error-handler.js'
import { askMatchQuestionSchema } from '../schemas/ai.schemas.js'
import {
  ApiShProviderError,
  getExternalMatchCommentary,
  getExternalMatchDetails,
  getExternalMatchOvers,
  listExternalMatches,
} from '../services/apish-cricbuzz.service.js'
import {
  answerExternalMatchQuestion,
} from '../services/external-match-ask.service.js'

const matchIdSchema = z.string()
  .regex(/^[1-9]\d{0,11}$/)
  .transform(Number)
  .pipe(z.number().int().positive().safe())

const listQuerySchema = z.object({
  status: z.enum(['live', 'recent', 'upcoming']).default('live'),
  type: z.enum(['all', 'international', 'league', 'domestic', 'women']).default('all'),
}).strict()

const commentaryQuerySchema = z.object({
  innings: z.coerce.number().int().min(1).max(8).optional(),
  cursor: z.string().min(1).max(200).optional(),
}).strict()

function forwardProviderError(error: unknown, next: Parameters<RequestHandler>[2]): void {
  if (error instanceof ApiShProviderError) {
    next(new HttpError(
      error.status === 404 ? 404 : 503,
      error.status === 404
        ? 'External match data not found'
        : 'External match data is temporarily unavailable',
    ))
    return
  }
  next(error)
}

export const getExternalMatches: RequestHandler = async (request, response, next) => {
  const parsed = listQuerySchema.safeParse(request.query)
  if (!parsed.success) {
    next(new HttpError(400, 'Invalid external match filters'))
    return
  }
  try {
    response.json(await listExternalMatches(parsed.data.status, parsed.data.type))
  } catch (error) {
    forwardProviderError(error, next)
  }
}

export const getExternalMatch: RequestHandler = async (request, response, next) => {
  const parsedId = matchIdSchema.safeParse(request.params.id)
  if (!parsedId.success) {
    next(new HttpError(400, 'Invalid external match id'))
    return
  }
  try {
    response.json(await getExternalMatchDetails(parsedId.data))
  } catch (error) {
    forwardProviderError(error, next)
  }
}

export const getExternalMatchCommentaryPage: RequestHandler = async (
  request,
  response,
  next,
) => {
  const parsedId = matchIdSchema.safeParse(request.params.id)
  const parsedQuery = commentaryQuerySchema.safeParse(request.query)
  if (!parsedId.success || !parsedQuery.success) {
    next(new HttpError(400, 'Invalid external commentary request'))
    return
  }
  try {
    const result = await getExternalMatchCommentary(
      parsedId.data,
      parsedQuery.data.innings,
      parsedQuery.data.cursor,
    )
    response.json({
      matchId: parsedId.data,
      innings: result.value.innings ?? null,
      commentary: result.value.items,
      nextCursor: result.value.next_cursor ?? null,
      freshness: result.freshness,
    })
  } catch (error) {
    forwardProviderError(error, next)
  }
}

export const getExternalMatchOversPage: RequestHandler = async (
  request,
  response,
  next,
) => {
  const parsedId = matchIdSchema.safeParse(request.params.id)
  const parsedQuery = commentaryQuerySchema.safeParse(request.query)
  if (!parsedId.success || !parsedQuery.success) {
    next(new HttpError(400, 'Invalid external over summary request'))
    return
  }
  try {
    const result = await getExternalMatchOvers(
      parsedId.data,
      parsedQuery.data.innings,
      parsedQuery.data.cursor,
    )
    response.json({
      matchId: parsedId.data,
      innings: result.value.innings ?? null,
      overs: result.value.items,
      nextCursor: result.value.next_cursor ?? null,
      freshness: result.freshness,
    })
  } catch (error) {
    forwardProviderError(error, next)
  }
}

export const askExternalMatch: RequestHandler = async (request, response, next) => {
  const parsedId = matchIdSchema.safeParse(request.params.id)
  const parsedBody = askMatchQuestionSchema.safeParse(request.body)
  if (!parsedId.success || !parsedBody.success) {
    next(new HttpError(400, 'Invalid Ask the Match request'))
    return
  }
  if (!request.authUser) {
    next(new HttpError(401, 'Authentication required'))
    return
  }
  try {
    response.json({
      answer: await answerExternalMatchQuestion(
        parsedId.data,
        parsedBody.data.question,
      ),
    })
  } catch (error) {
    forwardProviderError(error, next)
  }
}
