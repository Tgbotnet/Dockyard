import dns from 'node:dns/promises';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { query } from '../db.js';
import { recordAudit } from './audit.js';
import {
  docker,
  ensureNetwork,
  envNetworkName,
  pruneDockerJunk,
  removeContainerById,
} from './docker.js';

export type RepairKind =
  | 'containerd_ingest_race'
  | 'rwlayer_nil'
  | 'container_name_conflict'
  | 'network_stale_endpoint'
  | 'no_space_left'
  | 'transient_registry_or_network';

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
  target?: string;
  message: string;
  suggestion?: string;
}

export interface DiskCheck {
  path: string;
  totalBytes: number;
  freeBytes: number;
  freePct: number;
  low: boolean;
}

export interface DoctorReport {
  ok: boolean;
  trigger: 'startup' | 'scheduled' | 'manual' | 'deploy';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  actionsTaken: DoctorAction[];
  warnings: DoctorWarning[];
  disk: DiskCheck[];
  containersRemoved: number;
  tempDirsRemoved: number;
  reclaimedBytes: number;
}

const ORPHAN_MAX_AGE_MS = 15 * 60 * 1000; // 15 min for unmanaged created/exited leftovers
const MANAGED_STOPPED_MAX_AGE_MS = 60 * 60 * 1000; // 1 h for stopped non-active railclone containers
const TEMP_DIR_MAX_AGE_MS = 30 * 60 * 1000; // 30 min for stale nixpacks temp dirs
const MIN_FREE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
const NOOP_PRUNE_COOLDOWN_MS = 30 * 60 * 1000; // avoid repeated 0-byte prune audit spam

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
}

/** Classify a Docker/build/pull error message into a known safe-to-repair category. */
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
    };
  }

  if (/RWLayer of container .* is unexpectedly nil/i.test(msg)) {
    return {
      kind: 'rwlayer_nil',
      summary: 'corrupted container RWLayer (container needs recreation)',
    };
  }

  const nameConflict = msg.match(/Conflict\.\s*The container name\s+"\/?([^"]+)"\s+is already in use/i);
  if (nameConflict) {
    return {
      kind: 'container_name_conflict',
      summary: `container name "${nameConflict[1]}" is already in use`,
      match: nameConflict[1],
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
    };
  }

  if (/no space left on device|disk quota exceeded/i.test(msg)) {
    return {
      kind: 'no_space_left',
      summary: 'host disk is full',
    };
  }

  if (
    /TLS handshake timeout|i\/o timeout|unexpected EOF|ECONNRESET|ETIMEDOUT|toomanyrequests|failed to copy:\s*httpReadSeeker|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout/i.test(
      msg
    )
  ) {
    return {
      kind: 'transient_registry_or_network',
      summary: 'transient registry or network error',
    };
  }

  return null;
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
 * Remove stale nixpacks.* build temp directories in /tmp and config.buildDir
 * that are older than TEMP_DIR_MAX_AGE_MS. Never touches active recent builds.
 */
