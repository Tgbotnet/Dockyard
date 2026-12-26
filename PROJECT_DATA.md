# PROJECT_DATA.md — RailClone (Self-Hosted Railway Clone)

> Single source of truth for this project. **Read this file first after any session reset.**
> Update this file immediately after every completed sub-task or phase.
> Last updated: 2026-12-25 14:20 UTC (session 1)

---

## 1. Project Overview & Goal

**RailClone** is a self-hosted Docker deployment and orchestration platform (PaaS) that replicates
Railway.app's core architecture, workflows, and user experience.

**Target Railway parity (core):**
- Workspace → Project → Environment (Production / Staging) → Services / Databases / Volumes / Shared Variables.
- Infinite node-based dark-mode architecture canvas with live status badges and dependency edges.
- Service inspector drawer with **Deployments**, **Variables**, **Metrics**, **Settings** tabs.
- Global command palette (`Ctrl/Cmd + K`) to add services, databases, and switch environments.
- Deploy from Git repos (public/private, webhook auto-deploy on push) and pre-built Docker images.
- Explicit `Dockerfile` builds and zero-config **Nixpacks** builds, queued asynchronously (Redis + BullMQ).
- Docker Engine API orchestration: deploy, redeploy, stop, restart, remove, rollback.
- Health-check-gated zero-downtime deployments; persistent volumes; CPU/RAM limits.
- Dynamic reverse proxy (Traefik) with auto-generated subdomains + custom domains + Let's Encrypt SSL.
- Isolated per-environment Docker network with internal DNS aliases (`<service>.railway.internal`).
- Encrypted environment variables (service + shared), bulk `.env` editor, `${{Service.VAR}}` reference resolver.
- One-click DB templates: PostgreSQL, Redis, MySQL, MongoDB.
- Live build + runtime log streaming (WebSocket) and live CPU / Memory / Network charts.
- One-command self-hosting (`docker-compose.yml` + install script + docs).

**Current status:** All core slices are built. The backend/API smoke suite passes **19/19** against
real Docker containers. The self-host image builds and runs. The UI was verified in headless Chromium
(Playwright): login, dashboard, canvas, palette, inspector tabs, logs modal — 0 console errors.
Screenshots are in `docs/screenshots/`. Remaining unverified items: real Nixpacks build (sandbox
blocks Nix; fallback works), real Let's Encrypt issuance, full `./install.sh` on a clean host — see §5.

---

## 2. Reverse-Engineered Spec Summary (Phase 1)

> The `reverse engineer anything` skill is **not installed** in this environment. Phase 1 was done
> from Railway's public docs/philosophy (docs.railway.com/platform/the-basics, /platform/philosophy,
> /environments, /networking/private-networking/how-it-works, /observability, railpack.com/architecture,
> blog.railway.com "Introducing Railpack").

### 2.1 Core mental model & hierarchy
- **Workspace** (account/team) → **Project** → **Environment** (default `production`, plus e.g. `staging`, PR envs).
- A **project** is a capsule for composing infrastructure; services in a project are auto-joined to a private network scoped to that project.
- **Service** = a deployment target for a source (Git repo or Docker image). Changes to a service are scoped to one environment.
- **Databases** are just services: an image + a mounted volume on a host. **Cron** jobs are containers run on a schedule.
- **Environments** are isolated instances of the same service graph (independent variables, deployments, domains).
- **Shared variables** exist at project/environment scope; service variables can reference shared and other services' variables.

### 2.2 UX & visual canvas
- Dark, minimal, keyboard-first UI. Center = infinite canvas (nodes = services, edges = dependencies).
- Each service card shows: icon, name, source, live status badge (Building / Deploying / Active / Crashed / Stopped), and a quick action menu.
- Edges are user-drawn logical dependencies (and roughly mirror network references).
- Clicking a card opens a right-side inspector with tabs: **Deployments** (history + rollback + logs), **Variables** (key/value + raw .env), **Metrics** (CPU/RAM/network), **Settings** (source, build, networking, resources, volumes, danger zone).
- Project header: project switcher, environment switcher, "New service" / command palette (`Cmd/Ctrl+K`), deployment status summary.
- Deployment timeline per service: each deployment is a row with status, commit, time, actions (view logs, redeploy, rollback).

### 2.3 Build pipeline
- Source ingestion: Git (GitHub App / deploy key) or pre-built image; `railway up` uploads an archive.
- Build layer: **Railpack** (successor of Nixpacks) analyses the code, creates a build plan (steps, caches, inputs), turns it into BuildKit LLB and builds an optimized image. Dockerfile builds are linear and explicit.
- Runner flow: clone repo at commit → detect Dockerfile vs auto-build (analyze) → build image tagged per deployment → push/store to image registry → hand off to deployment layer.
- Image tagging: immutable per-deployment tag (we use local Docker images `railclone/<service>:<deploy-id>`; no external registry needed; previous tags retained for instant rollback).

### 2.4 Runtime & orchestration
- Build layer output (image) is pulled and run as containers in the deployment layer.
- Lifecycle: build → start new container → health check → switch traffic → stop/remove old container (zero-downtime). Failed health check keeps old version live.
- Restart policies (always / on-failure with limits), resource caps (CPU + memory), persistent volumes mounted at configurable mount paths.
- Rollback = redeploy a previous image tag (deployments keep their image tag).

### 2.5 Networking & routing
- **Routing layer** maintained by Railway: routes public requests into running containers and provides private networks.
- **Private networking**: WireGuard mesh between services in a project/environment; internal DNS `<service>.railway.internal` resolves to the service's internal address; isolation at project + environment level; TCP/UDP/HTTP all allowed.
- **Public networking**: public domain per service (auto-generated) + custom domains, TLS via Let's Encrypt, protocol/port detection from the container.
- **Our implementation**: Docker bridge network per environment `railway-<envId>`; containers get network alias `<service>.railway.internal` (plus short name); Traefik v3 container on the shared `railcore` network discovers services via Docker provider labels (Host rule + server port) and proxies to container IPs across networks.

### 2.6 Observability
- Streaming build logs (`build_logs`) and runtime stdout/stderr (`logs`), searchable, timestamped, level-highlighted; metrics (CPU, memory, disk, network) per replica; traces via OpenTelemetry at the edge.
- Deployment timeline + one-click rollback. Railway exposes RailQL for querying; we keep simple REST + WebSocket streams.
- **Our implementation**: build logs streamed from Docker build/nixpacks/git output into Redis pub/sub + DB; runtime logs pumped per container from Docker logs API; WS endpoints for live tail; metrics sampled from Docker stats API.

### 2.7 Parity decisions (explicit scope cuts)
- Single-user admin (password auth) instead of multi-tenant workspace/RBAC.
- Local Docker image store instead of an OCI registry push.
- Traefik Docker provider instead of a custom edge/WireGuard mesh (Docker bridge isolation gives the private network).
- No RailQL/tracing/PR environments/cron in this version (documented as future work).

---

## 3. System Architecture & Tech Stack

**Final stack choice (pragmatic monorepo):**

