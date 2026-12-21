import express from 'express'
import helmet from 'helmet'
import { errorHandler } from './middleware/error-handler.js'
import { notFoundHandler } from './middleware/not-found.js'
import { apiRouter } from './routes/index.js'

export const app = express()

app.use(helmet())
app.use(express.json())
app.use('/api', apiRouter)
app.use(notFoundHandler)
app.use(errorHandler)
