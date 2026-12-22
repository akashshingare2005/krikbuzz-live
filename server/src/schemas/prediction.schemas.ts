import { z } from 'zod'
import { PREDICTION_BUCKETS } from '../models/prediction.model.js'
import { matchIdSchema } from './match.schemas.js'

export const createPredictionSchema = z
  .object({
    innings: z.number().int().min(1).max(100),
    over: z.number().int().min(0).max(300),
    bucket: z.enum(PREDICTION_BUCKETS),
  })
  .strict()

export const predictionTargetSchema = z
  .object({
    innings: z.coerce.number().int().min(1).max(100),
    over: z.coerce.number().int().min(0).max(300),
  })
  .strict()

export const predictionMatchIdSchema = matchIdSchema
