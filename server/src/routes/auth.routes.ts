import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { getCurrentUser, login, signup } from '../controllers/auth.controller.js'
import { authenticate } from '../middleware/authenticate.js'

const authenticationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_request, response) => {
    response.status(429).json({ error: 'Too many authentication attempts' })
  },
})

export const authRouter = Router()

authRouter.post('/signup', authenticationLimiter, signup)
authRouter.post('/login', authenticationLimiter, login)
authRouter.get('/me', authenticate, getCurrentUser)
