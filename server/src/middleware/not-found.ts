import type { RequestHandler } from 'express'
import { HttpError } from './error-handler.js'

export const notFoundHandler: RequestHandler = (_request, _response, next) => {
  next(new HttpError(404, 'Route not found'))
}
