# AGENTS.md — lnm-marketplace

## Workspace status: Phase 1 monorepo scaffold live

**LNMIIT Marketplace** — a production-grade, peer-to-peer campus classifieds web app (OLX-style) exclusively for The LNM Institute of Information Technology (@lnmiit.ac.in gated). Full spec lives in `.planning/` — read `.planning/PROJECT.md`, `REQUIREMENTS.md`, and `ROADMAP.md` **before** making changes; phase work carries context from those files.

The Phase 1 monorepo scaffold now exists (npm workspaces: `apps/` + `packages/`) and every command below runs from the repo root. Quality gates are portfolio-grade (D-05): keep lint (zero warnings), format, typecheck, and tests green tree-wide after every change.

## Root commands

- `npm run dev` — boots client + server together via concurrently (D-02), color-prefixed output, `--kill-others`
- `npm run dev:server` — watched Express server only (tsx watch, env loaded from repo-root `.env`)
- `npm run dev:client` — Vite dev server only
- `npm test` — Vitest run across all three workspace test projects
- `npm run lint` — ESLint 10 flat config over the whole tree, `--max-warnings 0`
- `npm run format` — Prettier write over the tree (Tailwind class sorting via prettier-plugin-tailwindcss)
- `npm run format:check` — Prettier check, no writes
- `npm run typecheck` — `tsc --noEmit` per workspace (the only real TypeScript gate — tsx/Vite/Vitest transpile without checking)
- `npm run db:migrate` — applies Prisma migrations against Neon via the direct URL
- `npm run db:deploy` — applies Prisma migrations NON-interactively against Neon via the direct URL — the production/deploy path (the host container CMD chains it); `db:migrate` (`prisma migrate dev`) stays a dev-machine command
- `npm run db:status` — Prisma migration status against Neon

## Directory map

- `.zcode/` — GSD ("Get Shit Done") plugin tooling v1.18.0 (full install): `agents/`, `commands/`, `skills/`, `scripts/`, `gsd-core/`. This is workflow infrastructure, **not** app source. Do not modify or delete it as part of app work.
- `.planning/` — GSD planning artifacts: `PROJECT.md` (context/core value), `REQUIREMENTS.md` (32 v1 requirements, REQ-IDs), `ROADMAP.md` (7 MVP-mode phases), `STATE.md`, `config.json`, `research/` (STACK/FEATURES/ARCHITECTURE/PITFALLS/SUMMARY). Local-only by design (gitignored, `commit_docs: false`) — do not commit these files.
- `apps/client` — the browser app (`@lnm/client`): React 19 + Vite + Tailwind 4; dev server proxies `/api` and `/socket.io` to the Express port.
- `apps/server` — the API (`@lnm/server`): Express 5 + Prisma 7 + Neon; Prisma schema, migrations, and `prisma.config.ts` live here.
- `packages/shared` — the `@lnm/shared` Zod contract package shared by both apps (TS source via the exports map, no build step).

## Conventions and gotchas

- Git repo initialized 2026-10-27; only tooling/`AGENTS.md`/`.gitignore` are tracked. Commit **app code** as it lands (GSD executor handles atomic commits per phase); never commit `.planning/`.
- Windows host, Git Bash shell: quote Windows paths, prefer forward-slash relative paths in commands, and be aware files may be CRLF.
- GSD slash commands (`/gsd:*`) and subagents are defined in `.zcode/commands/` and `.zcode/agents/` — read the relevant command file before invoking one so its expected `.planning/` artifacts exist.
- Fixed stack (see `.planning/research/STACK.md` for pinned versions): React 19/Vite + Tailwind + TanStack Query + Zustand + React Hook Form/Zod; Node/Express 5 + Socket.io (single process with BullMQ worker); PostgreSQL on Neon + Prisma 7; Upstash Redis; Cloudinary signed direct uploads. All services must stay on card-free free tiers.
