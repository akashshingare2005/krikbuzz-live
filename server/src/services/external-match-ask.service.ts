import { HttpError } from '../middleware/error-handler.js'
import type { ApiShScorecard } from './apish-cricbuzz.schemas.js'
import {
  getExternalMatchDetails,
  type ExternalMatchDetails,
} from './apish-cricbuzz.service.js'

function currentInningsId(details: ExternalMatchDetails): number | undefined {
  const miniScore = details.match?.mini_score
  if (
    miniScore &&
    typeof miniScore.innings_id === 'number' &&
    Number.isInteger(miniScore.innings_id)
  ) {
    return miniScore.innings_id
  }
  return details.scorecard?.innings.at(-1)?.innings_id
}

function inningsFacts(
  scorecard: ApiShScorecard | null,
  inningsId?: number,
) {
  if (!scorecard) return undefined
  return inningsId === undefined
    ? scorecard.innings.at(-1)
    : scorecard.innings.find((innings) => innings.innings_id === inningsId)
}

function answerFromFacts(
  question: string,
  details: ExternalMatchDetails,
): string {
  const currentId = currentInningsId(details)
  const current = inningsFacts(details.scorecard, currentId)
  const questionText = question.toLowerCase()

  if (/\b(top scorer|top run[- ]scorer|most runs|highest run[- ]scorer|who scored|leading batter|leading batsman)\b/i.test(question)) {
    const topScorer = current?.batting
      ?.filter((player) => typeof player.runs === 'number' && player.did_not_bat !== true)
      .sort((left, right) => (right.runs ?? 0) - (left.runs ?? 0))[0]
    return topScorer?.name && typeof topScorer.runs === 'number'
      ? `${topScorer.name} is the top scorer in the available innings scorecard with ${topScorer.runs} runs.`
      : 'The API.SH scorecard does not provide verified batting figures for this innings.'
  }

  if (/\b(run rate|scoring rate)\b/i.test(questionText)) {
    const miniScore = details.match?.mini_score
    const rate = miniScore?.current_run_rate
    if (typeof rate === 'number') return `The current run rate is ${rate}.`
    if (typeof current?.run_rate === 'number') {
      return `The scorecard run rate is ${current.run_rate}.`
    }
    return 'A verified run rate is not available in the API.SH data for this match.'
  }

  if (/\b(fours?|4s)\b/i.test(questionText) && /\b(sixes?|6s)\b/i.test(questionText)) {
    const batters = current?.batting
    if (!batters) return 'Verified boundary totals are not available in the API.SH scorecard.'
    const fours = batters.reduce((total, player) => total + (player.fours ?? 0), 0)
    const sixes = batters.reduce((total, player) => total + (player.sixes ?? 0), 0)
    return `The available innings scorecard records ${fours} fours and ${sixes} sixes.`
  }

  if (/\b(six|sixes|6s)\b/i.test(questionText)) {
    const batters = current?.batting
    if (!batters) return 'Verified six totals are not available in the API.SH scorecard.'
    const sixes = batters.reduce((total, player) => total + (player.sixes ?? 0), 0)
    return `The available innings scorecard records ${sixes} sixes.`
  }

  if (/\b(four|fours|4s|boundar(y|ies))\b/i.test(questionText)) {
    const batters = current?.batting
    if (!batters) return 'Verified boundary totals are not available in the API.SH scorecard.'
    const fours = batters.reduce((total, player) => total + (player.fours ?? 0), 0)
    const sixes = batters.reduce((total, player) => total + (player.sixes ?? 0), 0)
    return `The available innings scorecard records ${fours} fours and ${sixes} sixes.`
  }

  if (/\bprevious innings\b/i.test(questionText)) {
    const innings = details.scorecard?.innings ?? []
    const previous = innings.find((entry) => entry.innings_id === (currentId ?? 0) - 1)
      ?? innings.at(-2)
    return previous &&
      typeof previous.score === 'number' &&
      typeof previous.wickets === 'number'
      ? `The previous innings scorecard shows ${previous.score}/${previous.wickets}.`
      : 'A previous innings score is not available in the API.SH scorecard.'
  }

  if (/\bover(?:\s+by\s+over|\s+summary)?\b/i.test(questionText)) {
    const overNumber = questionText.match(/\bover\s+(\d+)\b/)?.[1]
    const targetOver = overNumber === undefined ? undefined : Number(overNumber)
    const over = details.overs?.items.find((item) =>
      targetOver === undefined
        ? item.innings_id === currentId
        : item.over === targetOver && item.innings_id === currentId,
    )
    return over && typeof over.runs === 'number'
      ? `Over ${over.over ?? ''} in the available API.SH over summary: ${over.runs} runs${typeof over.wickets === 'number' ? `, ${over.wickets} wickets` : ''}.`
      : 'That over summary is not available in the API.SH data returned for this match.'
  }

  if (/\bwickets?\b/i.test(questionText)) {
    const wickets = current?.wickets
    return typeof wickets === 'number'
      ? `The available innings scorecard shows ${wickets} wickets.`
      : 'A verified wicket total is not available in the API.SH scorecard.'
  }

  if (/\b(overs?|balls bowled)\b/i.test(questionText)) {
    const overs = current?.overs ?? details.match?.mini_score?.overs
    return typeof overs === 'number' || typeof overs === 'string'
      ? `The available API.SH data lists ${overs} overs for the current innings.`
      : 'The current innings overs are not available in the API.SH data.'
  }

  if (/\b(score|total runs|how many runs|runs)\b/i.test(questionText)) {
    const miniScore = details.match?.mini_score
    const miniTeam = miniScore?.batting_team
    const miniRuns =
      typeof miniTeam === 'object' && miniTeam !== null && 'score' in miniTeam
        ? miniTeam.score
        : undefined
    const score = typeof miniRuns === 'number' ? miniRuns : current?.score
    const wickets =
      typeof miniTeam === 'object' && miniTeam !== null && 'wickets' in miniTeam &&
      typeof miniTeam.wickets === 'number'
        ? miniTeam.wickets
        : current?.wickets
    if (typeof score === 'number') {
      return typeof wickets === 'number'
        ? `The available API.SH data shows ${score}/${wickets}.`
        : `The available API.SH data shows ${score} runs.`
    }
    return 'A verified score is not available in the API.SH data for this match.'
  }

  if (/\b(explain|summari[sz]e|overview|match situation|how is .+ going)\b/i.test(questionText)) {
    const status = details.match?.status ?? details.match?.state
    const score = current?.score
    const wickets = current?.wickets
    const overs = current?.overs
    const facts = [
      status ? `Provider status: ${status}.` : null,
      typeof score === 'number'
        ? `Available innings score: ${score}${typeof wickets === 'number' ? `/${wickets}` : ''}${overs !== undefined && overs !== null ? ` in ${overs} overs` : ''}.`
        : null,
    ].filter((fact): fact is string => fact !== null)
    return facts.length
      ? facts.join(' ')
      : 'There are not enough verified API.SH match facts to summarize this match.'
  }

  throw new HttpError(400, 'This question is not supported by the available external match facts')
}

export async function answerExternalMatchQuestion(
  matchId: number,
  question: string,
): Promise<string> {
  const details = await getExternalMatchDetails(matchId)
  return answerFromFacts(question, details)
}
