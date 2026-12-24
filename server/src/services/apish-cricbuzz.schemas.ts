import { z } from 'zod'

const optionalText = z.string().nullable().optional()
const optionalNumber = z.number().nullable().optional()
const inningsSchema = z.object({
  innings_id: z.number().int().optional(),
  runs: optionalNumber,
  wickets: optionalNumber,
  overs: z.union([z.number(), z.string()]).nullable().optional(),
  declared: z.boolean().optional(),
  follow_on: z.boolean().optional(),
}).passthrough()

const teamSchema = z.object({
  id: z.number().int().optional(),
  name: optionalText,
  short_name: optionalText,
  image: optionalText,
  innings: z.array(inningsSchema).optional(),
}).passthrough()

const venueSchema = z.object({
  id: z.number().int().optional(),
  ground: optionalText,
  city: optionalText,
  country: optionalText,
  timezone: optionalText,
  latitude: optionalNumber,
  longitude: optionalNumber,
}).passthrough()

const matchSchema = z.object({
  match_id: z.number().int().positive(),
  series_id: z.number().int().nullable().optional(),
  series_name: optionalText,
  description: optionalText,
  format: optionalText,
  match_type: optionalText,
  start_time: optionalText,
  end_time: optionalText,
  state: optionalText,
  status: optionalText,
  state_title: optionalText,
  team1: teamSchema.optional(),
  team2: teamSchema.optional(),
  venue: venueSchema.nullable().optional(),
  current_batting_team_id: z.number().int().nullable().optional(),
  url: optionalText,
}).passthrough()

const seriesSchema = z.object({
  series_id: z.number().int(),
  series_name: z.string(),
  match_type: optionalText,
  match_ids: z.array(z.number().int()).default([]),
}).passthrough()

export const matchListSchema = z.object({
  status: z.enum(['live', 'recent', 'upcoming']).optional(),
  type: z.enum(['all', 'international', 'league', 'domestic', 'women']).optional(),
  count: z.number().int().optional(),
  series: z.array(seriesSchema).optional(),
  matches: z.array(matchSchema),
  cached: z.boolean().optional(),
  fetched_at: optionalText,
  credits_used: z.number().optional(),
}).passthrough()

const idNameSchema = z.object({
  id: z.number().int().optional(),
  name: optionalText,
  short_name: optionalText,
}).passthrough()

const playerBattingSchema = z.object({
  player_id: z.number().int().optional(),
  name: optionalText,
  runs: optionalNumber,
  balls: optionalNumber,
  fours: optionalNumber,
  sixes: optionalNumber,
  strike_rate: optionalNumber,
  dismissal: optionalText,
  did_not_bat: z.boolean().optional(),
}).passthrough()

const playerBowlingSchema = z.object({
  player_id: z.number().int().optional(),
  name: optionalText,
  overs: z.union([z.number(), z.string()]).nullable().optional(),
  maidens: optionalNumber,
  runs: optionalNumber,
  wickets: optionalNumber,
  economy: optionalNumber,
}).passthrough()

const scorecardInningsSchema = z.object({
  innings_id: z.number().int().optional(),
  batting_team: idNameSchema.optional(),
  bowling_team: idNameSchema.optional(),
  score: optionalNumber,
  wickets: optionalNumber,
  overs: z.union([z.number(), z.string()]).nullable().optional(),
  run_rate: optionalNumber,
  balls: optionalNumber,
  extras: z.object({
    total: optionalNumber,
    byes: optionalNumber,
    leg_byes: optionalNumber,
    wides: optionalNumber,
    no_balls: optionalNumber,
    penalty: optionalNumber,
  }).passthrough().optional(),
  batting: z.array(playerBattingSchema).optional(),
  bowling: z.array(playerBowlingSchema).optional(),
  fall_of_wickets: z.array(z.record(z.string(), z.unknown())).optional(),
  partnerships: z.array(z.record(z.string(), z.unknown())).optional(),
  powerplays: z.array(z.record(z.string(), z.unknown())).optional(),
}).passthrough()

const matchHeaderSchema = z.object({
  match_id: z.number().int().optional(),
  description: optionalText,
  format: optionalText,
  match_type: optionalText,
  state: optionalText,
  status: optionalText,
  start_time: optionalText,
  end_time: optionalText,
  series_id: z.number().int().nullable().optional(),
  series_name: optionalText,
  team1: idNameSchema.optional(),
  team2: idNameSchema.optional(),
  venue: venueSchema.nullable().optional(),
}).passthrough()

