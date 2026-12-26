# RailClone

A self-hosted Docker deployment and orchestration platform (PaaS) that replicates Railway's core
architecture, workflow, and UX: an infinite dark-mode service canvas, Git/Docker image deploys with
zero-downtime swaps, one-click databases, encrypted variables with `${{Service.VAR}}` references,
private per-environment networking, automatic subdomains through Traefik, and live logs + metrics.

> See [`PROJECT_DATA.md`](./PROJECT_DATA.md) for the full reverse-engineered spec, architecture,
> task checklist and decisions log.

---

## Features

- **Visual canvas** — React Flow node graph of services with live status badges (Building / Deploying /
  Active / Failed / Stopped), draggable positions, and dependency edges (drag handle → handle).
- **Service inspector** — slide-out drawer with **Deployments** (history, logs, rollback), **Variables**
  (key/value + raw `.env`, shared variables, resolved preview), **Metrics** (live CPU / memory /
  network charts), **Settings** (source, build, networking, domains, volumes, resource limits).
- **Command palette** — `Ctrl/Cmd + K` to add services/databases, switch environments and navigate.
- **Deploy sources** — public/private Git repos (GitHub token) and pre-built OCI/Docker images.
- **Build engine** — explicit `Dockerfile` builds via Docker Engine API, or zero-config builds with
  **Nixpacks** (with a built-in Node / Python / Go / static fallback when Nixpacks cannot run).
  Builds run in a Redis + BullMQ worker queue.
- **Orchestration** — Deploy, Redeploy, Stop, Restart, Rollback; health-check gated zero-downtime
  swap (start new → wait healthy → remove old); CPU/RAM limits; persistent volumes.
- **Networking** — Traefik v3 reverse proxy with auto-generated domains (`<service>.up.local`), custom
  domain binding, optional Let's Encrypt, per-environment isolated Docker bridge networks with internal
  DNS (`<service>.railway.internal`), random external TCP ports for databases.
- **Variables** — AES-256-GCM encrypted at rest; service and environment-shared scopes; recursive
  `${{Service.VAR}}` / `${{shared.VAR}}` resolution with cycle detection.
- **One-click databases** — PostgreSQL, Redis, MySQL, MongoDB: container + persistent volume +
  generated credentials + internal connection URLs.
- **Observability** — WebSocket streaming build logs and Docker runtime logs (search, timestamps,
  level highlighting), deployment timeline with rollback, live Docker stats charts.
- **GitHub webhooks** — `POST /api/webhooks/github/:serviceId` with HMAC signature verification and
  branch/repo matching for auto-deploy on push.
- **Self-hosting** — one image (API + worker + built web UI), `docker-compose.yml`, `install.sh`.

## Screenshots

Captured from the running app in headless Chromium (`docs/screenshots/`):

| Dashboard | Canvas |
|---|---|
| ![Dashboard](docs/screenshots/dashboard.png) | ![Canvas](docs/screenshots/canvas.png) |
| **Inspector · Deployments** | **Inspector · Variables** |
| ![Deployments](docs/screenshots/inspector-deployments.png) | ![Variables](docs/screenshots/inspector-variables.png) |
| **Inspector · Metrics** | **Inspector · Settings** |
| ![Metrics](docs/screenshots/inspector-metrics.png) | ![Settings](docs/screenshots/inspector-settings.png) |
| **Build logs** | **Command palette** |
| ![Build logs](docs/screenshots/build-logs.png) | ![Palette](docs/screenshots/palette.png) |

More: [login](docs/screenshots/login.png) · [empty canvas](docs/screenshots/empty-canvas.png) · [new service modal](docs/screenshots/new-service.png)

## Architecture

```
                         ┌──────────────────────────────────────────┐
  Browser  ─── :4000 ───▶│  API (Fastify)  ── serves web UI + REST   │
                         │  WebSockets: /ws/build/:id  /ws/logs/:id  │
                         └───────┬───────────────┬──────────────────┘
                                 │               │
                         ┌───────▼──────┐ ┌──────▼───────┐
                         │ PostgreSQL   │ │ Redis        │
                         │ state        │ │ BullMQ queue │
                         └──────────────┘ │ pub/sub      │
                                          └──────┬───────┘
                                                 │ jobs
                                        ┌────────▼─────────┐
                                        │ Worker           │
                                        │ git clone, build │
                                        │ dockerode deploy │
                                        └────────┬─────────┘
                                                 │ Docker Engine API
                 ┌───────────────────────────────┼──────────────────────────────┐
                 │                               │                              │
          ┌──────▼──────┐                 ┌──────▼──────┐               ┌───────▼───────┐
          │ Traefik v3  │◀── labels ──────│ Service     │               │ DB templates  │
          │ edge proxy  │  railcore net   │ containers  │               │ (pg/redis/…)  │
          └──────┬──────┘                 └──────┬──────┘               └───────┬───────┘
  Public :8080 ──┘                               │                              │
                                    per-environment network            volumes + random
                                    railway-<envId>                     external TCP port
                                    alias <svc>.railway.internal
```