| Layer | Choice |
|---|---|
| Web UI | **Vite + React 18 + TypeScript + Tailwind CSS + React Flow (@xyflow/react)** — lighter than Next.js for this disk-constrained env and purely client-side (no SSR needed) |
| API | **Node.js 24 + TypeScript + Fastify 5** + `@fastify/websocket`, `@fastify/static`, `@fastify/cookie`, `@fastify/cors`, `dockerode`, `bullmq`, `ioredis`, `pg`, `zod` |
| Worker | `apps/api/src/worker.ts` (BullMQ worker for builds/deploys), run as its own process |
| State DB | **PostgreSQL 16** (control-plane state) |
| Queue / pub-sub | **Redis 7** (BullMQ queue + log/pub-sub channels) |
| Orchestration | **Docker Engine API** via `dockerode` (no shell-out except git, nixpacks) |
| Builder | Explicit **Dockerfile** (`dockerode.buildImage`) or zero-config **Nixpacks** CLI (`nixpacks build`), with built-in zero-config Dockerfile fallback (Node / Python / Go / static) |
| Reverse proxy | **Traefik v3** (Docker provider labels, entrypoint `web` on host 8080, optional `websecure` + ACME resolver `le`) |
| Private network | Per-environment Docker bridge network `railway-<envId>`, alias `<service>.railway.internal` |
| Secrets | AES-256-GCM (`APP_ENCRYPTION_KEY`) for variable values; HMAC session cookie (`SESSION_SECRET`) |
| Self-host | Root `Dockerfile` (single image), `docker-compose.yml`, `install.sh`, `.env.example`, `README.md` |

**Repo layout:**
```
/home/codespace/Dockyard
├── PROJECT_DATA.md
├── Dockerfile                # multi-stage image: build web+api -> runtime (node:20-alpine + git + nixpacks)
├── docker-compose.yml        # self-host stack (api, worker, postgres, redis, traefik)
├── install.sh                # one-command setup (secrets, compose up, health wait, summary)
├── .env.example
├── README.md
├── scripts/smoke.mjs         # 19-check end-to-end API/Docker/Traefik test
├── package.json              # npm workspaces + scripts (dev, build, typecheck, start, worker:start)
├── apps/
│   ├── api/
│   │   ├── src/index.ts      # Fastify server, auth gate, WS log streams, static web serving
│   │   ├── src/worker.ts     # BullMQ worker (deploy jobs, 300s hard timeout, crash-safe)
│   │   ├── src/config.ts, db.ts (embedded schema)
│   │   ├── src/lib/          # crypto, redis, docker (run/health/traefik labels), vars, deploy
│   │   └── src/routes/       # auth, projects, services, variables, volumes(+domains), templates, webhooks, edges
│   └── web/
│       └── src/              # App, pages (Login, Dashboard, Project), components (Inspector, LogsModal,
│                             # CommandPalette, NewServiceModal, Sparkline), api.ts, types.ts
└── packages/shared/          # plain ESM helpers shared by api+web: variable resolver, .env parser,
                              # name/host helpers (no build step; .d.ts included)
```

**Control-plane DB schema (PostgreSQL, applied idempotently at API/worker start):**
- `projects(id, name, created_at)`
- `environments(id, project_id, name, is_default, created_at)` — default `production`
- `services(id, project_id, name, source_type[repo|image], repo_url, branch, dockerfile_path, image, start_command, build_command, port, healthcheck_path, check_type[http|tcp|none], cpu_limit numeric, memory_limit int MB, public_networking bool, auto_deploy bool, webhook_secret, host_port int, pos_x, pos_y, created_at, updated_at)`
- `edges(id, environment_id, source_service_id, target_service_id, created_at)` unique per triple
- `deployments(id, service_id, environment_id, status[queued|building|deploying|active|failed|crashed|stopped|removed|rolled_back], image_tag, container_id, container_name, commit_sha, commit_message, error, created_at, started_at, finished_at)`
- `variables(id, environment_id, service_id NULL=shared, key, value_enc, created_at, updated_at)` unique on (env, coalesce(service), key)
- `login_events(id, username, ip, success, created_at)` — login audit; latest success drives "last login"
- `volumes(id, service_id, environment_id, name, docker_name, mount_path, created_at)`
- `domains(id, service_id, environment_id, host, is_generated, created_at)` unique per (env, host); host uniqueness enforced globally in code
- `build_logs(id bigserial, deployment_id, message, created_at)`

**Orchestration model (as built):**
- One active container per service per environment. Container name `railclone-<serviceName>-<deployId[:8]>`; labels `railclone.*` for discovery.
- Container joins env network `railway-<envId>` with aliases `<service>.railway.internal` + `<service>`. Public services are also attached to `railcore` (Traefik network) and get labels: router `rc-<serviceId>-<envId>` Host rule, service port, entrypoint `web` (or `websecure` + TLS resolver `le` when `ACME_ENABLED=true && ACME_EMAIL`).
- Non-public (TCP/DB) services publish a random host port (`PortBindings` with empty HostPort) recorded in `services.host_port`.
- Health gate: if image defines Docker HEALTHCHECK, wait for `healthy`; else HTTP GET `healthcheck_path` (<500) or TCP connect on auto-detected port; 90s timeout. On pass → remove previous containers → mark old deployments `stopped` → new deployment `active`. On failure → remove new container, mark deployment `failed`, old container stays live.
- Build job payload `{deploymentId, skipBuild}`. Worker: clone (depth 1) → Dockerfile (`docker.buildImage` over `tar-fs`) or Nixpacks (`nixpacks build <dir> --name <tag>`, fallback to generated Dockerfile if Nixpacks fails) → env resolution → startContainer → swap → active. Build dir removed after job.
- Load-bearing fix: `detectImagePort('')` must return null (Docker daemon 301-redirects `//` paths; docker-modem then tries host `images`).
- Log channels: `rc:build:<deploymentId>` (build lines, via Redis pub/sub) and `/ws/logs/:serviceId` (direct `docker logs -f` follow from DB active container, with demux + timestamps).
- Auto domains: `<name>.<base>` for `production`, `<name>-<env>.<base>` otherwise; if taken, `<name>-<deployId4>.<base>`; checked globally across all environments/projects.
- Metrics: `docker.getContainer(active).stats({stream:false})` → CPU %, memory used/limit, network rx/tx totals.

**Self-host compose (as built):** `postgres`, `redis`, `traefik` (ports `${PUBLIC_PROXY_PORT:-8080}:80`, `${PUBLIC_PROXY_HTTPS_PORT:-8443}:443`, socket ro, ACME flags always present, `railcore` network), `api` (build ., `node apps/api/dist/index.js`, port `${API_PORT:-4000}:4000`, socket rw), `worker` (same image, `node apps/api/dist/worker.js`, socket rw). Both app services share network `railcore` (name pinned) and env anchors.

---

## 4. Master Task Checklist

### Phase 1 — Reverse-engineer Railway
- [x] 1.1 Draft full blueprint in PROJECT_DATA.md (2026-12-25)
- [x] 1.2 Record reverse-engineered spec (docs + Railpack overview) in PROJECT_DATA.md — skill not installed; used public docs via web search (2026-12-25)
- [x] 1.3 Choose stack and schema and document (2026-12-25)

