# Architecture

## Application boundaries

- `client/` is the separately managed React, TypeScript, Vite and Tailwind CSS application.
- `server/src/` is the Node.js, Express and TypeScript API.
- MongoDB is accessed by the API through Mongoose. Browser code does not connect directly to the database.
- Simulator, WebSocket, fan predictions and moderated fan chat are implemented as described below. AI commentary and Ask the Match remain out of scope.

## Backend structure

```text
server/src/
  app.ts                 Express middleware and route composition
  server.ts              HTTP, WebSocket and simulator lifecycle
  config/                Validated environment settings
  controllers/           HTTP request handlers
  database/              MongoDB connection
  middleware/            Authentication, role authorization and error handling
  models/                User, Match, Ball, Prediction and chat Mongoose models
  routes/                 API route registration
  schemas/                 Zod request validation
  scripts/                 Admin provisioning and WebSocket load test
  services/                Auth, chat moderation, delivery, persistence and scoring logic
  simulator/               Leased live demo simulator lifecycle
  tests/                   Isolated API, simulator, scoreboard and WebSocket tests
  websocket/               Native ws replay/broadcast hub
```

## Match and ball persistence

The `Match` model uses string `_id: "demo"` and stores the title, two teams, innings metadata, current innings, match status, overs per innings, persistent `nextSeq`, and a simulator lease owner/expiry. Innings metadata holds batting team index and current runs, wickets and legal-ball count as transactional convenience counters.

The `Ball` model stores `matchId`, `seq`, `innings`, `over`, `ball`, `batsmanRuns`, `extras`, `extraTypes`, `totalRuns`, wicket fields, `legalDelivery` and `timestamp`. The unique compound index `{ matchId: 1, seq: 1 }` prevents duplicate sequence records; a match/innings/over index supports scoreboard aggregation.

At startup, demo initialization upserts the exact match id and recovers `nextSeq` from the maximum stored ball if necessary. A delivery allocates `nextSeq + 1`, inserts its Ball record and updates Match counters within a MongoDB transaction. Transaction write conflicts are retried by the MongoDB driver; failure does not broadcast an uncommitted event. This transaction requirement means use MongoDB Atlas or a replica-set deployment, not a standalone MongoDB server.

The `Prediction` model references `User` and `Match` and stores `userId`, `matchId`, innings, zero-based over, bucket (`0-5`, `6-10` or `11+`), points, status (`pending`, `scored` or `void`), actual team runs, and Mongoose timestamps. Its unique compound index `{ userId: 1, matchId: 1, innings: 1, over: 1 }` enforces one prediction for each user/over; `{ matchId: 1, innings: 1, over: 1, status: 1 }` supports scoring pending entries efficiently.

The `ChatMessage` model references a Match and User and persists normalized text, `moderationStatus` and timestamps. Only approved messages are inserted. Its `{ matchId: 1, moderationStatus: 1, createdAt: -1, _id: -1 }` index supports chronological match history and cursor paging; `{ userId: 1, createdAt: -1 }` supports user-oriented queries. `ChatRateLimit` stores recent admitted request timestamps per user/match. Its unique `{ userId: 1, matchId: 1 }` index serializes updates; an `expiresAt` TTL index removes inactive rate-limit records.

## Simulator lifecycle and single producer

`server.ts` connects MongoDB, creates the HTTP server and native WebSocket hub, initializes the simulator, then starts listening. The simulator makes an initial persisted delivery and ticks every three seconds. It handles runs, boundaries, wickets, wides, no-balls (including a byes combination), byes and leg-byes.

A lease stored on the `demo` Match record prevents multiple app processes from simulating the same match. Atomic lease acquisition permits one owner; a five-second renewal maintains a fifteen-second lease. Losing renewal stops delivery until lease reacquisition. Graceful shutdown stops timers and releases the lease. A crash leaves a lease that expires automatically. The process-level singleton additionally prevents duplicate simulators inside one server process. Simulator startup is disabled in `NODE_ENV=test`.

An innings changes after ten wickets or the configured legal-ball limit. Wide/no-ball deliveries do not advance the legal-ball count; byes/leg-byes do, unless combined with an illegal delivery. The demo remains live and proceeds to a new alternating innings after each completed innings.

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
| WS | `/ws?matchId=<id>&since=<seq>` | Public | Replays missed events then sends live balls. |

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

The dashboard loads persisted scoreboard data, then subscribes from its last successfully processed `seq`. It consumes only the next expected sequence; a gap triggers REST recovery before later buffered events are applied. On reconnect it subscribes from that same processed cursor. It reports connection, loading and error states and derives score updates from actual ball messages. The token for authentication is not sent over the public live feed.

## Milestone 2 authentication

The User model stores name, normalized unique email, bcrypt password hash, fan/admin role, internal active state and timestamps. Password hashes and active state are excluded from normal queries/serialization. Signup rejects unknown fields, assigns `fan`, and hashes with bcrypt work factor 12. HS256 JWTs are validated with a strong environment secret and expire after one hour. `GET /api/auth/me` reloads the active user. Reusable backend role middleware returns 403 to a fan on admin-only routes. The private admin provisioning CLI is disabled unless `ADMIN_PROVISIONING_ENABLED=true`.

The browser stores only the Bearer token in `localStorage` because the API contract uses Authorization headers; this exposes it to successful same-origin script injection compared with an HttpOnly cookie. Production must use HTTPS and a strong CSP. Logout clears local storage; stateless tokens expire after one hour and disabled accounts fail the next user reload.

## Environment and runtime

Backend required variables: `MONGODB_URI`, `JWT_SECRET` (at least 32 characters and 16 distinct characters). Optional: `PORT` (3000), `NODE_ENV` (`development`), `CLIENT_ORIGIN` (`http://localhost:5173`), `ADMIN_PROVISIONING_ENABLED` (false), `GROQ_API_KEY` (chat submissions fail closed with 503 when unset), `GROQ_MODEL` (`llama-3.1-8b-instant`) and `CHAT_MODERATION_TIMEOUT_MS` (5000; bounded to 500–15000). Keep the Groq key backend-only and never use a `VITE_` prefix. `VITE_API_BASE_URL` optionally sets the client API origin; Vite proxies `/api` and `/ws` to localhost:3000 in development. Express CORS allows the configured client origin.

Run `npm run dev`, `npm run build`, `npm start`, `npm test`; in `client/`, run `npm run dev`, `npm run build`, `npm run lint`. With a live API and database, `npm run test:ws-load` connects 50 clients, compares their delivery sequences with persisted history and measures message-to-client timestamp latency.

## Tests

Vitest loads a test-only environment and auth persistence is mocked, so auth tests do not reach any real database. Simulator, REST, scoreboard calculations, prediction workflows, chat validation/moderation/rate limiting/history and WebSocket behavior are tested with isolated stores/mocks and ephemeral local HTTP servers; Groq is mocked and no key is needed for tests. The rate-limit concurrency tests verify the atomic update contract with a mocked store, not a live MongoDB deployment. The load test is a separate live integration test and requires the configured API and MongoDB. See [README.md](./README.md) for setup and manual requests.
