# Krikbuzz Live

Krikbuzz Live is a full-stack cricket application with a separately managed React/Vite client and Express/TypeScript API. The landing page is frontend-only; no fabricated match data or placeholder API responses are used.

## Requirements

- Node.js 20 or newer
- npm
- MongoDB (local or Atlas) for API authentication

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

For a separately hosted frontend/API, set the client build-time variable `VITE_API_BASE_URL` to the API origin. The Vite development proxy targets `http://localhost:3000` by default.

### Admin provisioning

There is no public admin signup or role-change API. Create a normal fan account first. To promote it through the private CLI, temporarily set `ADMIN_PROVISIONING_ENABLED=true` in the protected backend environment, then run:

```powershell
npm run admin:provision -- akash@example.com
```

The command requires the configured MongoDB access, only promotes an existing account, and should be disabled again after use. Restrict access to production environment configuration and database credentials.

## Validation and tests

Backend tests use mocked model persistence and a test-only JWT secret; they do not connect to MongoDB.

```powershell
npm test
npm run build
Set-Location client
npm run build
npm run lint
```

The health endpoint remains `GET /api/health` and returns exactly `{"status":"ok"}`. See [ARCHITECTURE.md](./ARCHITECTURE.md) for the module layout and request flow.
