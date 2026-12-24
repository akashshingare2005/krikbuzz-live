import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { env } from './config/env.js'
import { errorHandler } from './middleware/error-handler.js'
import { mongoDiagnosticContextMiddleware } from './middleware/mongo-diagnostics.js'
import { notFoundHandler } from './middleware/not-found.js'
import { apiRouter } from './routes/index.js'
import { jsonErrorHandler } from './middleware/json-error-handler.js'

export const app = express()

app.use(helmet())
app.use(cors({ origin: env.clientOrigin }))
app.use(mongoDiagnosticContextMiddleware)
app.use(express.json())
app.use('/api', apiRouter)
app.use(notFoundHandler)
app.use(jsonErrorHandler)
app.use(errorHandler)
