import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { env } from '../config/env.js'
import { getCurrentUser, login, signup } from '../controllers/auth.controller.js'
import { authenticate } from '../middleware/authenticate.js'

const AUTHENTICATION_WINDOW_MS = 15 * 60 * 1000
export const AUTHENTICATION_RATE_LIMITS = {
  development: 100,
  test: 10,
  production: 10,
} as const

const authenticationLimit = AUTHENTICATION_RATE_LIMITS[env.nodeEnv]
const authenticationLimiter = rateLimit({
  windowMs: AUTHENTICATION_WINDOW_MS,
  limit: authenticationLimit,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_request, response) => {
    const headerRetryAfter = Number(response.getHeader('Retry-After'))
    const retryAfterSeconds =
      Number.isSafeInteger(headerRetryAfter) && headerRetryAfter > 0
        ? headerRetryAfter
        : Math.ceil(AUTHENTICATION_WINDOW_MS / 1000)
    const retryAfter =
      retryAfterSeconds >= 60
        ? `about ${Math.ceil(retryAfterSeconds / 60)} minute${retryAfterSeconds >= 120 ? 's' : ''}`
        : `${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'}`

    response.setHeader('Retry-After', retryAfterSeconds)
    response.status(429).json({
      error: `Too many authentication attempts. Please try again in ${retryAfter}.`,
    })
  },
})

export const authRouter = Router()

authRouter.post('/signup', authenticationLimiter, signup)
authRouter.post('/login', authenticationLimiter, login)
authRouter.get('/me', authenticate, getCurrentUser)