### Phase 2 — Environment & Slice 1 (foundation)
- [x] 2.1 Relocate Docker data-root to `/tmp` (2026-12-25 11:10 — `/` had 760 MB free, `/tmp` 40 GB; also fixed default ACL issue, see §5)
- [x] 2.2 Start Postgres + Redis + Traefik control-plane containers (2026-12-25 11:10, recreated 11:46 after sandbox fix)
- [x] 2.3 Monorepo scaffold (root package.json workspaces, apps/api, apps/web, packages/shared) (2026-12-25 11:12)
- [x] 2.4 DB schema + idempotent init at startup (2026-12-25 11:13)
- [x] 2.5 Docker Engine connection lib + network/volume helpers (2026-12-25 11:17)
- [x] 2.6 Basic container start/stop/remove API + `/api/health` (2026-12-25 11:20)
- [x] 2.7 Verified Slice 1: `GET /api/health` → `{ok:true, postgres:ok, docker:ok, redis:ok}` (2026-12-25 11:22)

### Phase 3 — Slice 2 (build queue + logs)
- [x] 3.1 Projects / environments / services CRUD API (2026-12-25 11:24)
- [x] 3.2 BullMQ build queue + worker (git clone, Dockerfile build via dockerode, Nixpacks CLI + fallback) (2026-12-25 11:24)
- [x] 3.3 Deployment records + status transitions + build log capture (DB + Redis pub/sub) (2026-12-25 11:24)
- [x] 3.4 WebSocket log streaming: `/ws/build/:deploymentId` (history + live) and `/ws/logs/:serviceId` (docker logs follow, demux, timestamps) (2026-12-25 11:26)
- [x] 3.5 Install Nixpacks CLI 1.41.0 (2026-12-25 11:08); Nixpacks attempted first, fails in this nested sandbox → built-in zero-config Dockerfile builder fallback works (verified Node app; see §5)
- [x] 3.6 Verified Slice 2: image deploy (traefik/whoami), Dockerfile repo build, zero-config Node repo build, live logs (2026-12-25 12:04, smoke 19/19)

### Phase 4 — Slice 3 (networking, env vars)
- [x] 4.1 Per-environment Docker network `railway-<envId>` + `*.railway.internal` aliases (2026-12-25 11:26)
- [x] 4.2 Traefik dynamic labels + auto subdomains (globally unique) + custom domains + ACME-conditional TLS labels (2026-12-25 11:26)
- [x] 4.3 AES-256-GCM encrypted variables (service + shared) + bulk `.env` API (2026-12-25 11:28)
- [x] 4.4 `${{Service.VAR}}` / `${{shared.VAR}}` resolver: recursive, cycle detection, platform vars, lenient preview mode (2026-12-25 11:28)
- [x] 4.5 Zero-downtime health-gated swap + rollback + stop/restart (2026-12-25 11:28)
- [x] 4.6 Verified Slice 3: client container reached `whoami.railway.internal`; Traefik served `whoami.up.local` and `client.up.local`; env refs resolved (`from-whoami + hello-from-shared`); volume persisted across redeploy; rollback active (2026-12-25 12:04, smoke 19/19)

### Phase 5 — Slice 4 (UI)
- [x] 5.1 Web scaffold: Vite React Tailwind dark theme, API client, routing (2026-12-25 11:58)
- [x] 5.2 Projects dashboard + create/delete + status cards (2026-12-25 12:00)
- [x] 5.3 React Flow canvas: service nodes, status badges, auto domains, edges (connect/delete), drag position persist, empty state (2026-12-25 12:02)
- [x] 5.4 Service inspector tabs: Deployments (logs/rollback), Variables (KV + raw .env + shared + resolved preview), Metrics (CPU/mem/net charts), Settings (source, build, networking/domains/webhook, volumes, danger) (2026-12-25 12:02)
- [x] 5.5 Live log viewer modal (build + runtime, search, follow, timestamps, level colors) (2026-12-25 11:58)
- [x] 5.6 Command palette (`Ctrl/Cmd+K`): add image/repo service, DB templates, switch/create env, navigate (2026-12-25 12:00)
- [x] 5.7 Web typecheck + production build passed (`tsc -b`, `vite build`, dist 480 KB); served by API with SPA fallback (`/` → 200 HTML, `/projects/abc` → 200) (2026-12-25 12:03, 12:12)
- [x] 5.8 Browser visual check — **done** with Playwright Chromium (2026-12-25 12:19): login → dashboard → new project (empty state) → palette adds PostgreSQL template → modal adds whoami image service → both Active on canvas → inspector Deployments/Variables/Metrics/Settings tabs → build logs modal; **0 console/page errors**. Screenshots saved in `docs/screenshots/`. Polish done from the review: grid placement for new nodes (no overlap), removed white input focus outline; palette verified (`Ctrl+K` opens).

### Phase 6 — Slice 5 (templates, volumes, metrics, webhooks)
- [x] 6.1 DB templates: PostgreSQL, Redis, MySQL, MongoDB — each deployed ACTIVE with volume, creds, internal URL, random external TCP port (2026-12-25 12:14; postgres also queried via psql on env network)
- [x] 6.2 Persistent volumes CRUD + ensureVolume on deploy; survives redeploy verified (2026-12-25 12:04)
- [x] 6.3 Resource limits (CPU/memory) applied — verified `Memory=268435456`, `NanoCpus=500000000` (2026-12-25 12:04)
- [x] 6.4 Metrics API from Docker stats + live charts data (verified metrics `running=true`, mem 13 MB; UI chart component built) (2026-12-25 12:04)
- [x] 6.5 GitHub webhook endpoint with HMAC signature check + branch/repo matching + auto-deploy; verified: bad sig 401, ping → pong, valid push → deployment created, wrong branch ignored (2026-12-25 12:11)
- [x] 6.6 Verified Slice 5 end-to-end (smoke 19/19 + template & webhook checks) (2026-12-25 12:14)

### Phase 7 — Slice 6 (self-hosting + docs)
- [x] 7.1 Root `docker-compose.yml` (api, worker, postgres, redis, traefik; validated with `docker compose config -q`) (2026-12-25 12:09)
- [x] 7.2 Root `Dockerfile` (multi-stage, built OK: `railclone:test` 538 MB) + `install.sh` (syntax OK, executable) + `.env.example` (2026-12-25 12:12)
- [x] 7.3 `README.md` (architecture, quickstart, usage, DNS/ACME, DBs, variables, webhooks, rollback, config table, dev, security, limitations) (2026-12-25 12:13)
- [x] 7.4 Verified production image: `railclone:test` container connected to control plane → `/api/health` ok, `/` 200 HTML, `/projects/abc` 200 (SPA fallback), unauth `/api/projects` 401 (2026-12-25 12:12)
- [x] 7.5 Final smoke rerun: **19/19 checks passed** (2026-12-25 12:04)
- [ ] 7.6 Full `./install.sh` on a clean host with fresh compose project — **not run here** (would conflict with the live dev control-plane containers on ports 4000/5432/6379/8080). Compose file validated and the image was verified separately against the same control plane.

---

## 5. Known Issues & Decisions Log

