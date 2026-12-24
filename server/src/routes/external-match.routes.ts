import { Router } from 'express'
import {
  askExternalMatch,
  getExternalMatch,
  getExternalMatchCommentaryPage,
  getExternalMatchOversPage,
  getExternalMatches,
} from '../controllers/external-match.controller.js'
import { authenticate } from '../middleware/authenticate.js'

export const externalMatchRouter = Router()

externalMatchRouter.get('/', getExternalMatches)
externalMatchRouter.get('/:id/commentary', getExternalMatchCommentaryPage)
externalMatchRouter.get('/:id/overs', getExternalMatchOversPage)
externalMatchRouter.get('/:id', getExternalMatch)
externalMatchRouter.post('/:id/ask', authenticate, askExternalMatch)
