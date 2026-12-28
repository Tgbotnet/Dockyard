#!/usr/bin/env bash
# RailClone one-command installer.
# Usage: ./install.sh
set -euo pipefail

cd "$(dirname "$0")"

info() { printf '\033[1;35m▸\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m✔\033[0m %s\n' "$*"; }
err()  { printf '\033[1;31m✖\033[0m %s\n' "$*" >&2; }

# --- prerequisites ---
if ! command -v docker >/dev/null 2>&1; then
  err "Docker is not installed. Install Docker Engine first: https://docs.docker.com/engine/install/"
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  err "Docker daemon is not reachable. Is Docker running and does your user have permission?"
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  err "Docker Compose v2 plugin is required (docker compose version failed)."
  exit 1
fi

# --- .env ---
if [ ! -f .env ]; then
  info "Creating .env with generated secrets…"
  cp .env.example .env
  gen() { (openssl rand -hex 32 2>/dev/null) || (head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'); }
  ENC="$(gen)"
  SESS="$(gen)"
  # Portable in-place edits (Linux sed or BSD sed).
  sed "s|^APP_ENCRYPTION_KEY=.*$|APP_ENCRYPTION_KEY=${ENC}|" .env > .env.tmp && mv .env.tmp .env
  sed "s|^SESSION_SECRET=.*$|SESSION_SECRET=${SESS}|" .env > .env.tmp && mv .env.tmp .env
  chmod 600 .env
  ok "Wrote .env (secrets generated). Edit it to set DATABASE_URL, login, domains, etc."
else
  info "Using existing .env"
fi

set -a
# shellcheck disable=SC1091
source .env
set +a

# Enable Docker auto-start on server reboot when systemd is available.
if command -v systemctl >/dev/null 2>&1; then
  if ! systemctl is-enabled docker >/dev/null 2>&1; then
    info "Enabling Docker service to start automatically on server reboot…"
    (sudo systemctl enable docker || systemctl enable docker || true) >/dev/null 2>&1
  fi
fi

# Detect when a larger separate /data disk exists while Docker still uses /var/lib/docker.
if [ -d /data ]; then
  ROOT_AVAIL_KB="$(df -Pk / 2>/dev/null | awk 'NR==2 {print $4}' || echo 0)"
  DATA_AVAIL_KB="$(df -Pk /data 2>/dev/null | awk 'NR==2 {print $4}' || echo 0)"
  DOCKER_ROOT="$(docker info --format '{{.DockerRootDir}}' 2>/dev/null || echo '/var/lib/docker')"
  if [ "${DATA_AVAIL_KB:-0}" -gt "${ROOT_AVAIL_KB:-0}" ] && [ "${DOCKER_ROOT}" = "/var/lib/docker" ]; then
    info "Detected larger /data disk ($((DATA_AVAIL_KB / 1024 / 1024))G free) vs / ($((ROOT_AVAIL_KB / 1024 / 1024))G free)."
    info "Docker is currently storing images in ${DOCKER_ROOT} on /. Move it to /data/docker if / runs low."
    if ! grep -q '^BUILD_DIR=' .env 2>/dev/null; then
      echo "BUILD_DIR=/data/railclone-builds" >> .env
      ok "Set BUILD_DIR=/data/railclone-builds in .env"
    fi
  fi
fi

# --- pull latest image + start ---
PROFILE_ARGS=()
if [ -n "${DATABASE_URL:-}" ]; then
  info "Using external PostgreSQL from DATABASE_URL."
else
  info "DATABASE_URL is empty — using bundled local Postgres (profile: local-db)."
  PROFILE_ARGS+=(--profile local-db)
fi
if [ -n "${REDIS_URL:-}" ]; then
  info "Using external Redis from REDIS_URL."
else
  info "REDIS_URL is empty — using bundled local Redis (profile: local-redis)."
  PROFILE_ARGS+=(--profile local-redis)
fi
if [ "${BUILD_LOCAL:-0}" = "1" ]; then
  info "Building Dockyard image locally (BUILD_LOCAL=1)…"
  docker compose "${PROFILE_ARGS[@]}" up -d --build
else
  info "Pulling latest image (${DOCKYARD_IMAGE:-ghcr.io/tgbotnet/dockyard:latest}) and starting stack…"
  docker compose "${PROFILE_ARGS[@]}" pull || info "Could not pull from registry — falling back to local build"
  docker compose "${PROFILE_ARGS[@]}" up -d || docker compose "${PROFILE_ARGS[@]}" up -d --build
fi

info "Waiting for the API to become healthy…"
for i in $(seq 1 60); do
  if curl -fsS "http://localhost:${API_PORT:-4000}/api/health" 2>/dev/null | grep -q '"ok":true'; then
    ok "RailClone is healthy."
    break
  fi
  if [ "$i" -eq 60 ]; then
    err "API did not become healthy in time. Check logs: docker compose logs api worker"
    exit 1
  fi
  sleep 2
done

API_PORT="${API_PORT:-4000}"
PROXY_PORT="${PUBLIC_PROXY_PORT:-8080}"
BASE="${PUBLIC_BASE_DOMAIN:-up.local}"
HOST="${PUBLIC_HOST:-localhost}"
USER_NAME="${ADMIN_USERNAME:-admin}"
PASS="${ADMIN_PASSWORD:-railway}"
if [ -n "${DATABASE_URL:-}" ]; then DB_INFO="external PostgreSQL"; else DB_INFO="local Postgres container"; fi
if [ -n "${REDIS_URL:-}" ]; then REDIS_INFO="external Redis"; else REDIS_INFO="local Redis container"; fi
if [ -n "${CLOUDFLARE_TUNNEL_TOKEN:-}" ]; then TUNNEL_INFO="enabled (cloudflared starts with the API)"; else TUNNEL_INFO="not configured"; fi

cat <<EOF

  RailClone is running 🚀

  Web UI / API     http://localhost:${API_PORT}
  Login username   ${USER_NAME}
  Login password   ${PASS}
  Database         ${DB_INFO}
  Redis            ${REDIS_INFO}
  Cloudflare       Tunnel ${TUNNEL_INFO}

  Proxy            http://localhost:${PROXY_PORT}
  Auto domains     <service>.${BASE}  (production),  <service>-<env>.${BASE}
                   e.g.  curl --resolve whoami.${BASE}:${PROXY_PORT}:127.0.0.1 -H 'Host: whoami.${BASE}' http://127.0.0.1:${PROXY_PORT}/
                   For a browser, point *.${BASE} at 127.0.0.1 (dnsmasq, /etc/hosts, or a wildcard record).

  External DBs     ${HOST}:<random port>  (shown in the service Settings → Networking panel)

  Useful commands
    docker compose logs -f api worker
    docker compose ps
    docker compose down            # stop (volumes are kept)
    docker compose down -v         # stop and delete all data

  Security: change ADMIN_USERNAME / ADMIN_PASSWORD and keep .env private
  (it holds DATABASE_URL, CLOUDFLARE_TUNNEL_TOKEN, APP_ENCRYPTION_KEY, SESSION_SECRET).
EOF
