import { Router } from 'express'
import {
  getBallCommentary,
  askMatch,
} from '../controllers/ai.controller.js'
import { authenticate } from '../middleware/authenticate.js'

export const aiRouter = Router()

aiRouter.get('/:id/commentary', getBallCommentary)
aiRouter.post('/:id/ask', authenticate, askMatch)
