# Krikbuzz Live

Krikbuzz Live is a full-stack cricket application with a separately managed React/Vite client and Express/TypeScript API. The current landing page is frontend-only; it does not display fabricated match data or call placeholder APIs.

## Requirements

- Node.js 20 or newer
- npm

## Getting started

Install the client and API dependencies separately:

```powershell
npm install
Set-Location client
npm install
Set-Location ..
```

Copy `.env.example` to `.env` and adjust the backend port if needed. The API reads `PORT` and `NODE_ENV`; no credentials are required for the initial health endpoint.

Run the API from the repository root:

```powershell
npm run dev
```

In another terminal, run the client:

```powershell
Set-Location client
npm run dev
```

The client and API have their own package manifests and lockfiles. The API defaults to `http://localhost:3000`; Vite prints its client URL when started.

## Validation

From the repository root:

```powershell
npm test
npm run build
```

The health endpoint is `GET /api/health` and returns exactly `{"status":"ok"}`.

## Project documentation

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the application boundaries, backend structure, and request flow.
