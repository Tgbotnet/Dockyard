import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { config } from '../config.js';
import { query } from '../db.js';
import { recordAudit } from './audit.js';
import {
  docker,
  ensureNamedNetwork,
  ensureNetwork,
  envNetworkName,
  pruneDockerJunk,
  removeContainerById,
} from './docker.js';
import { getActiveDeployCount } from './deploy.js';

export type RepairKind =
  | 'containerd_ingest_race'
  | 'rwlayer_nil'
  | 'container_name_conflict'
  | 'network_stale_endpoint'
  | 'port_already_allocated'
  | 'no_space_left'
  | 'shm_exhausted'
  | 'oom_killed'
  | 'dns_or_proxy_mismatch'
  | 'transient_registry_or_network';

export type DoctorActionType =
  | 'scan'
  | 'prune_junk'
  | 'clean_temps'
  | 'clean_containers'
  | 'repair_networks'
  | 'unstick_deployments';

export interface RepairContext {
  deploymentId?: string;
  serviceId?: string;
  serviceName?: string;
  environmentId?: string;
  projectId?: string;
  log?: (line: string) => Promise<void> | void;
  signal?: AbortSignal;
}

export interface DoctorAction {
  kind: string;
  target?: string;
  detail: string;
  ok: boolean;
  reclaimedBytes?: number;
  at: string;
}

export interface DoctorWarning {
  kind: string;
  severity?: 'warn' | 'critical';
  target?: string;
  serviceId?: string;
  projectId?: string;
  message: string;
  suggestion?: string;
}

export interface DoctorCheck {
  id: string;
  label: string;
  status: 'ok' | 'warn' | 'error';
  value: string;
  detail: string;
  suggestion?: string;
}

export interface DiskCheck {
  path: string;
  totalBytes: number;
  freeBytes: number;
  freePct: number;
  low: boolean;
}

export interface DoctorSystemSnapshot {
  host: {
    totalMemBytes: number;
    availableMemBytes: number;
    freeMemPct: number;
    cpus: number;
    loadAvg1m: number;
    uptimeSec: number;
  };
  docker: {
    reachable: boolean;
    latencyMs: number | null;
    serverVersion: string | null;
    storageDriver: string | null;
    containersRunning: number;
    containersTotal: number;
    imagesTotal: number;
    memTotalBytes: number | null;
    error?: string;
  };
  config: {
    activeDeploys: number;
    defaultShmSizeMb: number;
    deployTimeoutMs: number;
    deployHealthTimeoutMs: number;
    autoPruneDocker: boolean;
    diskMinFreePct: number;
  };
}

export interface DoctorReport {
  ok: boolean;
  score: number;
  grade: 'healthy' | 'warning' | 'critical';
  trigger: 'startup' | 'scheduled' | 'manual' | 'deploy';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  actionsTaken: DoctorAction[];
  warnings: DoctorWarning[];
  checks: DoctorCheck[];
  disk: DiskCheck[];
  system: DoctorSystemSnapshot;
  containersRemoved: number;
  tempDirsRemoved: number;
  reclaimedBytes: number;
}

const ORPHAN_MAX_AGE_MS = 15 * 60 * 1000; // 15 min for unmanaged created/exited leftovers
const MANAGED_STOPPED_MAX_AGE_MS = 60 * 60 * 1000; // 1 h for stopped non-active railclone containers
const TEMP_DIR_MAX_AGE_MS = 30 * 60 * 1000; // 30 min for stale nixpacks / detect temp dirs
const STALE_BUILD_DIR_MAX_AGE_MS = 2 * 60 * 60 * 1000; // 2 h for orphaned UUID build dirs
const MIN_FREE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
const NOOP_PRUNE_COOLDOWN_MS = 30 * 60 * 1000; // avoid repeated 0-byte prune audit spam
const UUID_DIR_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_RECOMMENDED_SHM_BYTES = 128 * 1024 * 1024; // 128 MiB

let timer: NodeJS.Timeout | null = null;
let initTimer: NodeJS.Timeout | null = null;
let runInFlight: Promise<DoctorReport> | null = null;
let lastReport: DoctorReport | null = null;
let lastNoopPruneAtMs = 0;
let repairChain: Promise<unknown> = Promise.resolve();

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function nowIso() {
  return new Date().toISOString();
}

function formatMb(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Serialize heavy Docker repair operations so concurrent deploys do not collide. */
async function withRepairLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = repairChain;
  let release!: () => void;
  const next = new Promise<void>((r) => {
    release = r;
  });
  repairChain = prev.then(() => next);
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export interface ClassifiedError {
  kind: RepairKind;
  summary: string;
  match?: string;
  retryable?: boolean;
}

/** Classify a Docker/build/pull error message into a known safe-to-repair or diagnostic category. */
export function classifyDockerError(err: unknown): ClassifiedError | null {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (!msg) return null;

  if (
    /commit failed:\s*rename\s+.*ingest.*no such file or directory/i.test(msg) ||
    /failed commit on ref/i.test(msg) ||
    /failed to export layer.*no such file or directory/i.test(msg) ||
    /content digest sha256:[0-9a-f]+:\s*not found/i.test(msg)
  ) {
    return {
      kind: 'containerd_ingest_race',
      summary: 'containerd ingest/content store commit error (likely concurrent pull/build race)',
      retryable: true,
    };
  }

  if (/RWLayer of container .* is unexpectedly nil/i.test(msg)) {
    return {
      kind: 'rwlayer_nil',
      summary: 'corrupted container RWLayer (container needs recreation)',
      retryable: true,
    };
  }

  const nameConflict = msg.match(/Conflict\.\s*The container name\s+"\/?([^"]+)"\s+is already in use/i);
  if (nameConflict) {
    return {
      kind: 'container_name_conflict',
      summary: `container name "${nameConflict[1]}" is already in use`,
      match: nameConflict[1],
      retryable: true,
    };
  }

  const portMatch =
    msg.match(/Bind for [^\s:]+:(\d+) failed:\s*port is already allocated/i) ||
    msg.match(/address already in use.*:(\d+)/i);
  if (portMatch) {
    return {
      kind: 'port_already_allocated',
      summary: `host port ${portMatch[1]} is already allocated`,
      match: portMatch[1],
      retryable: true,
    };
  }

  if (
    /endpoint with name .* already exists in network/i.test(msg) ||
    /has active endpoints/i.test(msg) ||
    /network [a-z0-9_.-]+ not found/i.test(msg)
  ) {
    return {
      kind: 'network_stale_endpoint',
      summary: 'stale or missing Docker network endpoint',
      retryable: true,
    };
  }

  if (
    /could not resize shared memory segment/i.test(msg) ||
    /no space left on device.*\/dev\/shm/i.test(msg) ||
    /shared memory.*exhausted|SIGBUS|Bus error/i.test(msg)
  ) {
    return {
      kind: 'shm_exhausted',
      summary: 'container shared memory (/dev/shm) exhausted',
      retryable: false,
    };
  }

  if (
    /killed by OOM|OOMKilled|JavaScript heap out of memory|Cannot allocate memory/i.test(msg) ||
    /exited with code 137\b/i.test(msg)
  ) {
    return {
      kind: 'oom_killed',
      summary: 'process or container killed by Out-Of-Memory (OOM)',
      retryable: false,
    };
  }

  if (/no space left on device|disk quota exceeded/i.test(msg)) {
    return {
      kind: 'no_space_left',
      summary: 'host disk is full',
      retryable: true,
    };
  }

  if (/EAI_AGAIN|temporary failure in name resolution|could not resolve host|host\.docker\.internal/i.test(msg)) {
    return {
      kind: 'dns_or_proxy_mismatch',
      summary: 'container DNS or proxy host resolution failure',
      retryable: true,
    };
  }

  if (
    /TLS handshake timeout|i\/o timeout|unexpected EOF|ECONNRESET|ETIMEDOUT|EPIPE|socket hang up|stream stalled|toomanyrequests|429 Too Many Requests|failed to copy:\s*httpReadSeeker|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout/i.test(
      msg
    )
  ) {
    return {
      kind: 'transient_registry_or_network',
      summary: 'transient registry or network error',
      retryable: true,
    };
  }

  return null;
}

