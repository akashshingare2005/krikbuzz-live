import { describe, expect, it } from 'vitest'
import {
  belongsInExternalMatchTab,
  classifyExternalMatch,
} from './external-match-classification'
import type { ExternalMatch, ExternalMatchStatus } from './live-api'

const now = Date.parse('2026-12-25T00:00:00.000Z')

function makeMatch(overrides: Partial<ExternalMatch>): ExternalMatch {
  return { match_id: 1, ...overrides }
}

describe('API.SH match tab classification', () => {
  it.each([
    [{ state: 'Preview', status: 'Match starts soon' }, 'upcoming'],
    [{ state: 'In Progress', status: 'India need 42 runs' }, 'live'],
    [{ state_title: 'Complete', status: 'India won by 5 wickets' }, 'recent'],
    [{ start_time: '2026-12-26T00:00:00.000Z' }, 'upcoming'],
  ] as Array<[Partial<ExternalMatch>, ExternalMatchStatus]>)(
    'classifies provider match metadata into %s',
    (match, expected) => {
      expect(classifyExternalMatch(makeMatch(match), now)).toBe(expected)
    },
  )

  it('corrects a match returned under the wrong provider tab', () => {
    const upcomingMatch = makeMatch({ state: 'Preview' })
    const liveMatch = makeMatch({ state: 'In Progress' })

    expect(belongsInExternalMatchTab(upcomingMatch, 'live', now)).toBe(false)
    expect(belongsInExternalMatchTab(upcomingMatch, 'upcoming', now)).toBe(true)
    expect(belongsInExternalMatchTab(liveMatch, 'upcoming', now)).toBe(false)
    expect(belongsInExternalMatchTab(liveMatch, 'live', now)).toBe(true)
  })

  it('keeps matches with unrecognized status metadata visible in the provider tab', () => {
    const unknownMatch = makeMatch({ status: 'Coverage begins at 18:00' })

    expect(classifyExternalMatch(unknownMatch, now)).toBeNull()
    expect(belongsInExternalMatchTab(unknownMatch, 'recent', now)).toBe(true)
  })
})
