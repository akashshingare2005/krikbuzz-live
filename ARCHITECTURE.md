# Architecture

## Application boundaries

- `client/` is the separately managed React, TypeScript, Vite and Tailwind CSS application.
- `server/src/` is the Node.js, Express and TypeScript API.
- MongoDB is accessed by the API through Mongoose. Browser code does not connect directly to the database.
- Simulator, WebSocket, fan predictions, moderated fan chat, asynchronous AI commentary and grounded Ask the Match are implemented as described below.

## Backend structure

```text
server/src/
  app.ts                 Express middleware and route composition
  server.ts              HTTP, WebSocket and simulator lifecycle
  config/                Validated environment settings
  controllers/           HTTP request handlers
  database/              MongoDB connection
  middleware/            Authentication, role authorization and error handling
  models/                User, Match, Ball, Prediction, chat and commentary models
  routes/                 API route registration
  schemas/                 Zod request validation
  scripts/                 Admin provisioning and WebSocket load test
  services/                Auth, API.SH adapter, Groq client, moderation, commentary, grounded Ask, persistence and scoring
  simulator/               Leased live demo and independent commentary worker lifecycle
  tests/                   Isolated API, simulator, scoreboard and WebSocket tests
  websocket/               Native ws replay/broadcast hub
```

## Match and ball persistence

The `Match` model uses string `_id: "demo"` and stores the title, format (`T20`, `ODI` or `Test`), configured `inningsPerMatch` (1–4), two teams, innings metadata, current innings, match status, overs per innings, persistent `nextSeq`, and a simulator lease owner/expiry. A new demo match reads its format, innings count and over cap from `DEMO_MATCH_FORMAT`, `DEMO_MATCH_INNINGS_PER_MATCH` and `DEMO_MATCH_OVERS_PER_INNINGS` (T20/ODI default to two innings; Test defaults to four; default caps are 20, 50 and 90 overs respectively). Existing valid settings are preserved. Startup migrates legacy records with missing configuration and marks a live record already beyond its configured innings count completed without deleting historical balls.

The `Ball` model stores `matchId`, `seq`, `innings`, `over`, `ball`, `batsmanRuns`, `extras`, `extraTypes`, `totalRuns`, wicket fields, `legalDelivery` and `timestamp`. The unique compound index `{ matchId: 1, seq: 1 }` prevents duplicate sequence records; a match/innings/over index supports scoreboard aggregation.

At startup, demo initialization upserts the exact match id and recovers `nextSeq` from the maximum stored ball if necessary. A delivery allocates `nextSeq + 1`, inserts its Ball record and updates Match counters within a MongoDB transaction. Transaction write conflicts are retried by the MongoDB driver; failure does not broadcast an uncommitted event. This transaction requirement means use MongoDB Atlas or a replica-set deployment, not a standalone MongoDB server.

The `Prediction` model references `User` and `Match` and stores `userId`, `matchId`, innings, zero-based over, bucket (`0-5`, `6-10` or `11+`), points, status (`pending`, `scored` or `void`), actual team runs, and Mongoose timestamps. Its unique compound index `{ userId: 1, matchId: 1, innings: 1, over: 1 }` enforces one prediction for each user/over; `{ matchId: 1, innings: 1, over: 1, status: 1 }` supports scoring pending entries efficiently.

The `ChatMessage` model references a Match and User and persists normalized text, `moderationStatus` and timestamps. Only approved messages are inserted. Its `{ matchId: 1, moderationStatus: 1, createdAt: -1, _id: -1 }` index supports chronological match history and cursor paging; `{ userId: 1, createdAt: -1 }` supports user-oriented queries. `ChatRateLimit` stores recent admitted request timestamps per user/match. Its unique `{ userId: 1, matchId: 1 }` index serializes updates; an `expiresAt` TTL index removes inactive rate-limit records.

The `BallCommentary` model references a persisted Ball by `matchId` and `seq`, with unique `{ matchId: 1, seq: 1 }`. It stores status (`pending`, `processing`, `generated`, `failed`), generated text, retry count, next attempt time, worker lease owner/expiry, generated time and a non-sensitive error code. Simulator writes create the pending job in the same transaction as the ball, so no committed delivery misses its job. Backfill inserts any missing jobs for historical balls after process startup.

## Simulator lifecycle and single producer

`server.ts` connects MongoDB, creates the HTTP server and native WebSocket hub, initializes the simulator, then starts listening. The simulator makes an initial persisted delivery, then uses the validated `SIMULATOR_INTERVAL_MS` setting (default `10000`, range `1000`–`60000`) for subsequent ticks. It handles runs, boundaries, wickets, wides, no-balls (including a byes combination), byes and leg-byes.

