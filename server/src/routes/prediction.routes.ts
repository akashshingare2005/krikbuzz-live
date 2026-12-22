import { Router } from 'express'
import { authenticate } from '../middleware/authenticate.js'
import {
  getCurrentUserPrediction,
  getMyPredictions,
  getPredictionLeaderboard,
  submitPrediction,
} from '../controllers/prediction.controller.js'

export const predictionRouter = Router()

predictionRouter.post('/:id/predictions', authenticate, submitPrediction)
predictionRouter.get('/:id/predictions/mine', authenticate, getMyPredictions)
predictionRouter.get('/:id/predictions/me', authenticate, getCurrentUserPrediction)
predictionRouter.get('/:id/leaderboard', getPredictionLeaderboard)
