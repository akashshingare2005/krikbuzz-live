import bcrypt from 'bcryptjs'
import express from 'express'
import jwt from 'jsonwebtoken'
import request from 'supertest'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../app.js'
import { authenticate } from '../middleware/authenticate.js'
import { authorizeRoles } from '../middleware/authorize-roles.js'
import { User, type UserRecord, type UserRole } from '../models/user.model.js'
import { signupSchema } from '../schemas/auth.schemas.js'

vi.mock('../models/user.model.js', () => ({
  User: {
    create: vi.fn(),
    findById: vi.fn(),
    findOne: vi.fn(),
  },
}))

const TEST_SECRET = 'test-only-secret-with-at-least-32-characters'
const USER_ID = '0123456789abcdef01234567'
const PASSWORD = 'StrongPassword123'
let storedPasswordHash: string

function makeUser(
  role: UserRole = 'fan',
  overrides: Partial<UserRecord> = {},
): UserRecord {
  return {
    _id: { toString: () => USER_ID },
    name: 'Akash',
    email: 'akash@example.com',
    passwordHash: storedPasswordHash,
    role,
    isActive: true,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    ...overrides,
  }
}

function mockUserLookup(
  method: 'findOne' | 'findById',
  user: UserRecord | null,
): void {
  const select = vi.fn().mockResolvedValue(user)
  const query = { select }

  if (method === 'findOne') {
    vi.mocked(User.findOne).mockReturnValue(
      query as unknown as ReturnType<typeof User.findOne>,
    )
  } else {
    vi.mocked(User.findById).mockReturnValue(
      query as unknown as ReturnType<typeof User.findById>,
    )
  }
}

const adminTestApp = express()
adminTestApp.get(
  '/admin',
  authenticate,
  authorizeRoles('admin'),
  (_request, response) => response.sendStatus(204),
)