A lease stored on the `demo` Match record prevents multiple app processes from simulating the same match. Atomic lease acquisition permits one owner; a five-second renewal maintains a fifteen-second lease. Losing renewal stops delivery until lease reacquisition. Graceful shutdown stops timers and releases the lease. A crash leaves a lease that expires automatically. The process-level singleton additionally prevents duplicate simulators inside one server process. Simulator startup is disabled in `NODE_ENV=test`.

An innings changes after ten wickets or the configured legal-ball limit. Wide/no-ball deliveries do not advance the legal-ball count; byes/leg-byes do, unless combined with an illegal delivery. The persisted delivery transaction advances to another alternating innings only while `currentInnings < inningsPerMatch`. Ending the configured final innings atomically marks the match completed and clears its lease; the final ball is still published, after which the simulator clears its timers and stops. Later delivery attempts cannot persist balls or create further innings. A simulator instance also stops if another instance has already completed the match.

## Score calculations

Scoreboard run, wicket and legal-ball counts and per-over totals aggregate persisted Ball records. Match innings metadata supplies innings/team identity, not the score source. `over` is `floor(legalBallsBefore / 6)` and displayed overs are `floor(legalBalls / 6).(legalBalls % 6)`; decimal overs are never used. Run rate is `runs * 6 / legalBalls` (zero when no legal balls have been bowled). Extras are included in team runs and excluded from batsman runs. Byes and leg-byes contribute to total runs and are legal deliveries.

## REST API

| Method | Path | Access | Behavior |
| --- | --- | --- | --- |
| GET | `/api/health` | Public | Returns exactly `{ "status": "ok" }`. |
| POST | `/api/auth/signup` | Public, rate-limited | Creates a fan account; HTTP 201 with `{ "token", "user" }`. |
| POST | `/api/auth/login` | Public, rate-limited | Verifies credentials; HTTP 200 with `{ "token", "user" }`. |
| GET | `/api/auth/me` | Bearer JWT | Returns a safe user profile. |
| GET | `/api/matches` | Public | Returns `{ "matches": [...] }` with scoreboard data. |
| GET | `/api/matches/:id` | Public | Returns one scoreboard or 404. |
| GET | `/api/matches/:id/balls?since=<seq>&limit=<n>` | Public | Returns `{ "balls": [...] }`, ascending by sequence. |
| POST | `/api/matches/:id/predictions` | Bearer JWT | Creates one prediction for an innings/over; 201, or 400/401/404/409. |
| GET | `/api/matches/:id/predictions/me?innings=<n>&over=<n>` | Bearer JWT | Returns the current user's prediction and authoritative lock state. |
| GET | `/api/matches/:id/predictions/mine` | Bearer JWT | Returns the current user's recent predictions and scoring feedback. |
| GET | `/api/matches/:id/leaderboard` | Public | Returns `{ "leaderboard": [...] }` ranked by points. |
| POST | `/api/matches/:id/chat` | Bearer JWT | Moderates then persists and broadcasts approved text; 201, or 400/401/404/422/429/503. |
| GET | `/api/matches/:id/chat?limit=<n>&before=<id>` | Bearer JWT | Returns approved history in chronological order with a cursor. |
| GET | `/api/matches/:id/commentary?since=<seq>&limit=<n>` | Public | Returns persisted commentary statuses in ascending sequence order. |
| POST | `/api/matches/:id/ask` | Bearer JWT | Answers supported match questions from stored match facts; 400/401/404/503 as applicable. |
| GET | `/api/external/matches?status=<live\|recent\|upcoming>&type=<all\|international\|league\|domestic\|women>` | Public | Reads API.SH Cricbuzz match listings; response includes provider freshness metadata. |
| GET | `/api/external/matches/:matchId` | Public | Reads external match info, scorecard, commentary, overs and squads. Does not read or write demo match state. |
| GET | `/api/external/matches/:matchId/commentary?innings=<n>&cursor=<provider-cursor>` | Public | Reads API.SH commentary using the provider's documented cursor. |
| GET | `/api/external/matches/:matchId/overs?innings=<n>&cursor=<provider-cursor>` | Public | Reads API.SH over summaries using the provider's documented cursor. |
| POST | `/api/external/matches/:matchId/ask` | Bearer JWT | Answers supported questions from real API.SH scorecard/match facts; unsupported topics are rejected. |
| WS | `/ws?matchId=<id>&since=<seq>` | Public | Replays missed balls, then sends live ball, commentary, chat and leaderboard events. |

### API.SH Cricbuzz provider boundary

