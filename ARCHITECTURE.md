# Architecture

## Application boundaries

- `client/` is the React, TypeScript, Vite and Tailwind CSS application. It has its own package manifest and lockfile.
- `server/src/` is the Node.js, Express and TypeScript API.
- MongoDB is accessed by the API through Mongoose. Browser code does not connect directly to the database.
- Simulator, WebSocket, predictions, chat and AI features remain out of scope.

## Backend structure

```text
server/src/
  app.ts                 Express middleware and route composition
  server.ts              Database connection and HTTP process entry point
  config/                Validated environment settings
  controllers/           HTTP request handlers
  database/              MongoDB connection
  middleware/            Authentication, role authorization and error handling
  models/                Mongoose schemas and models
  routes/                API route registration
  schemas/               Zod request validation
  scripts/               Private operational commands
  services/              Authentication, password and token logic
  simulator/             Reserved for a future milestone
  tests/                 API tests and test-only environment setup
  websocket/              Reserved for a future milestone
```

API requests flow through `app.ts`, the `/api` router, route middleware, controllers and services. The health handler stays independent from the database, while the API process connects to MongoDB before listening. Centralized error middleware produces JSON error responses and avoids logging error details that could contain secrets.

## User schema

The `User` model stores:

- `name`: required, trimmed string.
- `email`: required, trimmed and lowercased string with a unique database index.
- `passwordHash`: bcryptjs hash, excluded from normal Mongoose selection and never serialized to API responses.
- `role`: `fan` or `admin`, defaults to `fan`; a role index supports authorization-related lookups.
- `isActive`: internal account status, defaults to `true`, excluded from normal selection and serialization.
- `createdAt` / `updatedAt`: managed by Mongoose timestamps.

Zod request schemas normalize email and reject unknown signup fields, including a caller-supplied `role`. Signup assigns `fan` in the service. Duplicate-key errors from the unique email index return HTTP 409.

## Authentication and authorization

`POST /api/auth/signup` validates the request, hashes the password with bcryptjs work factor 12, persists a fan account and returns a one-hour JWT plus a safe user profile. `POST /api/auth/login` verifies a normalized email and password, returning the same response shape. Login uses a dummy bcrypt comparison for unknown emails and a generic HTTP 401 message to reduce user enumeration.

`GET /api/auth/me` requires `Authorization: Bearer <token>`. Authentication verifies the HS256 signature and expiry, reloads the account from MongoDB, and rejects deleted or disabled users. Only safe user fields are attached to the request. `authorizeRoles(...roles)` is reusable route middleware; it returns 401 when there is no authenticated user and 403 when the current database role is not permitted. Apply it to future admin routes; public signup cannot grant admin status.

Admin promotion is a private CLI operation (`npm run admin:provision -- <email>`), gated by `ADMIN_PROVISIONING_ENABLED=true`, backend configuration access and MongoDB credentials. It can only promote an existing account; no public admin creation endpoint exists.

The browser stores only the JWT in `localStorage`, then restores the user by calling `/api/auth/me`. This satisfies the bearer-token contract but exposes the token to successful same-origin script injection; production must use HTTPS and a strong content-security policy, and should keep scripts and dependencies controlled. Logout clears local storage. Tokens are stateless and cannot be revoked individually; they expire after one hour, while account deactivation takes effect on the next authenticated request.

## Environment and runtime

The backend validates these variables before starting:

- `PORT`: optional, defaults to `3000`.
- `NODE_ENV`: optional, defaults to `development`.
- `MONGODB_URI`: required database connection string.
- `JWT_SECRET`: required secret of at least 32 characters; generate a random value and keep it outside source control.
- `ADMIN_PROVISIONING_ENABLED`: optional, defaults to `false`.
- `VITE_API_BASE_URL`: optional client build-time API origin; defaults to same-origin requests and Vite's `/api` proxy in development.

The root `tsconfig.json` compiles `server/src` into `dist/`. Run the API with `npm run dev`, compile with `npm run build`, and start the compiled API with `npm start`. The client runs independently with `Set-Location client; npm run dev`; Vite proxies `/api` to the backend.

## API reference

| Method | Path | Access | Behavior |
| --- | --- | --- | --- |
| GET | `/api/health` | Public | Returns exactly `{ "status": "ok" }`. |
| POST | `/api/auth/signup` | Public, rate-limited | Creates a fan account; HTTP 201 with `{ "token", "user" }`. |
| POST | `/api/auth/login` | Public, rate-limited | Verifies credentials; HTTP 200 with `{ "token", "user" }`. |
| GET | `/api/auth/me` | Bearer JWT | Returns `{ "user": { "id", "name", "email", "role" } }`. |

Auth routes are limited to 10 attempts per IP per 15 minutes. Invalid request bodies return 400, duplicate signup returns 409, incorrect credentials and invalid sessions return 401, and role denial returns 403. All error bodies use `{ "error": "..." }`.

## Tests

`vitest.config.ts` loads test-only environment values before application imports. Authentication tests mock the Mongoose model and use a test-only JWT secret, so they do not access development or production databases. Run backend checks from the root with `npm test` and `npm run build`; run frontend checks from `client/` with `npm run build` and `npm run lint`.