async function cleanStaleTempBuildDirs(): Promise<number> {
  const roots = Array.from(new Set(['/tmp', config.buildDir]));
  const cutoff = Date.now() - TEMP_DIR_MAX_AGE_MS;
  let removed = 0;

  for (const root of roots) {
    let entries: string[];
    try {
      entries = await fs.readdir(root);
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.startsWith('nixpacks.')) continue;
      const fullPath = path.join(root, entry);
      try {
        const st = await fs.stat(fullPath);
        if (!st.isDirectory()) continue;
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
 * - Unmanaged one-off build containers (e.g. strange_nobel, stoic_hoover) older than 15 min
 *   (NOT railclone.managed=true and NOT com.docker.compose.project)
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
    /* if DB is unreachable, skip removing managed containers */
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

    // Check for corrupted RWLayer on stopped container (safe to clean even if recent).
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
          target: serviceName,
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

  return withRepairLock(async () => {
    let ok = false;
    let detail = '';
    let reclaimedBytes = 0;

    try {
      switch (classified.kind) {
        case 'containerd_ingest_race': {
          await emit(`Detected ${classified.summary} — pruning build cache & dangling layers before retrying...`);
          const pruned = await pruneDockerJunk({ unusedAge: '24h', includeBuildCache: true });
          const temps = await cleanStaleTempBuildDirs();
          reclaimedBytes = pruned.imagesReclaimedBytes + pruned.buildCacheReclaimedBytes;
          await sleep(2000);
          detail = `Pruned build cache/dangling images (${formatMb(reclaimedBytes)}) and ${temps} stale temp dir(s); retrying serialized`;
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

        case 'network_stale_endpoint': {
          await emit(`Detected ${classified.summary} — verifying environment network...`);
          if (ctx.environmentId) {
            const netName = envNetworkName(ctx.environmentId);
            try {
              const net = docker.getNetwork(netName);
              const info = await net.inspect();
              const connected = info?.Containers || {};
              for (const cid of Object.keys(connected)) {
                try {
                  await docker.getContainer(cid).inspect();
                } catch (inspectErr: any) {
                  if (inspectErr?.statusCode === 404) {
                    await net.disconnect({ Container: cid, Force: true }).catch(() => {});
                  }
                }
              }
            } catch {
              await ensureNetwork(ctx.environmentId, ctx.projectId).catch(() => {});
            }
            detail = `Verified and cleaned network ${netName}`;
            ok = true;
          } else {
            return false;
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
 * when the error matches a known Docker/containerd/network failure.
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
    // For containerd ingest races, run the retry inside the repair lock so no
    // concurrent pull/build can collide with it while committing layers.
    if (classified.kind === 'containerd_ingest_race') {
      return withRepairLock(() => fn());
    }
    return fn();
  }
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

    // 1. Check disk usage and prune automatically if low (with cooldown after 0-byte prunes).
    const disk = await checkDiskSpace();
    const lowDisks = disk.filter((d) => d.low);
    if (lowDisks.length > 0) {
      for (const d of lowDisks) {
        warnings.push({
          kind: 'disk_low',
          target: d.path,
          message: `Disk ${d.path} is low on space: ${formatMb(d.freeBytes)} free (${d.freePct}%)`,
          suggestion: 'Review unused images, volumes, or host storage',
        });
      }
      const cooldownActive =
        trigger !== 'manual' && Date.now() - lastNoopPruneAtMs < NOOP_PRUNE_COOLDOWN_MS;
      if (!cooldownActive) {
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

    // 3. Remove stale nixpacks.* build temp directories (> 30 min old).
    const cleanedDirs = await cleanStaleTempBuildDirs();
    if (cleanedDirs > 0) {
      tempDirsRemoved += cleanedDirs;
      actionsTaken.push({
        kind: 'temp_dir_cleanup',
        target: '/tmp',
        detail: `Removed ${cleanedDirs} stale nixpacks build temp director${cleanedDirs === 1 ? 'y' : 'ies'}`,
        ok: true,
        at: nowIso(),
      });
    }

    // 4. Read-only check for DOMAIN_URL / HTTP_REFERER mismatches or unresolvable DNS.
    const domainWarnings = await detectDomainEnvWarnings();
    warnings.push(...domainWarnings);

    const finishedAtMs = Date.now();
    const report: DoctorReport = {
      ok: actionsTaken.every((a) => a.ok),
      trigger,
      startedAt,
      finishedAt: new Date(finishedAtMs).toISOString(),
      durationMs: finishedAtMs - startedAtMs,
      actionsTaken,
      warnings,
      disk,
      containersRemoved,
      tempDirsRemoved,
      reclaimedBytes,
    };
    lastReport = report;

    if (actionsTaken.length > 0 || trigger === 'manual') {
      console.log(
        `[doctor] (${trigger}) removed=${containersRemoved} tempDirs=${tempDirsRemoved} ` +
          `reclaimed=${formatMb(reclaimedBytes)} actions=${actionsTaken.length} warnings=${warnings.length}`
      );
      if (actionsTaken.length > 0) {
        await recordAudit({
          actor: 'docker-doctor',
          action: 'doctor.repair',
          targetType: 'system',
          targetName: 'docker',
          detail: {
            trigger,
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
  const recentRepairs = await query(
    `SELECT id::text AS id, target_name, detail, created_at
       FROM audit_events
      WHERE action = 'doctor.repair'
      ORDER BY created_at DESC
      LIMIT 20`
  ).catch(() => []);

  const disk = lastReport?.disk || (await checkDiskSpace());
  const warnings = lastReport?.warnings || (await detectDomainEnvWarnings());

  return {
    enabled: config.dockerDoctorEnabled,
    intervalMs: config.dockerDoctorIntervalMs,
    diskMinFreePct: config.dockerDoctorDiskMinFreePct,
    running: Boolean(runInFlight),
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
    `[doctor] enabled (interval=${Math.round(config.dockerDoctorIntervalMs / 1000)}s, minFreePct=${config.dockerDoctorDiskMinFreePct}%)`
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