describe('authentication API', () => {
  beforeAll(async () => {
    storedPasswordHash = await bcrypt.hash(PASSWORD, 4)
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('creates a fan account and never returns its password hash', async () => {
    vi.mocked(User.create).mockResolvedValue(makeUser() as never)

    const response = await request(app).post('/api/auth/signup').send({
      name: 'Akash',
      email: 'Akash@Example.com',
      password: PASSWORD,
    })

    expect(response.status).toBe(201)
    expect(response.body.user).toEqual({
      id: USER_ID,
      name: 'Akash',
      email: 'akash@example.com',
      role: 'fan',
    })
    expect(response.body.token).toEqual(expect.any(String))
    expect(jwt.verify(response.body.token, TEST_SECRET)).toMatchObject({
      sub: USER_ID,
    })
    expect(response.body).not.toHaveProperty('user.passwordHash')
    expect(vi.mocked(User.create).mock.calls[0]?.[0]).toMatchObject({
      email: 'akash@example.com',
      role: 'fan',
    })
    expect(vi.mocked(User.create).mock.calls[0]?.[0].passwordHash).not.toBe(PASSWORD)
  })

  it('accepts an 8-character password with uppercase, lowercase, and a number', async () => {
    vi.mocked(User.create).mockResolvedValue(makeUser() as never)

    const response = await request(app).post('/api/auth/signup').send({
      name: 'Akash',
      email: 'akash@example.com',
      password: 'Abcdef1x',
    })

    expect(response.status).toBe(201)
    expect(User.create).toHaveBeenCalledOnce()
  })

  it('rejects duplicate email addresses', async () => {
    vi.mocked(User.create).mockRejectedValue({ code: 11000 })

    const response = await request(app).post('/api/auth/signup').send({
      name: 'Akash',
      email: 'akash@example.com',
      password: PASSWORD,
    })

    expect(response.status).toBe(409)
    expect(response.body).toEqual({ error: 'An account with this email already exists' })
  })

  it('rejects invalid email addresses', async () => {
    const response = await request(app).post('/api/auth/signup').send({
      name: 'Akash',
      email: 'not-an-email',
      password: PASSWORD,
    })

    expect(response.status).toBe(400)
    expect(User.create).not.toHaveBeenCalled()
  })

  it('rejects weak passwords', async () => {
    const response = await request(app).post('/api/auth/signup').send({
      name: 'Akash',
      email: 'akash@example.com',
      password: 'Abcde1x',
    })

    expect(response.status).toBe(400)
    expect(User.create).not.toHaveBeenCalled()
  })

  it.each([
    ['fewer than 8 characters', 'Abcde1x'],
    ['no uppercase letter', 'abcdefg1'],
    ['no lowercase letter', 'ABCDEFG1'],
    ['no number', 'Abcdefgh'],
  ])('rejects a signup password with %s', (_reason, password) => {
    const result = signupSchema.safeParse({
      name: 'Akash',
      email: 'akash@example.com',
      password,
    })

    expect(result.success).toBe(false)
  })

  it('rejects a public attempt to assign the admin role', async () => {
    const response = await request(app).post('/api/auth/signup').send({
      name: 'Akash',
      email: 'akash@example.com',
      password: PASSWORD,
      role: 'admin',
    })

    expect(response.status).toBe(400)
    expect(User.create).not.toHaveBeenCalled()
  })

  it('logs in with normalized email and returns only safe user fields', async () => {
    const user = makeUser()
    mockUserLookup('findOne', user)

    const response = await request(app).post('/api/auth/login').send({
      email: 'Akash@Example.com',
      password: PASSWORD,
    })

    expect(response.status).toBe(200)
    expect(response.body.user).toEqual({
      id: USER_ID,
      name: 'Akash',
      email: 'akash@example.com',
      role: 'fan',
    })
    expect(response.body.token).toEqual(expect.any(String))
    expect(response.body.user).not.toHaveProperty('passwordHash')
    expect(User.findOne).toHaveBeenCalledWith({ email: 'akash@example.com' })
  })

  it('rejects incorrect passwords with a generic response', async () => {
    mockUserLookup('findOne', makeUser())

    const response = await request(app).post('/api/auth/login').send({
      email: 'akash@example.com',
      password: 'WrongPassword123',
    })

    expect(response.status).toBe(401)
    expect(response.body).toEqual({ error: 'Invalid email or password' })
  })

  it('rejects disabled accounts during login with the same generic response', async () => {
    mockUserLookup('findOne', makeUser('fan', { isActive: false }))

    const response = await request(app).post('/api/auth/login').send({
      email: 'akash@example.com',
      password: PASSWORD,
    })

    expect(response.status).toBe(401)
    expect(response.body).toEqual({ error: 'Invalid email or password' })
  })

  it('rejects missing bearer tokens', async () => {
    const response = await request(app).get('/api/auth/me')

    expect(response.status).toBe(401)
    expect(response.body).toEqual({ error: 'Authentication required' })
  })

  it.each([
    ['invalid', 'not-a-valid-token'],
    ['expired', jwt.sign({ sub: USER_ID }, TEST_SECRET, { expiresIn: -1 })],
  ])('rejects %s bearer tokens', async (_label, token) => {
    const response = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)

    expect(response.status).toBe(401)
    expect(User.findById).not.toHaveBeenCalled()
  })

  it('returns the authenticated user profile without sensitive fields', async () => {
    mockUserLookup('findById', makeUser())
    const token = jwt.sign({ sub: USER_ID }, TEST_SECRET, { expiresIn: '1h' })

    const response = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`)

    expect(response.status).toBe(200)
    expect(response.body).toEqual({
      user: {
        id: USER_ID,
        name: 'Akash',
        email: 'akash@example.com',
        role: 'fan',
      },
    })
  })

  it.each([null, makeUser('fan', { isActive: false })])(
    'rejects deleted or disabled users',
    async (user) => {
      mockUserLookup('findById', user)
      const token = jwt.sign({ sub: USER_ID }, TEST_SECRET, { expiresIn: '1h' })

      const response = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${token}`)

      expect(response.status).toBe(401)
    },
  )

  it('denies fan access to admin-only middleware', async () => {
    mockUserLookup('findById', makeUser('fan'))
    const token = jwt.sign({ sub: USER_ID }, TEST_SECRET, { expiresIn: '1h' })

    const response = await request(adminTestApp)
      .get('/admin')
      .set('Authorization', `Bearer ${token}`)

    expect(response.status).toBe(403)
    expect(response.body).toEqual({ error: 'Forbidden' })
  })

  it('allows admins through admin-only middleware', async () => {
    mockUserLookup('findById', makeUser('admin'))
    const token = jwt.sign({ sub: USER_ID }, TEST_SECRET, { expiresIn: '1h' })

    const response = await request(adminTestApp)
      .get('/admin')
      .set('Authorization', `Bearer ${token}`)

    expect(response.status).toBe(204)
  })
})
