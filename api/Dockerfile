# syntax=docker/dockerfile:1
# Build:  docker build -t addycheck-api .
# Run API:    docker run --env-file .env -p 8080:8080 addycheck-api
# Run worker: docker run --env-file .env addycheck-api node dist/worker/index.js
# Migrate:    docker run --env-file .env addycheck-api node dist/db/migrate.js

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY tsconfig.json tsconfig.test.json ./
COPY src ./src
RUN npm run build

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

# Debian, not Alpine: the worker shells out to poppler and ffmpeg and renders the report
# PDF with Playwright Chromium, which does not support Alpine.
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends poppler-utils ffmpeg fonts-noto-core \
  && rm -rf /var/lib/apt/lists/*
COPY --from=deps /app/node_modules ./node_modules
RUN node node_modules/playwright/cli.js install --with-deps chromium \
  && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY migrations ./migrations
RUN groupadd -r -g 10001 addy && useradd -r -m -u 10001 -g addy addy
USER addy
EXPOSE 8080
CMD ["node", "dist/index.js"]