- **2026-12-25 — Skill missing:** `reverse engineer anything` skill not installed; used Railway docs + Railpack docs via web search instead. Documented in §2.
- **2026-12-25 — Disk constraint:** `/` overlay had only ~760 MB free; `/tmp` is a 44 GB disk. All Docker images/volumes live under a relocated Docker data-root in `/tmp/docker-data`; containerd root is `/tmp/containerd-data`; npm cache is `/tmp/npm-cache`. The regenerable `~/.cache/copilot` (2.4 GB) was moved to `/tmp/codespace-cache-copilot` with a symlink (nothing deleted). JS deps kept lean (Vite instead of Next.js; root node_modules ~217 MB).
- **2026-12-25 — Sandbox ACL bug (root cause of several failures):** `/tmp` has a default ACL (`other::rw-`, no execute for others). Directories created under `/tmp` by containerd inherited it, so non-root container users (Postgres `gosu postgres`, Nix build users) got `EACCES` traversing the container rootfs → `exec: "/usr/local/bin/docker-entrypoint.sh": stat ... permission denied` and Nix `Permission denied`. Fixed by clearing ACLs on `/tmp/containerd-data` and `/tmp/docker-data` (`setfacl -R -b`, `-d -b`) and `chmod -R o+rX`. Note: this is a codespace environment quirk, not a RailClone bug.
- **2026-12-25 — Nixpacks inside nested Docker:** Nixpacks generates a Nix-based Dockerfile; inside this nested sandbox the Nix store executables still fail (`nix-env` permission denied / cannot exec `/nix/store/.../bash`). Decision: worker always tries Nixpacks first, logs the failure, then falls back to a **built-in zero-config Dockerfile generator** (Node, Python, Go, static). Verified working for a Node app. On a normal Docker host Nixpacks is expected to work; `NIXPACKS_DISABLE=1` skips it. **Not verified:** successful Nixpacks build (could not make Nix build work in this sandbox).
- **2026-12-25 — dockerode empty image 301 crash:** `detectImagePort('')` (called for repo services without `image`) hit `GET /images//json`; Docker redirected `//` with 301, docker-modem's redirect logic resolved the Location to hostname `images` and emitted an unhandled `error` event, killing API/worker. Fixed: `detectImagePort` returns `null` for empty images; API and worker also install `uncaughtException`/`unhandledRejection` handlers (log, keep running), worker jobs have a 300 s hard timeout that marks the deployment failed.
- **2026-12-25 — Shared env was wiped once during debugging:** when containerd data was reset to fix the ACL issue, old containers were broken and removed (control-plane volumes persisted). Control-plane and smoke data were recreated. No user data existed.
- **2026-12-25 — Auto-domain uniqueness:** generated hostnames collided across projects (`client.up.local` in two projects → Traefik load-balanced between them). Fixed by checking host uniqueness globally and adding a deploy-id suffix on clash; custom domain add also checks globally. Smoke now derives the actual host from the API instead of hardcoding.
- **2026-12-25 — Traefik reload lag:** after a container swap, Traefik takes ~1–2 s to reload Docker-provider config; routes can briefly 404. Smoke retries proxy requests; zero response errors were observed after the retry window.
- **2026-12-25 — No external registry:** built images tagged locally `railclone/<service>:<deployId12>`; rollback uses retained local tags. Local images accumulate (no GC job yet).
- **2026-12-25 — Traefik HTTPS/ACME:** local dev uses HTTP on port 8080 with Host headers (`*.up.local`). Compose always configures an ACME resolver (`le`) and maps 8443→443; routers get TLS labels only when `ACME_ENABLED=true` and `ACME_EMAIL` is set. **Not verified:** an actual Let's Encrypt issuance (needs public DNS).
- **2026-12-25 — Private networking:** Docker bridge per environment + embedded DNS aliases instead of WireGuard mesh; gives the same developer-facing `<service>.railway.internal` name. Verified from inside a container via `psql` over the env network and from the client app fetching whoami.
- **2026-12-25 — Auth:** single admin password (`ADMIN_PASSWORD`, default `railway`) with signed HTTP-only cookie (`SESSION_SECRET`); API gate on all `/api/*` except health, login/logout, webhooks. No multi-user RBAC.
- **2026-12-25 — Script-entrypoint wrapper:** `startContainer` inspects the image and wraps shell-script entrypoints (`*.sh`) as `sh -c 'exec <entrypoint> <cmd>'`; harmless on normal hosts, helps in restricted runtimes. Container entrypoint values are preserved.
- **2026-12-25 — Webhook secret storage:** `webhook_secret` exists in the schema/API logic but has no UI editor; set it in Postgres (`services.webhook_secret`). Verification done by setting it directly in DB and sending signed requests.
- **2026-12-25 — UI verified in headless Chromium:** Playwright 1.49 + Chromium (browsers under `/tmp/pw-browsers`, test scripts in `/tmp/uitest`, not part of the repo). Walkthrough passed with 0 console errors; screenshots copied to `docs/screenshots/` (dashboard, canvas, inspector deployments/variables/metrics/settings, build logs). Two UI polish fixes came out of the review: new nodes are placed on a grid (310×180) instead of random positions, and default input focus outlines were replaced with a soft brand focus ring.
- **2026-12-25 — Static assets registered at API startup:** `@fastify/static` with `wildcard:false` registers the built asset files that exist when the API starts. Rebuilding the web app (new hashed filenames) while the API is running gives 404s until the API restarts. In production the container restarts with the new image, so no change was needed; in dev restart the API after `npm run build -w apps/web`.
- **2026-12-25 — First canvas screenshot briefly showed only one node:** React Flow `fitView` ran on the initial single node; positions were correct (verified in DB and node bounding boxes). After a reload both nodes render side by side (see `docs/screenshots/canvas.png`). Not changed (fitView on init is intended); revisit if new nodes land outside the viewport on large graphs.
- **2026-12-25 — Dev background processes:** API (`npm run dev -w apps/api`), worker (`npm run worker -w apps/api`), and control-plane containers (`rail-postgres`, `rail-redis`, `rail-traefik`) were running at the end of this session. The Docker daemon was restarted manually with `dockerd --data-root /tmp/docker-data --containerd /run/containerd/containerd.sock` (containerd config root `/tmp/containerd-data`).
- **2026-12-25 — Live demo on the Simular cloud box:** connected to `https://mcp.box.simular.ai/mcp` (JSON-RPC over HTTP with bearer token; small helper `/tmp/mcpcall.mjs`, session in `/tmp/mcp-session`). Box `cb-3f66a024bf4c` (Ubuntu 24.04 desktop, Google Chrome). Exposed the local dev API through a temporary `cloudflared` quick tunnel (`https://developments-earl-guitars-understand.trycloudflare.com`, now stopped) and drove real Chrome on the box: login → dashboard → `ui-demo-81697` canvas (postgres + whoami Active) → whoami inspector → Variables → Metrics (live samples, 13 points, network spikes) → build logs → Runtime logs (WebSocket stream: `Starting up on port 80`). 0 page errors. Proof screenshots: `docs/screenshots/box-*.webp`. The tunnel was closed after the demo because the dev login password is the default `railway`; restart `cloudflared tunnel --url http://localhost:4000 --no-autoupdate` to repeat. A stray desktop click hit Chrome's address bar once (desktop coordinates are 1024×640 screenshots; use `browser_*` tools for page clicks).
- **2026-12-25 — UI redesign to match Railway (user feedback: old UI was not close to Railway):**
  - Tokens now follow Railway's published design system (`railway.com/design/color`): background `#13111c`, secondary `#181622`, cards `#1c1a28`, borders `#2a2735`/`#33323e`, text `#f7f7f8`/`#a1a0ab`, brand purple `#853bce` (`brand-500`) with `#a667e4`/`#bf93ec` accents, and Railway functional greens/yellows/blues/reds (`ok-*`, `warn-*`, `info-*`, `err-*`). Inter + JetBrains Mono are loaded from Google Fonts with system fallback.
  - **Login:** centered dark card, white rounded-square RailClone mark, "Login to RailClone", 13px controls, purple full-width button.
  - **Dashboard:** new 2026-style left sidebar (RailClone workspace + Projects / New project + Admin footer with sign out), `Projects` heading with purple `New Project` button and inline create form, project cards in `#181622` with status footer and hover lift (no borders on hover tint only, Railway style).
  - **Canvas:** 52px top bar (white logo mark + project name, flat environment dropdown, `+ Env`, `Quick actions ⌘K`, purple-tinted `+ New` button); violet-black `.canvas-surface` with faint dot grid; React Flow controls moved top-left; service cards rebuilt like Railway: 268px `#181622` cards, 28px icon tile, 14px semibold name, muted subline (domain / TCP port / internal host), footer line with status icon (green check = active, amber spinning loader = building/deploying, red X = failed, moon = stopped) and "N ago via Docker Image/GitHub"; selected card has a 1px purple ring; edges are dashed grey with arrowheads and turn purple when selected; handles appear on hover.
  - **Inspector:** right-side drawer (560px, `#100e18`) with 19px title, inline status badge, purple Redeploy, outlined Restart/Stop/Logs, large tab row with white 2px underline, card-based sections, Railway chart cards (highlighted value, legend dot, dashed gridlines, gradient area line chart), form fields with 12px labels and dark `#1c1a28` inputs, danger zone in muted red.
  - **Modals/palette/logs:** dark `#181622` rounded-xl dialogs, purple primary buttons, segmented tabs, JetBrains Mono log pane on `#0b0a11`. New service modal now closes on Escape.
  - **Bug fixes found while re-verifying:** `GET /api/services/:id` now returns `internalUrl` and `port` (Settings → Networking → Private was blank because only the canvas endpoint computed it); build logs no longer duplicate (LogsModal fetched REST history and then the WS replayed the same history — the modal now uses only the WS replay); default input focus ring removed globally so the palette/inputs use border focus only.
  - **Verified** in headless Chromium at 1440×900: login → dashboard → inline create project → empty canvas "Add a service" panel → open `ui-demo-81697` → canvas (2 Active nodes) → inspector Deployments/Variables/Metrics (live samples)/Settings (Private URL now visible) → build logs (9 unique lines, no duplicates) → palette → new service modal; **0 console/page errors**. Screenshots in `docs/screenshots/` (`login.png`, `dashboard.png`, `canvas.png`, `empty-canvas.png`, `inspector-*.png`, `build-logs.png`, `palette.png`, `new-service.png`); README updated. The `box-*.webp` screenshots show the earlier design and were not re-captured after the redesign.
