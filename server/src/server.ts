import { createServer } from 'node:http'
import mongoose from 'mongoose'
import { app } from './app.js'
import { env } from './config/env.js'
import { connectDatabase } from './database/connect.js'
import { startBallCommentaryWorker } from './simulator/commentary-worker.js'
import { startSimulator } from './simulator/live-simulator.js'
import { createWebSocketHub } from './websocket/live-websocket.js'

const httpServer = createServer(app)
const webSocketHub = createWebSocketHub(httpServer)
let stopSimulator: (() => Promise<void>) | undefined
let stopCommentaryWorker: (() => Promise<void>) | undefined
let shuttingDown = false

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`Received ${signal}; shutting down`)

  try {
    await stopSimulator?.()
    await stopCommentaryWorker?.()
    await webSocketHub.close()
    if (httpServer.listening) {
      await new Promise<void>((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()))
      })
    }
    await mongoose.disconnect()
  } catch (error) {
    console.error(
      'Graceful shutdown failed',
      error instanceof Error ? error.name : 'UnknownError',
    )
    process.exitCode = 1
  }
}

process.once('SIGINT', () => void shutdown('SIGINT'))
process.once('SIGTERM', () => void shutdown('SIGTERM'))

try {
  await connectDatabase()
  const commentaryWorker = startBallCommentaryWorker((commentary) => {
    webSocketHub.publishCommentary(commentary)
  })
  stopCommentaryWorker = commentaryWorker.stop
  const simulator = await startSimulator((delivery) => {
    webSocketHub.publishBall(delivery.ball)
    webSocketHub.publishCommentary(delivery.commentary)
    if (delivery.scoring) {
      webSocketHub.publishLeaderboard(
        delivery.ball.matchId,
        delivery.scoring.innings,
        delivery.scoring.over,
      )
    }
  })
  stopSimulator = simulator.stop

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject)
    httpServer.listen(env.port, resolve)
  })
  console.log(`Krikbuzz Live API listening on port ${env.port}`)
} catch (error) {
  console.error(
    'Server startup failed',
    error instanceof Error ? error.name : 'UnknownError',
  )
  await shutdown('startup failure')
  process.exitCode = 1
}
