# Krikbuzz Live

Krikbuzz Live is a full-stack cricket application with a separately managed React/Vite client and Express/TypeScript API. The landing page is frontend-only; no fabricated match data or placeholder API responses are used.

## Requirements

- Node.js 20 or newer
- npm
- MongoDB Atlas or a MongoDB replica set (the simulator uses transactions)

## Setup

Install the backend and frontend dependencies separately:

```powershell
npm install
Set-Location client
npm install
Set-Location ..
```

Copy `.env.example` to `.env`. Set `MONGODB_URI` to the development database and replace `JWT_SECRET` with a randomly generated secret of at least 32 characters. For example, generate one with:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
```

Never commit `.env` or use development/test secrets in production. The API validates its required environment at startup.

Start the backend from the repository root:

```powershell
npm run dev
```

In another terminal, start the frontend:

```powershell
Set-Location client
npm run dev
```

Vite proxies `/api` requests to `http://localhost:3000`. The client and API retain separate package manifests and lockfiles.

The backend starts the persistent `demo` match simulator after connecting to MongoDB. Configure MongoDB before starting the API. MongoDB Atlas supports the multi-document transactions used to persist each ball and advance its sequence atomically.

Chat moderation uses the backend-only Groq provider. Set `GROQ_API_KEY` in `.env` to enable chat sending; without it, submissions fail closed with HTTP 503. `GROQ_MODEL` and `CHAT_MODERATION_TIMEOUT_MS` can configure the model and request timeout. Never prefix the key with `VITE_` or expose it to client builds.

## Authentication

The API persists users in MongoDB. Signup accepts only a name, email and password; every public registration receives the `fan` role. Passwords must be at least 12 characters with uppercase, lowercase and a number, and are hashed with bcryptjs (work factor 12). JWTs are signed with `JWT_SECRET`, expire after one hour, and are sent in the `Authorization: Bearer <token>` header.

```http
POST /api/auth/signup
Content-Type: application/json

{
  "name": "Akash",
  "email": "akash@example.com",
  "password": "StrongPassword123"
}
```

Signup returns HTTP 201; login returns HTTP 200. Both return:

```json
{
  "token": "<signed-jwt>",
  "user": {
    "id": "<user-id>",
    "name": "Akash",
    "email": "akash@example.com",
    "role": "fan"
  }
}
```

```http
POST /api/auth/login
Content-Type: application/json

{
  "email": "akash@example.com",
  "password": "StrongPassword123"
}
```

Use the token to request the current profile:

```http
GET /api/auth/me
Authorization: Bearer <signed-jwt>
```

The response is `{ "user": { "id": "...", "name": "...", "email": "...", "role": "fan" } }`. Password hashes and account-active flags are not included. Login errors use the same generic response for unknown, disabled, or incorrect-password accounts.

The browser stores the bearer token in `localStorage` because the API contract requires bearer authentication. This is less resistant to cross-site scripting than an HttpOnly cookie; keep the frontend free of untrusted scripts, use HTTPS in production, and avoid storing additional sensitive data. Logout removes the token from this browser; the stateless token remains valid until its one-hour expiry, unless the account is disabled.

For a separately hosted frontend/API, set the client build-time variable `VITE_API_BASE_URL` to the API origin and backend `CLIENT_ORIGIN` to the exact frontend origin. The Vite development proxy targets `http://localhost:3000` by default.

### Admin provisioning

There is no public admin signup or role-change API. Create a normal fan account first. To promote it through the private CLI, temporarily set `ADMIN_PROVISIONING_ENABLED=true` in the protected backend environment, then run:

```powershell
npm run admin:provision -- akash@example.com
```

The command requires the configured MongoDB access, only promotes an existing account, and should be disabled again after use. Restrict access to production environment configuration and database credentials.

## Live cricket

The dashboard is available at `http://localhost:5173/live` and reads the actual `demo` match scoreboard and ball history from the API.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/matches` | List match scoreboards with innings/over totals and recent balls. |
| `GET` | `/api/matches/:id` | Read a single match scoreboard. |
| `GET` | `/api/matches/:id/balls?since=<seq>&limit=<n>` | Read persisted balls after an inclusive sequence cursor; default limit 100, max 500. |
| `WS` | `/ws?matchId=demo&since=<seq>` | Subscribe to persisted ball events and replay missed sequences. |

Ball history is sorted by ascending `seq`. Paginate using the last returned sequence as the next `since` value; do not increment the cursor before successfully processing an event.

Each WebSocket event is JSON with `type: "ball"` and a monotonically increasing `seq`, along with the persisted delivery fields. The server sends a `ready` message after replay. The browser reconnects using its last processed sequence and de-duplicates replay/live overlap.

The simulator is leased through the MongoDB match record so only one app instance produces demo deliveries at a time. The lease is renewed while running and released on orderly shutdown; an expired lease can be claimed after a process crash. Each delivery, match sequence increment, and innings score increment are committed in one MongoDB transaction before it is broadcast. Delivery ticks run every three seconds after the initial persisted delivery.

Scores use integer legal-ball counts. Wides and no-balls are illegal; byes and leg-byes are legal unless paired with an illegal extra. Overs display as `legalBalls / 6` and `legalBalls % 6` (for example 17 legal balls is `2.5` overs). Run rate is `runs * 6 / legalBalls`.

## Fan predictions and leaderboard

Authenticated users can predict the team-run bucket for an innings and over before its first delivery. Public signup creates only fan accounts; prediction requests are authenticated with the normal Bearer JWT. The API reads match and persisted ball state, not client time or the displayed dashboard state, to decide whether an over is open.

```http
POST /api/matches/demo/predictions
Authorization: Bearer <signed-jwt>
Content-Type: application/json

