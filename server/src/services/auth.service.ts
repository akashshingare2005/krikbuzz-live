import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { env } from '../config/env.js'
import { HttpError } from '../middleware/error-handler.js'
import { User, type UserRecord, type UserRole } from '../models/user.model.js'
import type { LoginInput, SignupInput } from '../schemas/auth.schemas.js'

const BCRYPT_ROUNDS = 12
const TOKEN_LIFETIME = '1h'
let dummyPasswordHash: Promise<string> | undefined

export interface SafeUser {
  id: string
  name: string
  email: string
  role: UserRole
}

export interface AuthResult {
  token: string
  user: SafeUser
}

function toSafeUser(user: UserRecord): SafeUser {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
  }
}

function createToken(user: SafeUser): string {
  return jwt.sign({}, env.jwtSecret, {
    algorithm: 'HS256',
    subject: user.id,
    expiresIn: TOKEN_LIFETIME,
  })
}

async function getDummyPasswordHash(): Promise<string> {
  dummyPasswordHash ??= bcrypt.hash(
    'Krikbuzz-nonexistent-account-password',
    BCRYPT_ROUNDS,
  )
  return dummyPasswordHash
}

export async function signup(input: SignupInput): Promise<AuthResult> {
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS)

  try {
    const user = await User.create({
      name: input.name,
      email: input.email,
      passwordHash,
      role: 'fan',
    })
    const safeUser = toSafeUser(user)

    return { token: createToken(safeUser), user: safeUser }
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === 11000
    ) {
      throw new HttpError(409, 'An account with this email already exists')
    }

    throw error
  }
}

export async function login(input: LoginInput): Promise<AuthResult> {
  const user = await User.findOne({ email: input.email }).select(
    '+passwordHash +isActive',
  )
  const passwordHash = user?.passwordHash ?? (await getDummyPasswordHash())
  const passwordMatches = await bcrypt.compare(input.password, passwordHash)

  if (!user || !passwordMatches || !user.isActive) {
    throw new HttpError(401, 'Invalid email or password')
  }

  const safeUser = toSafeUser(user)
  return { token: createToken(safeUser), user: safeUser }
}

export function verifyToken(token: string): string {
  const payload = jwt.verify(token, env.jwtSecret, {
    algorithms: ['HS256'],
  })

  if (
    typeof payload !== 'object' ||
    payload === null ||
    typeof payload.sub !== 'string'
  ) {
    throw new HttpError(401, 'Authentication required')
  }

  return payload.sub
}

export async function findActiveUserById(id: string): Promise<SafeUser | null> {
  const user = await User.findById(id).select('+isActive')

  if (!user || !user.isActive) {
    return null
  }

  return toSafeUser(user)
}
