import type { RequestHandler } from 'express'
import { findActiveUserById, verifyToken, type SafeUser } from '../services/auth.service.js'

declare global {
  namespace Express {
    interface Request {
      authUser?: SafeUser
    }
  }
}

function rejectAuthentication(response: Parameters<RequestHandler>[1]): void {
  response.status(401).json({ error: 'Authentication required' })
}

export const authenticate: RequestHandler = async (request, response, next) => {
  const authorization = request.get('authorization')
  const match = authorization?.match(/^Bearer ([^\s]+)$/i)

  if (!match) {
    rejectAuthentication(response)
    return
  }

  let userId: string
  try {
    userId = verifyToken(match[1]!)
  } catch {
    rejectAuthentication(response)
    return
  }

  try {
    const user = await findActiveUserById(userId)
    if (!user) {
      rejectAuthentication(response)
      return
    }
    request.authUser = user
    next()
  } catch (error) {
    next(error)
  }
}