{
  "innings": 1,
  "over": 3,
  "bucket": "6-10"
}
```

`over` is zero-based, like stored ball records (over `3` is displayed as the fourth over). Allowed buckets are `"0-5"`, `"6-10"` and `"11+"`. A successful request returns HTTP 201 and `{ "prediction": { "id", "innings", "over", "bucket", "points", "status", "actualRuns", "createdAt" } }`. Invalid inputs return 400, unauthenticated requests 401, unknown matches 404, and duplicate or locked submissions 409.

The database enforces one prediction per user, match, innings and over with a unique compound index. Submission and the simulator serialize through a transactionally updated match document, and the persisted ball check locks the over as soon as its first delivery (including a wide or no-ball) exists. The current-user state endpoint lets the dashboard show server-authoritative lock status:

```http
GET /api/matches/demo/predictions/me?innings=1&over=3
Authorization: Bearer <signed-jwt>
```

It returns `{ "prediction": null, "locked": false, "lockReason": null }` when open, or the user's saved prediction and lock reason when locked/submitted. `GET /api/matches/demo/predictions/mine` returns the authenticated user's latest predictions for scoring feedback.

After an over completes, its actual team runs are summed from persisted `totalRuns` (including extras). An exact bucket earns 10 points, an adjacent bucket earns 3 and any other bucket earns 0. Predictions for overs that never complete because the innings ends are marked void and receive no points. Scoring only updates pending records inside the delivery transaction, so retries and restarts do not award points twice.

`GET /api/matches/demo/leaderboard` is public and returns `{ "leaderboard": [...] }`, with rank, user name, total points and prediction/scoring statistics. Rankings are deterministic: points descending, exact predictions descending, then user ID ascending. When scoring changes the leaderboard, subscribed WebSocket clients also receive a JSON `type: "leaderboard"` notification; existing `type: "ball"` messages are unchanged.

## Match chat and moderation

Chat history and sending require a valid Bearer JWT. Messages are normalized, stripped of control characters and limited to 500 characters. The API checks that the match exists, applies the per-user/per-match rolling rate limit, asks Groq to moderate the message, then persists and broadcasts it only if approved.

```http
POST /api/matches/demo/chat
Authorization: Bearer <signed-jwt>
Content-Type: application/json

{ "text": "Great shot!" }
```

Successful requests return HTTP 201 with a safe message shape:

```json
{
  "message": {
    "id": "<message-id>",
    "matchId": "demo",
    "user": { "id": "<user-id>", "name": "Akash" },
    "text": "Great shot!",
    "timestamp": "2026-12-23T00:00:00.000Z"
  }
}
```

Invalid input returns 400, unauthenticated requests 401, a missing match 404, rate-limited requests 429, moderation rejection 422, and unavailable/timed-out moderation 503. A rejected or unmoderated message is neither saved nor broadcast. Moderation is fail-closed; leaving `GROQ_API_KEY` unset disables sending rather than allowing unmoderated chat.

The maximum is five admitted messages in any rolling ten-second period, per user and match. The atomic MongoDB rate-limit record is shared by API instances; its unique `{ userId, matchId }` index and server-time timestamp array ensure concurrent sends cannot exceed the limit. A failed moderation call consumes an admitted slot, preventing provider outages from being used to bypass rate controls.

`GET /api/matches/demo/chat?limit=50&before=<message-id>` returns authenticated history in chronological order, with up to 100 messages per page and a `nextCursor` for loading older messages:

```json
{
  "messages": [
    {
      "id": "<message-id>",
      "matchId": "demo",
      "user": { "id": "<user-id>", "name": "Akash" },
      "text": "Great shot!",
      "timestamp": "2026-12-23T00:00:00.000Z"
    }
  ],
  "nextCursor": "<oldest-message-id>"
}
```

The existing `/ws?matchId=demo&since=<seq>` connection also emits approved chat messages:

```json
{
  "type": "chat",
  "id": "<message-id>",
  "matchId": "demo",
  "user": { "id": "<user-id>", "name": "Akash" },
  "text": "Great shot!",
  "timestamp": "2026-12-23T00:00:00.000Z"
}
```

The event includes no email, role, token or moderation prompt. Chat broadcasts are match-scoped and deduplicated by message ID per connection. Since chat events are not part of ball-sequence replay, the authenticated history endpoint fills gaps after reconnect; the dashboard also de-duplicates history, send-response and WebSocket overlap by message ID.

## Validation and tests

Backend tests use mocked model persistence and a test-only JWT secret; they do not connect to MongoDB.

```powershell
npm test
npm run build
Set-Location client
npm run build
npm run lint
```

With the API running against a configured MongoDB replica set or Atlas database, run the 50-client WebSocket load test:

```powershell
npm run test:ws-load
```

It compares each client's ordered event sequence against persisted ball history and reports p95 and maximum delivery latency. Optional `LOAD_TEST_API_URL`, `LOAD_TEST_WS_URL` and `LOAD_TEST_DURATION_MS` variables configure the test targets and duration.

The health endpoint remains `GET /api/health` and returns exactly `{"status":"ok"}`. See [ARCHITECTURE.md](./ARCHITECTURE.md) for the module layout and request flow.