**Stack:** Vite + React + TypeScript + Tailwind + React Flow (web) · Node.js + Fastify + dockerode +
BullMQ + pg + ioredis (api/worker) · PostgreSQL 16 · Redis 7 · Traefik v3 · Docker Engine API.
See §3 of `PROJECT_DATA.md` for the full schema.

## Quick start (self-host)

Requirements: Docker Engine (with Compose v2), Linux host (the worker mounts `/var/run/docker.sock`),
ports `4000` (UI/API) and `8080` (Traefik HTTP) free.

```bash
./install.sh
# or manually:
cp .env.example .env      # edit DATABASE_URL, ADMIN_USERNAME/ADMIN_PASSWORD, secrets, tunnel token
docker compose up -d --build
```

Then open **http://localhost:4000** and sign in with `ADMIN_USERNAME` / `ADMIN_PASSWORD`
(defaults `admin` / `railway`). The API and worker also read `.env` automatically when run outside
Docker.

### Database (external PostgreSQL)

Set `DATABASE_URL` in `.env` to any PostgreSQL 13+ connection URL (for example a managed database):

```env
DATABASE_URL=postgres://user:password@db.example.com:5432/railclone?sslmode=require
```

The API applies its schema idempotently on startup (with retries). All RailClone data is stored in
that database: projects, environments, services, deployments, volumes, domains, build logs,
variables, login events. If `DATABASE_URL` is empty, `install.sh` starts the bundled local Postgres
container (`docker compose --profile local-db up -d`).

### Redis (external or local)

Set `REDIS_URL` in `.env` to any Redis-compatible URL (`redis://` or `rediss://`, for example a
managed Redis/Valkey):

```env
REDIS_URL=rediss://default:password@cache.example.com:6379
```

When `REDIS_URL` is set, Docker Compose does not start the local `redis` service. If `REDIS_URL` is
empty, `install.sh` starts the bundled local Redis (`docker compose --profile local-redis up -d`) and
the API uses `redis://redis:6379`.

Secret values are encrypted at rest with **AES-256-GCM** using `APP_ENCRYPTION_KEY`: environment
variable values and webhook secrets. Passwords are never stored in the database: the admin password
is read from `.env` and compared in constant time. Successful and failed logins are recorded in
`login_events` (username, IP, time) for the "last login" display.

### Cloudflare Tunnel (automatic)

1. In Cloudflare Zero Trust → **Networks → Tunnels**, create a tunnel and copy its token.
2. Set `PUBLIC_BASE_DOMAIN` to a domain in your Cloudflare account and put the token in `.env`:
   ```env
   PUBLIC_BASE_DOMAIN=example.com
   CLOUDFLARE_TUNNEL_TOKEN=eyJhIjoi...
   ```
3. In the tunnel's **Public Hostname** settings, route your hostname(s):
   - UI/API: `http://localhost:4000` (RailClone UI + API on the host port),
   - deployed services: `http://localhost:8080` (Traefik), or a wildcard record to `localhost:8080`.
   The `railclone-cloudflared` container uses host networking, so `localhost` inside it is the
   Docker host. A bridge-network container would see only itself and return **502**.
4. Start RailClone. The API starts a `railclone-cloudflared` container automatically and restarts
   it if it stops. `GET /api/health` reports `cloudflareTunnel`.
   Keep `ACME_ENABLED=false`: Cloudflare terminates TLS.

When using the tunnel, deployed service domains (`<service>.example.com`) route through Traefik
with the original `Host` header. For local dev (API on the host), the same `localhost` targets work.

### Using it

1. Create a project (default `production` environment is created).
2. Press `Ctrl/Cmd + K` and add a service:
   - **Add service from Docker image** → e.g. `traefik/whoami`, port `80`;
   - **Add service from Git repository** → repo URL + branch. If the repo has a `Dockerfile` it is
     built; otherwise Nixpacks is used;
   - **Add PostgreSQL / Redis / MySQL / MongoDB database** → provisioned with volume + credentials.
