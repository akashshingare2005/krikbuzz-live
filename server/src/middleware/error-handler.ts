import type { ErrorRequestHandler } from 'express'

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

  console.error(
    'Unhandled request error',
    error instanceof Error ? error.name : 'UnknownError',
  )
  response.status(500).json({ error: 'Internal server error' })
}
