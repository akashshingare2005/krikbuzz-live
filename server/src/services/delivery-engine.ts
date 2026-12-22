import type { BallRecord, ExtraType, WicketType } from '../models/ball.model.js'

export interface DeliveryOutcome {
  batsmanRuns: number
  extras: number
  extraTypes: ExtraType[]
  wicket: boolean
  wicketType: WicketType | null
}

const wicketTypes: WicketType[] = ['bowled', 'caught', 'lbw', 'run-out', 'stumped']

function choose<T>(values: readonly T[], random: () => number): T {
  const index = Math.min(values.length - 1, Math.floor(random() * values.length))
  return values[index]!
}

export function generateDelivery(random: () => number = Math.random): DeliveryOutcome {
  const roll = random()

  if (roll < 0.025) {
    return {
      batsmanRuns: 0,
      extras: 0,
      extraTypes: [],
      wicket: true,
      wicketType: choose(wicketTypes, random),
    }
  }
  if (roll < 0.055) {
    return {
      batsmanRuns: 0,
      extras: 1 + (random() < 0.12 ? 1 : 0),
      extraTypes: ['wide'],
      wicket: false,
      wicketType: null,
    }
  }
  if (roll < 0.07) {
    const byeRuns = random() < 0.4 ? 1 : 0
    return {
      batsmanRuns: 0,
      extras: 1 + byeRuns,
      extraTypes: byeRuns ? ['no-ball', 'bye'] : ['no-ball'],
      wicket: false,
      wicketType: null,
    }
  }
  if (roll < 0.095) {
    const extraType: ExtraType = random() < 0.5 ? 'bye' : 'leg-bye'
    const runs = random() < 0.18 ? 2 : 1
    return {
      batsmanRuns: 0,
      extras: runs,
      extraTypes: [extraType],
      wicket: false,
      wicketType: null,
    }
  }
  if (roll < 0.18) {
    return {
      batsmanRuns: 4,
      extras: 0,
      extraTypes: [],
      wicket: false,
      wicketType: null,
    }
  }
  if (roll < 0.22) {
    return {
      batsmanRuns: 6,
      extras: 0,
      extraTypes: [],
      wicket: false,
      wicketType: null,
    }
  }
  if (roll < 0.38) {
    return {
      batsmanRuns: 2,
      extras: 0,
      extraTypes: [],
      wicket: false,
      wicketType: null,
    }
  }
  if (roll < 0.72) {
    return {
      batsmanRuns: 1,
      extras: 0,
      extraTypes: [],
      wicket: false,
      wicketType: null,
    }
  }
  if (roll < 0.735) {
    return {
      batsmanRuns: 3,
      extras: 0,
      extraTypes: [],
      wicket: false,
      wicketType: null,
    }
  }

  return {
    batsmanRuns: 0,
    extras: 0,
    extraTypes: [],
    wicket: false,
    wicketType: null,
  }
}

export function isLegalDelivery(extraTypes: readonly ExtraType[]): boolean {
  return !extraTypes.includes('wide') && !extraTypes.includes('no-ball')
}

export function makeBallRecord(
  context: {
    matchId: string
    seq: number
    innings: number
    legalBallsBefore: number
  },
  outcome: DeliveryOutcome,
  timestamp = new Date(),
): BallRecord {
  const legalDelivery = isLegalDelivery(outcome.extraTypes)

  return {
    matchId: context.matchId,
    seq: context.seq,
    innings: context.innings,
    over: Math.floor(context.legalBallsBefore / 6),
    ball: (context.legalBallsBefore % 6) + 1,
    batsmanRuns: outcome.batsmanRuns,
    extras: outcome.extras,
    extraTypes: [...outcome.extraTypes],
    totalRuns: outcome.batsmanRuns + outcome.extras,
    wicket: outcome.wicket,
    wicketType: outcome.wicketType,
    legalDelivery,
    timestamp,
  }
}
