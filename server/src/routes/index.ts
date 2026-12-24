import { Router } from 'express'
import { authRouter } from './auth.routes.js'
import { aiRouter } from './ai.routes.js'
import { chatRouter } from './chat.routes.js'
import { healthRouter } from './health.routes.js'
import { matchRouter } from './match.routes.js'
import { predictionRouter } from './prediction.routes.js'
import { externalMatchRouter } from './external-match.routes.js'

export const apiRouter = Router()

apiRouter.use(healthRouter)
apiRouter.use('/auth', authRouter)
apiRouter.use('/external/matches', externalMatchRouter)
apiRouter.use('/matches', matchRouter)
apiRouter.use('/matches', predictionRouter)
apiRouter.use('/matches', chatRouter)
apiRouter.use('/matches', aiRouter)
