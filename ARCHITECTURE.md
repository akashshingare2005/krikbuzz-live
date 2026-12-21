# Architecture

## Application boundaries

- `client/` is the React, TypeScript, Vite, and Tailwind CSS application. It is installed, developed, and built independently from the backend.
- `server/src/` is the Node.js, Express, and TypeScript API. It owns HTTP routing and shared API middleware.
- MongoDB, authentication, WebSocket events, simulations, and AI integrations are not initialized by the landing page or health route. Their packages and folder boundaries are reserved for future, real implementations.

## Backend structure

```text
server/src/
  app.ts                 Express middleware and route composition
  server.ts              Environment-aware HTTP process entry point
  config/                Environment loading and validation
  controllers/           HTTP request handlers
  middleware/            Centralized error and not-found handling
  models/                Future persistence models
  routes/                API route registration
  services/              Future domain and integration services
  simulator/             Future match simulation components
  websocket/             Future WebSocket server components
  tests/                 API tests
```

The API request path is `server.ts` → `app.ts` → `routes/` → `controllers/`. Unmatched paths and thrown errors flow through the centralized middleware. The health handler is deliberately independent of databases and other external services.

## TypeScript and runtime

The root `tsconfig.json` compiles only `server/src` into `dist/`, targeting Node.js ESM through `NodeNext`. Run the development API with `npm run dev`, run API tests with `npm test`, compile with `npm run build`, and start the compiled API with `npm start`.

The backend loads `.env` using dotenv. `PORT` defaults to `3000` and is validated before startup; `NODE_ENV` defaults to `development`. The checked-in `.env.example` contains placeholders only, and the root `.gitignore` excludes local environment files.

## Frontend design

Tailwind CSS v4 is integrated through the Vite plugin. `client/src/index.css` defines the color, typography, accessibility, and baseline tokens; `client/src/App.css` contains the small set of custom visual treatments for the landing-page illustration and brand mark.
