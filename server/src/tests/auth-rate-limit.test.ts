import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { app } from '../app.js'
import { AUTHENTICATION_RATE_LIMITS } from '../routes/auth.routes.js'

describe('authentication rate limiting', () => {
  it('keeps strict production limits and raises only the local development limit', () => {
    expect(AUTHENTICATION_RATE_LIMITS).toEqual({
      development: 100,
      test: 10,
      production: 10,
    })
  })

  it('shares the test limit across login and signup and explains when to retry', async () => {
    for (let attempt = 0; attempt < AUTHENTICATION_RATE_LIMITS.test - 1; attempt += 1) {
      const response = await request(app).post('/api/auth/login').send({})
      expect(response.status).toBe(400)
    }

    const tenthRequest = await request(app).post('/api/auth/signup').send({})
    expect(tenthRequest.status).toBe(400)

    const limitedResponse = await request(app)
      .post('/api/auth/login')
      .send({})

    expect(limitedResponse.status).toBe(429)
    expect(limitedResponse.headers['retry-after']).toMatch(/^\d+$/)
    expect(Number(limitedResponse.headers['retry-after'])).toBeGreaterThan(0)
    expect(limitedResponse.body.error).toMatch(
      /^Too many authentication attempts\. Please try again in about \d+ minutes?\.$/,
    )
  })
})
