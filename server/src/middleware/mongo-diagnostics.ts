import { AsyncLocalStorage } from 'node:async_hooks'
import type { RequestHandler } from 'express'
import mongoose, { type ClientSession } from 'mongoose'
import { env } from '../config/env.js'

export type MongoTransactionState =
  | 'not-in-transaction'
  | 'active'
  | 'committed'
  | 'failed'
  | 'untracked'

interface MongoDiagnosticContext {
  transactionState: MongoTransactionState
}

const diagnosticContext = new AsyncLocalStorage<MongoDiagnosticContext>()

export function runWithMongoDiagnosticContext<T>(callback: () => T): T {
  return diagnosticContext.run(
    { transactionState: 'not-in-transaction' },
    callback,
  )
}

export const mongoDiagnosticContextMiddleware: RequestHandler = (
  _request,
  _response,
  next,
) => {
  runWithMongoDiagnosticContext(next)
}

export function getMongoTransactionState(): MongoTransactionState {
  return diagnosticContext.getStore()?.transactionState ?? 'untracked'
}

export async function withMongoTransaction<T>(
  session: ClientSession,
  callback: () => Promise<T>,
): Promise<T> {
  const context = diagnosticContext.getStore()
  if (context) context.transactionState = 'active'

  try {
    const result = await session.withTransaction(callback)
    if (context) context.transactionState = 'committed'
    return result
  } catch (error) {
    if (context) context.transactionState = 'failed'
    throw error
  }
}

function redact(text: string): string {
  let safeText = text
  const knownSecrets = [env.mongoUri, env.jwtSecret, env.groqApiKey].filter(
    (secret): secret is string => Boolean(secret),
  )
  for (const secret of knownSecrets) {
    safeText = safeText.replaceAll(secret, '[REDACTED_SECRET]')
  }

  return safeText
    .replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, '[REDACTED_MONGODB_URI]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED_JWT]')
    .replace(/\bgsk_[A-Za-z0-9_-]+\b/gi, '[REDACTED_API_KEY]')
    .replace(/\bdup key:\s*\{[^}]*\}/gi, 'dup key: [REDACTED]')
    .replace(
      /\b(?:password(?:hash)?|token|secret|api[_-]?key)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;)}]+)/gi,
      '[REDACTED_SENSITIVE_VALUE]',
    )
    .replace(
      /\bfor value\s+(?:"[^"]*"|'[^']*'|[^\s,;)}]+)/gi,
      'for value [REDACTED]',
    )
}

function readStringProperty(value: unknown, key: string): string | undefined {
  if (typeof value !== 'object' || value === null || !(key in value)) {
    return undefined
  }
  const property = (value as Record<string, unknown>)[key]
  return typeof property === 'string' ? property : undefined
}

function operationDetails(error: unknown, message: string): {
  operation?: string
  modelOrCollection?: string
} {
  const explicitOperation =
    readStringProperty(error, 'operation') ??
    readStringProperty(error, 'op')
  const operationMatch = message.match(/\bOperation\s+[`'"]([^`'"]+)[`'"]/i)
  const collectionMatch = message.match(/\bcollection:\s*[^.\s]+\.(\S+)/i)
  const modelMatch = message.match(/\bfor model\s+[`'"]?([A-Za-z0-9_]+)/i)
  const operation = explicitOperation ?? operationMatch?.[1]
  const operationParts = operation?.match(/^([^.]+)\.([^(]+)\(/)
  const modelOrCollection =
    readStringProperty(error, 'modelName') ??
    readStringProperty(error, 'collectionName') ??
    modelMatch?.[1] ??
    operationParts?.[1] ??
    collectionMatch?.[1]?.replace(/[.,;]+$/, '')
  const operationName = operationParts?.[2] ?? operation

  return {
    ...(operationName ? { operation: operationName } : {}),
    ...(modelOrCollection ? { modelOrCollection } : {}),
  }
}

const mongoConnectionStates: Record<number, string> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
}

export function createDevelopmentErrorDetails(error: unknown): Record<string, unknown> {
  const name = error instanceof Error ? error.name : 'UnknownError'
  const message = error instanceof Error ? error.message : 'Non-Error thrown'
  const stack = error instanceof Error ? error.stack : undefined
  const cause =
    error instanceof Error && error.cause instanceof Error
      ? {
          name: error.cause.name,
          message: redact(error.cause.message),
        }
      : undefined
  const { operation, modelOrCollection } = operationDetails(error, message)

  return {
    name: redact(name),
    message: redact(message),
    ...(stack ? { stack: redact(stack) } : {}),
    ...(operation ? { operation: redact(operation) } : {}),
    ...(modelOrCollection
      ? { modelOrCollection: redact(modelOrCollection) }
      : {}),
    ...(cause ? { cause } : {}),
    mongoConnectionState:
      mongoConnectionStates[mongoose.connection.readyState] ?? 'unknown',
    mongoTransactionState: getMongoTransactionState(),
  }
}

export function logServerError(context: string, error: unknown): void {
  if (env.nodeEnv === 'development') {
    console.error(context, createDevelopmentErrorDetails(error))
    return
  }

  console.error(
    context,
    error instanceof Error ? error.name : 'UnknownError',
  )
}

export function redactDiagnosticText(text: string): string {
  return redact(text)
}