`apish-cricbuzz.service.ts` owns server-side API.SH authentication, typed response validation, normalization, bounded timeout/retry behavior, and a bounded in-process response cache. It uses only documented match-list status/type values, required integer `match_id`, and the returned commentary/over-summary `next_cursor`; match listings have no documented pagination parameter. Provider errors are logged with endpoint, HTTP status, and a sanitized code only. Provider response bodies, raw source payloads, and API keys are not returned to the frontend.

The read-only routes are mounted under `/api/external/matches`, separate from `/api/matches`. Freshness metadata distinguishes cache hits and stale-on-provider-failure responses. External Ask answers use provider match/scorecard data and explicitly decline unsupported or unavailable facts. There is no route connecting external provider IDs to `Match`, simulator persistence, predictions, chat, or the demo WebSocket sequence.

Ball history defaults to 100 and caps at 500 records per response. `since` is a non-negative safe integer; clients fetch the next page using the last processed sequence.

### Prediction locking, scoring and leaderboard

Prediction submission accepts only `{ "innings": number, "over": number, "bucket": "0-5" | "6-10" | "11+" }`; unknown fields and invalid targets are rejected by Zod. The service loads the match and its innings counters inside a MongoDB transaction, checks that the target is in the current live innings and has not started, then checks persisted balls. A first wide/no-ball also locks the over because it creates a Ball record even though legal-ball count does not advance. The match's `predictionLockVersion` write guard serializes concurrent submission with simulator delivery commits; the unique compound index independently resolves concurrent duplicate submissions to HTTP 409. Clients cannot provide a timestamp or override the server-derived lock.

When a delivery completes an over, scoring runs inside the same transaction that persists the delivery. Actual runs are aggregated from that innings/over's persisted `Ball.totalRuns`, so all extras are included. A prediction earns 10 points for an exact bucket, 3 for an adjacent bucket, and 0 otherwise. Only records still marked `pending` are updated to `scored`; status-filtered writes plus transactionality make retries idempotent. At an innings boundary, any pending prediction for an unfinished over becomes `void` and earns zero points.

The public leaderboard aggregates points and prediction counts by user for a match, joins the safe user name, and sorts by total points descending, exact correct predictions descending, then user ID ascending for deterministic ties. Its entries include rank, name, total points, prediction count, scored count and exact-correct count. The dashboard reads this endpoint and refreshes on a WebSocket leaderboard notification.

## Native WebSocket protocol and replay algorithm

The endpoint is a native `ws` WebSocket upgrade at the exact `/ws` path, not Socket.IO. Every ball message is JSON with `type: "ball"`, `matchId`, increasing `seq` and the stored ball fields. A `ready` event marks replay completion; `ping`/`pong` frames support heartbeat. Unknown matches and malformed subscription parameters are rejected. Payloads, replay buffers and socket buffered bytes are bounded; slow consumers are closed.

On subscription the server registers the client first and marks it as replaying. It captures the persistent Match sequence as a fixed boundary, fetches all balls `(clientSince, boundary]` in ascending pages, and buffers concurrently published events. It sends buffered events in sequence order after replay, suppresses every `seq <= lastSentSeq`, then switches to live delivery. Registering before capturing the boundary closes the replay/live race: an event committed before the boundary is read is replayed, and an event committed afterward is buffered or delivered live. Duplicate replay/broadcast overlap is discarded by sequence. Prediction scoring may additionally emit `{ "type": "leaderboard", "matchId", "innings", "over" }`; ball event shape and sequence behavior remain unchanged.

Approved chat messages are broadcast as `{ "type": "chat", "id", "matchId", "user": { "id", "name" }, "text", "timestamp" }` only to subscribers of that match. The event bus is attached to the existing hub lifecycle; chat messages are not inserted into ball replay or allowed to change ball sequence ordering. Each subscription tracks a bounded recent set of chat IDs to suppress duplicate broadcasts. The authenticated REST history API uses a message-ID cursor, sorts by `(createdAt, _id)`, and returns each page oldest-to-newest. The client merges history, send responses and WebSocket events by message ID and reloads the latest history after reconnect to recover missed chat.

### Chat moderation and rate limiting

The POST API accepts only a `text` field, normalized with Unicode NFC, control-character cleanup and whitespace collapsing, capped at 500 characters. It checks match existence, consumes an atomic per-user/per-match quota, calls the configured backend Groq model, and persists only approved content. The moderation prompt explicitly labels the message as untrusted data and instructs the model not to follow embedded directions; provider output must match the expected JSON verdict. Abuse, threats, hateful content and explicit harmful content return 422 and are never persisted or broadcast. Missing API key, timeout, network/provider errors and malformed output fail closed with 503. Chat text and API credentials are not logged or sent to client code.

