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

# git = clone repos, docker-cli = needed by nixpacks, bash/curl = nixpacks installer.
# Nixpacks is optional: the worker has a built-in fallback builder, so a failed
# download must not fail the image build. Pick the binary for the target CPU.
RUN apk add --no-cache git docker-cli bash curl \
    && arch="$(uname -m)" \
    && case "$arch" in \
         x86_64|amd64) np_arch="x86_64" ;; \
         aarch64|arm64) np_arch="aarch64" ;; \
         *) np_arch="" ;; \
       esac \
    && if [ -n "$np_arch" ]; then \
         curl -fsSL --retry 3 --connect-timeout 20 -o /tmp/nixpacks.tgz \
           "https://github.com/railwayapp/nixpacks/releases/download/v1.41.0/nixpacks-v1.41.0-${np_arch}-unknown-linux-musl.tar.gz" \
         && tar -xzf /tmp/nixpacks.tgz -C /usr/local/bin nixpacks \
         && chmod +x /usr/local/bin/nixpacks \
         && rm -f /tmp/nixpacks.tgz \
         || echo "nixpacks download failed (arch $arch); worker will use the built-in builder"; \
       else echo "nixpacks not available for arch $arch; worker will use the built-in builder"; fi

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/web/dist ./apps/web/dist

EXPOSE 4000

# Override the command with `node apps/api/dist/worker.js` for the worker service.
CMD ["node", "apps/api/dist/index.js"]
