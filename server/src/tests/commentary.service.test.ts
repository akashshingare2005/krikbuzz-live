import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BallRecord } from '../models/ball.model.js'
import { Ball } from '../models/ball.model.js'
import { BallCommentary } from '../models/ball-commentary.model.js'
import { Match } from '../models/match.model.js'
import { aiProvider } from '../services/ai-provider.js'
import {
  ballEventCategory,
  generateBallCommentary,
  generateBallCommentaryBatch,
  getCommentaryAfter,
  validateCommentaryLine,
} from '../services/commentary.service.js'

vi.mock('../models/ball.model.js', () => ({
  Ball: { find: vi.fn() },
}))

vi.mock('../models/match.model.js', () => ({
  Match: { findById: vi.fn() },
}))

vi.mock('../services/ai-provider.js', () => ({
  aiProvider: { isConfigured: vi.fn(() => true), generateJson: vi.fn() },
}))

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
    timestamp: new Date('2026-12-23T00:00:00.000Z'),
    ...overrides,
  }
}

function setupGeneration(ball: BallRecord, line: string) {
  vi.mocked(Ball.find).mockReturnValue({
    sort: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue([ball]),
  } as never)
  vi.mocked(Match.findById).mockReturnValue({
    lean: vi.fn().mockResolvedValue({
      title: 'Krikbuzz Live Demo',
      teams: [
        { name: 'New Zealand', shortName: 'NZ' },
        { name: 'Sri Lanka', shortName: 'SL' },
      ],
      innings: [{ number: 1, battingTeamIndex: 0 }],
    }),
  } as never)
  vi.mocked(aiProvider.generateJson).mockResolvedValue(
    JSON.stringify({ commentaries: [{ seq: ball.seq, commentary: line }] }),
  )
}

