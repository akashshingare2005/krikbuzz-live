import express from 'express'
import mongoose, { MongooseError, type ClientSession } from 'mongoose'
import request from 'supertest'
import { describe, expect, it, vi } from 'vitest'
import { errorHandler } from '../middleware/error-handler.js'
import { env } from '../config/env.js'
import {
  createDevelopmentErrorDetails,
  getMongoTransactionState,
  logServerError,
  runWithMongoDiagnosticContext,
  withMongoTransaction,
} from '../middleware/mongo-diagnostics.js'

describe('MongoDB error diagnostics', () => {
  it('reproduces a buffered query timeout on an unconnected model', async () => {
    const connection = mongoose.createConnection()
    const model = connection.model(
      'DiagnosticBufferingProbe',
      new mongoose.Schema(
        { value: String },
        { bufferCommands: true, bufferTimeoutMS: 25 },
      ),
    )

    try {
      let queryError: unknown
      try {
        await model.findOne().exec()
      } catch (error) {
        queryError = error
      }

      expect(queryError).toBeInstanceOf(MongooseError)
      const details = createDevelopmentErrorDetails(queryError)
      expect(details.name).toBe('MongooseError')
      expect(details.message).toContain('buffering timed out')
      expect(details.operation).toBe('findOne')
      expect(details.modelOrCollection).toBe('diagnosticbufferingprobes')
    } finally {
      await connection.close()
    }
  })

  it('reports the Mongoose operation and redacts credentials, tokens and input values', () => {
    const mongoUri = 'mongodb://dbuser:dbpassword@localhost:27017/private'
    const jwt =
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature'
    const apiKey = 'gsk_private_test_key'
    const error = new MongooseError(
      `Operation \`chatratelimits.findOneAndUpdate()\` buffering timed out after 10000ms for value "private chat"; ${mongoUri}; Bearer ${jwt}; ${apiKey}; password="private-password"`,
    )
    error.stack = `${error.name}: ${error.message}\n    at query (${mongoUri})`

    const details = createDevelopmentErrorDetails(error)
    const serialized = JSON.stringify(details)

    expect(details).toMatchObject({
      name: 'MongooseError',
      operation: 'findOneAndUpdate',
      modelOrCollection: 'chatratelimits',
    })
    expect(details.message).toContain('buffering timed out')
    expect(details.stack).toContain('[REDACTED_MONGODB_URI]')
    expect(details.mongoConnectionState).toBe(
      ['disconnected', 'connected', 'connecting', 'disconnecting'][
        mongoose.connection.readyState
      ],
    )
    expect(serialized).not.toContain('dbpassword')
    expect(serialized).not.toContain('private chat')
    expect(serialized).not.toContain(jwt)
    expect(serialized).not.toContain(apiKey)
    expect(serialized).not.toContain('private-password')
  })

  it('tracks transaction state in the current request context', async () => {
    await runWithMongoDiagnosticContext(async () => {
      expect(getMongoTransactionState()).toBe('not-in-transaction')

      const session = {
        withTransaction: async (callback: () => Promise<void>) => callback(),
      } as unknown as ClientSession
      await withMongoTransaction(session, async () => undefined)
      expect(getMongoTransactionState()).toBe('committed')

      await expect(
        withMongoTransaction(session, async () => {
          throw new Error('transaction failed')
        }),
      ).rejects.toThrow('transaction failed')
      expect(getMongoTransactionState()).toBe('failed')
    })
  })

  it('emits detailed diagnostics only in development mode', () => {
    const originalEnvironment = env.nodeEnv
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    try {
      env.nodeEnv = 'development'
      logServerError(
        'Unhandled request error',
        new MongooseError('Operation `balls.aggregate()` failed'),
      )

      expect(log).toHaveBeenCalledWith(
        'Unhandled request error',
        expect.objectContaining({
          name: 'MongooseError',
          message: 'Operation `balls.aggregate()` failed',
          operation: 'aggregate',
          modelOrCollection: 'balls',
          mongoConnectionState: expect.any(String),
          mongoTransactionState: 'untracked',
        }),
      )
    } finally {
      env.nodeEnv = originalEnvironment
      log.mockRestore()
    }
  })

  it('keeps production-style error responses sanitized', async () => {
    const testApp = express()
    testApp.get('/failure', (_request, _response, next) => {
      next(new MongooseError('private database details'))
    })
    testApp.use(errorHandler)
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    try {
      const response = await request(testApp).get('/failure')

      expect(response.status).toBe(500)
      expect(response.body).toEqual({ error: 'Internal server error' })
      expect(log).toHaveBeenCalledWith(
        'Unhandled request error',
        'MongooseError',
      )
      expect(log.mock.calls.flat().join(' ')).not.toContain(
        'private database details',
      )
    } finally {
      log.mockRestore()
    }
  })
})
