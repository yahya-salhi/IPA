# IPA — API image (ticket 03).
# Build context is the repo root (compose sets it) so npm workspaces resolve
# @ipa/contracts and database/migrations ship with the image.

# --- Build stage: manifests first for cached dependency install ---
FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/config/tsconfig.base.json packages/config/tsconfig.base.json
COPY services/api/package.json services/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --no-audit --no-fund

COPY packages/contracts/tsconfig.json packages/contracts/tsconfig.json
COPY packages/contracts/src packages/contracts/src
COPY services/api/tsconfig.json services/api/tsconfig.json
COPY services/api/src services/api/src
COPY services/api/scripts services/api/scripts
RUN npm run build -w @ipa/contracts && npm run build -w @ipa/api

# --- Runtime stage: hoisted node_modules, compiled output, migrations ---
FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /repo
COPY package.json ./
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/config/package.json packages/config/package.json
COPY services/api/package.json services/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY --from=build /repo/node_modules ./node_modules
COPY --from=build /repo/packages/contracts/dist packages/contracts/dist
COPY --from=build /repo/services/api/dist services/api/dist
COPY database/migrations database/migrations

RUN mkdir -p /repo/storage/sources && chown -R node:node /repo/storage

USER node
EXPOSE 3000
# Startup order: idempotent migrate + seed (SEED_FORMATEUR_* env), then serve.
CMD ["sh", "-c", "node services/api/dist/scripts/migrate.js && node services/api/dist/scripts/seed.js && node services/api/dist/src/index.js"]