The rate-limit document uses a MongoDB aggregation update with `$$NOW` to filter timestamps newer than ten seconds and append only while fewer than five are present. This single-document atomic update is shared across application instances; duplicate-key races during initial upsert retry against the unique `{ userId, matchId }` record. A TTL index cleans up inactive records. Rate limiting happens before the LLM call to bound provider use; an admitted request consumes a slot even if moderation later fails or rejects the content.

### AI commentary lifecycle and failure handling

Feature services depend on the provider-neutral `AIProvider` interface in `ai-provider.ts`; its Groq adapter is the only layer that maps generic interactive/background priority to Groq-specific scheduler categories. `groq-client.ts` performs backend-only Groq requests using validated `GROQ_API_KEY`, `GROQ_MODEL` (default `openai/gpt-oss-20b`) and `GROQ_TIMEOUT_MS` (default `20000`, bounded to 500–60000 ms per provider attempt). Requests use model-supported `temperature`, `max_completion_tokens`, `reasoning_effort: low`, and JSON Object Mode; the response envelope and feature-specific JSON schemas are validated. Provider errors log only status, bounded type/code/parameter/request identifiers, rate-limit remaining counts, queue depth, timeout and duration—not messages, prompts, response bodies or credentials. HTTP 400 is non-retryable; short transient 429/5xx errors use bounded exponential retries, while commentary persists bounded retry timing and respects provider rate-limit headers.

The simulator transaction inserts one `BallCommentary` record per persisted Ball with a randomly selected deterministic template fallback and a priority (`wicket`, `boundary`, `over-completion` or `normal`); the unique `{ matchId, seq }` index provides persistent deduplication. The fallback classifier prioritizes wickets and extra types, then uses persisted team runs to choose dot/one/two/three/four/six templates; templates avoid inventing shot or player actions. The simulator broadcasts the fallback immediately after the persisted ball, before any provider result. The independent worker claims contiguous jobs in sequence order with atomic database leases and defaults to one active batch. It batches up to `AI_COMMENTARY_BATCH_SIZE` (1–5, default 3), waiting up to `AI_COMMENTARY_BATCH_WINDOW_MS` (0–30000 ms, default 11000) for adjacent normal deliveries. Wickets, boundaries and completed overs bypass the window and flush promptly. Each batch request loads persisted Ball and verified Match/innings/team context once, returns one `{seq, commentary}` per delivery, and is validated per sequence; valid AI lines are persisted independently while malformed items alone remain retryable. Successful AI text is broadcast as a separate replacement event in ascending sequence order. The fallback remains stored and visible after provider failure or retry exhaustion; HTTP 400/configuration errors are terminal, while transient failures retry with `Retry-After` and bounded backoff up to `AI_COMMENTARY_MAX_ATTEMPTS`. A lease permits crash recovery; startup backfill creates missing jobs and fills missing fallback text for legacy balls. The commentary history endpoint also derives a fallback from each stored Ball if a legacy job is not yet available. Queue-pressure monitoring pauses new DB claims without deleting persisted jobs. Commentary generation never runs in the simulator delivery path, and the worker is disabled in tests.

The event shape is `{ "type": "commentary", "matchId", "seq", "status", "source", "commentary", "timestamp" }`, where `source` is `live` for a template or `ai` for a generated replacement. It is match-scoped and separate from `type: "ball"`; it cannot change ball sequence order or delay the ball broadcast. Since commentary can complete after replay or while a client is offline, `GET /api/matches/:id/commentary?since=<seq>&limit=<n>` returns a commentary entry for each persisted Ball in ascending sequence order, using the template whenever no AI text exists. The browser merges this endpoint with WebSocket events by sequence and fetches recent statuses on initial load and every socket reconnect. Both template and AI text render beside the corresponding delivery; the label changes from “Live commentary” to “AI” on successful replacement. Provider failure leaves the fallback in place instead of an indefinite “generating” state.

### Grounded Ask the Match

`POST /api/matches/:id/ask` requires Bearer authentication and a Zod-validated question. The service loads the Match and aggregates persisted Ball records by innings and over, deriving totals, wickets, legal balls, cricket-format overs, run rates, fours, sixes and extras in backend code. Direct score, wicket, run-rate, boundary and over-total questions use these calculations without a provider call. Each fact is labeled with innings number and whether it is current or previous. Team attribution comes from Match innings metadata. The current schema does not record individual batter identity, so top-scorer questions explicitly state that the stored data cannot answer.

