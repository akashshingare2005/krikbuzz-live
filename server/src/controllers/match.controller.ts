import type { RequestHandler } from 'express'
import { HttpError } from '../middleware/error-handler.js'
import { Match } from '../models/match.model.js'
import {
  ballHistoryQuerySchema,
  matchIdSchema,
} from '../schemas/match.schemas.js'
import { getScoreboard, listScoreboards } from '../services/scoreboard.service.js'
import { getBallsAfter, matchExists } from '../services/simulator-store.js'

export const getMatches: RequestHandler = async (_request, response, next) => {
  try {
    response.json({ matches: await listScoreboards() })
  } catch (error) {
    next(error)
  }
}

export const getMatchBalls: RequestHandler = async (request, response, next) => {
  const parsedId = matchIdSchema.safeParse(request.params.id)
  const parsedQuery = ballHistoryQuerySchema.safeParse(request.query)

  if (!parsedId.success || !parsedQuery.success) {
    next(new HttpError(400, 'Invalid match history parameters'))
    return
  }

  try {
    if (!(await matchExists(parsedId.data))) {
      next(new HttpError(404, 'Match not found'))
      return
    }

    const balls = await getBallsAfter(
      parsedId.data,
      parsedQuery.data.since,
      Number.MAX_SAFE_INTEGER,
      parsedQuery.data.limit,
    )
    response.json({ balls })
  } catch (error) {
    next(error)
  }
}

export const getMatch: RequestHandler = async (request, response, next) => {
  const parsedId = matchIdSchema.safeParse(request.params.id)
  if (!parsedId.success) {
    next(new HttpError(400, 'Invalid match id'))
    return
  }

  try {
    const match = await Match.findById(parsedId.data).lean()
    if (!match) {
      next(new HttpError(404, 'Match not found'))
      return
    }
    response.json(await getScoreboard(match))
  } catch (error) {
    next(error)
  }
}