/** Read accurate available RAM on Linux via /proc/meminfo so page cache isn't counted as used. */
async function readHostMemory(): Promise<{ totalBytes: number; availableBytes: number; freePct: number }> {
  const totalBytes = os.totalmem();
  let availableBytes = os.freemem();
  try {
    const raw = await fs.readFile('/proc/meminfo', 'utf8');
    const match = raw.match(/^MemAvailable:\s+(\d+)\s+kB$/m);
    if (match) availableBytes = Number(match[1]) * 1024;
  } catch {
    /* non-Linux fallback uses os.freemem() */
  }
  const freePct = totalBytes > 0 ? Number(((availableBytes / totalBytes) * 100).toFixed(1)) : 0;
  return { totalBytes, availableBytes, freePct };
}

/** Gather host + Docker daemon snapshot. */
export async function collectSystemSnapshot(): Promise<DoctorSystemSnapshot> {
  const mem = await readHostMemory();
  const loadAvg1m = Number((os.loadavg()[0] || 0).toFixed(2));
  const host = {
    totalMemBytes: mem.totalBytes,
    availableMemBytes: mem.availableBytes,
    freeMemPct: mem.freePct,
    cpus: os.cpus().length || 1,
    loadAvg1m,
    uptimeSec: Math.floor(os.uptime()),
  };

  let dockerSnap: DoctorSystemSnapshot['docker'];
  const pingStart = Date.now();
  try {
    const info: any = await docker.info();
    dockerSnap = {
      reachable: true,
      latencyMs: Date.now() - pingStart,
      serverVersion: info?.ServerVersion || null,
      storageDriver: info?.Driver || null,
      containersRunning: Number(info?.ContainersRunning || 0),
      containersTotal: Number(info?.Containers || 0),
      imagesTotal: Number(info?.Images || 0),
      memTotalBytes: Number(info?.MemTotal || 0) || null,
    };
  } catch (err: any) {
    dockerSnap = {
      reachable: false,
      latencyMs: null,
      serverVersion: null,
      storageDriver: null,
      containersRunning: 0,
      containersTotal: 0,
      imagesTotal: 0,
      memTotalBytes: null,
      error: err?.message || String(err),
    };
  }

  return {
    host,
    docker: dockerSnap,
    config: {
      activeDeploys: getActiveDeployCount(),
      defaultShmSizeMb: config.defaultShmSizeMb,
      deployTimeoutMs: config.deployTimeoutMs,
      deployHealthTimeoutMs: config.deployHealthTimeoutMs,
      autoPruneDocker: config.autoPruneDocker,
      diskMinFreePct: config.dockerDoctorDiskMinFreePct,
    },
  };
}

/** Check filesystem free space for key host paths visible to this process. */
export async function checkDiskSpace(): Promise<DiskCheck[]> {
  const candidates = Array.from(new Set(['/', '/tmp', config.buildDir]));
  const results: DiskCheck[] = [];
  for (const dir of candidates) {
    try {
      const stat = await fs.statfs(dir);
      const blockSize = Number(stat.bsize || 0);
      const totalBytes = Number(stat.blocks || 0) * blockSize;
      const freeBytes = Number(stat.bavail || 0) * blockSize;
      if (totalBytes <= 0) continue;
      const freePct = (freeBytes / totalBytes) * 100;
      const low = freePct < config.dockerDoctorDiskMinFreePct || freeBytes < MIN_FREE_BYTES;
      results.push({ path: dir, totalBytes, freeBytes, freePct: Number(freePct.toFixed(1)), low });
    } catch {
      /* path may not exist or statfs unsupported */
    }
  }
  return results;
}

/**
 * Remove stale nixpacks.*, dockyard-detect-*, and orphaned UUID build dirs in
 * /tmp and config.buildDir. Never touches active recent builds.
 */
async function cleanStaleTempBuildDirs(): Promise<number> {
  const roots = Array.from(new Set(['/tmp', config.buildDir]));
  const now = Date.now();
  const tempCutoff = now - TEMP_DIR_MAX_AGE_MS;
  const buildCutoff = now - STALE_BUILD_DIR_MAX_AGE_MS;
  const deployActive = getActiveDeployCount() > 0;
  let removed = 0;

  for (const root of roots) {
    let entries: string[];
    try {
      entries = await fs.readdir(root);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const isTempPrefix = entry.startsWith('nixpacks.') || entry.startsWith('dockyard-detect-');
      const isBuildUuid = root === config.buildDir && UUID_DIR_RE.test(entry);
      if (!isTempPrefix && !isBuildUuid) continue;
      if (isBuildUuid && deployActive) continue;

      const fullPath = path.join(root, entry);
      try {
        const st = await fs.stat(fullPath);
        if (!st.isDirectory()) continue;
        const cutoff = isBuildUuid ? buildCutoff : tempCutoff;
        if (st.mtimeMs > cutoff) continue;
        await fs.rm(fullPath, { recursive: true, force: true });
        removed++;
      } catch {
        /* ignore locked/in-use/permission errors */
      }
    }
  }
  return removed;
}

/**
 * Safely remove stale non-running containers:
 * - Unmanaged one-off build containers older than 15 min
 * - Managed stopped/dead/exited railclone containers NOT marked active in DB and older than 1 h
 * - Any stopped/dead container whose RWLayer is corrupted (nil)
 */
