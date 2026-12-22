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
