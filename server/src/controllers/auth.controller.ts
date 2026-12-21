import type { RequestHandler } from 'express'
import { HttpError } from '../middleware/error-handler.js'
import { loginSchema, signupSchema } from '../schemas/auth.schemas.js'
import { login as loginUser, signup as createUser } from '../services/auth.service.js'

export const signup: RequestHandler = async (request, response, next) => {
  const input = signupSchema.safeParse(request.body)

  if (!input.success) {
    next(new HttpError(400, 'Invalid request body'))
    return
  }

  try {
    response.status(201).json(await createUser(input.data))
  } catch (error) {
    next(error)
  }
}

export const login: RequestHandler = async (request, response, next) => {
  const input = loginSchema.safeParse(request.body)

  if (!input.success) {
    next(new HttpError(400, 'Invalid request body'))
    return
  }

  try {
    response.status(200).json(await loginUser(input.data))
  } catch (error) {
    next(error)
  }
}

export const getCurrentUser: RequestHandler = (request, response, next) => {
  if (!request.authUser) {
    next(new HttpError(401, 'Authentication required'))
    return
  }

  response.json({ user: request.authUser })
}
