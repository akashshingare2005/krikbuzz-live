import type { RequestHandler } from 'express'
import { HttpError } from '../middleware/error-handler.js'
import { Match } from '../models/match.model.js'
import {
  createPredictionSchema,
  predictionMatchIdSchema,
  predictionTargetSchema,
} from '../schemas/prediction.schemas.js'
import {
  createPrediction,
  getLeaderboard,
  getPredictionState,
  listMyPredictions,
} from '../services/prediction.service.js'

export const submitPrediction: RequestHandler = async (
  request,
  response,
  next,
) => {
  const parsedId = predictionMatchIdSchema.safeParse(request.params.id)
  const parsedBody = createPredictionSchema.safeParse(request.body)

  if (!parsedId.success || !parsedBody.success) {
    next(new HttpError(400, 'Invalid prediction request'))
    return
  }
  if (!request.authUser) {
    next(new HttpError(401, 'Authentication required'))
    return
  }

  try {
    const prediction = await createPrediction({
      matchId: parsedId.data,
      userId: request.authUser.id,
      ...parsedBody.data,
    })
    response.status(201).json({ prediction })
  } catch (error) {
    next(error)
  }
}

export const getPredictionLeaderboard: RequestHandler = async (
  request,
  response,
  next,
) => {
  const parsedId = predictionMatchIdSchema.safeParse(request.params.id)
  if (!parsedId.success) {
    next(new HttpError(400, 'Invalid match id'))
    return
  }

  try {
    if (!(await Match.exists({ _id: parsedId.data }))) {
      next(new HttpError(404, 'Match not found'))
      return
    }

    response.json({ leaderboard: await getLeaderboard(parsedId.data) })
  } catch (error) {
    next(error)
  }
}

export const getCurrentUserPrediction: RequestHandler = async (
  request,
  response,
  next,
) => {
  const parsedId = predictionMatchIdSchema.safeParse(request.params.id)
  const parsedTarget = predictionTargetSchema.safeParse(request.query)

  if (!parsedId.success || !parsedTarget.success) {
    next(new HttpError(400, 'Invalid prediction target'))
    return
  }
  if (!request.authUser) {
    next(new HttpError(401, 'Authentication required'))
    return
  }

  try {
    if (!(await Match.exists({ _id: parsedId.data }))) {
      next(new HttpError(404, 'Match not found'))
      return
    }

    const state = await getPredictionState({
      matchId: parsedId.data,
      userId: request.authUser.id,
      ...parsedTarget.data,
    })
    response.json(state)
  } catch (error) {
    next(error)
  }
}

export const getMyPredictions: RequestHandler = async (
  request,
  response,
  next,
) => {
  const parsedId = predictionMatchIdSchema.safeParse(request.params.id)
  if (!parsedId.success) {
    next(new HttpError(400, 'Invalid match id'))
    return
  }
  if (!request.authUser) {
    next(new HttpError(401, 'Authentication required'))
    return
  }

  try {
    if (!(await Match.exists({ _id: parsedId.data }))) {
      next(new HttpError(404, 'Match not found'))
      return
    }
    response.json({
      predictions: await listMyPredictions(
        parsedId.data,
        request.authUser.id,
      ),
    })
  } catch (error) {
    next(error)
  }
}
