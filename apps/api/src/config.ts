import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnvFile } from '@railclone/shared';

const here = path.dirname(fileURLToPath(import.meta.url));

// Load .env from the working directory or the repo root without overriding real env vars.
function loadDotEnv(): void {
  for (const file of [path.resolve(process.cwd(), '.env'), path.resolve(here, '../../../.env')]) {
    try {
      if (!fs.existsSync(file)) continue;
      const parsed = parseEnvFile(fs.readFileSync(file, 'utf8'));
      for (const [key, value] of Object.entries(parsed)) {
        if (process.env[key] === undefined) process.env[key] = String(value);
      }
      return;
    } catch {
      /* ignore unreadable .env */
    }
  }
}
loadDotEnv();

export const config = {
  port: Number(process.env.PORT || 4000),
  host: process.env.HOST || '0.0.0.0',
  databaseUrl:
    (process.env.DATABASE_URL || '').trim() ||
    'postgres://railclone:railclone@localhost:5432/railclone',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  encryptionKey: process.env.APP_ENCRYPTION_KEY || 'railclone-dev-encryption-key-change-me',
  adminUsername: process.env.ADMIN_USERNAME || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || 'railway',
  sessionSecret: process.env.SESSION_SECRET || 'railclone-dev-session-secret',
  cloudflareTunnelToken: (process.env.CLOUDFLARE_TUNNEL_TOKEN || '').trim(),
  cloudflareTunnelImage: process.env.CLOUDFLARE_TUNNEL_IMAGE || 'cloudflare/cloudflared:latest',
  cloudflareApiToken: (process.env.CLOUDFLARE_API_TOKEN || '').trim(),
  cloudflareAccountId: (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim(),
  cloudflareTunnelId: (process.env.CLOUDFLARE_TUNNEL_ID || '').trim(),
  cloudflareZoneId: (process.env.CLOUDFLARE_ZONE_ID || '').trim(),
  cloudflareTunnelOrigin: (
    process.env.CLOUDFLARE_TUNNEL_ORIGIN ||
    `http://localhost:${process.env.PUBLIC_PROXY_PORT || '8080'}`
  ).trim(),
  publicProxyPort: process.env.PUBLIC_PROXY_PORT || '8080',
  // A bare hostname is required: "<service>.<PUBLIC_BASE_DOMAIN>". Tolerate a
  // pasted URL ("https://example.com/") by stripping scheme, path and slashes.
  publicBaseDomain: (() => {
    const raw = (process.env.PUBLIC_BASE_DOMAIN || 'up.local').trim();
    return raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/\/.*$/, '').replace(/\/+$/, '') || 'up.local';
  })(),
  traefikNetwork: process.env.TRAEFIK_NETWORK || 'railcore',
  dockerSocket: process.env.DOCKER_SOCKET || '/var/run/docker.sock',
  buildDir: process.env.BUILD_DIR || '/tmp/railclone-builds',
  // In dev: apps/api/src -> apps/web/dist ; in prod: apps/api/dist -> apps/web/dist
  webDist: process.env.WEB_DIST || path.resolve(here, '../../web/dist'),
  serveWeb: process.env.SERVE_WEB !== 'false',
  acmeEmail: process.env.ACME_EMAIL || '',
  acmeEnabled: process.env.ACME_ENABLED === 'true',
  githubToken: process.env.GITHUB_TOKEN || '',
  publicHost: process.env.PUBLIC_HOST || 'localhost',
  // Optional server identity for isolating BullMQ deploy queues when multiple Dockyard
  // servers share the same Redis/Postgres (e.g. SERVER_ID=vps-new).
  serverId: (process.env.SERVER_ID || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, ''),
  deployQueueName:
    (process.env.DEPLOY_QUEUE_NAME || '').trim() ||
    ((process.env.SERVER_ID || '').trim()
      ? `deploy-${(process.env.SERVER_ID || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-')}`
      : 'deploy'),
  // When moving to a brand-new server with an existing DATABASE_URL, set true to
  // automatically queue deploys for every service not yet running on this server.
  autoBootstrapDeploy: process.env.AUTO_BOOTSTRAP_DEPLOY === 'true',
  // Optional selective HTTP/CONNECT proxy: ONLY destinations matching
  // SELECTIVE_PROXY_HOSTS (defaults to official Telegram DC MTProto CIDRs) are
  // forwarded through SELECTIVE_PROXY_UPSTREAM. All other traffic goes direct.
  selectiveProxyUpstream: (process.env.SELECTIVE_PROXY_UPSTREAM || '').trim(),
  selectiveProxyPort: Math.max(1, Math.min(65535, Number(process.env.SELECTIVE_PROXY_PORT || 3128) || 3128)),
  selectiveProxyListenHost: (process.env.SELECTIVE_PROXY_LISTEN_HOST || '0.0.0.0').trim(),
  selectiveProxyHosts: (process.env.SELECTIVE_PROXY_HOSTS || '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean),
  selectiveProxyDirectHosts: (process.env.SELECTIVE_PROXY_DIRECT_HOSTS || '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean),
  selectiveProxyInjectContainers: process.env.SELECTIVE_PROXY_INJECT_CONTAINERS !== 'false',
  // Automatic Docker cleanup (runs hourly in worker & after builds).
  autoPruneDocker: process.env.AUTO_PRUNE_DOCKER !== 'false',
  autoPruneImageAge: (process.env.AUTO_PRUNE_IMAGE_AGE || '24h').trim() || '24h',
  // Docker Doctor mini repair agent (auto-heals common Docker/containerd/disk errors).
  dockerDoctorEnabled: process.env.DOCKER_DOCTOR_ENABLED !== 'false',
  dockerDoctorIntervalMs: Math.max(
    30_000,
    Number(process.env.DOCKER_DOCTOR_INTERVAL_MS || 5 * 60 * 1000) || 5 * 60 * 1000
  ),
  dockerDoctorDiskMinFreePct: Math.max(
    1,
    Math.min(50, Number(process.env.DOCKER_DOCTOR_DISK_MIN_FREE_PCT || 15) || 15)
  ),
  // Large-image safety defaults:
  // - /dev/shm defaults to 256 MB (Docker's 64 MB default crashes Chromium/ML/Postgres/FFmpeg packs).
  // - Deploy timeout defaults to 30 min (5 min killed large image pulls/builds mid-flight).
  // - Healthcheck timeout defaults to 180 s for heavy image warm-up/migrations.
  defaultShmSizeMb: Math.max(
    64,
    Math.min(16384, Number(process.env.DEFAULT_SHM_SIZE_MB || 256) || 256)
  ),
  deployTimeoutMs: Math.max(
    60_000,
    Number(process.env.DEPLOY_TIMEOUT_MS || 30 * 60 * 1000) || 30 * 60 * 1000
  ),
  deployHealthTimeoutMs: Math.max(
    15_000,
    Number(process.env.DEPLOY_HEALTH_TIMEOUT_MS || 180_000) || 180_000
  ),
};
