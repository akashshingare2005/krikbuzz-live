import type { ErrorRequestHandler } from 'express'
import { logServerError } from './mongo-diagnostics.js'

export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

export const errorHandler: ErrorRequestHandler = (
  error: unknown,
  _request,
  response,
  _next,
) => {
  if (error instanceof HttpError) {
    response.status(error.statusCode).json({ error: error.message })
    return
  }

  logServerError('Unhandled request error', error)
  response.status(500).json({ error: 'Internal server error' })
}