async function removeStaleContainers(): Promise<{
  actions: DoctorAction[];
  removedCount: number;
}> {
  const actions: DoctorAction[] = [];
  let removedCount = 0;

  let activeIds = new Set<string>();
  try {
    const rows = await query<{ container_id: string }>(
      `SELECT container_id FROM deployments WHERE status IN ('active','deploying') AND container_id IS NOT NULL`
    );
    activeIds = new Set(rows.map((r) => r.container_id));
  } catch {
    activeIds = new Set(['__db_unavailable__']);
  }

  const dbAvailable = !activeIds.has('__db_unavailable__');
  const containers = await docker.listContainers({ all: true }).catch(() => []);
  const now = Date.now();

  for (const c of containers) {
    const state = String(c.State || '').toLowerCase();
    if (state === 'running' || state === 'restarting' || state === 'paused') continue;

    const labels = c.Labels || {};
    const name = (c.Names?.[0] || c.Id.slice(0, 12)).replace(/^\//, '');
    const isCompose = Boolean(labels['com.docker.compose.project']);
    const isManaged = labels['railclone.managed'] === 'true';
    const isTunnel = labels['railclone.role'] === 'cloudflare-tunnel';
    const createdMs = Number(c.Created || 0) * 1000;
    const ageMs = createdMs > 0 ? now - createdMs : 0;

    if (isCompose || isTunnel) continue;
    if (activeIds.has(c.Id)) continue;

    let inspectErrMsg = '';
    try {
      await docker.getContainer(c.Id).inspect();
    } catch (err: any) {
      inspectErrMsg = String(err?.message || '');
    }
    const isCorruptRw = /RWLayer.*unexpectedly nil/i.test(inspectErrMsg);

    const isStaleOrphan =
      !isManaged && (state === 'exited' || state === 'created' || state === 'dead') && ageMs >= ORPHAN_MAX_AGE_MS;
    const isStaleManaged =
      isManaged &&
      dbAvailable &&
      (state === 'exited' || state === 'dead') &&
      ageMs >= MANAGED_STOPPED_MAX_AGE_MS;

    if (!isCorruptRw && !isStaleOrphan && !isStaleManaged) continue;

    const reason = isCorruptRw
      ? 'corrupted RWLayer (nil)'
      : isStaleOrphan
        ? `stale unmanaged ${state} container (${Math.round(ageMs / 60000)}m old)`
        : `stale stopped managed container (${Math.round(ageMs / 60000)}m old)`;

    try {
      await removeContainerById(c.Id);
      removedCount++;
      actions.push({
        kind: isCorruptRw ? 'rwlayer_cleanup' : 'stale_container_cleanup',
        target: name,
        detail: `Removed ${name}: ${reason}`,
        ok: true,
        at: nowIso(),
      });
    } catch (err: any) {
      actions.push({
        kind: isCorruptRw ? 'rwlayer_cleanup' : 'stale_container_cleanup',
        target: name,
        detail: `Failed to remove ${name} (${reason}): ${err?.message || err}`,
        ok: false,
        at: nowIso(),
      });
    }
  }

  return { actions, removedCount };
}

/** Disconnect dead (404) container endpoints across managed railway-* networks & ensure traefik network. */
async function repairManagedNetworks(): Promise<{
  actions: DoctorAction[];
  staleDisconnected: number;
  traefikOk: boolean;
  traefikEndpoints: number;
}> {
  const actions: DoctorAction[] = [];
  let staleDisconnected = 0;
  let traefikOk = false;
  let traefikEndpoints = 0;

  try {
    await ensureNamedNetwork(config.traefikNetwork);
    const tInfo = await docker.getNetwork(config.traefikNetwork).inspect();
    traefikEndpoints = Object.keys(tInfo?.Containers || {}).length;
    traefikOk = true;
  } catch (err: any) {
    actions.push({
      kind: 'traefik_network_repair',
      target: config.traefikNetwork,
      detail: `Could not verify ${config.traefikNetwork}: ${err?.message || err}`,
      ok: false,
      at: nowIso(),
    });
  }

  const nets = await docker.listNetworks().catch(() => []);
  for (const n of nets) {
    if (n.Labels?.['railclone.managed'] !== 'true' && n.Name !== config.traefikNetwork) continue;
    try {
      const net = docker.getNetwork(n.Id);
      const info = await net.inspect();
      const connected = info?.Containers || {};
      let cleanedHere = 0;
      for (const cid of Object.keys(connected)) {
        try {
          await docker.getContainer(cid).inspect();
        } catch (err: any) {
          if (err?.statusCode === 404) {
            await net.disconnect({ Container: cid, Force: true }).catch(() => {});
            cleanedHere++;
            staleDisconnected++;
          }
        }
      }
      if (cleanedHere > 0) {
        actions.push({
          kind: 'network_stale_endpoint_cleanup',
          target: n.Name,
          detail: `Disconnected ${cleanedHere} dead endpoint(s) from ${n.Name}`,
          ok: true,
          at: nowIso(),
        });
      }
    } catch {
      /* ignore transient network inspect error */
    }
  }

  return { actions, staleDisconnected, traefikOk, traefikEndpoints };
}

/** Detect DB deployments stuck in queued/building/deploying well past deploy timeout. */
async function detectStuckDeployments(): Promise<Array<{ id: string; serviceId: string; projectId: string; serviceName: string; ageMin: number; status: string }>> {
  const thresholdSec = Math.round((config.deployTimeoutMs + 5 * 60 * 1000) / 1000);
  try {
    const rows = await query<{
      id: string;
      service_id: string;
      project_id: string;
      service_name: string;
      status: string;
      age_sec: number;
    }>(
      `SELECT d.id::text AS id, d.service_id::text AS service_id, s.project_id::text AS project_id,
              s.name AS service_name, d.status,
              EXTRACT(EPOCH FROM (now() - COALESCE(d.started_at, d.created_at)))::int AS age_sec
         FROM deployments d
         JOIN services s ON s.id = d.service_id
        WHERE d.status IN ('queued','building','deploying')
          AND COALESCE(d.started_at, d.created_at) < now() - ($1 || ' seconds')::interval
        ORDER BY d.created_at ASC`,
      [thresholdSec]
    );
    return rows.map((r) => ({
      id: r.id,
      serviceId: r.service_id,
      projectId: r.project_id,
      serviceName: r.service_name,
      status: r.status,
      ageMin: Math.max(1, Math.round(Number(r.age_sec || 0) / 60)),
    }));
  } catch {
    return [];
  }
}

/** Mark stuck deployments as failed so services can be redeployed cleanly. */
async function unstickDeployments(): Promise<{ count: number; actions: DoctorAction[] }> {
  const stuck = await detectStuckDeployments();
  const actions: DoctorAction[] = [];
  let count = 0;
  for (const s of stuck) {
    try {
      await query(
        `UPDATE deployments SET status = 'failed', finished_at = now(),
                error = COALESCE(error, $2)
          WHERE id = $1 AND status IN ('queued','building','deploying')`,
        [s.id, `Marked failed by Docker Doctor (stuck in '${s.status}' for ${s.ageMin}m)`]
      );
      count++;
      actions.push({
        kind: 'unstick_deployment',
        target: s.serviceName,
        detail: `Released stuck '${s.status}' deployment ${s.id.slice(0, 8)} (${s.ageMin}m old)`,
        ok: true,
        at: nowIso(),
      });
    } catch (err: any) {
      actions.push({
        kind: 'unstick_deployment',
        target: s.serviceName,
        detail: `Failed to unstick ${s.id.slice(0, 8)}: ${err?.message || err}`,
        ok: false,
        at: nowIso(),
      });
    }
  }
  return { count, actions };
}

/** Scan managed containers for OOM kills, restart loops, and undersized /dev/shm. */
async function detectOomAndCrashLoops(): Promise<DoctorWarning[]> {
  const warnings: DoctorWarning[] = [];
  try {
    const containers = await docker.listContainers({
      all: true,
      filters: { label: ['railclone.managed=true'] },
    });
    for (const c of containers) {
      const labels = c.Labels || {};
      if (labels['railclone.role'] === 'cloudflare-tunnel') continue;
      const serviceName = labels['railclone.service_name'] || (c.Names?.[0] || '').replace(/^\//, '');
      const serviceId = labels['railclone.service_id'];
      const projectId = labels['railclone.project_id'];
      const info = await docker.getContainer(c.Id).inspect().catch(() => null);
      if (!info) continue;

      const isRunning = Boolean(info.State?.Running);
      const oomKilled = Boolean(info.State?.OOMKilled);
      const restarts = Number(info.RestartCount || 0);
      const shmSize = Number(info.HostConfig?.ShmSize || 0);
      const memLimit = Number(info.HostConfig?.Memory || 0);

      if (oomKilled) {
        warnings.push({
          kind: 'container_oom_killed',
          severity: 'critical',
          target: serviceName,
          serviceId,
          projectId,
          message: `${serviceName} was killed by OOM (exit code ${info.State?.ExitCode ?? 137})`,
          suggestion: memLimit
            ? `Raise memory limit above ${formatMb(memLimit)} in Service Settings or leave it unlimited.`
            : 'Check host memory availability or reduce container worker concurrency.',
        });
      }
      if (isRunning && restarts >= 3) {
        warnings.push({
          kind: 'container_crash_loop',
          severity: restarts >= 8 ? 'critical' : 'warn',
          target: serviceName,
          serviceId,
          projectId,
          message: `${serviceName} has restarted ${restarts} times`,
          suggestion: 'Open Runtime Logs in the Inspector to inspect recurring startup or exit errors.',
        });
      }
      if (isRunning && shmSize > 0 && shmSize < MIN_RECOMMENDED_SHM_BYTES) {
        warnings.push({
          kind: 'container_low_shm',
          severity: 'warn',
          target: serviceName,
          serviceId,
          projectId,
          message: `${serviceName} is running with only ${formatMb(shmSize)} /dev/shm`,
          suggestion: `Redeploy this service so it picks up the ${config.defaultShmSizeMb} MB /dev/shm default.`,
        });
      }
    }
  } catch {
    /* non-fatal */
  }
  return warnings;
}

/**
 * Read-only diagnostic check for running managed services whose DOMAIN_URL / HTTP_REFERER
 * host disagrees with their Dockyard domain or fails DNS lookup.
 */
async function detectDomainEnvWarnings(): Promise<DoctorWarning[]> {
  const warnings: DoctorWarning[] = [];
  try {
    const domainRows = await query<{ service_id: string; environment_id: string; host: string }>(
      `SELECT service_id, environment_id, host FROM domains WHERE is_generated = false`
    );
    const domainMap = new Map<string, string[]>();
    for (const r of domainRows) {
      const key = `${r.service_id}:${r.environment_id}`;
      const list = domainMap.get(key) || [];
      list.push(r.host.toLowerCase());
      domainMap.set(key, list);
    }

    const containers = await docker.listContainers({
      filters: { label: ['railclone.managed=true'] },
    });

    for (const c of containers) {
      const labels = c.Labels || {};
      if (labels['railclone.role'] === 'cloudflare-tunnel') continue;
      const serviceId = labels['railclone.service_id'];
      const envId = labels['railclone.environment_id'];
      const projectId = labels['railclone.project_id'];
      const serviceName = labels['railclone.service_name'] || (c.Names?.[0] || '').replace(/^\//, '');
      if (!serviceId || !envId) continue;

      const expectedHosts = domainMap.get(`${serviceId}:${envId}`) || [];
      if (expectedHosts.length === 0) continue;

      const info = await docker.getContainer(c.Id).inspect().catch(() => null);
      const envs = info?.Config?.Env || [];
      for (const entry of envs) {
        const idx = entry.indexOf('=');
        if (idx <= 0) continue;
        const k = entry.slice(0, idx);
        const v = entry.slice(idx + 1).trim();
        if (!['DOMAIN_URL', 'HTTP_REFERER', 'PUBLIC_URL', 'APP_URL'].includes(k) || !v) continue;
        if (!/^https?:\/\//i.test(v)) continue;
        let parsedHost = '';
        try {
          parsedHost = new URL(v).hostname.toLowerCase();
        } catch {
          continue;
        }
        if (!parsedHost || expectedHosts.includes(parsedHost)) continue;

        let resolves = true;
        try {
          await dns.lookup(parsedHost);
        } catch {
          resolves = false;
        }

        warnings.push({
          kind: resolves ? 'domain_env_mismatch' : 'domain_env_dns_missing',
          severity: resolves ? 'warn' : 'critical',
          target: serviceName,
          serviceId,
          projectId,
          message: resolves
            ? `${serviceName} has ${k}=${v} but its Dockyard domain is ${expectedHosts.join(', ')}`
            : `${serviceName} has ${k}=${v} which does not resolve in DNS (Dockyard domain: ${expectedHosts.join(', ')})`,
          suggestion: `Update ${k} in ${serviceName} Variables to https://${expectedHosts[0]}/ and redeploy`,
        });
      }
    }
  } catch {
    /* non-fatal diagnostic */
  }
  return warnings;
}

function scoreChecks(checks: DoctorCheck[], warnings: DoctorWarning[]): {
  score: number;
  grade: 'healthy' | 'warning' | 'critical';
} {
  let score = 100;
  for (const ch of checks) {
    if (ch.status === 'error') score -= 24;
    else if (ch.status === 'warn') score -= 10;
  }
  for (const w of warnings) {
    if (w.severity === 'critical') score -= 6;
    else score -= 2;
  }
  score = Math.max(0, Math.min(100, score));
  const hasError = checks.some((c) => c.status === 'error');
  const grade = score < 60 || hasError ? 'critical' : score < 88 ? 'warning' : 'healthy';
  return { score, grade };
}

async function buildLiveChecks(
  system: DoctorSystemSnapshot,
  disk: DiskCheck[],
  warnings: DoctorWarning[],
  stuckCount: number,
  traefikOk: boolean,
  traefikEndpoints: number
): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];

  // 1. Docker daemon
  checks.push(
    system.docker.reachable
      ? {
          id: 'docker_daemon',
          label: 'Docker daemon',
          status: (system.docker.latencyMs ?? 0) > 1500 ? 'warn' : 'ok',
          value: `${system.docker.latencyMs ?? 0}ms`,
          detail: `Engine ${system.docker.serverVersion || 'unknown'} · ${system.docker.storageDriver || 'driver n/a'} · ${system.docker.containersRunning}/${system.docker.containersTotal} running`,
          suggestion:
            (system.docker.latencyMs ?? 0) > 1500
              ? 'Docker daemon response is slow; inspect host I/O or container logs.'
              : undefined,
        }
      : {
          id: 'docker_daemon',
          label: 'Docker daemon',
          status: 'error',
          value: 'Unreachable',
          detail: system.docker.error || 'Cannot connect to Docker socket',
          suggestion: `Verify ${config.dockerSocket} is mounted and dockerd is running.`,
        }
  );

  // 2. Host memory (MemAvailable)
  const memStatus = system.host.freeMemPct < 7 ? 'error' : system.host.freeMemPct < 15 ? 'warn' : 'ok';
  checks.push({
    id: 'host_memory',
    label: 'Host memory',
    status: memStatus,
    value: `${system.host.freeMemPct}% free`,
    detail: `${formatMb(system.host.availableMemBytes)} available of ${formatMb(system.host.totalMemBytes)} · load ${system.host.loadAvg1m} (${system.host.cpus} CPU)`,
    suggestion:
      memStatus !== 'ok'
        ? 'Free memory is getting tight; stop unused services or inspect high-memory containers.'
        : undefined,
  });

  // 3. Disk space
  const worstDisk = disk.reduce<DiskCheck | null>(
    (worst, d) => (!worst || d.freePct < worst.freePct ? d : worst),
    null
  );
  const lowDisk = disk.some((d) => d.low);
  checks.push(
    worstDisk
      ? {
          id: 'disk_space',
          label: 'Disk space',
          status: worstDisk.freePct < 8 || worstDisk.freeBytes < 1024 * 1024 * 1024 ? 'error' : lowDisk ? 'warn' : 'ok',
          value: `${worstDisk.freePct}% free`,
          detail: `${worstDisk.path} has ${formatMb(worstDisk.freeBytes)} free of ${formatMb(worstDisk.totalBytes)}`,
          suggestion: lowDisk ? 'Run "Prune junk & cache" when no deployments are active.' : undefined,
        }
      : {
          id: 'disk_space',
          label: 'Disk space',
          status: 'warn',
          value: 'Unknown',
          detail: 'Could not read filesystem stats',
        }
  );

  // 4. Postgres ping latency
  const dbStart = Date.now();
  try {
    await query('SELECT 1');
    const dbMs = Date.now() - dbStart;
    checks.push({
      id: 'postgres_pool',
      label: 'PostgreSQL',
      status: dbMs > 800 ? 'warn' : 'ok',
      value: `${dbMs}ms`,
      detail: 'Control-plane database responsive',
    });
  } catch (err: any) {
    checks.push({
      id: 'postgres_pool',
      label: 'PostgreSQL',
      status: 'error',
      value: 'Error',
      detail: err?.message || 'Database ping failed',
      suggestion: 'Check DATABASE_URL connectivity and Postgres container health.',
    });
  }

  // 5. Traefik network
  checks.push({
    id: 'traefik_network',
    label: 'Ingress network',
    status: traefikOk ? 'ok' : 'error',
    value: traefikOk ? `${traefikEndpoints} linked` : 'Missing',
    detail: traefikOk ? `Network "${config.traefikNetwork}" healthy` : `Network "${config.traefikNetwork}" unavailable`,
    suggestion: traefikOk ? undefined : 'Run "Repair networks" to recreate and clean managed networks.',
  });

  // 6. Active deploy safety guard
  checks.push({
    id: 'active_deploys',
    label: 'Deploy guard',
    status: 'ok',
    value: system.config.activeDeploys > 0 ? `${system.config.activeDeploys} active` : 'Idle',
    detail:
      system.config.activeDeploys > 0
        ? 'Auto-prune paused while deploys are running to protect active image layers'
        : `Ready · /dev/shm ${config.defaultShmSizeMb} MB · timeout ${Math.round(config.deployTimeoutMs / 60000)}m`,
  });

  // 7. Stuck deployments
  checks.push({
    id: 'stuck_deployments',
    label: 'Deployment queue',
    status: stuckCount > 0 ? 'warn' : 'ok',
    value: stuckCount > 0 ? `${stuckCount} stuck` : 'Healthy',
    detail:
      stuckCount > 0
        ? `${stuckCount} deployment(s) exceeded timeout threshold`
        : 'No wedged queued/building/deploying records',
    suggestion: stuckCount > 0 ? 'Run "Unstick deploys" to release stale records.' : undefined,
  });

  // 8. OOM & crash-loops
  const oomCount = warnings.filter((w) => w.kind === 'container_oom_killed').length;
  const loopCount = warnings.filter((w) => w.kind === 'container_crash_loop').length;
  const shmCount = warnings.filter((w) => w.kind === 'container_low_shm').length;
  const runtimeIssues = oomCount + loopCount + shmCount;
  checks.push({
    id: 'oom_crashloops',
    label: 'Runtime stability',
    status: oomCount > 0 ? 'error' : runtimeIssues > 0 ? 'warn' : 'ok',
    value: runtimeIssues > 0 ? `${runtimeIssues} issue${runtimeIssues === 1 ? '' : 's'}` : 'Stable',
    detail:
      runtimeIssues > 0
        ? `${oomCount} OOM kill(s) · ${loopCount} crash loop(s) · ${shmCount} low /dev/shm`
        : 'No OOM kills, restart loops, or undersized /dev/shm detected',
    suggestion: runtimeIssues > 0 ? 'Review the Active Warnings section below.' : undefined,
  });

  // 9. Domain env consistency
  const domCount = warnings.filter((w) => w.kind.startsWith('domain_env_')).length;
  checks.push({
    id: 'domain_env_consistency',
    label: 'Domain & DNS env',
    status: domCount > 0 ? 'warn' : 'ok',
    value: domCount > 0 ? `${domCount} mismatch${domCount === 1 ? '' : 'es'}` : 'Aligned',
    detail:
      domCount > 0
        ? `${domCount} service env var(s) disagree with configured Dockyard domains`
        : 'All checked DOMAIN_URL / PUBLIC_URL env vars match active domains',
  });

  return checks;
}

/**
 * Execute a safe, targeted Docker-level repair for a classified deploy error.
 * Returns true if a repair ran and retrying the operation makes sense.
 */
async function executeRepairForError(
  classified: ClassifiedError,
  ctx: RepairContext
): Promise<boolean> {
  const emit = async (line: string) => {
    if (ctx.log) await ctx.log(`[doctor] ${line}`);
  };
  const target = ctx.serviceName || ctx.deploymentId || 'deploy';

  if (classified.retryable === false) {
    await emit(`Detected ${classified.summary} — skipping blind retry (manual config fix recommended).`);
    await recordAudit({
      actor: 'docker-doctor',
      action: 'doctor.repair',
      targetType: 'service',
      targetId: ctx.serviceId || undefined,
      targetName: target,
      projectId: ctx.projectId || null,
      environmentId: ctx.environmentId || null,
      detail: {
        trigger: 'deploy',
        errorKind: classified.kind,
        ok: false,
        detail: `Diagnosed ${classified.summary}; retry skipped to avoid crash loop`,
        reclaimedBytes: 0,
        deploymentId: ctx.deploymentId || null,
      },
    }).catch(() => {});
    return false;
  }

  return withRepairLock(async () => {
    let ok = false;
    let detail = '';
    let reclaimedBytes = 0;

    try {
      switch (classified.kind) {
        case 'containerd_ingest_race': {
          const solo = getActiveDeployCount() <= 1;
          if (solo) {
            await emit(`Detected ${classified.summary} — pruning build cache & dangling layers before retrying...`);
            const pruned = await pruneDockerJunk({ unusedAge: '24h', includeBuildCache: true });
            const temps = await cleanStaleTempBuildDirs();
            reclaimedBytes = pruned.imagesReclaimedBytes + pruned.buildCacheReclaimedBytes;
            await sleep(2000);
            detail = `Pruned build cache/dangling images (${formatMb(reclaimedBytes)}) and ${temps} stale temp dir(s); retrying serialized`;
          } else {
            await emit(`Detected ${classified.summary} — another deploy is active, waiting and retrying serialized (skipping cache prune)...`);
            await sleep(3000);
            detail = 'Serialized retry after ingest race without touching concurrent build cache';
          }
          ok = true;
          break;
        }

        case 'no_space_left': {
          await emit(`Detected ${classified.summary} — reclaiming unused images, build cache, and stale containers...`);
          const stale = await removeStaleContainers();
          const temps = await cleanStaleTempBuildDirs();
          const pruned = await pruneDockerJunk({ unusedAge: '0', includeBuildCache: true });
          reclaimedBytes = pruned.imagesReclaimedBytes + pruned.buildCacheReclaimedBytes;
          detail = `Removed ${stale.removedCount} stale container(s), ${temps} temp dir(s), reclaimed ${formatMb(reclaimedBytes)}`;
          ok = true;
          break;
        }

        case 'rwlayer_nil': {
          await emit(`Detected ${classified.summary} — removing corrupted container(s) so Docker can recreate cleanly...`);
          if (ctx.serviceId && ctx.environmentId) {
            const existing = await docker.listContainers({
              all: true,
              filters: {
                label: [
                  `railclone.service_id=${ctx.serviceId}`,
                  `railclone.environment_id=${ctx.environmentId}`,
                ],
              },
            });
            let removed = 0;
            for (const c of existing) {
              if (String(c.State || '').toLowerCase() === 'running') continue;
              await removeContainerById(c.Id);
              removed++;
            }
            detail = `Removed ${removed} non-running container(s) for ${target}`;
          } else {
            const stale = await removeStaleContainers();
            detail = `Cleaned ${stale.removedCount} stale/corrupted container(s)`;
          }
          ok = true;
          break;
        }

        case 'container_name_conflict': {
          const conflictName = classified.match;
          if (!conflictName) return false;
          await emit(`Detected ${classified.summary} — inspecting conflicting container...`);
          const list = await docker.listContainers({
            all: true,
            filters: { name: [`^/${conflictName}$`] },
          });
          const hit = list.find((c) => (c.Names || []).some((n) => n.replace(/^\//, '') === conflictName));
          if (!hit) {
            detail = `Conflicting container ${conflictName} is already gone`;
            ok = true;
            break;
          }
          const isManaged = hit.Labels?.['railclone.managed'] === 'true';
          const isRunning = String(hit.State || '').toLowerCase() === 'running';
          if (isRunning && !isManaged) {
            detail = `Refused to remove running unmanaged container ${conflictName}`;
            await emit(detail);
            return false;
          }
          await removeContainerById(hit.Id);
          detail = `Removed conflicting container ${conflictName}`;
          ok = true;
          break;
        }

        case 'port_already_allocated': {
          const port = classified.match;
          await emit(`Detected ${classified.summary} — checking for stale containers holding port ${port}...`);
          const stale = await removeStaleContainers();
          detail =
            stale.removedCount > 0
              ? `Cleaned ${stale.removedCount} stale container(s) before retrying port ${port}`
              : `No stale container could be safely removed for port ${port}`;
          ok = stale.removedCount > 0;
          break;
        }

        case 'network_stale_endpoint':
        case 'dns_or_proxy_mismatch': {
          await emit(`Detected ${classified.summary} — verifying environment & ingress networks...`);
          if (ctx.environmentId) {
            const netName = envNetworkName(ctx.environmentId);
            await ensureNetwork(ctx.environmentId, ctx.projectId).catch(() => {});
            const repaired = await repairManagedNetworks();
            detail = `Verified ${netName} & ${config.traefikNetwork} (cleaned ${repaired.staleDisconnected} dead endpoint(s))`;
            ok = true;
          } else {
            const repaired = await repairManagedNetworks();
            detail = `Verified managed networks (cleaned ${repaired.staleDisconnected} dead endpoint(s))`;
            ok = repaired.traefikOk;
          }
          break;
        }

        case 'transient_registry_or_network': {
          const waitMs = 3000 + Math.floor(Math.random() * 2500);
          await emit(`Detected ${classified.summary} — waiting ${(waitMs / 1000).toFixed(1)}s and retrying once...`);
          await sleep(waitMs);
          detail = `Backed off ${waitMs}ms after transient registry/network error`;
          ok = true;
          break;
        }
      }

      if (ok) {
        await emit(`Repair complete: ${detail}`);
      }
    } catch (repairErr: any) {
      ok = false;
      detail = `Repair attempt failed: ${repairErr?.message || repairErr}`;
      await emit(detail);
    }

    await recordAudit({
      actor: 'docker-doctor',
      action: 'doctor.repair',
      targetType: 'service',
      targetId: ctx.serviceId || undefined,
      targetName: target,
      projectId: ctx.projectId || null,
      environmentId: ctx.environmentId || null,
      detail: {
        trigger: 'deploy',
        errorKind: classified.kind,
        ok,
        detail,
        reclaimedBytes,
        deploymentId: ctx.deploymentId || null,
      },
    }).catch(() => {});

    return ok;
  });
}

/**
 * Wrap a Docker build/pull/start operation with automatic single-retry repair
 * when the error matches a known retryable Docker/containerd/network failure.
 */
export async function withDockerRepair<T>(
  operationLabel: string,
  fn: () => Promise<T>,
  ctx: RepairContext = {}
): Promise<T> {
  if (!config.dockerDoctorEnabled) {
    return fn();
  }
  try {
    return await fn();
  } catch (err) {
    if (ctx.signal?.aborted) throw err;
    const classified = classifyDockerError(err);
    if (!classified) throw err;

    const repaired = await executeRepairForError(classified, ctx);
    if (!repaired || ctx.signal?.aborted) throw err;

    if (ctx.log) {
      await ctx.log(`[doctor] Retrying ${operationLabel} (attempt 2/2)...`);
    }
    if (classified.kind === 'containerd_ingest_race') {
      return withRepairLock(() => fn());
    }
    return fn();
  }
}

/** Run a targeted one-click repair action requested from the Doctor UI. */
export async function runDoctorAction(action: DoctorActionType): Promise<{
  ok: boolean;
  action: DoctorActionType;
  summary: string;
  reclaimedBytes?: number;
  count?: number;
  report?: DoctorReport;
}> {
  if (action === 'scan') {
    const report = await runDockerDoctor('manual');
    return {
      ok: report.ok,
      action,
      summary: `Scan finished (score ${report.score}/100) — ${report.warnings.length} warning(s), ${report.actionsTaken.length} repair action(s).`,
      reclaimedBytes: report.reclaimedBytes,
      report,
    };
  }

  return withRepairLock(async () => {
    let ok = true;
    let summary = '';
    let reclaimedBytes = 0;
    let count = 0;

    if (action === 'prune_junk') {
      if (getActiveDeployCount() > 0) {
        return {
          ok: false,
          action,
          summary: `Skipped prune: ${getActiveDeployCount()} deployment(s) currently active. Retry once deploys finish to protect active image layers.`,
        };
      }
      const pruned = await pruneDockerJunk({ unusedAge: '0', includeBuildCache: true });
      reclaimedBytes = pruned.imagesReclaimedBytes + pruned.buildCacheReclaimedBytes;
      count = pruned.imagesDeleted + pruned.networksDeleted;
      summary = `Reclaimed ${formatMb(reclaimedBytes)} (${pruned.imagesDeleted} image(s), ${pruned.networksDeleted} network(s)).`;
    } else if (action === 'clean_temps') {
      count = await cleanStaleTempBuildDirs();
      summary = `Removed ${count} stale build/detect temp director${count === 1 ? 'y' : 'ies'}.`;
    } else if (action === 'clean_containers') {
      const stale = await removeStaleContainers();
      count = stale.removedCount;
      ok = stale.actions.every((a) => a.ok);
      summary = `Removed ${count} stale orphan or corrupted container(s).`;
    } else if (action === 'repair_networks') {
      const netRes = await repairManagedNetworks();
      ok = netRes.traefikOk && netRes.actions.every((a) => a.ok);
      count = netRes.staleDisconnected;
      summary = netRes.traefikOk
        ? `Verified "${config.traefikNetwork}" (${netRes.traefikEndpoints} endpoint(s)) and cleared ${count} dead endpoint(s).`
        : `Ingress network check failed; cleared ${count} dead endpoint(s).`;
    } else if (action === 'unstick_deployments') {
      const unstuck = await unstickDeployments();
      count = unstuck.count;
      ok = unstuck.actions.every((a) => a.ok);
      summary =
        count > 0
          ? `Released ${count} stuck deployment record(s).`
          : 'No stuck deployments found.';
    }

    await recordAudit({
      actor: 'docker-doctor',
      action: 'doctor.repair',
      targetType: 'system',
      targetName: `doctor:${action}`,
      detail: { trigger: 'manual', action, ok, detail: summary, reclaimedBytes, count },
    }).catch(() => {});

    return { ok, action, summary, reclaimedBytes, count };
  });
}

/** Run a full Docker Doctor health & safe-cleanup pass. */
export async function runDockerDoctor(
  trigger: 'startup' | 'scheduled' | 'manual' = 'manual'
): Promise<DoctorReport> {
  if (runInFlight) return runInFlight;

  runInFlight = (async () => {
    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    const actionsTaken: DoctorAction[] = [];
    const warnings: DoctorWarning[] = [];
    let containersRemoved = 0;
    let tempDirsRemoved = 0;
    let reclaimedBytes = 0;

    // 1. Check disk usage and prune automatically if low (skip while deploys run).
    const disk = await checkDiskSpace();
    const lowDisks = disk.filter((d) => d.low);
    if (lowDisks.length > 0) {
      for (const d of lowDisks) {
        warnings.push({
          kind: 'disk_low',
          severity: d.freePct < 8 ? 'critical' : 'warn',
          target: d.path,
          message: `Disk ${d.path} is low on space: ${formatMb(d.freeBytes)} free (${d.freePct}%)`,
          suggestion: 'Review unused images, volumes, or run "Prune junk & cache".',
        });
      }
      const deployActive = trigger !== 'manual' && getActiveDeployCount() > 0;
      const cooldownActive =
        trigger !== 'manual' && Date.now() - lastNoopPruneAtMs < NOOP_PRUNE_COOLDOWN_MS;
      if (!cooldownActive && !deployActive) {
        try {
          const pruned = await withRepairLock(() =>
            pruneDockerJunk({ unusedAge: '12h', includeBuildCache: true })
          );
          const bytes = pruned.imagesReclaimedBytes + pruned.buildCacheReclaimedBytes;
          reclaimedBytes += bytes;
          const didClean = pruned.imagesDeleted > 0 || pruned.networksDeleted > 0 || bytes > 0;
          if (didClean) {
            lastNoopPruneAtMs = 0;
            actionsTaken.push({
              kind: 'disk_pressure_prune',
              target: lowDisks.map((d) => d.path).join(', '),
              detail: `Low disk detected — pruned ${pruned.imagesDeleted} image(s), ${pruned.networksDeleted} network(s), reclaimed ${formatMb(bytes)}`,
              ok: true,
              reclaimedBytes: bytes,
              at: nowIso(),
            });
          } else {
            lastNoopPruneAtMs = Date.now();
          }
        } catch (err: any) {
          actionsTaken.push({
            kind: 'disk_pressure_prune',
            detail: `Low disk prune failed: ${err?.message || err}`,
            ok: false,
            at: nowIso(),
          });
        }
      }
    }

    // 2. Remove stale unmanaged orphan containers, old stopped managed containers, or corrupted RWLayer containers.
    const stale = await removeStaleContainers();
    actionsTaken.push(...stale.actions);
    containersRemoved += stale.removedCount;

    // 3. Remove stale nixpacks.*, dockyard-detect-*, and old UUID build temp directories.
    const cleanedDirs = await cleanStaleTempBuildDirs();
    if (cleanedDirs > 0) {
      tempDirsRemoved += cleanedDirs;
      actionsTaken.push({
        kind: 'temp_dir_cleanup',
        target: config.buildDir,
        detail: `Removed ${cleanedDirs} stale build/detect temp director${cleanedDirs === 1 ? 'y' : 'ies'}`,
        ok: true,
        at: nowIso(),
      });
    }

    // 4. Repair dead endpoints on managed networks & ensure ingress network exists.
    const netRes = await repairManagedNetworks();
    actionsTaken.push(...netRes.actions);

    // 5. Inspect stuck deployments, OOM kills, restart loops, low /dev/shm, and domain mismatches.
    const [system, stuckDeploys, runtimeWarnings, domainWarnings] = await Promise.all([
      collectSystemSnapshot(),
      detectStuckDeployments(),
      detectOomAndCrashLoops(),
      detectDomainEnvWarnings(),
    ]);

    for (const s of stuckDeploys) {
      warnings.push({
        kind: 'stuck_deployment',
        severity: 'warn',
        target: s.serviceName,
        serviceId: s.serviceId,
        projectId: s.projectId,
        message: `${s.serviceName} has a deployment stuck in '${s.status}' for ${s.ageMin}m`,
        suggestion: 'Click "Unstick deploys" to release the stuck record and retry.',
      });
    }
    if (system.host.freeMemPct < 15) {
      warnings.push({
        kind: 'host_memory_low',
        severity: system.host.freeMemPct < 7 ? 'critical' : 'warn',
        target: 'host-ram',
        message: `Host available memory is low: ${formatMb(system.host.availableMemBytes)} free (${system.host.freeMemPct}%)`,
        suggestion: 'Check container memory usage in Live Services.',
      });
    }
    warnings.push(...runtimeWarnings, ...domainWarnings);

    const checks = await buildLiveChecks(
      system,
      disk,
      warnings,
      stuckDeploys.length,
      netRes.traefikOk,
      netRes.traefikEndpoints
    );
    const { score, grade } = scoreChecks(checks, warnings);

    const finishedAtMs = Date.now();
    const report: DoctorReport = {
      ok: actionsTaken.every((a) => a.ok) && grade !== 'critical',
      score,
      grade,
      trigger,
      startedAt,
      finishedAt: new Date(finishedAtMs).toISOString(),
      durationMs: finishedAtMs - startedAtMs,
      actionsTaken,
      warnings,
      checks,
      disk,
      system,
      containersRemoved,
      tempDirsRemoved,
      reclaimedBytes,
    };
    lastReport = report;

    if (actionsTaken.length > 0 || trigger === 'manual') {
      console.log(
        `[doctor] (${trigger}) score=${score} grade=${grade} removed=${containersRemoved} ` +
          `tempDirs=${tempDirsRemoved} reclaimed=${formatMb(reclaimedBytes)} actions=${actionsTaken.length} warnings=${warnings.length}`
      );
      if (actionsTaken.length > 0) {
        await recordAudit({
          actor: 'docker-doctor',
          action: 'doctor.repair',
          targetType: 'system',
          targetName: 'docker',
          detail: {
            trigger,
            score,
            grade,
            containersRemoved,
            tempDirsRemoved,
            reclaimedBytes,
            actions: actionsTaken.slice(0, 20),
            warningsCount: warnings.length,
          },
        }).catch(() => {});
      }
    }

    return report;
  })().finally(() => {
    runInFlight = null;
  });

  return runInFlight;
}

export async function getDoctorStatus() {
  const [recentRepairs, system, disk, stuckDeploys, runtimeWarnings, domainWarnings] = await Promise.all([
    query(
      `SELECT id::text AS id, target_name, detail, created_at
         FROM audit_events
        WHERE action = 'doctor.repair'
        ORDER BY created_at DESC
        LIMIT 25`
    ).catch(() => []),
    collectSystemSnapshot(),
    checkDiskSpace(),
    detectStuckDeployments(),
    detectOomAndCrashLoops(),
    detectDomainEnvWarnings(),
  ]);

  const warnings: DoctorWarning[] = [];
  for (const d of disk.filter((x) => x.low)) {
    warnings.push({
      kind: 'disk_low',
      severity: d.freePct < 8 ? 'critical' : 'warn',
      target: d.path,
      message: `Disk ${d.path} is low on space: ${formatMb(d.freeBytes)} free (${d.freePct}%)`,
      suggestion: 'Review unused images, volumes, or run "Prune junk & cache".',
    });
  }
  for (const s of stuckDeploys) {
    warnings.push({
      kind: 'stuck_deployment',
      severity: 'warn',
      target: s.serviceName,
      serviceId: s.serviceId,
      projectId: s.projectId,
      message: `${s.serviceName} has a deployment stuck in '${s.status}' for ${s.ageMin}m`,
      suggestion: 'Click "Unstick deploys" to release the stuck record and retry.',
    });
  }
  if (system.host.freeMemPct < 15) {
    warnings.push({
      kind: 'host_memory_low',
      severity: system.host.freeMemPct < 7 ? 'critical' : 'warn',
      target: 'host-ram',
      message: `Host available memory is low: ${formatMb(system.host.availableMemBytes)} free (${system.host.freeMemPct}%)`,
      suggestion: 'Check container memory usage in Live Services.',
    });
  }
  warnings.push(...runtimeWarnings, ...domainWarnings);

  let traefikOk = false;
  let traefikEndpoints = 0;
  try {
    const tInfo = await docker.getNetwork(config.traefikNetwork).inspect();
    traefikEndpoints = Object.keys(tInfo?.Containers || {}).length;
    traefikOk = true;
  } catch {
    traefikOk = false;
  }

  const checks = await buildLiveChecks(
    system,
    disk,
    warnings,
    stuckDeploys.length,
    traefikOk,
    traefikEndpoints
  );
  const { score, grade } = scoreChecks(checks, warnings);

  return {
    enabled: config.dockerDoctorEnabled,
    intervalMs: config.dockerDoctorIntervalMs,
    diskMinFreePct: config.dockerDoctorDiskMinFreePct,
    running: Boolean(runInFlight),
    score,
    grade,
    checks,
    system,
    lastReport,
    disk,
    warnings,
    recentRepairs,
  };
}

/** Start the background Docker Doctor mini-agent watchdog. */
export function startDockerDoctor(): void {
  if (!config.dockerDoctorEnabled) {
    console.log('[doctor] disabled (DOCKER_DOCTOR_ENABLED=false)');
    return;
  }
  if (timer || initTimer) return;
  console.log(
    `[doctor] enabled (interval=${Math.round(config.dockerDoctorIntervalMs / 1000)}s, minFreePct=${config.dockerDoctorDiskMinFreePct}%, shm=${config.defaultShmSizeMb}MB)`
  );
  initTimer = setTimeout(() => {
    void runDockerDoctor('startup').catch((err) =>
      console.warn('[doctor] startup pass failed:', err?.message || err)
    );
  }, 45_000);
  initTimer.unref?.();

  timer = setInterval(() => {
    void runDockerDoctor('scheduled').catch((err) =>
      console.warn('[doctor] scheduled pass failed:', err?.message || err)
    );
  }, config.dockerDoctorIntervalMs);
  timer.unref?.();
}