export const matchInfoSchema = z.object({
  match_id: z.number().int().positive(),
  description: optionalText,
  format: optionalText,
  match_type: optionalText,
  year: optionalNumber,
  state: optionalText,
  status: optionalText,
  team1: idNameSchema.optional(),
  team2: idNameSchema.optional(),
  venue: venueSchema.nullable().optional(),
  series_id: z.number().int().nullable().optional(),
  series_name: optionalText,
  mini_score: z.record(z.string(), z.unknown()).nullable().optional(),
  toss_text: optionalText,
  result: z.record(z.string(), z.unknown()).nullable().optional(),
  url: optionalText,
}).passthrough()

export const scorecardSchema = z.object({
  match_id: z.number().int().positive(),
  status: optionalText,
  complete: z.boolean().optional(),
  header: matchHeaderSchema.optional(),
  innings: z.array(scorecardInningsSchema).default([]),
  cached: z.boolean().optional(),
  fetched_at: optionalText,
  credits_used: z.number().optional(),
}).passthrough()

const commentaryItemSchema = z.object({
  type: optionalText,
  innings_id: z.number().int().nullable().optional(),
  over: z.union([z.number(), z.string()]).nullable().optional(),
  timestamp: z.number().nullable().optional(),
  time: optionalText,
  text: optionalText,
  html: optionalText,
  events: z.array(z.string()).optional(),
  team: optionalText,
  batter: z.record(z.string(), z.unknown()).nullable().optional(),
  bowler: z.record(z.string(), z.unknown()).nullable().optional(),
  over_summary: z.record(z.string(), z.unknown()).nullable().optional(),
}).passthrough()

export const commentarySchema = z.object({
  match_id: z.number().int().positive(),
  innings: z.number().int().nullable().optional(),
  header: matchHeaderSchema.nullable().optional(),
  count: z.number().int().optional(),
  next_cursor: z.string().nullable().optional(),
  items: z.array(commentaryItemSchema).default([]),
  cached: z.boolean().optional(),
  fetched_at: optionalText,
  credits_used: z.number().optional(),
}).passthrough()

const overItemSchema = z.object({
  innings_id: z.number().int().optional(),
  over: z.number().optional(),
  runs: optionalNumber,
  score: optionalNumber,
  wickets: optionalNumber,
  summary: optionalText,
  team: optionalText,
  event: optionalText,
  timestamp: z.number().nullable().optional(),
  time: optionalText,
  batters: z.array(idNameSchema).optional(),
  striker_runs: optionalNumber,
  striker_balls: optionalNumber,
  non_striker_runs: optionalNumber,
  non_striker_balls: optionalNumber,
  bowlers: z.array(idNameSchema).optional(),
  bowler_overs: z.union([z.number(), z.string()]).nullable().optional(),
  bowler_maidens: optionalNumber,
  bowler_runs: optionalNumber,
  bowler_wickets: optionalNumber,
}).passthrough()

export const oversSchema = z.object({
  match_id: z.number().int().positive(),
  innings: z.number().int().nullable().optional(),
  count: z.number().int().optional(),
  next_cursor: z.string().nullable().optional(),
  items: z.array(overItemSchema).default([]),
  cached: z.boolean().optional(),
  fetched_at: optionalText,
  credits_used: z.number().optional(),
}).passthrough()

const squadPlayerSchema = z.object({
  id: z.number().int().optional(),
  name: optionalText,
  short_name: optionalText,
  nick_name: optionalText,
  role: optionalText,
  captain: z.boolean().optional(),
  keeper: z.boolean().optional(),
  substitute: z.boolean().optional(),
  batting_style: optionalText,
  bowling_style: optionalText,
  image: optionalText,
  playing_xi: z.boolean().optional(),
  profile_url: optionalText,
}).passthrough()

const squadTeamSchema = z.object({
  id: z.number().int().optional(),
  name: optionalText,
  short_name: optionalText,
  image: optionalText,
  players: z.object({
    playing_xi: z.array(squadPlayerSchema).optional(),
    bench: z.array(squadPlayerSchema).optional(),
    support_staff: z.array(squadPlayerSchema).optional(),
  }).passthrough().optional(),
}).passthrough()

export const squadsSchema = z.object({
  match_id: z.number().int().positive(),
  teams: z.array(squadTeamSchema).default([]),
  url: optionalText,
  cached: z.boolean().optional(),
  fetched_at: optionalText,
  credits_used: z.number().optional(),
}).passthrough()

export type ApiShMatch = z.infer<typeof matchSchema>
export type ApiShMatchInfo = z.infer<typeof matchInfoSchema>
export type ApiShScorecard = z.infer<typeof scorecardSchema>
export type ApiShCommentary = z.infer<typeof commentarySchema>
export type ApiShOvers = z.infer<typeof oversSchema>
export type ApiShSquads = z.infer<typeof squadsSchema>
