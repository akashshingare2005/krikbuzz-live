import { app } from './app.js'
import { env } from './config/env.js'
import { connectDatabase } from './database/connect.js'

try {
  await connectDatabase()
  app.listen(env.port, () => {
    console.log(`Krikbuzz Live API listening on port ${env.port}`)
  })
} catch (error) {
  console.error(
    'Failed to connect to the database',
    error instanceof Error ? error.name : 'UnknownError',
  )
  process.exitCode = 1
}
