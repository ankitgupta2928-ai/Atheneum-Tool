# Atheneum

> Your private reading life, wherever your PDFs are.

Atheneum is a PDF reader that remembers where you left off and lets you annotate as you go — highlights, notes, bookmarks, and captures — all saved to your personal account. Sign in with Google and your reading state and annotations follow you across devices.

## Quick start links

- 📖 **Live app** — open `/` on your Replit deployment (the published app from the latest release)
- 🗂️ **Repository** — https://github.com/ankitgupta2928-ai/Atheneum-Tool
- ❤️ **Health check** — `GET /healthz`
- 🔑 **Sign in** — `GET /auth/google`

## Features

- **Google sign-in** — OAuth 2.0 login via Passport, sessions stored in PostgreSQL.
- **Resume where you left off** — tracks last page, highest page reached, and total pages per document.
- **Annotations** — highlights (with custom colours), notes, bookmarks, and captures, scoped to each user and document.
- **Per-user isolation** — documents and annotations are keyed by a content hash and the signed-in user.

## Tech stack

- **Runtime**: Node.js 24
- **Package manager**: pnpm workspaces (monorepo)
- **App server**: Express 5 + `express-session` + `connect-pg-simple`
- **Auth**: Passport with `passport-google-oauth20`
- **Database**: PostgreSQL (schema auto-created on startup)
- **Supporting libs**: Drizzle ORM, Zod, Orval-generated API client (see `lib/`)

## Repository layout

This is a pnpm workspace monorepo.

| Path | Package | Description |
| --- | --- | --- |
| `artifacts/atheneum` | `@workspace/atheneum` | The Atheneum PDF reader app (Express server + static frontend) |
| `artifacts/api-server` | `@workspace/api-server` | Express 5 API server (Drizzle + Pino) |
| `artifacts/mockup-sandbox` | `@workspace/mockup-sandbox` | React + Vite UI sandbox |
| `lib/db` | `@workspace/db` | Drizzle schema and DB access |
| `lib/api-spec` | `@workspace/api-spec` | OpenAPI spec + codegen |
| `lib/api-zod` | `@workspace/api-zod` | Generated Zod schemas |
| `lib/api-client-react` | `@workspace/api-client-react` | Generated React API hooks |

## Getting started

### Prerequisites

- Node.js 24
- pnpm (the workspace enforces pnpm — other package managers are rejected on `preinstall`)
- A PostgreSQL database
- Google OAuth credentials (Client ID + Secret)

### Install

```bash
pnpm install
```

### Configure environment

The Atheneum app reads the following environment variables:

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `GOOGLE_CLIENT_ID` | yes | Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | yes | Google OAuth client secret |
| `SESSION_SECRET` | recommended | Secret for signing session cookies (falls back to a dev default) |
| `PORT` | no | Server port (default `18257`) |
| `NODE_ENV` | no | Set to `production` for deployed environments |
| `REPLIT_DEV_DOMAIN` / `REPLIT_DEPLOYMENT_DOMAIN` | no | Used to build the OAuth callback URL on Replit |

> The Google OAuth callback is `<base>/auth/google/callback`, where `<base>` is the deployment domain in production, the Replit dev domain in development, or `http://localhost:<PORT>` locally. Add this callback URL to your Google OAuth app.

### Run the app locally

```bash
pnpm --filter @workspace/atheneum run dev
```

Then open http://localhost:18257.

### Other useful commands

```bash
pnpm run typecheck   # full typecheck across all packages
pnpm run build       # typecheck + build all packages

pnpm --filter @workspace/api-server run dev   # run the API server
pnpm --filter @workspace/mockup-sandbox run dev   # run the UI sandbox
```

## API endpoints (Atheneum app)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/auth/google` | — | Start Google OAuth flow |
| `GET` | `/auth/google/callback` | — | OAuth callback |
| `GET` | `/auth/logout` | — | Log out |
| `GET` | `/api/me` | — | Current user info |
| `GET` | `/api/documents` | ✓ | List the user's documents |
| `POST` | `/api/documents` | ✓ | Create/update a document's reading state |
| `GET` | `/api/annotations/:hash` | ✓ | List annotations for a document |
| `POST` | `/api/annotations` | ✓ | Create an annotation |
| `DELETE` | `/api/annotations/:id` | ✓ | Delete an annotation |
| `GET` | `/healthz` | — | Health check |

## Deployment

Atheneum deploys on Replit (autoscale). In production it runs:

```bash
node artifacts/atheneum/server.js
```

with `PORT=18257` and `NODE_ENV=production`. The database schema is created automatically on startup, and `/healthz` is used as the startup health probe.

## License

MIT
