# Architecture

## Application boundaries

- `client/` is the separately managed React, TypeScript, Vite and Tailwind CSS application.
- `server/src/` is the Node.js, Express and TypeScript API.
- MongoDB is accessed by the API through Mongoose. Browser code does not connect directly to the database.
- Simulator, WebSocket, predictions, chat and AI features are only implemented where described below; predictions, chat and AI are out of scope.

## Backend structure

```text
server/src/
  app.ts                 Express middleware and route composition
  server.ts              HTTP, WebSocket and simulator lifecycle
  config/                Validated environment settings
  controllers/           HTTP request handlers
  database/              MongoDB connection
  middleware/            Authentication, role authorization and error handling
  models/                User, Match and Ball Mongoose models
  routes/                 API route registration
  schemas/                 Zod request validation
  scripts/                 Admin provisioning and WebSocket load test
  services/                Auth, delivery, persistence and scoreboard logic
  simulator/               Leased live demo simulator lifecycle
  tests/                   Isolated API, simulator, scoreboard and WebSocket tests
  websocket/               Native ws replay/broadcast hub
```

## Match and ball persistence

The `Match` model uses string `_id: "demo"` and stores the title, two teams, innings metadata, current innings, match status, overs per innings, persistent `nextSeq`, and a simulator lease owner/expiry. Innings metadata holds batting team index and current runs, wickets and legal-ball count as transactional convenience counters.

The `Ball` model stores `matchId`, `seq`, `innings`, `over`, `ball`, `batsmanRuns`, `extras`, `extraTypes`, `totalRuns`, wicket fields, `legalDelivery` and `timestamp`. The unique compound index `{ matchId: 1, seq: 1 }` prevents duplicate sequence records; a match/innings/over index supports scoreboard aggregation.

At startup, demo initialization upserts the exact match id and recovers `nextSeq` from the maximum stored ball if necessary. A delivery allocates `nextSeq + 1`, inserts its Ball record and updates Match counters within a MongoDB transaction. Transaction write conflicts are retried by the MongoDB driver; failure does not broadcast an uncommitted event. This transaction requirement means use MongoDB Atlas or a replica-set deployment, not a standalone MongoDB server.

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
| WS | `/ws?matchId=<id>&since=<seq>` | Public | Replays missed events then sends live balls. |

Ball history defaults to 100 and caps at 500 records per response. `since` is a non-negative safe integer; clients fetch the next page using the last processed sequence.

## Native WebSocket protocol and replay algorithm

The endpoint is a native `ws` WebSocket upgrade at the exact `/ws` path, not Socket.IO. Every ball message is JSON with `type: "ball"`, `matchId`, increasing `seq` and the stored ball fields. A `ready` event marks replay completion; `ping`/`pong` frames support heartbeat. Unknown matches and malformed subscription parameters are rejected. Payloads, replay buffers and socket buffered bytes are bounded; slow consumers are closed.

On subscription the server registers the client first and marks it as replaying. It captures the persistent Match sequence as a fixed boundary, fetches all balls `(clientSince, boundary]` in ascending pages, and buffers concurrently published events. It sends buffered events in sequence order after replay, suppresses every `seq <= lastSentSeq`, then switches to live delivery. Registering before capturing the boundary closes the replay/live race: an event committed before the boundary is read is replayed, and an event committed afterward is buffered or delivered live. Duplicate replay/broadcast overlap is discarded by sequence.

The dashboard loads persisted scoreboard data, then subscribes from its last successfully processed `seq`. It consumes only the next expected sequence; a gap triggers REST recovery before later buffered events are applied. On reconnect it subscribes from that same processed cursor. It reports connection, loading and error states and derives score updates from actual ball messages. The token for authentication is not sent over the public live feed.

## Milestone 2 authentication

The User model stores name, normalized unique email, bcrypt password hash, fan/admin role, internal active state and timestamps. Password hashes and active state are excluded from normal queries/serialization. Signup rejects unknown fields, assigns `fan`, and hashes with bcrypt work factor 12. HS256 JWTs are validated with a strong environment secret and expire after one hour. `GET /api/auth/me` reloads the active user. Reusable backend role middleware returns 403 to a fan on admin-only routes. The private admin provisioning CLI is disabled unless `ADMIN_PROVISIONING_ENABLED=true`.

The browser stores only the Bearer token in `localStorage` because the API contract uses Authorization headers; this exposes it to successful same-origin script injection compared with an HttpOnly cookie. Production must use HTTPS and a strong CSP. Logout clears local storage; stateless tokens expire after one hour and disabled accounts fail the next user reload.

## Environment and runtime

Backend required variables: `MONGODB_URI`, `JWT_SECRET` (at least 32 characters and 16 distinct characters). Optional: `PORT` (3000), `NODE_ENV` (`development`), `CLIENT_ORIGIN` (`http://localhost:5173`), `ADMIN_PROVISIONING_ENABLED` (false). `VITE_API_BASE_URL` optionally sets the client API origin; Vite proxies `/api` and `/ws` to localhost:3000 in development. Express CORS allows the configured client origin.

Run `npm run dev`, `npm run build`, `npm start`, `npm test`; in `client/`, run `npm run dev`, `npm run build`, `npm run lint`. With a live API and database, `npm run test:ws-load` connects 50 clients, compares their delivery sequences with persisted history and measures message-to-client timestamp latency.

## Tests

Vitest loads a test-only environment and auth persistence is mocked, so auth tests do not reach any real database. Simulator, REST, scoreboard calculations and WebSocket hub behavior are tested with isolated stores/mocks and ephemeral local HTTP servers. The load test is a separate live integration test and requires the configured API and MongoDB. See [README.md](./README.md) for setup and manual requests.