- **2026-12-25 — External Postgres + .env loading + login + Cloudflare Tunnel:**
  - `apps/api/src/config.ts` now loads `.env` (cwd or repo root, via shared `parseEnvFile`) without overriding real env vars. Compose passes `DATABASE_URL` from `.env`; the bundled `postgres` service moved behind the `local-db` profile, and `install.sh` uses that profile only when `DATABASE_URL` is empty. `initDb()` retries for up to 30 s so an external DB can start slowly.
  - Login now needs `ADMIN_USERNAME` + `ADMIN_PASSWORD` from `.env`, compared in constant time. No password is stored in the DB. Each attempt is written to `login_events`; `/api/auth/login` and `/api/auth/me` return the last successful login, and the dashboard sidebar shows `Last login <time>`. Login page has username + password fields. `scripts/smoke.mjs` updated for the new body and checks wrong username and last-login recording.
  - AES-256-GCM (key derived from `APP_ENCRYPTION_KEY`) now covers environment variables and webhook secrets. `PATCH /api/services/:id` accepts `webhookSecret` (stored encrypted); webhook verification decrypts it, and old plaintext secrets still verify. Service responses no longer return the stored secret (only `hasWebhookSecret`).
  - Cloudflare Tunnel: `CLOUDFLARE_TUNNEL_TOKEN` in `.env` makes the API start/reuse a `railclone-cloudflared` container (`cloudflare/cloudflared:latest`, `tunnel --no-autoupdate run`, `TUNNEL_TOKEN` env) on the `railcore` network, with a 30 s watchdog; `/api/health` reports `cloudflareTunnel` (`disabled|running|stopped|missing|error`). Public hostnames are configured in the Cloudflare Zero Trust dashboard to `http://traefik:80` (compose) or `http://rail-traefik:80` (local dev). Token changes replace the container.
  - **Verified:** API typecheck + web/API builds; `docker compose config` valid; `.env` auto-loading (`ADMIN_USERNAME`, `ADMIN_PASSWORD`, `DATABASE_URL`, `CLOUDFLARE_TUNNEL_TOKEN`) in a temp cwd; login with correct username+password (200), wrong username/password (401), `/api/auth/me` last login; encrypted webhook secret stored as `v1:` ciphertext in Postgres and not returned by GET/PATCH, bad signature 401, valid signature accepted; tunnel API on :4100 with a dummy token pulled `cloudflare/cloudflared:latest`, created and started `railclone-cloudflared` on `railcore`, `/api/health` reported `cloudflareTunnel: running` (bad token looped restarts as expected, container removed after test); Playwright headless login via new username+password form reached Dashboard with sidebar `admin` / `Last login 0s ago` (only console message was the expected 401 from the pre-login `/api/auth/me` check). **Not tested:** real Cloudflare Tunnel with a valid token and real external Postgres host (config path and loader verified only).
- **2026-12-25 — UI aligned to real Railway screens + motion:** Reworked the web UI against current Railway screenshots (2025 canvas, 2026 dashboard):
  - Design tokens updated to Railway values (ink-2 `#a19db5`, ink-3 `#6e6a85`, hairline `#2b2740`, brand-bright `#a970ff`, brand-soft `#c4a1ff`, status ok/building/warn/fail), `Inter Tight` display font, dot grid `#38344f` at 20px, purple/pink nebula glow in the page top, glass floating panels.
  - **Dashboard:** new-style sidebar (workspace header, Projects, New project, recent project list, user + last login), `Projects` display heading, count/sort row with working grid/list view toggle, project cards with a mini dotted canvas preview showing real service icon tiles and `env · x/y services online` status line, staggered card entrance, hover lift, skeleton loading, empty state.
  - **Project page:** top bar with project name, environment selector, underline tabs Architecture / Observability / Logs / Settings (Observability opens Metrics, Settings opens Settings, Logs opens logs), Share (copies link), Create button, avatar. Floating left canvas toolbar (fit, zoom in/out), glass environment chip, glass Activity panel with live deployment rows, Railway-style node cards (36px icon tile, name, domain, status line, database nodes get a `disk` strip), selected card gets brand-bright 1.5pt stroke + soft halo, canvas scales to 0.975 and dims when the drawer opens.
  - **Inspector:** controlled tab prop, slide-in drawer (320ms cubic-bezier(.2,.8,.2,1)), icon tabs with animated brand-bright underline, fade on tab change, skeleton loading, larger display title, primary/ghost/small buttons restyled; Sparkline cards now use RailWay metric style (mono uppercase label, large tabular-nums value, dashed grid, live end point).
  - **Animations added (`index.css`):** node placement (scale 0.96 + 8px rise), active connector dash flow (1.2s), status breathing pulse (1.6s), success ring on active nodes, modal/palette pop-in, drawer slide-in, toast slide-up, card stagger (40ms), skeleton shimmer, nebula drift (24s), login error shake; all disabled under `prefers-reduced-motion`.
  - **Verified:** `npm run build -w apps/web` passes; Playwright headless walkthrough (1440×900) login → dashboard (grid + list views + new-project form) → canvas → inspector (deployments, metrics, settings) → create modal → command palette, **0 console/page errors**. Screenshots refreshed in `docs/screenshots/` (`login.png`, `dashboard.png`, `canvas.png`, `inspector-*.png`, `palette.png`, `new-service.png`).
