# IPA — web image (ticket 03): static SPA served by nginx with a same-origin
# /api proxy to the api service. Build context is the repo root.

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
COPY apps/web/tsconfig.json apps/web/tsconfig.json
COPY apps/web/vite.config.ts apps/web/vite.config.ts
COPY apps/web/index.html apps/web/index.html
COPY apps/web/src apps/web/src
RUN npm run build -w @ipa/contracts && npm run build -w @ipa/web

FROM nginx:1.29-alpine AS runtime
ENV NGINX_ENVSUBST_FILTER=^MAX_UPLOAD_BYTES$
ENV MAX_UPLOAD_BYTES=52428800
COPY apps/web/nginx.conf /etc/nginx/templates/default.conf.template
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 80
