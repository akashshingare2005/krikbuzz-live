import { beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpError } from '../middleware/error-handler.js'
import { answerExternalMatchQuestion } from '../services/external-match-ask.service.js'

const mocks = vi.hoisted(() => ({
  getExternalMatchDetails: vi.fn(),
}))

vi.mock('../services/apish-cricbuzz.service.js', () => ({
  getExternalMatchDetails: mocks.getExternalMatchDetails,
}))

const details = {
  match: {
    match_id: 151657,
    status: 'In progress',
    mini_score: {
      innings_id: 2,
      batting_team: { score: 76, wickets: 1 },
      overs: 6.4,
      current_run_rate: 11.25,
    },
  },
  scorecard: {
    match_id: 151657,
    innings: [
      {
        innings_id: 1,
        score: 75,
        wickets: 10,
        overs: 16.1,
        batting: [{ name: 'Batter One', runs: 40, fours: 4, sixes: 1 }],
      },
      {
        innings_id: 2,
        score: 76,
        wickets: 1,
        overs: 6.4,
        batting: [
          { name: 'Batter Two', runs: 48, fours: 5, sixes: 2 },
          { name: 'Batter Three', runs: 20, fours: 2, sixes: 0 },
        ],
      },
    ],
  },
  overs: { match_id: 151657, items: [{ innings_id: 2, over: 6, runs: 12, wickets: 1 }] },
  commentary: null,
  squads: null,
  freshness: {
    source: 'api.sh-cricbuzz',
    fetchedAt: '2026-12-23T22:00:45.926Z',
    cached: false,
    stale: false,
  },
  sections: {},
}

describe('Ask the Match for API.SH matches', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getExternalMatchDetails.mockResolvedValue(details)
  })

  it('answers score and run-rate questions from the actual provider fields', async () => {
    await expect(answerExternalMatchQuestion(151657, 'What is the current score?'))
      .resolves.toBe('The available API.SH data shows 76/1.')
    await expect(answerExternalMatchQuestion(151657, 'What is the current run rate?'))
      .resolves.toBe('The current run rate is 11.25.')
    expect(mocks.getExternalMatchDetails).toHaveBeenCalledWith(151657)
  })

  it('answers innings, boundary and top-scorer questions from the scorecard', async () => {
    await expect(answerExternalMatchQuestion(151657, 'How many fours and sixes have been hit?'))
      .resolves.toBe('The available innings scorecard records 7 fours and 2 sixes.')
    await expect(answerExternalMatchQuestion(151657, 'Who is the top scorer?'))
      .resolves.toBe('Batter Two is the top scorer in the available innings scorecard with 48 runs.')
    await expect(answerExternalMatchQuestion(151657, 'What was the previous innings score?'))
      .resolves.toBe('The previous innings scorecard shows 75/10.')
  })

  it('does not invent answers for unsupported questions', async () => {
    await expect(answerExternalMatchQuestion(151657, 'Who will win this match?'))
      .rejects.toBeInstanceOf(HttpError)
  })
})
