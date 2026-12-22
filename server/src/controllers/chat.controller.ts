import type { RequestHandler } from 'express'
import { HttpError } from '../middleware/error-handler.js'
import { Match } from '../models/match.model.js'
import {
  chatHistoryQuerySchema,
  chatMatchIdSchema,
  createChatMessageSchema,
} from '../schemas/chat.schemas.js'
import { publishApprovedChatMessage } from '../services/chat-events.js'
import {
  createChatMessage,
  getChatHistory,
} from '../services/chat.service.js'

export const postChatMessage: RequestHandler = async (
  request,
  response,
  next,
) => {
  const parsedId = chatMatchIdSchema.safeParse(request.params.id)
  const parsedBody = createChatMessageSchema.safeParse(request.body)
  if (!parsedId.success || !parsedBody.success) {
    next(new HttpError(400, 'Invalid chat message'))
    return
  }
  if (!request.authUser) {
    next(new HttpError(401, 'Authentication required'))
    return
  }

  try {
    const message = await createChatMessage({
      matchId: parsedId.data,
      userId: request.authUser.id,
      userName: request.authUser.name,
      text: parsedBody.data.text,
    })
    publishApprovedChatMessage(message)
    response.status(201).json({ message })
  } catch (error) {
    next(error)
  }
}

export const getChatMessages: RequestHandler = async (
  request,
  response,
  next,
) => {
  const parsedId = chatMatchIdSchema.safeParse(request.params.id)
  const parsedQuery = chatHistoryQuerySchema.safeParse(request.query)
  if (!parsedId.success || !parsedQuery.success) {
    next(new HttpError(400, 'Invalid chat history request'))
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
    response.json(
      await getChatHistory({
        matchId: parsedId.data,
        limit: parsedQuery.data.limit,
        ...(parsedQuery.data.before
          ? { before: parsedQuery.data.before }
          : {}),
      }),
    )
  } catch (error) {
    next(error)
  }
}