- **2026-12-25 — Database health page:** Added `GET /api/health/databases` (auth protected, `apps/api/src/routes/health.ts`) and the `Database Health` page at `/health` in the sidebar. The endpoint checks the control-plane Postgres (latency, version, size, connections/max, uptime, object counts), Redis (ping latency, version, memory, clients, uptime), Docker, Cloudflare Tunnel, and every managed database service (`check_type = 'tcp'`, per project + environment): container state via Docker inspect, TCP probe to the published host port, deployment state, endpoint and last deploy time. The page polls every 5s with a Refresh button, summary tiles, control-plane cards, infra chips and a managed-database table with state chips and Open project. Verified: API typecheck passes, unauth 401, auth response shows real PG/Redis values and 5 healthy DB services; Playwright headless walkthrough of the page with 0 console errors; screenshot `docs/screenshots/health.png`.
- **2026-12-26 — Cloudflare Tunnel 502 fix:** The tunnel container now runs with Docker host networking so a Cloudflare Public Hostname set to `http://localhost:4000` (UI/API) or `http://localhost:8080` (Traefik) reaches the Docker host; before, the container was on the `railcore` bridge network, so `localhost` pointed at itself and Cloudflare returned 502. Existing tunnel containers with the old network mode are recreated automatically on the next API start or watchdog tick. README, `.env.example` and `tunnel.ts` updated; API typecheck passes. Not tested live (Docker daemon had no containers in this session).
- **2026-12-26 — Compose + tunnel fixes for the sandboxed Docker host:** `docker compose` Redis stayed unhealthy because this Docker host cannot run image shell entrypoints (`/bin/sh: can't open /usr/local/bin/docker-entrypoint.sh: Permission denied`). The compose `redis` service now sets `entrypoint: ["redis-server"]` directly. `railclone-cloudflared` now runs as `User: '0'` (the non-root distroless user could not read `/etc/resolv.conf` or the CA bundle here: DNS fell back to `[::1]:53` and TLS failed), and the watchdog treats a restart loop (`State.Restarting`) as stopped and recreates old-config containers. Verified: Redis healthy; `docker compose up -d --build` starts api/worker/traefik; tunnel logs `Registered tunnel connection` on all 4 connections with ingress `https://localhost:4000`. Public URL still returned 502 because the Cloudflare dashboard generated ingress is **https** to the HTTP-only API (`http://localhost:4000` is the correct service target); local `http://localhost:4000/api/health` is 200, `https://localhost:4000` fails. Also made the Dockerfile Nixpacks download multi-arch (x86_64/aarch64) and non-fatal. Uncommitted at time of writing.
- **2026-12-26 — Local Redis is optional:** `redis` in `docker-compose.yml` now sits behind compose profile `local-redis`; `api` and `worker` no longer `depends_on` it. When `REDIS_URL` is set in `.env` (external Redis/Valkey), plain `docker compose up -d` starts only traefik + api + worker. `install.sh` adds `--profile local-redis` only when `REDIS_URL` is empty, and prints which Redis is used. README, `.env.example`, and `docker-compose.yml` comments updated. Verified: `docker compose config --services` with `.env` lists no redis, with empty `REDIS_URL` and `--profile local-redis` lists redis; local `dockyard-redis-1` container removed and `/api/health` still reports redis ok (external Aiven).
- **2026-12-26 — Phone layout:** Added responsive/mobile UI at 390px width. Sidebar becomes a slide-in drawer (`MobileTopBar` + `Sidebar` mobile drawer in `Sidebar.tsx`, new `animate-slide-in-left` in `index.css`); `100dvh` root height. `Dashboard.tsx` and `Health.tsx` get the mobile top bar, tighter padding, wrapping meta rows, full-width create form, and always-visible delete buttons on touch. `Project.tsx` gains a compact header, bottom-docked collapsible Activity sheet on phones, hidden env chip/hints on small screens, padded empty state. `Inspector.tsx` gets phone paddings, scrollable 4-tab row that fits 390px, single-column Settings/Variables grids on phones, stacked Metrics charts under 420px. `NewServiceModal`, `LogsModal`, `CommandPalette`, and `Login` adapt padding, height (`92dvh`/`88dvh`), single-column forms, wrapping toolbars. Checked with Playwright at 390x844: login, dashboard, menu drawer, health, project canvas, create modal, inspector, settings — zero horizontal overflow and zero console errors (besides expected first-load 401). Screenshots: `docs/screenshots/phone-*.png`. Temp test project deleted. Web build + `docker compose up -d --build` passed; not committed yet.
- **2026-12-26 — Docker build fix:** `docker compose build` failed at `COPY . .` with `failed to prepare <snapshot> ... parent snapshot does not exist: not found`. The cause was a broken BuildKit build cache (1.79 GB, left over from an interrupted build), not the Dockerfile. Ran `docker builder prune -af` and rebuilt; both `api` and `worker` images built and exported as `railclone:latest`. After that, `docker compose up -d` failed with `RWLayer of container ... is unexpectedly nil` for the old `dockyard-traefik-1` and `railclone-cloudflared` containers (same daemon state damage). Removed both old containers; compose and the API tunnel watchdog recreated them. Final state: traefik/api/worker/cloudflared up, `/api/health` all ok. No code change needed.
- **2026-12-26 — Removed the prompt box from the home page:** deleted the whole "Build, deploy, or paste a repo link" block from `Dashboard.tsx` (textarea + form + arrow submit), plus its now-unused `prompt` state, `startFromPrompt`, `nameFromPrompt` helper and `ArrowRight` import; the Ideas/GitHub/Templates/Databases tabs now start the section (top padding bumped to `pt-8 sm:pt-12`) and the empty-state copy says "Create an empty project, or add a service from a template." Verified live on :4000: no prompt box, 0 textareas, tabs + Empty project intact, build shipped into the container.
- **2026-12-26 — Auto-name + .env in the create-service form; container had stale web bundle:** User reported the raw .env fix "still same" — the running `dockyard-api-1` container served an 12:48 frontend bundle; my 13:01 build had never gone into the image. Rebuilding the image with `npm run build -w apps/web && docker compose up -d --build api` ships the new bundle (`assets/index-Cs04FemJ.js` live).
  - **Auto-name:** `suggestName()` in `NewServiceModal.tsx` derives the service name from the repo URL or image reference (`expressjs/express.git` → `express`, `traefik/whoami:latest` → `whoami`), stripping `:tag`, `@digest` and `.git`; the name field follows until the user edits it (`nameTouched`). First pass returned `latest` for `whoami:latest` — fixed.
  - **`.env` in the create form:** new "Environment variables (.env, optional)" textarea in Deploy options; on submit it PUTs `/api/services/:id/variables` with the raw text before the deploy call.
  - **Bug introduced and fixed:** the new `useState`/`useEffect` were declared after the early `if (!open) return null`, giving React error #310 (hooks order) and a blank modal. Moved them above the early return.
  - Verified live on :4000 (the container): modal opens with 0 page errors; auto-name `express` for the repo and `whoami` for the image; .env typed into the form persisted (`API_KEY=secret123`, `FOO=bar`) on the created service, which deployed `active`; temp projects deleted.
