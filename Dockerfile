# RailClone — single image for the API, worker and web UI.
# Build:  docker build -t railclone .
# The API serves the built web UI (apps/web/dist) on port 4000.

FROM node:20-alpine AS build
WORKDIR /app

# Install dependencies from the workspace manifests first (better layer caching).
COPY package.json package-lock.json* ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund

COPY . .
RUN npm run build

# ---------- runtime ----------
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production \
    SERVE_WEB=true \
    WEB_DIST=/app/apps/web/dist \
    BUILD_DIR=/tmp/railclone-builds

# git = clone repos, docker-cli = needed by nixpacks, bash/curl = nixpacks installer
RUN apk add --no-cache git docker-cli bash curl \
    && curl -sSL -o /tmp/nixpacks.tgz "https://github.com/railwayapp/nixpacks/releases/download/v1.41.0/nixpacks-v1.41.0-x86_64-unknown-linux-musl.tar.gz" \
    && tar -xzf /tmp/nixpacks.tgz -C /usr/local/bin nixpacks \
    && chmod +x /usr/local/bin/nixpacks \
    && rm -f /tmp/nixpacks.tgz

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/web/dist ./apps/web/dist

EXPOSE 4000

# Override the command with `node apps/api/dist/worker.js` for the worker service.
CMD ["node", "apps/api/dist/index.js"]
