import type { BallRecord } from '../models/ball.model.js'

export type LiveCommentaryEvent =
  | 'dot'
  | 'one'
  | 'two'
  | 'three'
  | 'four'
  | 'six'
  | 'wicket'
  | 'wide'
  | 'no-ball'
  | 'bye'
  | 'leg-bye'
  | 'runs'

const templates: Record<LiveCommentaryEvent, readonly string[]> = {
  dot: [
    'No run added from that delivery.',
    'The score stays unchanged on the ball.',
    'A scoreless delivery; the total holds.',
    'Nothing added to the score this time.',
  ],
  one: [
    'One run added to the total.',
    'A single keeps the score moving.',
    'The delivery yields one run.',
    'One on the board from that ball.',
  ],
  two: [
    'Two runs added from the delivery.',
    'A pair moves the total along.',
    'The ball brings two to the score.',
    'Two on the board from that delivery.',
  ],
  three: [
    'Three runs added to the total.',
    'A trio from the delivery keeps the score ticking.',
    'The ball yields three runs.',
    'Three on the board from that delivery.',
  ],
  four: [
    'Four runs added from the delivery.',
    'The total advances by four.',
    'A four-run return from that ball.',
    'Four on the board from the delivery.',
  ],
  six: [
    'Six runs added from the delivery.',
    'The total climbs by six.',
    'A six-run return from that ball.',
    'Six on the board from the delivery.',
  ],
  wicket: [
    'A wicket falls on that delivery.',
    'The ball brings a wicket for the fielding side.',
    'A dismissal is recorded; wicket down.',
    'Wicket! The delivery changes the scorecard.',
  ],
  wide: [
    'Wide called; the delivery adds to the total.',
    'A wide is signaled and recorded.',
    'The wide call moves the score along.',
    'Wide ball; the extra is added to the total.',
  ],
  'no-ball': [
    'No-ball called; the total advances.',
    'A no-ball is recorded on that delivery.',
    'The no-ball adds extras to the score.',
    'No-ball signal, with the score moving on.',
  ],
  bye: [
    'Byes are added to the total.',
    'A bye is recorded from the delivery.',
    'The scoring record credits byes on that ball.',
    'Byes move the total along.',
  ],
  'leg-bye': [
    'Leg-byes are added to the total.',
    'A leg-bye is recorded from the delivery.',
    'The scoring record credits leg-byes on that ball.',
    'Leg-byes move the total along.',
  ],
  runs: [
    'Runs are added from the delivery.',
    'The score moves on from that ball.',
    'The delivery adds to the total.',
    'The scoreboard advances on the ball.',
  ],
}

type CommentaryDelivery = Pick<BallRecord, 'wicket' | 'extraTypes' | 'totalRuns'>

export function getLiveCommentaryEvent(ball: CommentaryDelivery): LiveCommentaryEvent {
  if (ball.wicket) return 'wicket'
  if (ball.extraTypes.includes('wide')) return 'wide'
  if (ball.extraTypes.includes('no-ball')) return 'no-ball'
  if (ball.extraTypes.includes('bye')) return 'bye'
  if (ball.extraTypes.includes('leg-bye')) return 'leg-bye'

  switch (ball.totalRuns) {
    case 0:
      return 'dot'
    case 1:
      return 'one'
    case 2:
      return 'two'
    case 3:
      return 'three'
    case 4:
      return 'four'
    case 6:
      return 'six'
    default:
      return 'runs'
  }
}

export function selectLiveCommentary(
  ball: CommentaryDelivery,
  random: () => number = Math.random,
): string {
  const options = templates[getLiveCommentaryEvent(ball)]
  const sample = random()
  const boundedSample = Number.isFinite(sample)
    ? Math.max(0, Math.min(sample, 1 - Number.EPSILON))
    : 0
  return options[Math.floor(boundedSample * options.length)]!
}
