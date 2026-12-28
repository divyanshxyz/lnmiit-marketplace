# LNMIIT Marketplace

LNMIIT Marketplace is a peer-to-peer campus classifieds web application for The LNM Institute of Information Technology. Access is limited to `@lnmiit.ac.in` and `*.lnmiit.ac.in` email addresses. The core loop is browse, search, and filter listings, chat or make an offer, then meet on campus to complete the exchange in person.

There is no production URL to point to yet. The planned launch-completion work, including the production host decision and production OAuth registration, is still pending. Local development origins are listed under [Getting started](#getting-started).

## Features

- Campus-gated sign-in with two doors: Google OAuth as the primary door and email one-time passcode (OTP) as the fallback. Both doors converge on the same session engine using a 15-minute JWT access token, per-device refresh families, HTTP-only cookies, and a 30-day sliding refresh expiry.
- Account linking: an existing email-OTP account is linked on first Google sign-in with the same verified email. No Google tokens are persisted; Google identity is used only to establish the account session.
- Profile completion collects a display name, hostel (BH1-BH4 or GH), and entry-year batch.
- Listings support create, edit, and delete with up to 8 photos uploaded directly to Cloudinary using server-signed requests. The API secret stays on the server.
- Listing status follows the seller-managed lifecycle: AVAILABLE to RESERVED to SOLD to ARCHIVED, with the documented reopen and relist edges handled by the server.
- Discovery supports category, hostel, price, and condition filters, ranked PostgreSQL full-text search, cursor pagination, hostel-first interleaving, more-from-seller, recently viewed items, and anonymous browsing of the feed.
- Favorites let signed-in members save and unsave listings and review them on a saved-items page with current status.
- Real-time chat provides one-to-one rooms per listing, Socket.io fan-out, presence, structured offer cards, and REST-first persistence. Sockets carry fan-out and presence; they do not persist messages.
- Reports let members report listings and users, and an admin moderation dashboard lets administrators review and take down content.
- Background maintenance workers archive expired listings, release stale RESERVED listings after 7 days, and purge unreferenced Cloudinary uploads. Sweeps are dry-run by default and are enabled only by setting `SWEEP_DRY_RUN=false`.
- The public landing page is served at `/` and the member feed is served at `/browse`.
- The client includes light and dark themes, plus offline, empty, and error states.

## Tech stack

| Area    | Technology                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Client  | React `^19.3.1`, React DOM `^19.3.1`, Vite `^8.3.5`, Tailwind CSS `^4.3.3` (`@tailwindcss/vite`), `@base-ui/react` `^1.9.0`, `shadcn` `^4.23.0`, `tw-animate-css` `^1.4.0`, React Router DOM `7.18.5`, TanStack Query `5.105.0`, Zustand `5.0.16`, React Hook Form `7.91.0` (`@hookform/resolvers` `6.0.2`), Zod `4.6.7`, Socket.io Client `^4.8.4`, Lucide React `^1.70.0`, Browser Image Compression `^2.0.2`, Input OTP `^1.5.0`, and Geist fonts (`@fontsource-variable/geist`, `@fontsource-variable/geist-mono` `^5.3.0`). |
| Server  | Express `^5.3.0`, Socket.io `^4.8.4`, Prisma `^7.10.1` (`@prisma/adapter-pg`, `pg` `^8.23.1`) on Neon PostgreSQL, BullMQ `6.5.0` with `ioredis` `5.11.1`, `@upstash/redis` `1.40.0` & `@upstash/ratelimit` `2.2.0` on Upstash Redis, Cloudinary `^2.11.0`, `google-auth-library` `^11.3.4`, `jsonwebtoken` `9.0.3`, Nodemailer `10.2.1`, and Zod `4.6.7`.                                                                                                                                                                        |
| Shared  | `@lnm/shared` depends on Zod `4.6.7` only. Ships TypeScript source directly via its package exports map, requiring no build step.                                                                                                                                                                                                                                                                                                                                                                                                |
| Tooling | ESLint `^10.13.0` (flat config), Prettier `^3.9.10` (`prettier-plugin-tailwindcss`), TypeScript `~6.0.3`, Vitest `^5.0.5`, and `concurrently` `^10.0.6`.                                                                                                                                                                                                                                                                                                                                                                         |

The Express server, Socket.io layer, and BullMQ workers run in a single Node process.

## Prerequisites

- Node.js `>=22.12` and npm workspaces.
- A Neon PostgreSQL database for the pooled runtime URL and the direct migration URL.
- An Upstash Redis database for the Redis TCP URL, REST URL, and REST token.
- A Cloudinary account for signed direct uploads.
- A Google Cloud OAuth client only if the Google sign-in door is enabled.
- A Gmail app password only if `MAIL_TRANSPORT=gmail` is used.

## Getting started

Clone the repository and install dependencies from the repository root:

```bash
git clone git@github.com:divyanshxyz/lnmiit-marketplace.git
cd lnmiit-marketplace
npm install
```

Copy the environment template to `.env` and fill in real values. The repository-root `.env` is the single secret source for the server, Prisma, and Vite client variables. It is gitignored and must never be committed.

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Apply migrations and generate the Prisma client, then start the client and server together:

```bash
npm run db:migrate
npm run dev
```

Open the Vite development URL printed in the terminal. The default is `http://localhost:5173`. The API defaults to port 3000, and the Vite development server proxies `/api` to `http://localhost:3000` and `/socket.io` to `ws://localhost:3000`.

## Environment variables

The server validates its environment at boot in `apps/server/src/config/env.ts` and exits if a required value is missing or invalid. The table below follows that required-versus-optional contract.

### Required at boot

| Variable                   | Purpose                                                                                                    |
| -------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`             | Neon pooled connection string used by the runtime Prisma client.                                           |
| `DIRECT_URL`               | Neon direct connection string used by Prisma CLI and migrations. Never point migrations at the pooled URL. |
| `REDIS_URL`                | Redis TCP endpoint used by ioredis and BullMQ.                                                             |
| `UPSTASH_REDIS_REST_URL`   | Upstash REST-read endpoint used by the rate limiter.                                                       |
| `UPSTASH_REDIS_REST_TOKEN` | Upstash REST token.                                                                                        |
| `JWT_ACCESS_SECRET`        | Secret for signing 15-minute access tokens. It must be at least 32 characters long.                        |
| `CLOUDINARY_CLOUD_NAME`    | Cloudinary cloud name used by the server.                                                                  |
| `CLOUDINARY_API_KEY`       | Cloudinary API key used by the server.                                                                     |
| `CLOUDINARY_API_SECRET`    | Cloudinary API secret. Server-only; never expose it to the client.                                         |

### Optional server variables

| Variable                | Default or behavior                                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`              | One of `development`, `test`, or `production`. Defaults to `development`.                                                                                                             |
| `PORT`                  | Express listen port. Defaults to `3000`.                                                                                                                                              |
| `CLIENT_URL`            | Trusted client origin. Defaults to `http://localhost:5173`. In production it must be the exact deployed origin, including scheme and without a trailing slash.                        |
| `MAIL_TRANSPORT`        | `console` or `gmail`. Defaults to `console`, which prints OTP codes in the server terminal during local development.                                                                  |
| `GMAIL_USER`            | Gmail sender address, used when `MAIL_TRANSPORT=gmail`.                                                                                                                               |
| `GMAIL_APP_PASSWORD`    | Gmail app password, used when `MAIL_TRANSPORT=gmail`.                                                                                                                                 |
| `MAIL_FROM`             | From header for transactional mail. Defaults to `LNMIIT Marketplace`.                                                                                                                 |
| `OTP_SEND_PER_EMAIL`    | OTP request limit per email. Defaults to `5`.                                                                                                                                         |
| `OTP_SEND_PER_IP`       | OTP request limit per IP address. Defaults to `30`.                                                                                                                                   |
| `OTP_VERIFY_PER_IP`     | OTP verification limit per IP address. Defaults to `20`.                                                                                                                              |
| `OTP_DAILY_BUDGET`      | Global daily OTP send budget. Defaults to `300`.                                                                                                                                      |
| `LISTING_DAILY_CAP`     | Listings a user can create per day. Defaults to `10`.                                                                                                                                 |
| `UPLOAD_SIGN_DAILY_CAP` | Upload signatures issued per user per day. Defaults to `50`.                                                                                                                          |
| `RELIST_DAILY_CAP`      | Archived listings a user can relist per day. Defaults to `3`.                                                                                                                         |
| `CHAT_MSG_CAP`          | Chat messages a user can send in the rate-limit window. Defaults to `30`.                                                                                                             |
| `OFFER_CAP`             | Offers a user can send in the rate-limit window. Defaults to `10`.                                                                                                                    |
| `REPORT_DAILY_CAP`      | Reports a user can submit per day. Defaults to `10`.                                                                                                                                  |
| `GOOGLE_CLIENT_ID`      | Google OAuth client ID. Optional.                                                                                                                                                     |
| `GOOGLE_CLIENT_SECRET`  | Google OAuth client secret. Optional and server-only.                                                                                                                                 |
| `GOOGLE_REDIRECT_URI`   | Registered Google OAuth redirect URI. Optional on the server. The local callback shape is `http://localhost:5173/api/auth/google/callback`.                                           |
| `ADMIN_EMAILS`          | Comma-separated administrator email addresses. Optional; absent or empty means there are no configured administrators. Every entry must be a campus address or boot validation fails. |
| `SWEEP_DRY_RUN`         | Maintenance sweep mode. The literal string `"true"` is the default and keeps sweeps in dry-run mode. The literal string `"false"` enables enforcement.                                |
| `STATIC_ROOT`           | Host-only absolute path to the built client. It is used only when `NODE_ENV=production` is also set. Absent in development is the normal state.                                       |

If the Google OAuth trio is absent, the Google door is inert rather than causing a boot failure. The email OTP door remains available subject to the required mail and rate-limit configuration.

### Client-exposed variables

| Variable                     | Purpose                                                                                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `VITE_CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name exposed to the client bundle for delivery URLs.                                      |
| `VITE_GOOGLE_CLIENT_ID`      | Public Google OAuth client ID used by the client. The Google client secret is never exposed to the client. |

The `.env.example` file does not yet document every optional key validated in `apps/server/src/config/env.ts`, including the Google OAuth trio, `ADMIN_EMAILS`, `SWEEP_DRY_RUN`, several rate-limit caps, and `STATIC_ROOT` behavior beyond its host-only note. Treat the table in this README as the configuration contract and keep `.env.example` unchanged when using this document.

## Scripts

All root commands are run from the repository root.

| Command                | Description                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------- |
| `npm run dev`          | Starts the server and client together with concurrently and `--kill-others`.                                  |
| `npm run dev:server`   | Starts the watched Express server only. It loads the repo-root `.env` with `tsx watch --env-file=../../.env`. |
| `npm run dev:client`   | Starts the Vite development server only.                                                                      |
| `npm test`             | Runs Vitest across all three workspace test projects with `--no-file-parallelism`.                            |
| `npm run lint`         | Runs ESLint over the whole tree with `--max-warnings 0`.                                                      |
| `npm run format`       | Runs Prettier in write mode over the tree.                                                                    |
| `npm run format:check` | Runs Prettier in check mode over the tree.                                                                    |
| `npm run typecheck`    | Runs `tsc --noEmit` in each workspace that defines the script.                                                |
| `npm run db:migrate`   | Runs `prisma migrate dev` and then `prisma generate`. This is the development-machine migration command.      |
| `npm run db:deploy`    | Runs `prisma migrate deploy`. This is the non-interactive production deployment command.                      |
| `npm run db:status`    | Shows Prisma migration status.                                                                                |

Useful workspace scripts include `npm run build -w @lnm/client` for the client production build and `npm run generate -w @lnm/server` or `npm run start -w @lnm/server` for Prisma generation and server startup.

## Project structure

```text
.
|-- apps/
|   |-- client/                 @lnm/client browser application
|   `-- server/                 @lnm/server Express API
|       `-- prisma/             Prisma schema and migrations
|-- packages/
|   `-- shared/                 @lnm/shared Zod contracts and campus-domain matcher
|-- .env.example                Environment template, copied to the gitignored .env
|-- Dockerfile                  Combined client and server container image
|-- package.json                Root workspaces, engines, scripts, and dev tooling
`-- README.md                   This document
```

The `.planning/` and `.zcode/` directories are local planning and workflow tooling. They are not application source.

## Client routes

Routes are defined in `apps/client/src/App.tsx`.

| Route                  | Access and purpose                            |
| ---------------------- | --------------------------------------------- |
| `/`                    | Public landing page.                          |
| `/browse`              | Member feed; anonymous browsing is supported. |
| `/listings/:slug`      | Public listing detail.                        |
| `/auth`                | Sign-in start screen.                         |
| `/auth/verify`         | Email OTP verification screen.                |
| `/auth/profile`        | Profile completion screen.                    |
| `/profile`             | Signed-in profile screen.                     |
| `/listings/new`        | Signed-in create-listing form.                |
| `/listings/:slug/edit` | Signed-in edit-listing form.                  |
| `/my-listings`         | Signed-in listing management page.            |
| `/favorites`           | Signed-in saved-items page.                   |
| `/chats`               | Signed-in chat hub.                           |
| `/chats/:roomId`       | Signed-in chat room.                          |
| `/admin`               | Signed-in administrator queue.                |
| `/safety`              | Public safety information page.               |
| `/health`              | Client health-card route.                     |
| `*`                    | Catch-all not-found page.                     |

## API overview

The Express application in `apps/server/src/app.ts` mounts these API areas:

| Mount            | Purpose                            |
| ---------------- | ---------------------------------- |
| `/api`           | Health and echo routers.           |
| `/api/auth`      | Authentication and session routes. |
| `/api/users`     | User profile routes.               |
| `/api/listings`  | Listing and discovery routes.      |
| `/api/uploads`   | Signed Cloudinary upload issuance. |
| `/api/favorites` | Saved-listing routes.              |
| `/api/chats`     | Chat and offer routes.             |
| `/api/reports`   | Report submission routes.          |
| `/api/admin`     | Administrator moderation routes.   |

Errors use a centralized Zod-validated error response shape. Sessions use HTTP-only cookies.

## Architecture and data model

- **Single-process backend (`apps/server/src/index.ts`)**: One Node.js process hosts the Express 5 REST API, the Socket.io gateway (attached to the same `http.Server` with cookie handshake auth), and both BullMQ workers (`mail` and `maintenance`). Graceful shutdown tears down resources in order: `io.close()` → `server.close()` → workers → queues → Redis → Prisma.
- **Database (`apps/server/prisma/schema.prisma`)**: PostgreSQL on Neon via Prisma 7 (`@prisma/adapter-pg` using pooled `DATABASE_URL` at runtime; direct `DIRECT_URL` via `prisma.config.ts` for migrations). Core models: `User`, `RefreshToken`, `OtpCode`, `Listing`, `ListingImage`, `Favorite`, `ChatRoom`, `Message`, `Offer`, `Report`, and `ModerationAction`.
- **Search and pricing**: `Listing` uses a trigger-maintained weighted `tsvector` column (`search`) with a partial GIN index for PostgreSQL full-text search. Prices and offer amounts are stored as integer paise end-to-end.
- **Campus taxonomy (`@lnm/shared`)**: Single source of truth for the 9 listing categories (`CYCLES`, `TEXTBOOKS`, `ROOM_ESSENTIALS`, `COOLERS_FANS`, `ELECTRONICS`, `LAB_GEAR`, `SPORTS`, `TICKETS_EVENTS`, `MISC`), 4 conditions (`NEW`, `LIKE_NEW`, `GOOD`, `FAIR`), 5 campus hostels (`BH1`–`BH4`, `GH`), and 4 listing statuses (`AVAILABLE`, `RESERVED`, `SOLD`, `ARCHIVED`).
- **Scheduled maintenance (`apps/server/src/workers/maintenance.worker.ts`)**: Runs three repeatable BullMQ schedulers on one tuned worker (`concurrency: 1`, `drainDelay: 60`, `stalledInterval: 300000`):
  - `archive-expired` — hourly at `:00`
  - `unreserve-stale` — hourly at `:10` (releases `RESERVED` listings after 7 days)
  - `purge-orphans` — daily at `03:00 Asia/Kolkata` (cleans unreferenced Cloudinary uploads)

## Testing and quality gates

The project uses portfolio-grade quality gates. Keep the following checks green after changes:

```bash
npm run lint
npm run format:check
npm run typecheck
npm test
```

`npm test` runs Vitest across the client, server, and shared workspace projects. The root test script uses `--no-file-parallelism`.

## Deployment

The `Dockerfile` builds a combined client and server container from `node:22-bookworm-slim`. It copies workspace manifests first and runs `npm ci` to preserve layer caching, copies the full source, builds the client with the `VITE_CLOUDINARY_CLOUD_NAME` build argument, exposes port 3000, and starts with a command chain that runs database deployment, Prisma generation, and then the server:

```text
db:deploy -> prisma generate -> npm run start -w @lnm/server
```

The image does not use an env file at runtime. Runtime configuration is supplied by the hosting environment. In production, when `NODE_ENV=production` and `STATIC_ROOT` are both set, Express serves the built client from the same origin after the API routers. In development, that static mount is absent and the Vite proxy handles API and Socket.io traffic.

The production host and domain are not finalized. Do not treat the Docker shape as evidence that a public deployment is live.

On pushes to `main`, the GitHub Actions workflow in `.github/workflows/deploy-image.yml` builds and pushes the Docker image. It calls a deployment webhook only when `AZURE_WEBHOOK_URL` is configured.

## Security notes

- The campus email gate is the trust boundary. It accepts an exact `@lnmiit.ac.in` address or any `*.lnmiit.ac.in` subdomain address through the shared `isCampusEmail` matcher in `@lnm/shared`.
- The gate does not rely on a Google hosted-domain claim.
- Cloudinary uploads are signed by the server. The Cloudinary API secret and Google OAuth client secret remain server-only.
- Sessions use HTTP-only cookies, and rate limits cover OTP, listing, upload-signature, chat, offer, relist, and report actions.
- Administrator addresses in `ADMIN_EMAILS` must pass the same campus matcher at boot.

## Troubleshooting

- If the server exits during boot with an invalid-environment error, check the required variables in `apps/server/src/config/env.ts` and confirm that `JWT_ACCESS_SECRET` has at least 32 characters.
- If the client loads but API requests fail in development, confirm that the server is listening on port 3000, because the Vite proxy targets `http://localhost:3000` and `ws://localhost:3000`.
- If migrations behave unexpectedly, confirm that `DIRECT_URL` is the non-pooled Neon host for the same database branch and that `DATABASE_URL` remains the pooled runtime URL.
- If the Google button is inert locally, confirm that the Google client configuration is present. An absent Google trio disables that door by design rather than failing boot.
- If maintenance sweeps only log their intended actions, confirm that `SWEEP_DRY_RUN` is exactly `"false"` in the deployment environment and that the process was restarted after the change.