- **2026-12-26 — Raw .env editor fix:** In `Inspector.tsx` the Variables → Raw .env textarea was `readOnly={!revealRaw}` and displayed a bullet-masked copy of the value, so pasting or typing did nothing until the "Show values" button was pressed. Removed the readOnly gate: the field now auto-reveals on focus (`onFocus={() => setRevealRaw(true)}`), so focusing it shows the real text and typing/pasting edits the real `raw` state. Verified in Playwright: typing lands (`FOO=bar`), real clipboard paste lands (`PASTED=yes`), and `PUT /api/services/:id/variables` with raw returns `{ok:true,count:2}` with both keys stored. Temp project deleted.
- **2026-12-26 — Render-style service deployment creation (user request):** Rebuilt the project service page's deploy flow from render.com/project behaviours (dashboard is login-walled; spec taken from render.com/docs/deploys and /docs/docker plus the Render login screen confirmed via REA).
  - **New API `POST /api/detect`** (`apps/api/src/routes/detect.ts`, registered in index.ts): Render-style Language / runtime auto-detection. Clones a Git repo shallow into a temp dir and reports runtime (`node|python|go|rust|ruby|dockerfile|static|unknown`), Dockerfile path, build command, start command, port, healthcheck, evidence lines and notes; image mode reads the exposed port from the image config. Handles the common `main` vs `master` mismatch: on a failed branch clone it retries the repo default branch, reports the real branch in `branch`, and notes the substitution.
  - **Rebuilt `NewServiceModal.tsx`** as Render's create-service form: Source picker (Public Git repository / Existing image), Name, Image URL or Repository URL + Branch + Dockerfile path, a **Language / runtime — auto-detected** panel with a Detect/Re-detect button showing the detected runtime, evidence list and notes, and a **Deploy options** panel (Build command, Start command, Port, Health check path, Auto-Deploy → On Commit). Detect fills Dockerfile/build/start/port/branch when empty.
  - Verified: typecheck (api+web) + web build clean; API image rebuilt in Docker. `/api/detect` exercised live: expressjs/express (branch `main` → auto-detected `master`, runtime Node, `node index.js`, port 3000, evidence list), railwayapp/nixpacks (Rust, `cargo build --release`), docker/getting-started (Dockerfile → runtime Docker, Dockerfile path), traefik/whoami image (port 80 from image config). Playwright 1440x900: modal opens, Detect fills `node index.js` + port 3000, detected Node shown, 0 overflow, 0 page errors. Temp project created and deleted.
