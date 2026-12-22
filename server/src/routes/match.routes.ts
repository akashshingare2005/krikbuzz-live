import { Router } from 'express'
import {
  getMatch,
  getMatchBalls,
  getMatches,
} from '../controllers/match.controller.js'

export const matchRouter = Router()

matchRouter.get('/', getMatches)
matchRouter.get('/:id/balls', getMatchBalls)
matchRouter.get('/:id', getMatch)
