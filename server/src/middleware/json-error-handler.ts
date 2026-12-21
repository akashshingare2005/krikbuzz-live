import type { ErrorRequestHandler } from 'express'
import { HttpError } from './error-handler.js'

export const jsonErrorHandler: ErrorRequestHandler = (
  error,
  _request,
  _response,
  next,
) => {
  if (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    error.type === 'entity.parse.failed'
  ) {
    next(new HttpError(400, 'Invalid JSON request body'))
    return
  }

  next(error)
}
