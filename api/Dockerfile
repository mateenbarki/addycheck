# syntax=docker/dockerfile:1
# Build:  docker build -t addycheck-api .
# Run API:    docker run --env-file .env -p 8080:8080 addycheck-api
# Run worker: docker run --env-file .env addycheck-api node dist/worker/index.js
# Migrate:    docker run --env-file .env addycheck-api node dist/db/migrate.js

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY tsconfig.json tsconfig.test.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
RUN addgroup -S -g 10001 addy && adduser -S -u 10001 -G addy addy
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY migrations ./migrations
USER addy
EXPOSE 8080
CMD ["node", "dist/index.js"]