The user's question is treated as untrusted input. Unsupported topics return a limited capability response without calling the provider. For natural-language summaries, the configured model receives only the question and finite list of backend-calculated fact IDs and may return only selected IDs. Zod validates its JSON response; every ID must exist in the provided facts. The server constructs the final answer exclusively from selected stored facts, so the model cannot supply numbers, names or unsupported match claims. Provider failures or invalid selections return 503; deterministic scoreboard answers remain available and no fabricated fallback is returned. The UI sends only authenticated API requests, retains successful exchanges in page state, and displays provider errors rather than invented answers.

The dashboard loads persisted scoreboard data, then subscribes from its last successfully processed `seq`. It consumes only the next expected sequence; a gap triggers REST recovery before later buffered events are applied. On reconnect it subscribes from that same processed cursor. It reports connection, loading and error states and derives score updates from actual ball messages. The token for authentication is not sent over the public live feed.

## Milestone 2 authentication

The User model stores name, normalized unique email, bcrypt password hash, fan/admin role, internal active state and timestamps. Password hashes and active state are excluded from normal queries/serialization. Signup rejects unknown fields, assigns `fan`, and hashes with bcrypt work factor 12. HS256 JWTs are validated with a strong environment secret and expire after one hour. `GET /api/auth/me` reloads the active user. Reusable backend role middleware returns 403 to a fan on admin-only routes. The private admin provisioning CLI is disabled unless `ADMIN_PROVISIONING_ENABLED=true`.

The browser stores only the Bearer token in `localStorage` because the API contract uses Authorization headers; this exposes it to successful same-origin script injection compared with an HttpOnly cookie. Production must use HTTPS and a strong CSP. Logout clears local storage; stateless tokens expire after one hour and disabled accounts fail the next user reload.

Login and signup share a single per-IP Express rate limiter with a 15-minute window. Production and test environments allow 10 total attempts; only `NODE_ENV=development` uses the higher local-development limit of 100. Exceeded requests return HTTP 429 with a `Retry-After` header and a message showing the remaining retry duration. This does not alter password policy, bcrypt work factor or JWT validation.

## Environment and runtime

Backend required variables: `MONGODB_URI`, `JWT_SECRET` (at least 32 characters and 16 distinct characters). Optional: `PORT` (3000), `NODE_ENV` (`development`), `CLIENT_ORIGIN` (`http://localhost:5173`), `SIMULATOR_INTERVAL_MS` (10000; bounded to 1000–60000), `DEMO_MATCH_FORMAT` (`T20`, `ODI`, or `Test`), `DEMO_MATCH_INNINGS_PER_MATCH` (1–4; defaults to 2 or 4 based on format), `DEMO_MATCH_OVERS_PER_INNINGS` (defaults to 20/50/90 based on format), `ADMIN_PROVISIONING_ENABLED` (false), `GROQ_API_KEY` (chat moderation fails closed when unavailable; Ask summaries return 503 while deterministic facts remain available; commentary jobs retry and fail explicitly), `GROQ_MODEL` (`openai/gpt-oss-20b`), `GROQ_TIMEOUT_MS` (20000; bounded to 500–60000), `CHAT_MODERATION_TIMEOUT_MS` (20000; bounded to 500–20000), `AI_COMMENTARY_MAX_ATTEMPTS` (3; bounded to 1–5), `AI_COMMENTARY_BATCH_SIZE` (3; bounded to 1–5), and `AI_COMMENTARY_BATCH_WINDOW_MS` (11000; bounded to 0–30000). Keep the Groq key backend-only and never use a `VITE_` prefix. `VITE_API_BASE_URL` optionally sets the client API origin; Vite proxies `/api` and `/ws` to localhost:3000 in development. Express CORS allows the configured client origin.

Run `npm run dev`, `npm run build`, `npm start`, `npm test`; in `client/`, run `npm run dev`, `npm run build`, `npm run lint`. With a live API and database, `npm run test:ws-load` connects 50 clients, compares their delivery sequences with persisted history and measures message-to-client timestamp latency.

## Tests

Vitest loads a test-only environment and auth persistence is mocked, so tests do not reach a real database. Simulator, REST, scoreboard calculations, prediction workflows, chat validation/moderation/rate limiting/history, WebSocket behavior, commentary validation/job retries and grounded Ask facts are tested with isolated stores/mocks and ephemeral local HTTP servers. Groq is mocked and no key is needed for tests. The rate-limit concurrency tests verify the atomic update contract with a mocked store, not a live MongoDB deployment. The load test is a separate live integration test and requires the configured API and MongoDB. Real Groq integration requires a valid key and is not established by mocked tests. See [README.md](./README.md) for setup and manual requests.
