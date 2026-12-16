# LNMIIT Marketplace — deterministic deploy artifact (07-03; 07-RESEARCH Pattern 4,
# adjusted for the five verified repo facts in 07-PATTERNS assignment 4).
#
# Northflank combined service wiring: build type = Dockerfile, build context = repo
# root, Dockerfile path = /Dockerfile (07-03 Task 2).
#
# Why plain `npm ci` (NEVER --omit=dev anywhere in this chain): @lnm/shared ships TS
# SOURCE via its exports map (packages/shared/package.json "main": "./src/index.ts",
# no build step) and tsx — the runtime transpiler — sits in apps/server
# devDependencies. A pruned image cannot start the server (07-RESEARCH Pitfall 6:
# "tsx: not found" / "Cannot find module" at container boot).
FROM node:22-bookworm-slim
WORKDIR /app

# Manifest-only copy first so the npm ci layer caches independently of source churn.
COPY package.json package-lock.json ./
COPY apps/client/package.json apps/client/
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
RUN npm ci

# Full source. .dockerignore keeps node_modules (Windows-built binaries), dist, .env,
# .planning and .git out of the context — secrets never enter the image (T-07-06); ALL
# runtime config comes from dashboard env (SP-2: no --env-file anywhere in this file).
COPY . .

# Client build is env-free in the image: vite bakes VITE_CLOUDINARY_CLOUD_NAME from the
# HOST build env (07-RESEARCH Pitfall 9 — a build without it ships /undefined/ delivery
# URLs; a local sanity build bakes an empty value, which is expected here).
ARG VITE_CLOUDINARY_CLOUD_NAME=""
ENV VITE_CLOUDINARY_CLOUD_NAME=${VITE_CLOUDINARY_CLOUD_NAME}
RUN npm run build -w @lnm/client

EXPOSE 3000

# CMD chain (07-RESEARCH Patterns 4-5):
#   db:deploy — prisma migrate deploy: the non-interactive, idempotent production
#               command, safe on every restart; NEVER db:migrate (prisma migrate dev
#               is interactive, wants a shadow DB, can prompt a destructive reset —
#               Pitfall 7).
#   generate  — prisma generate at container START, not at build: prisma.config.ts
#               throws PrismaConfigEnvError on a missing DIRECT_URL and build steps
#               see no env — the running container always does.
#   start     — tsx src/index.ts with NO --env-file: dashboard env is the host secret
#               source (SP-2); a missing key crashes the boot loudly (SP-10 safety
#               net: "Invalid environment" + exit).
CMD ["sh", "-c", "npm run db:deploy -w @lnm/server && npm run generate -w @lnm/server && npm run start -w @lnm/server"]