describe('ball commentary generation', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    [
      'four',
      makeBall({ batsmanRuns: 4, totalRuns: 4 }),
      'A crisp boundary races to the rope!',
      'boundary',
    ],
    [
      'six',
      makeBall({ batsmanRuns: 6, totalRuns: 6 }),
      'A towering maximum sends the crowd aloft!',
      'maximum',
    ],
    [
      'wicket',
      makeBall({ wicket: true, wicketType: 'caught' }),
      'A breakthrough! The fielding side claims a wicket.',
      'wicket',
    ],
    [
      'dot ball',
      makeBall(),
      'A dot ball; the batter is kept scoreless.',
      'dot',
    ],
    [
      'wide extra',
      makeBall({
        extras: 1,
        extraTypes: ['wide'],
        totalRuns: 1,
        legalDelivery: false,
      }),
      'A wide delivery gifts an extra to the batting side.',
      'wide',
    ],
    [
      'no-ball extra',
      makeBall({
        extras: 1,
        extraTypes: ['no-ball'],
        totalRuns: 1,
        legalDelivery: false,
      }),
      'A no-ball gives the batter another chance.',
      'no-ball',
    ],
    [
      'bye extra',
      makeBall({
        extras: 1,
        extraTypes: ['bye'],
        totalRuns: 1,
      }),
      'A deflection; byes are added to the total.',
      'bye',
    ],
    [
      'leg-bye extra',
      makeBall({
        extras: 1,
        extraTypes: ['leg-bye'],
        totalRuns: 1,
      }),
      'A pad deflection adds leg-byes to the tally.',
      'leg-bye',
    ],
  ])('generates verified commentary for a %s', async (_label, ball, line, category) => {
    setupGeneration(ball, line)

    await expect(generateBallCommentary(ball.matchId, ball.seq)).resolves.toBe(line)
    expect(ballEventCategory(ball)).toBe(category)
    expect(vi.mocked(aiProvider.generateJson).mock.calls[0]?.[1]).toEqual({
      priority: 'background',
    })
    const userPrompt = vi.mocked(aiProvider.generateJson).mock.calls[0]?.[0][1]?.content
    expect(JSON.parse(userPrompt!)).toMatchObject({
      deliveries: [expect.objectContaining({
        category,
        batsmanRuns: ball.batsmanRuns,
        totalRuns: ball.totalRuns,
        wicket: ball.wicket,
      })],
    })
  })

  it('generates one ordered batch and marks high-priority deliveries', async () => {
    const wicket = makeBall({ seq: 4, wicket: true, wicketType: 'caught' })
    const boundary = makeBall({ seq: 5, batsmanRuns: 4, totalRuns: 4 })
    const overCompletion = makeBall({ seq: 6, ball: 6 })
    vi.mocked(Ball.find).mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([wicket, boundary, overCompletion]),
    } as never)
    vi.mocked(Match.findById).mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        title: 'Krikbuzz Live Demo',
        teams: [{ name: 'New Zealand', shortName: 'NZ' }],
        innings: [{ number: 1, battingTeamIndex: 0 }],
      }),
    } as never)
    vi.mocked(aiProvider.generateJson).mockResolvedValue(JSON.stringify({
      commentaries: [
        { seq: 6, commentary: 'A dot ball; the batter is kept scoreless.' },
        { seq: 4, commentary: 'A breakthrough! The fielding side claims a wicket.' },
        { seq: 5, commentary: 'A crisp boundary races to the rope!' },
      ],
    }))

    await expect(generateBallCommentaryBatch('demo', [6, 5, 4])).resolves.toEqual([
      { seq: 4, commentary: 'A breakthrough! The fielding side claims a wicket.' },
      { seq: 5, commentary: 'A crisp boundary races to the rope!' },
      { seq: 6, commentary: 'A dot ball; the batter is kept scoreless.' },
    ])
    const deliveries = JSON.parse(
      vi.mocked(aiProvider.generateJson).mock.calls[0]![0][1]!.content,
    ).deliveries as Array<{ seq: number; priority: string }>
    expect(deliveries.map((entry) => entry.seq)).toEqual([4, 5, 6])
    expect(deliveries.map((entry) => entry.priority)).toEqual([
      'wicket',
      'boundary',
      'over-completion',
    ])
    expect(aiProvider.generateJson).toHaveBeenCalledOnce()
  })

  it('isolates an invalid generated line so valid batch items persist', async () => {
    const four = makeBall({ seq: 3, batsmanRuns: 4, totalRuns: 4 })
    const dot = makeBall({ seq: 4 })
    vi.mocked(Ball.find).mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([four, dot]),
    } as never)
    vi.mocked(Match.findById).mockReturnValue({
      lean: vi.fn().mockResolvedValue({
        title: 'Krikbuzz Live Demo',
        teams: [{ name: 'New Zealand', shortName: 'NZ' }],
        innings: [{ number: 1, battingTeamIndex: 0 }],
      }),
    } as never)
    vi.mocked(aiProvider.generateJson).mockResolvedValue(JSON.stringify({
      commentaries: [
        { seq: 3, commentary: 'A crisp boundary races to the rope!' },
        { seq: 4, commentary: 'A crisp boundary races to the rope!' },
      ],
    }))

    await expect(generateBallCommentaryBatch('demo', [3, 4])).resolves.toEqual([
      { seq: 3, commentary: 'A crisp boundary races to the rope!' },
      { seq: 4, errorCode: 'invalid-provider-response' },
    ])
  })

  it('rejects generated lines with invented counts or unverified player names', () => {
    const four = makeBall({ batsmanRuns: 4, totalRuns: 4 })
    expect(() =>
      validateCommentaryLine('Kane sends a four over the rope!', four, []),
    ).toThrow('unsupported count')
    expect(() =>
      validateCommentaryLine('Rachin drives it to the boundary!', four, []),
    ).toThrow('unverified name')
  })

  it('fails generation when verified ball or innings context is unavailable', async () => {
    vi.mocked(Ball.find).mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue([]),
    } as never)
    vi.mocked(Match.findById).mockReturnValue({
      lean: vi.fn().mockResolvedValue(null),
    } as never)

    await expect(generateBallCommentary('demo', 1)).rejects.toThrow(
      'verified-match-unavailable',
    )
    expect(aiProvider.generateJson).not.toHaveBeenCalled()
  })

  it('returns immediate template history and prefers stored AI text after replacement', async () => {
    const balls = [
      makeBall({ seq: 1 }),
      makeBall({ seq: 2, batsmanRuns: 4, totalRuns: 4 }),
      makeBall({
        seq: 3,
        extras: 1,
        extraTypes: ['wide'],
        totalRuns: 1,
        legalDelivery: false,
      }),
    ]
    vi.mocked(Ball.find).mockReturnValue({
      sort: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue(balls),
    } as never)
    const records = [
      {
        matchId: 'demo',
        seq: 2,
        status: 'generated',
        fallbackText: 'Four runs added from the delivery.',
        text: 'A crisp boundary races to the rope!',
        updatedAt: new Date('2026-12-24T00:00:02.000Z'),
      },
      {
        matchId: 'demo',
        seq: 3,
        status: 'failed',
        fallbackText: 'Wide called; the delivery adds to the total.',
        text: null,
        updatedAt: new Date('2026-12-24T00:00:03.000Z'),
      },
    ]
    const findCommentary = vi.spyOn(BallCommentary, 'find').mockReturnValue({
      select: vi.fn().mockReturnThis(),
      lean: vi.fn().mockResolvedValue(records),
    } as never)

    try {
      const result = await getCommentaryAfter('demo', 0, 10)

      expect(result).toHaveLength(3)
      expect(result[0]).toMatchObject({
        seq: 1,
        status: 'pending',
        source: 'live',
        commentary: expect.any(String),
      })
      expect(result[1]).toMatchObject({
        seq: 2,
        status: 'generated',
        source: 'ai',
        commentary: 'A crisp boundary races to the rope!',
      })
      expect(result[2]).toMatchObject({
        seq: 3,
        status: 'failed',
        source: 'live',
        commentary: 'Wide called; the delivery adds to the total.',
      })
    } finally {
      findCommentary.mockRestore()
    }
  })
})
