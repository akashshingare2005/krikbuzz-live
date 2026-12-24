import type { ExternalMatch, ExternalMatchStatus } from './live-api'

const recentStatus = /\b(complete|completed|result|won by|drawn|draw|abandoned|no result|tied|cancelled|canceled)\b/
const upcomingStatus = /\b(preview|scheduled|fixture|match starts|starts soon|yet to begin|not started|upcoming|will begin)\b/
const liveStatus = /\b(live|in progress|innings break|stumps|lunch|tea|day\s+\d+|session break|rain delay|drinks break)\b/

export function classifyExternalMatch(
  match: ExternalMatch,
  now = Date.now(),
): ExternalMatchStatus | null {
  const description = [match.state, match.state_title, match.status]
    .filter((value): value is string => Boolean(value))
    .join(' ')
    .toLowerCase()

  if (recentStatus.test(description)) return 'recent'
  if (upcomingStatus.test(description)) return 'upcoming'
  if (liveStatus.test(description)) return 'live'

  const startTime = match.start_time ? Date.parse(match.start_time) : Number.NaN
  if (!Number.isNaN(startTime) && startTime > now) return 'upcoming'
  return null
}

export function belongsInExternalMatchTab(
  match: ExternalMatch,
  tab: ExternalMatchStatus,
  now = Date.now(),
): boolean {
  const classification = classifyExternalMatch(match, now)
  return classification === null || classification === tab
}
