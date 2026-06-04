# syntax=docker/dockerfile:1
# ─────────────────────────────────────────────────────────────────────────────
# Single-container image: builds the Angular SPA and runs the Node server, which
# serves both the static SPA and the /api/enrich endpoint on one port.
#
# BYO-key: no API keys are baked in. End users enter their own OpenAI-compatible
# key in the UI; it is used per request and never stored on the server.
# ─────────────────────────────────────────────────────────────────────────────

# ---- build stage: install deps + build the SPA ----
FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- runtime stage ----
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV STATIC_DIR=/app/dist/loreforge/browser

# The Node server runs the TypeScript directly via tsx, so we ship node_modules
# (which includes tsx) plus the server, the shared engine sources, and the SPA.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/src ./src
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/tsconfig.json ./tsconfig.json
COPY --from=build /app/tsconfig.server.json ./tsconfig.server.json

EXPOSE 3000
CMD ["node", "--import", "tsx", "server/index.ts"]
