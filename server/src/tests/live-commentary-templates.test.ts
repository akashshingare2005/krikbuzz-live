import { describe, expect, it } from 'vitest'
import type { BallRecord } from '../models/ball.model.js'
import {
  getLiveCommentaryEvent,
  selectLiveCommentary,
} from '../services/live-commentary-templates.js'

function makeBall(overrides: Partial<BallRecord> = {}): BallRecord {
  return {
    matchId: 'demo',
    seq: 1,
    innings: 1,
    over: 0,
    ball: 1,
    batsmanRuns: 0,
    extras: 0,
    extraTypes: [],
    totalRuns: 0,
    wicket: false,
    wicketType: null,
    legalDelivery: true,
    timestamp: new Date('2026-12-24T00:00:00.000Z'),
    ...overrides,
  }
}

describe('live commentary templates', () => {
  it.each([
    ['dot ball', makeBall(), 'dot', /no run|unchanged|scoreless|nothing/i],
    ['one run', makeBall({ batsmanRuns: 1, totalRuns: 1 }), 'one', /one|single/i],
    ['two runs', makeBall({ batsmanRuns: 2, totalRuns: 2 }), 'two', /two|pair/i],
    ['three runs', makeBall({ batsmanRuns: 3, totalRuns: 3 }), 'three', /three|trio/i],
    ['four runs', makeBall({ batsmanRuns: 4, totalRuns: 4 }), 'four', /four/i],
    ['six runs', makeBall({ batsmanRuns: 6, totalRuns: 6 }), 'six', /six/i],
    ['wicket', makeBall({ wicket: true, wicketType: 'bowled' }), 'wicket', /wicket|dismissal/i],
    [
      'wide',
      makeBall({ extras: 1, extraTypes: ['wide'], totalRuns: 1, legalDelivery: false }),
      'wide',
      /wide/i,
    ],
    [
      'no-ball',
      makeBall({ extras: 1, extraTypes: ['no-ball'], totalRuns: 1, legalDelivery: false }),
      'no-ball',
      /no-ball/i,
    ],
    [
      'bye',
      makeBall({ extras: 1, extraTypes: ['bye'], totalRuns: 1 }),
      'bye',
      /\bbyes?\b/i,
    ],
    [
      'leg-bye',
      makeBall({ extras: 1, extraTypes: ['leg-bye'], totalRuns: 1 }),
      'leg-bye',
      /leg-bye/i,
    ],
  ])('classifies and describes %s accurately', (_label, ball, expectedEvent, meaning) => {
    expect(getLiveCommentaryEvent(ball)).toBe(expectedEvent)
    for (const value of [0, 0.25, 0.5, 0.75]) {
      const line = selectLiveCommentary(ball, () => value)
      expect(line).toMatch(meaning)
      expect(line).not.toMatch(/\b(?:sweeps?|drives?|smashes?|flicks?|cuts?)\b/i)
    }
  })

  it('provides four distinct neutral templates for every event', () => {
    const balls = [
      makeBall(),
      makeBall({ batsmanRuns: 1, totalRuns: 1 }),
      makeBall({ batsmanRuns: 2, totalRuns: 2 }),
      makeBall({ batsmanRuns: 3, totalRuns: 3 }),
      makeBall({ batsmanRuns: 4, totalRuns: 4 }),
      makeBall({ batsmanRuns: 6, totalRuns: 6 }),
      makeBall({ wicket: true, wicketType: 'caught' }),
      makeBall({ extras: 1, extraTypes: ['wide'], totalRuns: 1, legalDelivery: false }),
      makeBall({ extras: 1, extraTypes: ['no-ball'], totalRuns: 1, legalDelivery: false }),
      makeBall({ extras: 1, extraTypes: ['bye'], totalRuns: 1 }),
      makeBall({ extras: 1, extraTypes: ['leg-bye'], totalRuns: 1 }),
    ]

    for (const ball of balls) {
      const options = [0, 0.25, 0.5, 0.75].map((value) =>
        selectLiveCommentary(ball, () => value),
      )
      expect(new Set(options).size).toBe(4)
      expect(options.every((line) => line.length > 0)).toBe(true)
    }
  })

  it('keeps the description specific to extras, not a coincidental run total', () => {
    expect(
      selectLiveCommentary(
        makeBall({
          extras: 4,
          extraTypes: ['wide'],
          totalRuns: 4,
          legalDelivery: false,
        }),
        () => 0,
      ).toLowerCase(),
    ).toContain('wide')
  })

  it('selects randomly and safely clamps the injected random value', () => {
    const ball = makeBall()
    const first = selectLiveCommentary(ball, () => 0)
    const last = selectLiveCommentary(ball, () => 0.999)

    expect(last).not.toBe(first)
    expect(selectLiveCommentary(ball, () => 1)).toBe(last)
    expect(selectLiveCommentary(ball, () => -1)).toBe(first)
  })
})
