import type { RequestHandler } from 'express'
import type { UserRole } from '../models/user.model.js'

export function authorizeRoles(...roles: UserRole[]): RequestHandler {
  return (request, response, next) => {
    if (!request.authUser) {
      response.status(401).json({ error: 'Authentication required' })
      return
    }

    if (!roles.includes(request.authUser.role)) {
      response.status(403).json({ error: 'Forbidden' })
      return
    }

    next()
  }
}