3. Watch the **Deployments** tab for live build logs; the node badge turns **Active** when healthy.
4. In **Settings → Networking**, copy the auto domain, or bind a custom domain, then redeploy.

### DNS for `*.up.local`

Auto domains use `PUBLIC_BASE_DOMAIN` (default `up.local`) and Traefik listens on host port `8080`.
Skip this section when you use the Cloudflare Tunnel with a real domain.
For a quick curl test:

```bash
curl --resolve whoami.up.local:8080:127.0.0.1 -H 'Host: whoami.up.local' http://127.0.0.1:8080/
```

For browser use, point `*.up.local` (and `*.railway.internal` is container-only) to `127.0.0.1` via
`/etc/hosts` entries, local dnsmasq (`address=/.up.local/127.0.0.1`), or use your real domain with
wildcard DNS. For real domains + Let's Encrypt set `ACME_ENABLED=true`, `ACME_EMAIL=you@example.com`,
`PUBLIC_BASE_DOMAIN=example.com`, expose ports 80/443 to the host (Compose maps 8080→80 and 8443→443,
change `PUBLIC_PROXY_PORT`/`PUBLIC_PROXY_HTTPS_PORT` to 80/443 on a public host), then redeploy.

### Databases

Templates provision `postgres` / `redis` / `mysql` / `mongodb` services with generated credentials,
a persistent volume, and variables such as `DATABASE_URL`, `PG*`, `MYSQL_*`, `MONGODB_URL`,
`REDIS_URL`. Any service in the project can reach them at `<name>.railway.internal:<port>`
(e.g. `postgres.railway.internal:5432`). They are also published on a random host TCP port shown in
**Settings → Networking** (`PUBLIC_HOST:<port>`), usable from outside.

### Environment variables and references

- Values are encrypted with `APP_ENCRYPTION_KEY` (AES-256-GCM). Keep the key stable or variables
  become unreadable.
- Reference another service: `DATABASE_URL=${{postgres.DATABASE_URL}}`.
- Reference a shared variable: `API_URL=https://${{RAILWAY_PUBLIC_DOMAIN}}/api`.
- Platform variables available to every service: `PORT`, `RAILWAY_PRIVATE_DOMAIN`,
  `RAILWAY_PUBLIC_DOMAIN`, `RAILWAY_ENVIRONMENT_NAME`, `RAILWAY_PROJECT_NAME`,
  `RAILWAY_SERVICE_NAME`, `RAILWAY_TCP_PROXY_PORT`, `RAILWAY_DEPLOYMENT_ID`.
- References are resolved recursively at deploy time; cycles fail the deployment with a clear error.

### GitHub auto-deploy

1. Create a repo service (`https://github.com/<owner>/<repo>.git`, branch `main`), keep
   **Auto-deploy on push** enabled.
2. In GitHub → repo → Settings → Webhooks, add:
   `https://<your-railclone-host>/api/webhooks/github/<serviceId>` (the URL is shown in
   **Settings → Networking → Webhook**), content type `application/json`.
3. Optional secret: set it with `PATCH /api/services/<serviceId>` and body
   `{"webhookSecret":"<github-secret>"}`; it is stored encrypted (AES-256-GCM) and the API then
   requires a valid `X-Hub-Signature-256` HMAC. Push events deploy the default environment; other
   events/branches are ignored.

Private repos: set `GITHUB_TOKEN` (used as `x-access-token` for `https://github.com/...` URLs).

### Rollback

