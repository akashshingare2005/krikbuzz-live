import { describe, expect, it } from 'vitest'
import {
  isLegalDelivery,
  makeBallRecord,
} from '../services/delivery-engine.js'
import {
  calculateRunRate,
  formatOvers,
} from '../services/scoreboard.service.js'

describe('delivery and scoreboard calculations', () => {
  it('counts wides and no-balls as illegal deliveries', () => {
    expect(isLegalDelivery(['wide'])).toBe(false)
    expect(isLegalDelivery(['no-ball'])).toBe(false)
    expect(isLegalDelivery(['no-ball', 'bye'])).toBe(false)
  })

  it('counts byes and leg-byes as legal deliveries', () => {
    expect(isLegalDelivery(['bye'])).toBe(true)
    expect(isLegalDelivery(['leg-bye'])).toBe(true)
  })

  it('calculates extras and total runs without counting them as batsman runs', () => {
    const ball = makeBallRecord(
      { matchId: 'demo', seq: 1, innings: 1, legalBallsBefore: 5 },
      {
        batsmanRuns: 0,
        extras: 3,
        extraTypes: ['no-ball', 'bye'],
        wicket: false,
        wicketType: null,
      },
    )

    expect(ball).toMatchObject({
      over: 0,
      ball: 6,
      batsmanRuns: 0,
      extras: 3,
      totalRuns: 3,
      legalDelivery: false,
    })
  })

  it('uses integer legal balls to format overs and calculate run rate', () => {
    expect(formatOvers(0)).toBe('0.0')
    expect(formatOvers(11)).toBe('1.5')
    expect(formatOvers(12)).toBe('2.0')
    expect(calculateRunRate(18, 12)).toBe(9)
    expect(calculateRunRate(0, 0)).toBe(0)
  })
})