- **2026-12-26 — REA rebuild of the home page + service deployment view:** User asked to rebuild the home/project page from railway.com, especially the service deployment page.
  - REA captured the public deployment surfaces (the authenticated canvas is behind Railway's login wall, verified by screenshot). `rea capture-browser-scenario` launched its own Chromium with a declarative scenario: `start_url https://railway.com/new`, `capture.at_end [screenshot, dom, accessibility, url]`, `actions` with `wait_for_timeout` (takes `duration_ms`) and `click` (takes `locator: {kind:"role", role, name}`). Schema gotchas found by error: top-level key is `capture` (not `artifacts`), no screenshot action, `after_each_step` lives under `capture`.
  - Railway `/new` (deploy entry) real structure: h1 "Build or deploy something new"; prompt textarea placeholder "Build, deploy, or paste a repo link"; button "Start building" (disabled until text); tablist "Start from" with Ideas / GitHub / Templates / Databases; button "Empty project"; Ideas tab rows: Landing page, Admin dashboard, REST API, AI chat app, Background worker, Webhook receiver.
  - Railway Templates tab: search field + list rows (icon, name, verified badge, deploy count, success rate, author). Databases tab: PostgreSQL Deploy, Redis Deploy, MongoDB Deploy, MySQL Deploy. `/deploy`: marketing catalogue, tabs Popular / Verified / Featured, "All templates (8639)", template cards.
  - **Rebuilt `apps/web/src/pages/Dashboard.tsx`** as the Railway deploy entry: prompt box with text arrow button (creates a project named from the prompt and opens it), Ideas/GitHub/Templates/Databases tabs, Empty project create form, plus the existing project list below with search/grid-list/delete intact.
  - **Rebuilt `DeploymentsTab` in `Inspector.tsx`** as Railway's deployment view: left rail listing every deployment (status dot, 8-char id, status + age, selected state with brand left border, live pulse on active), right detail pane with status badge, error, Image / Commit / Container / Started / Finished rows, Logs / Rollback / Delete actions and an "Open build + runtime logs" affordance.
  - **Verified:** typecheck + `npm run build -w apps/web` clean; Playwright 1440x900: home h1 "Build or deploy something new", prompt box + tabs present, 0 overflow, 0 errors; mobile 390px 0 overflow; project page with a real deployed whoami service: deployment rail + detail pane render, 0 errors. Temp test service created and deleted.
- **2026-12-26 — REA reverse-engineered railway.com; gaps rebuilt:** User clarified: rebuild RailClone from railway.com (not a rename). REA (reverse-engineer-anything) driven against the live site.
  - Setup: headless Chromium with `--remote-debugging-port=9333` on https://railway.com/; `rea list-browser-targets` → page target; `rea inspect-web-page` (DOM/a11y/console/storage) and `rea analyze-web-bundle --fetch-source-maps` (183 scripts analysed, 62 routes, 1091 GraphQL operations) into /tmp/railway-bundle.json; `rea capture-web-screenshot` → screenshot.
  - Railway route map recovered: /, /dashboard, /dashboard/projects, /dashboard/agents, /dashboard/drafts, /deploy, /new, /sandboxes, /customers, /enterprise, /guides, /workspace/plans, /workspace/usage, /workspace/upgrade, /account/agents, /agents, /mcp, /legal/*.
  - Railway GraphQL surface confirmed: projectCreate, environmentCreate, serviceInstanceDeploy/Redeploy/Restart/Stop, deploymentRollback, deploymentLogs, buildLogs, metrics, variables, variableUpsert, variableDelete, variableCollectionUpsert, serviceDomainCreate/Update/Delete, volumeInstanceBackup*, apiTokenCreate, templates, canvas view merge, auditLogs.
  - Design tokens measured from the live page (computed styles): body bg `rgb(19,17,28)` = #13111c (matches ours), panel bg `rgb(11,11,15)` = #0b0b0f, surface `rgb(24,22,34)` = #181622, border `rgb(51,50,62)` = #33323e, brand `rgb(133,59,206)` = #853bce, blue `rgb(48,110,232)`, green `rgb(66,148,110)`, text #f7f7f8 secondary #878593, Inter family, h1 48/56 weight 450 tracking -0.96px, radii 4px dominant + 6/8/12/16 + 9999 pills.
  - **Gaps built** (new `apps/api/src/routes/insights.ts`, registered in index.ts):
    - `GET /api/activity` — cross-project deployment feed; new page `/activity` (filter all/active/failed, click → project).
    - `GET /api/usage` — workspace counts + per-project rollup; feeding the Observability page.
    - `GET /api/observability` — per-service live status, CPU, memory, restarts across everything; new page `/observability` (summary tiles + sortable table).
    - `GET /api/templates/catalog` — templates with `inUse`; new page `/templates`.
  - Sidebar gained Activity / Observability / Templates; App.tsx routes added; all typecheck.
  - **Verified:** `npm run typecheck` (api+web) clean; `npm run build -w apps/web` clean; API image rebuilt in Docker (`docker compose up -d --build api`) because the live :4000 is the container, not the host node process; all four new endpoints return 200 with real shapes; Playwright at 1440x900 rendered /activity, /observability, /templates with 0 horizontal overflow and 0 page errors.
  - **Data note:** the Neon database now reports 0 projects / 0 deployments / 0 services (login_events still has 24 rows, latest login 11:52). Nothing in the rebuild deletes rows (only project DELETE path is an explicit user call). The test project and telereader service from earlier are gone from the database itself — flagged to the user, not repaired.
- **2026-12-26 — REA analysis engines installed (user: "add everything it needs"):** `rea doctor` was failing on registration drift and reported all analysis engines missing.
  - Re-ran `rea setup --yes --all-detected` so the three registrations point at the global install (`/opt/npm/bin/rea`) instead of the npx cache; drift cleared.
  - **Ghidra 12.2** -> `/data/home/tools/ghidra_12.2_PUBLIC` with **Temurin JDK 25.0.5.1+2** -> `/data/home/tools/jdk-25.0.5.1+2` (Ghidra 12.x requires JDK 25+; the host only had Java 21). Both set via `rea config --set GHIDRA_INSTALL_DIR=... JAVA_HOME=...` and exported in `~/.bashrc`.
  - **JADX MCP** `jadx-headless-mcp-0.8.0-all.jar` -> `/data/home/tools/jadx-mcp.jar` (SHA-256 verified), `REA_JADX_MCP_JAR` set.
  - **Kuna 1.1000** (REA's verified version) -> `/data/home/tools/kuna-v1.1000-linux-x86_64/kuna`, `REA_KUNA_COMMAND` set.
  - `rea doctor` now: `healthy: true`, `environment_healthy: true`, failing_checks: none; providers ghidra/jadx/kuna configured + available (Ghidra 12.2, native decompiler healthy, java 25 accepted).
  - **End-to-end proof:** compiled a small C test binary, then `rea decompile ./t --procedure main --provider ghidra` returned real pseudocode (`uVar1 = add(2,3); printf(...)`), and Kuna returned `printf("%d\n",add(2,3));`.
  - With two engines available REA returns `ambiguous` for a binary unless a provider is chosen; `.perch/mcp.json` now passes `REA_ANALYSIS_PROVIDER=ghidra` (plus JAVA_HOME/GHIDRA_INSTALL_DIR) to the `rea` MCP server, and a re-test without `--provider` auto-routed to Ghidra successfully.
  - Still not configured: IDA (licensed Hex-Rays, needs an MCP registration) and Hopper (its setup rejects Debian 13; Ubuntu/Fedora/Arch-only). Download archives removed; `/data/home/tools` is 1.3 GB.
- **2026-12-26 — REA installed (user request, `https://rea.tools/`):** Installed `rea-agents@7.2.0` (CLI + MCP server, github.com/morluto/rea).
  - `npx rea-agents@latest setup --yes --all-detected` → wrote MCP registrations for the detected Claude Code (`~/.claude.json`), Codex (`~/.codex/config.toml`) and OpenCode (`~/.config/opencode/opencode.json`) and installed the bundled skill to `~/.agents/skills/reverse-engineer-anything` (also linked into `~/.claude/skills`).
  - `rea` installed globally to `/opt/npm/bin/rea` (v7.2.0); `rea doctor` reports skill aligned (version 64, 288 tools) and all 3 registrations aligned.
  - Registered for Perch Desktop in `.perch/mcp.json` as server `rea` (`rea mcp`, stdio) alongside the existing playwright server. Verified over JSON-RPC: initialize → `serverInfo rea 7.2.0`, `tools/list` → 288 tools.
  - Analysis engines (Ghidra, etc.) are not installed; `rea doctor` flags these as `unknown` and the site's guide covers adding Ghidra for compiled-binary targets. The skill is now loadable by name `reverse-engineer-anything`.
- **2026-12-26 — UI/style/motion pass (user request):** The `reverse engineer anything` (REA) skill is not installed in this environment, so the Railway parity audit was done directly against the code and Railway's published behaviour/design system.
  - **Bug fixed:** `PATCH /api/services/:id` read `body.build_command` while the UI sends `buildCommand`, so the build command silently never saved. Now reads `body.buildCommand`.
  - **Toast system:** new `components/Toast.tsx` (`ToastProvider` in `main.tsx`, `useToast()`) — stacked, animated, dismissible, success/error/info variants with auto-dismiss; the canvas's single inline toast was replaced by it.
  - **Project settings panel:** new `components/ProjectSettings.tsx` — the top-bar `Settings` tab no longer dead-ends when no service is selected. Gives inline project rename, environment list with switch/delete/add, and a delete-project danger zone.
  - **Inline project rename** in the canvas header (click the project name, Enter/blur to save, Esc to cancel).
  - **Webhook secret editor:** service Settings now shows the HMAC-SHA256 webhook secret state with a write-only input and a remove toggle (repo-sourced services only). Closes the "webhook secret has no UI editor" gap from Future work.
  - **Dashboard search:** project filter box with a no-match empty state and clear button.
  - **Style/motion additions:** `btn-sheen` sweep on primary buttons, `nav-item` hover slide in the sidebar, `focus-ring` panel focus glow, `page-enter` page transition, node-card hover lift, stat-card hover lift, sparkline draw-in (`spark-line-in` / `spark-area-in` / `spark-dot`), and the toast slide-in — all inside the existing `prefers-reduced-motion` guard.
  - **Verified:** `npm run typecheck` (api + web) and `npm run build -w apps/web` pass. Headless Chromium at 1440×900 and 390×844: login → dashboard (search, empty state) → project canvas → inspector → project settings panel; 0 horizontal overflow, 0 page errors. Dev server left running at http://localhost:5173.
- **2026-12-25 — Future work:** image GC, per-replica scaling, cron services, PR environments, actual ACME test, webhook secret UI, multi-user auth, remote builder nodes, OCI registry push.