Every successful deployment keeps its image tag (`railclone/<service>:<deploy-id>`). Click **Rollback**
on an older deployment in the **Deployments** tab: a new deployment is created from that image using
the zero-downtime swap. The previous active deployment is marked `rolled_back`.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `ADMIN_USERNAME` | `admin` | UI/API login username |
| `ADMIN_PASSWORD` | `railway` | UI/API login password |
| `APP_ENCRYPTION_KEY` | dev value | AES-256-GCM key for variables and webhook secrets — set a long random value |
| `SESSION_SECRET` | dev value | HMAC key for session cookies |
| `DATABASE_URL` | local Postgres (see `.env.example`) | PostgreSQL connection URL for all data; set your external DB here |
| `REDIS_URL` | `redis://localhost:6379` (compose: `redis://redis:6379`, local profile) | Queue + pub/sub; set an external Redis URL to skip the local Redis container |
| `CLOUDFLARE_TUNNEL_TOKEN` | empty | Cloudflare Tunnel token; when set, a cloudflared container starts automatically |
| `CLOUDFLARE_TUNNEL_IMAGE` | `cloudflare/cloudflared:latest` | Image used for the tunnel container |
| `PUBLIC_BASE_DOMAIN` | `up.local` | Base domain for generated service URLs |
| `PUBLIC_PROXY_PORT` | `8080` | Host port mapped to Traefik HTTP |
| `PUBLIC_PROXY_HTTPS_PORT` | `8443` | Host port mapped to Traefik HTTPS |
| `PUBLIC_HOST` | `localhost` | Host shown in external DB connection info |
| `TRAEFIK_NETWORK` | `railcore` | Docker network shared with Traefik |
| `DOCKER_SOCKET` | `/var/run/docker.sock` | Docker Engine socket for the API/worker |
| `BUILD_DIR` | `/tmp/railclone-builds` | Temp clone/build directory in the worker |
| `ACME_ENABLED` / `ACME_EMAIL` | `false` / empty | Add TLS labels + Let's Encrypt resolver usage |
| `GITHUB_TOKEN` | empty | Token for private GitHub clones |
| `NIXPACKS_DISABLE` | unset | Set `1` to skip Nixpacks and use the built-in zero-config builder |
| `DEPLOY_TIMEOUT_MS` | `300000` | Hard limit for a deployment job in the worker |

## Local development

```bash
# 1. Control plane containers
docker network create railcore
docker run -d --name rail-postgres --network railcore -p 5432:5432 \
  -e POSTGRES_USER=railclone -e POSTGRES_PASSWORD=railclone -e POSTGRES_DB=railclone \
  -v rail-pgdata:/var/lib/postgresql/data postgres:16-alpine
docker run -d --name rail-redis --network railcore -p 6379:6379 \
  -v rail-redisdata:/data redis:7-alpine redis-server --appendonly yes
docker run -d --name rail-traefik --network railcore -p 8080:80 \
  -v /var/run/docker.sock:/var/run/docker.sock:ro traefik:v3 \
  --providers.docker=true --providers.docker.exposedbydefault=false \
  --providers.docker.network=railcore --entrypoints.web.address=:80 --api.dashboard=false

# 2. Install deps and run (three terminals or `npm run dev`)
npm install
npm run dev            # api :4000, worker, web :5173 (Vite proxy to api)

# 3. End-to-end test (needs a running API + worker + Traefik)
node scripts/smoke.mjs
```

`scripts/smoke.mjs` covers: auth, health, project/env, image deploy + Traefik routing, encrypted
variables + reference resolution, Dockerfile build, private DNS between services, runtime env
injection, persistent volume across redeploy, deployment history + rollback, zero-config build,
PostgreSQL template + internal/external access, resource limits, live metrics, restart/stop, edges.

## Security notes

- Single-admin password auth with an HTTP-only signed cookie. Put RailClone behind TLS (Traefik or a
  reverse proxy) before exposing it to the internet.
- The API/worker mount the Docker socket: they have root-equivalent control of the host. Run them on
  a dedicated host/VM.
- Services can request any public image/repo; the platform does not sandbox container capabilities
  beyond Docker defaults. Resource limits (CPU/RAM) are enforced.
- Variables are encrypted at rest; they are decrypted in memory when a deployment starts.
- Webhooks are HMAC-verified only when the service has a `webhook_secret`. Set one in production (stored encrypted).
- All persistent state lives in the PostgreSQL at `DATABASE_URL`. Keep that database and
  `APP_ENCRYPTION_KEY` private; without the key, encrypted values cannot be read.

## Known limitations / scope

- Single admin user (no workspaces, teams, RBAC).
- One active container per service per environment (no horizontal replicas/autoscaling).
- Local Docker image store is used instead of an external OCI registry push.
- **Nixpacks inside a nested Docker-in-Docker sandbox:** Nix cannot execute `/nix/store` binaries in
  this test environment, so the worker logs the Nixpacks failure and falls back to its built-in
  zero-config Dockerfile generator (Node, Python, Go, static). On a normal Docker host Nixpacks is
  attempted first and is expected to work; set `NIXPACKS_DISABLE=1` to intentionally skip it.
- Custom domains route over HTTP by default; HTTPS needs `ACME_ENABLED=true` + real DNS + ports 80/443.
- No Cron services, PR/preview environments, RailQL/tracing, or autosleep.
