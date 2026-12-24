import type { RequestHandler } from 'express'
import { HttpError } from '../middleware/error-handler.js'
import { Match } from '../models/match.model.js'
import { ballHistoryQuerySchema } from '../schemas/match.schemas.js'
import { aiMatchIdSchema, askMatchQuestionSchema } from '../schemas/ai.schemas.js'
import { answerMatchQuestion } from '../services/match-ai.service.js'
import { getCommentaryAfter } from '../services/commentary.service.js'

export const askMatch: RequestHandler = async (request, response, next) => {
  const parsedId = aiMatchIdSchema.safeParse(request.params.id)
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
      answer: await answerMatchQuestion(
        parsedId.data,
        parsedBody.data.question,
      ),
    })
  } catch (error) {
    next(error)
  }
}

export const getBallCommentary: RequestHandler = async (
  request,
  response,
  next,
) => {
  const parsedId = aiMatchIdSchema.safeParse(request.params.id)
  const parsedQuery = ballHistoryQuerySchema.safeParse(request.query)
  if (!parsedId.success || !parsedQuery.success) {
    next(new HttpError(400, 'Invalid match id'))
    return
  }

  try {
    if (!(await Match.exists({ _id: parsedId.data }))) {
      next(new HttpError(404, 'Match not found'))
      return
    }
    response.json({
      commentary: await getCommentaryAfter(
        parsedId.data,
        parsedQuery.data.since,
        parsedQuery.data.limit,
      ),
    })
  } catch (error) {
    next(error)
  }
}
