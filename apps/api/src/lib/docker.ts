import Docker from 'dockerode';
import { config } from '../config.js';
import { internalHostname } from '@railclone/shared';
import { DEFAULT_NO_PROXY, loadSelectiveProxySettings } from './selective-proxy.js';

export const docker = new Docker({ socketPath: config.dockerSocket });

export interface VolumeMount {
  dockerName: string;
  mountPath: string;
}

export interface RunSpec {
  projectId: string;
  serviceId: string;
  environmentId: string;
  deploymentId: string;
  serviceName: string;
  image: string;
  env: Record<string, string>;
  port: number | null;
  publicNetworking: boolean;
  checkType: 'http' | 'tcp' | 'none';
  healthcheckPath: string;
  cpuLimit: number | null;
  memoryLimitMb: number | null;
  volumes: VolumeMount[];
  domains: string[];
  cmdOverride?: string | null;
  restartPolicy?: string | null;
}

export interface StartedContainer {
  containerId: string;
  containerName: string;
  hostPort: number | null;
  internalIp: string | null;
}

export function envNetworkName(environmentId: string): string {
  return `railway-${environmentId}`;
}

/**
 * Attach the container this process runs in (the API/worker) to a network so it
 * can reach the containers it deploys. The health probe below dials the
 * container's IP on its environment network — without this the process is only
 * on the compose network and every check times out.
 */
async function attachSelfToNetwork(networkName: string): Promise<void> {
  let self: string;
  try {
    self = (await import('node:os')).hostname();
  } catch {
    return;
  }
  if (!self || self.length < 12) return; // not running in a container
  try {
    await docker.getNetwork(networkName).connect({ Container: self });
  } catch (err: any) {
    // 403 = already connected; any other failure is non-fatal for the deploy.
    if (err?.statusCode !== 403) {
      console.warn(`[docker] could not attach self to ${networkName}: ${err?.message || err}`);
    }
  }
}

export function ensureNetwork(environmentId: string, projectId?: string) {
  const name = envNetworkName(environmentId);
  return ensureNamedNetwork(name, { 'railclone.project_id': projectId || '' });
}

export async function ensureNamedNetwork(name: string, labels: Record<string, string> = {}) {
  const existing = await docker.listNetworks({ filters: { name: [name] } });
  const found = existing.find((n) => n.Name === name);
  if (found) return docker.getNetwork(found.Id);
  try {
    return await docker.createNetwork({
      Name: name,
      Driver: 'bridge',
      CheckDuplicate: true,
      Labels: { 'railclone.managed': 'true', ...labels },
    });
  } catch (err: any) {
    // Race: another deploy created it at the same time.
    const again = await docker.listNetworks({ filters: { name: [name] } });
    const hit = again.find((n) => n.Name === name);
    if (hit) return docker.getNetwork(hit.Id);
    throw err;
  }
}

export async function ensureVolume(dockerName: string): Promise<void> {
  try {
    await docker.createVolume({ Name: dockerName, Labels: { 'railclone.managed': 'true' } });
  } catch (err: any) {
    if (err?.statusCode !== 409) throw err;
  }
}

export async function removeVolume(dockerName: string): Promise<void> {
  await docker.getVolume(dockerName).remove();
}

export async function removeNetworkSafely(networkName: string): Promise<void> {
  try {
    const net = docker.getNetwork(networkName);
    try {
      const info = await net.inspect();
      const containers = Object.keys(info.Containers || {});
      for (const cid of containers) {
        await net.disconnect({ Container: cid, Force: true }).catch(() => {});
      }
    } catch {
      /* ignore inspect error */
    }
    await net.remove();
  } catch {
    /* network may already be gone */
  }
}

export async function getSystemDiskUsage() {
  const [df, containers, images, volumes, networks] = await Promise.all([
    docker.df().catch(() => null),
    docker.listContainers({ all: true }).catch(() => []),
    docker.listImages().catch(() => []),
    docker.listVolumes().catch(() => ({ Volumes: [] })),
    docker.listNetworks().catch(() => []),
  ]);
  const managedContainers = containers.filter((c) => c.Labels?.['railclone.managed'] === 'true');
  const runningContainers = containers.filter((c) => c.State === 'running');
  const totalImageBytes = (df?.Images || []).reduce((acc: number, img: any) => acc + (img.Size || 0), 0);
  const reclaimableImageBytes = (df?.Images || [])
    .filter((img: any) => (img.Containers || 0) === 0)
    .reduce((acc: number, img: any) => acc + (img.Size || 0), 0);
  const totalContainerBytes = (df?.Containers || []).reduce(
    (acc: number, c: any) => acc + (c.SizeRw || 0),
    0
  );
  const totalVolumeBytes = (df?.Volumes || []).reduce(
    (acc: number, v: any) => acc + (v.UsageData?.Size > 0 ? v.UsageData.Size : 0),
    0
  );
  const buildCacheBytes = (df?.BuildCache || []).reduce(
    (acc: number, b: any) => acc + (b.Size || 0),
    0
  );
  return {
    containers: {
      total: containers.length,
      running: runningContainers.length,
      managed: managedContainers.length,
      bytes: totalContainerBytes,
    },
    images: {
      total: images.length,
      bytes: totalImageBytes,
      reclaimableBytes: reclaimableImageBytes,
    },
    volumes: {
      total: (volumes?.Volumes || []).length,
      bytes: totalVolumeBytes,
    },
    networks: {
      total: networks.length,
      managed: networks.filter((n) => n.Labels?.['railclone.managed'] === 'true').length,
    },
    buildCacheBytes,
  };
}

export function getTraefikRouterNames(serviceId: string, environmentId: string) {
  const key = `${serviceId}-${environmentId}`;
  return { router: `rc-${key}`, svc: `rc-svc-${key}` };
}

export function buildTraefikLabels(spec: RunSpec): Record<string, string> {
  if (!spec.publicNetworking || !spec.port || spec.domains.length === 0) return {};
  const { router, svc } = getTraefikRouterNames(spec.serviceId, spec.environmentId);
  const labels: Record<string, string> = {
    'traefik.enable': 'true',
    'traefik.docker.network': config.traefikNetwork,
    [`traefik.http.routers.${router}.rule`]: spec.domains
      .map((d) => `Host(\`${d}\`)`)
      .join(' || '),
    [`traefik.http.routers.${router}.entrypoints`]:
      config.acmeEnabled && config.acmeEmail ? 'websecure' : 'web',
    [`traefik.http.routers.${router}.service`]: svc,
    [`traefik.http.services.${svc}.loadbalancer.server.port`]: String(spec.port),
  };
  if (config.acmeEnabled && config.acmeEmail) {
    labels[`traefik.http.routers.${router}.tls`] = 'true';
    labels[`traefik.http.routers.${router}.tls.certresolver`] = 'le';
  }
  if (spec.checkType === 'http') {
    labels[`traefik.http.services.${svc}.loadbalancer.healthcheck.path`] = spec.healthcheckPath || '/';
  }
  return labels;
}

/** Read the port a container's image exposes, if any. */
export async function detectImagePort(image: string): Promise<number | null> {
  if (!image || !image.trim()) return null;
  try {
    const img = await docker.getImage(image).inspect();
    const exposed = img.Config?.ExposedPorts || {};
    const ports = Object.keys(exposed)
      .map((p) => Number(p.split('/')[0]))
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b);
    return ports[0] ?? null;
  } catch {
    return null;
  }
}

export interface RegistryAuth {
  serveraddress?: string;
  username?: string;
  password?: string;
}

/** Derive the registry server host from a Docker image reference when omitted. */
export function inferRegistryServer(image: string): string {
  const ref = image.trim().split('@')[0] || '';
  const slash = ref.indexOf('/');
  if (slash > 0) {
    const first = ref.slice(0, slash);
    if (first.includes('.') || first.includes(':') || first === 'localhost') {
      return first === 'docker.io' ? 'https://index.docker.io/v1/' : first;
    }
  }
  return 'https://index.docker.io/v1/';
}

/** Make sure an image is present locally; pull it when missing. Returns progress log lines. */
export async function pullImageIfMissing(
  image: string,
  onLine: (line: string) => void | Promise<void>,
  auth?: RegistryAuth
): Promise<void> {
  try {
    await docker.getImage(image).inspect();
    return;
  } catch {
    /* need pull */
  }
  await pullImage(image, onLine, auth);
}

export interface DockerStreamOptions {
  signal?: AbortSignal;
  idleTimeoutMs?: number;
  onEvent: (event: any) => void;
}

/**
 * Consume a newline-delimited JSON stream from Docker Engine (pull/build)
 * without buffering every progress object in memory (unlike dockerode's
 * `followProgress`, which accumulates an unbounded `output[]` array and can
 * OOM the worker on multi-GB images).
 */
export async function consumeDockerJsonStream(
  stream: NodeJS.ReadableStream,
  opts: DockerStreamOptions
): Promise<void> {
  const idleTimeoutMs = opts.idleTimeoutMs ?? 10 * 60 * 1000;
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let streamError: Error | null = null;
    let remainder = '';
    let idleTimer: NodeJS.Timeout | null = null;

    const cleanup = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      opts.signal?.removeEventListener('abort', onAbort);
    };

    const destroyStream = () => {
      try {
        (stream as any)?.destroy?.();
      } catch {
        /* ignore */
      }
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      destroyStream();
      reject(err);
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (streamError) reject(streamError);
      else resolve();
    };

    const resetIdle = () => {
      if (idleTimeoutMs <= 0) return;
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        fail(
          new Error(
            `Docker stream stalled with no progress for ${Math.round(idleTimeoutMs / 1000)}s`
          )
        );
      }, idleTimeoutMs);
    };

    const onAbort = () => {
      fail(new Error('Deployment cancelled'));
    };

    if (opts.signal?.aborted) {
      destroyStream();
      reject(new Error('Deployment cancelled'));
      return;
    }

    opts.signal?.addEventListener('abort', onAbort, { once: true });
    resetIdle();

    const processLine = (raw: string) => {
      const trimmed = raw.trim();
      if (!trimmed) return;
      let event: any;
      try {
        event = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (event?.error || event?.errorDetail?.message) {
        const msg = String(event.errorDetail?.message || event.error);
        if (!streamError) streamError = new Error(msg);
      }
      opts.onEvent(event);
    };

    stream.on('data', (chunk: Buffer | string) => {
      if (settled) return;
      resetIdle();
      remainder += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      const lines = remainder.split(/\r?\n/);
      remainder = lines.pop() || '';
      for (const line of lines) {
        processLine(line);
      }
    });

    stream.on('end', () => {
      if (settled) return;
      if (remainder.trim()) processLine(remainder);
      remainder = '';
      finish();
    });

    stream.on('close', () => {
      if (settled) return;
      if (remainder.trim()) processLine(remainder);
      remainder = '';
      finish();
    });

    stream.on('error', (err: any) => {
      fail(err instanceof Error ? err : new Error(String(err)));
    });
  });
}

/**
 * Coalesce Docker pull/build layer progress frames so multi-GB images produce
 * readable milestone logs instead of tens of thousands of DB rows per deploy.
 */
export function createDockerProgressThrottler(
  onLine: (line: string) => void | Promise<void>,
  minIntervalMs = 1500
): (event: any) => void {
  const layerState = new Map<string, { status: string; pct: number; at: number }>();
  const noisyStatuses = new Set(['Downloading', 'Extracting', 'Waiting', 'Preparing', 'Verifying Checksum']);

  return (event: any) => {
    if (!event) return;
    if (event.error || event.errorDetail?.message) {
      void onLine(String(event.errorDetail?.message || event.error));
      return;
    }
    if (event.stream) {
      for (const line of String(event.stream).split(/\r?\n/)) {
        const clean = line.replace(/\x1b\[[0-9;]*m/g, '').trim();
        if (clean) void onLine(clean);
      }
      return;
    }
    if (!event.status) return;
    const status = String(event.status).trim();
    const id = event.id ? String(event.id) : '';
    const detail = event.progressDetail;
    const current = Number(detail?.current || 0);
    const total = Number(detail?.total || 0);
    const pct = total > 0 ? Math.min(100, Math.floor((current / total) * 100)) : -1;
    const now = Date.now();

    if (id && noisyStatuses.has(status)) {
      const prev = layerState.get(id);
      if (prev && prev.status === status) {
        const pctJump = pct >= 0 && prev.pct >= 0 ? pct - prev.pct : 0;
        const elapsed = now - prev.at;
        if (elapsed < minIntervalMs && pctJump < 10 && pct !== 100) {
          return;
        }
      }
      layerState.set(id, { status, pct, at: now });
      // Bound map size for images with very large layer/step counts.
      if (layerState.size > 512) {
        const firstKey = layerState.keys().next().value;
        if (firstKey !== undefined) layerState.delete(firstKey);
      }
    } else if (id) {
      layerState.set(id, { status, pct, at: now });
    }

    const line = `${status}${id ? ` ${id}` : ''}${event.progress ? ` ${event.progress}` : ''}`.trim();
    if (line) void onLine(line);
  };
}

export async function pullImage(
  image: string,
  onLine: (line: string) => void | Promise<void>,
  auth?: RegistryAuth,
  streamOpts: { signal?: AbortSignal; idleTimeoutMs?: number } = {}
): Promise<void> {
  const opts: Record<string, any> = {};
  if (auth?.password || auth?.username) {
    opts.authconfig = {
      serveraddress: auth.serveraddress?.trim() || inferRegistryServer(image),
      username: auth.username?.trim() || '',
      password: auth.password || '',
    };
  }
  const stream = await docker.pull(image, opts);
  const throttler = createDockerProgressThrottler(onLine);
  await consumeDockerJsonStream(stream, {
    signal: streamOpts.signal,
    idleTimeoutMs: streamOpts.idleTimeoutMs,
    onEvent: throttler,
  });
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function isHttpHealthy(ip: string, port: number, path: string): Promise<boolean> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2000);
    const res = await fetch(`http://${ip}:${port}${path || '/'}`, { signal: ctrl.signal });
    clearTimeout(timer);
    return res.status < 500;
  } catch {
    return false;
  }
}

async function isTcpHealthy(ip: string, port: number): Promise<boolean> {
  const net = await import('node:net');
  return new Promise((resolve) => {
    const socket = net.connect({ host: ip, port, timeout: 1500 });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

async function containerLogTail(containerId: string, lines = 30): Promise<string> {
  try {
    const c = docker.getContainer(containerId);
    const info = await c.inspect().catch(() => null);
    const tty = Boolean(info?.Config?.Tty);
    const buf = (await c.logs({ stdout: true, stderr: true, tail: lines })) as unknown as Buffer;
    if (!Buffer.isBuffer(buf)) return String(buf).trim();
    if (tty) return buf.toString('utf8').trimEnd();
    const out: string[] = [];
    let offset = 0;
    while (offset + 8 <= buf.length) {
      const size = buf.readUInt32BE(offset + 4);
      if (offset + 8 + size > buf.length) break;
      out.push(buf.subarray(offset + 8, offset + 8 + size).toString('utf8'));
      offset += 8 + size;
    }
    const text = (out.length > 0 ? out.join('') : buf.toString('utf8')).trimEnd();
    return text.length > 8000 ? text.slice(-8000) : text;
  } catch {
    return '';
  }
}

function formatContainerExitMessage(state: any, logTail: string): string {
  const code = state?.ExitCode;
  const oom = Boolean(state?.OOMKilled);
  const parts: string[] = [];
  if (oom) {
    parts.push(
      `Container was killed by OOM (out of memory, exit code ${code ?? 137}) — increase its memory limit or check /dev/shm usage`
    );
  } else {
    parts.push(`Container exited with code ${code}`);
  }
  if (state?.Error) parts.push(`Docker error: ${state.Error}`);
  if (logTail) parts.push(logTail);
  return parts.join('\n');
}

const SELECTIVE_PROXY_ALIAS = 'dockyard-proxy';

async function findApiContainer() {
  const byLabel = await docker.listContainers({
    filters: { label: ['com.docker.compose.service=api'] },
  });
  if (byLabel.length > 0) {
    return (
      byLabel.find((c) => Boolean(c.NetworkSettings?.Networks?.[config.traefikNetwork])) ||
      byLabel[0]
    );
  }
  // Fallback for non-Compose deployments (e.g. standalone docker run).
  const all = await docker.listContainers();
  return (
    all.find((c) => String(c.Command || '').includes('apps/api/dist/index.js')) || null
  );
}

async function attachApiAliasToNetwork(
  envNet: string,
  apiContainer: Docker.ContainerInfo
): Promise<string | null> {
  const alias = SELECTIVE_PROXY_ALIAS;
  const net = docker.getNetwork(envNet);
  const attached = apiContainer.NetworkSettings?.Networks?.[envNet];

  if (attached) {
    if (attached.Aliases?.includes(alias)) return `http://${alias}:${config.selectiveProxyPort}`;
    // Previously attached without the alias (e.g. via attachSelfToNetwork): reconnect
    // with the alias so `dockyard-proxy` DNS survives container restarts/Watchtower updates.
    try {
      await net.disconnect({ Container: apiContainer.Id, Force: false });
      await net.connect({
        Container: apiContainer.Id,
        EndpointConfig: { Aliases: [alias] },
      });
      return `http://${alias}:${config.selectiveProxyPort}`;
    } catch (err: any) {
      if (attached.IPAddress) return `http://${attached.IPAddress}:${config.selectiveProxyPort}`;
      console.warn(`[docker] could not reattach proxy alias on ${envNet}: ${err?.message || err}`);
      return null;
    }
  }

  try {
    await net.connect({
      Container: apiContainer.Id,
      EndpointConfig: { Aliases: [alias] },
    });
    return `http://${alias}:${config.selectiveProxyPort}`;
  } catch (err: any) {
    if (err?.statusCode !== 403) {
      console.warn(`[docker] could not attach proxy container to ${envNet}: ${err?.message || err}`);
      return null;
    }
    const info = await docker.getContainer(apiContainer.Id).inspect();
    const netInfo = info.NetworkSettings?.Networks?.[envNet];
    if (netInfo?.Aliases?.includes(alias)) return `http://${alias}:${config.selectiveProxyPort}`;
    return netInfo?.IPAddress ? `http://${netInfo.IPAddress}:${config.selectiveProxyPort}` : null;
  }
}

export async function syncSelectiveProxyNetworks(): Promise<void> {
  const { settings } = await loadSelectiveProxySettings();
  if (!settings.enabled || !settings.upstreamUrl) return;
  try {
    const apiContainer = await findApiContainer();
    if (!apiContainer) return;
    const networks = await docker.listNetworks();
    const envNets = networks.filter((n) => typeof n.Name === 'string' && n.Name.startsWith('railway-'));
    for (const n of envNets) {
      await attachApiAliasToNetwork(n.Name, apiContainer).catch(() => {});
    }
  } catch (err: any) {
    console.warn(`[docker] selective proxy network sync failed: ${err?.message || err}`);
  }
}

async function ensureSelectiveProxyOnNetwork(envNet: string): Promise<string | null> {
  const { settings } = await loadSelectiveProxySettings();
  if (!settings.enabled || !settings.upstreamUrl || !settings.injectContainers) return null;
  try {
    const apiContainer = await findApiContainer();
    if (!apiContainer) {
      return `http://host.docker.internal:${config.selectiveProxyPort}`;
    }
    return await attachApiAliasToNetwork(envNet, apiContainer);
  } catch (err: any) {
    console.warn(`[docker] selective proxy lookup failed: ${err?.message || err}`);
    return null;
  }
}

function applySelectiveProxyEnv(env: Record<string, string>, proxyUrl: string): Record<string, string> {
  const next = { ...env };
  const userSetProxy = Boolean(
    next.HTTP_PROXY || next.http_proxy || next.HTTPS_PROXY || next.https_proxy || next.ALL_PROXY || next.all_proxy
  );
  if (!next.SELECTIVE_PROXY_URL) next.SELECTIVE_PROXY_URL = proxyUrl;
  if (!userSetProxy) {
    next.HTTP_PROXY = proxyUrl;
    next.HTTPS_PROXY = proxyUrl;
    next.http_proxy = proxyUrl;
    next.https_proxy = proxyUrl;
  }
  if (!next.NO_PROXY && !next.no_proxy) {
    next.NO_PROXY = DEFAULT_NO_PROXY;
    next.no_proxy = DEFAULT_NO_PROXY;
  }
  return next;
}

/**
 * Create and start a container, wait until it is healthy, then return its handle info.
 * Throws (after removing the failed container) if the health gate fails.
 */
export async function startContainer(
  spec: RunSpec,
  log: (line: string) => void | Promise<void>,
  timeoutMs = config.deployHealthTimeoutMs,
  signal?: AbortSignal
): Promise<StartedContainer> {
  if (signal?.aborted) throw new Error('Deployment cancelled');
  const envNet = envNetworkName(spec.environmentId);
  await ensureNetwork(spec.environmentId, spec.projectId);
  await attachSelfToNetwork(envNet);
  await ensureNamedNetwork(config.traefikNetwork);
  for (const v of spec.volumes) await ensureVolume(v.dockerName);

  const selectiveProxyUrl = await ensureSelectiveProxyOnNetwork(envNet);
  const effectiveEnv = selectiveProxyUrl ? applySelectiveProxyEnv(spec.env, selectiveProxyUrl) : spec.env;
  if (selectiveProxyUrl) {
    void log(`Selective proxy enabled (${selectiveProxyUrl}) — only blocked hosts/CIDRs use upstream proxy`);
  }

  const containerName = `railclone-${spec.serviceName}-${spec.deploymentId.slice(0, 8)}`;
  const aliases = [internalHostname(spec.serviceName), spec.serviceName];
  const labels: Record<string, string> = {
    'railclone.managed': 'true',
    'railclone.project_id': spec.projectId,
    'railclone.service_id': spec.serviceId,
    'railclone.environment_id': spec.environmentId,
    'railclone.deployment_id': spec.deploymentId,
    'railclone.service_name': spec.serviceName,
    ...buildTraefikLabels(spec),
  };
  if (!spec.publicNetworking || !spec.port || spec.domains.length === 0) {
    labels['traefik.enable'] = 'false';
  }

  const envArray = Object.entries(effectiveEnv).map(([k, v]) => `${k}=${v}`);

  // Remove any leftover container with the same name (e.g. retry after crash).
  try {
    const old = docker.getContainer(containerName);
    await old.remove({ force: true });
  } catch {
    /* not found */
  }

  const port = spec.port && spec.port > 0 ? spec.port : null;
  const exposed: Record<string, {}> = {};
  const portBindings: Record<string, Array<{ HostPort: string }>> = {};
  if (port) {
    exposed[`${port}/tcp`] = {};
    // Databases / non-HTTP services get a random host port for external TCP access.
    if (!spec.publicNetworking) portBindings[`${port}/tcp`] = [{ HostPort: '' }];
  }

  const validRestart = ['unless-stopped', 'always', 'on-failure', 'no'].includes(
    spec.restartPolicy || ''
  )
    ? (spec.restartPolicy as string)
    : 'unless-stopped';
  const defaultShmBytes = config.defaultShmSizeMb * 1024 * 1024;
  const shmBytes =
    spec.memoryLimitMb && spec.memoryLimitMb > 0
      ? Math.min(defaultShmBytes, Math.max(64 * 1024 * 1024, Math.floor((spec.memoryLimitMb * 1024 * 1024) / 2)))
      : defaultShmBytes;
  const hostConfig: any = {
    NetworkMode: envNet,
    RestartPolicy:
      validRestart === 'on-failure'
        ? { Name: 'on-failure', MaximumRetryCount: 5 }
        : { Name: validRestart },
    Binds: spec.volumes.map((v) => `${v.dockerName}:${v.mountPath}`),
    PortBindings: portBindings,
    ShmSize: shmBytes,
  };
  if (selectiveProxyUrl?.includes('host.docker.internal')) {
    hostConfig.ExtraHosts = ['host.docker.internal:host-gateway'];
  }
  if (spec.memoryLimitMb && spec.memoryLimitMb > 0) {
    hostConfig.Memory = Math.floor(spec.memoryLimitMb * 1024 * 1024);
    hostConfig.MemorySwap = hostConfig.Memory;
  }
  if (spec.cpuLimit && spec.cpuLimit > 0) {
    hostConfig.NanoCpus = Math.round(spec.cpuLimit * 1e9);
  }

  const createOpts: any = {
    name: containerName,
    Image: spec.image,
    Env: envArray,
    Labels: labels,
    ExposedPorts: exposed,
    HostConfig: hostConfig,
    NetworkingConfig: { EndpointsConfig: { [envNet]: { Aliases: aliases } } },
  };

  // Some nested Docker sandboxes deny runc a direct exec of shell-script entrypoints
  // (e.g. docker-entrypoint.sh). Launching them through /bin/sh works everywhere.
  let wrappedEntrypoint = false;
  try {
    const imgInfo = await docker.getImage(spec.image).inspect();
    const ep: string[] = Array.isArray(imgInfo.Config?.Entrypoint)
      ? (imgInfo.Config.Entrypoint as string[])
      : [];
    const cmd: string[] = Array.isArray(imgInfo.Config?.Cmd)
      ? (imgInfo.Config.Cmd as string[])
      : [];
    const scriptEntrypoint =
      ep.length > 0 && /\.sh$/i.test(ep[0]) && !spec.cmdOverride;
    if (scriptEntrypoint) {
      const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
      createOpts.Entrypoint = [];
      createOpts.Cmd = ['/bin/sh', '-c', `exec ${[...ep, ...cmd].map(quote).join(' ')}`];
      wrappedEntrypoint = true;
    }
  } catch {
    /* image inspect failure is reported by createContainer */
  }
  if (spec.cmdOverride && !wrappedEntrypoint) createOpts.Cmd = ['sh', '-c', spec.cmdOverride];

  const container = await docker.createContainer(createOpts);
  const containerId = container.id;

  const cleanup = async () => {
    try {
      await docker.getContainer(containerId).remove({ force: true });
    } catch {
      /* ignore */
    }
  };

  try {
    await container.start();
    const memNote = spec.memoryLimitMb ? `${spec.memoryLimitMb} MB limit` : 'unlimited RAM';
    void log(`Container started (${containerName}, ${memNote}, /dev/shm ${Math.round(shmBytes / (1024 * 1024))} MB)`);

    // Attach Traefik network so the proxy can reach public services.
    if (spec.publicNetworking && spec.port && spec.domains.length > 0) {
      try {
        await docker.getNetwork(config.traefikNetwork).connect({ Container: containerId });
      } catch (err: any) {
        if (err?.statusCode !== 403) throw err; // 403 = already connected
      }
    }

    const deadline = Date.now() + timeoutMs;
    const info = await container.inspect();
    const internalIp = info.NetworkSettings?.Networks?.[envNet]?.IPAddress || null;
    const hostPortRaw = port
      ? info.NetworkSettings?.Ports?.[`${port}/tcp`]?.[0]?.HostPort
      : undefined;
    const hostPort = hostPortRaw ? Number(hostPortRaw) : null;

    const check = spec.checkType;
    if (check === 'none' || !port) {
      await sleep(1500);
      if (signal?.aborted) throw new Error('Deployment cancelled');
      const after = await container.inspect();
      if (!after.State.Running) {
        throw new Error(formatContainerExitMessage(after.State, await containerLogTail(containerId)));
      }
      return { containerId, containerName, hostPort, internalIp };
    }

    let healthy = false;
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new Error('Deployment cancelled');
      const st = await container.inspect();
      if (!st.State.Running) {
        throw new Error(formatContainerExitMessage(st.State, await containerLogTail(containerId)));
      }
      if (st.State.Health?.Status === 'healthy') {
        healthy = true;
        break;
      }
      if (st.State.Health?.Status === 'unhealthy') {
        throw new Error(`Container healthcheck failed\n${await containerLogTail(containerId)}`);
      }
      if (st.State.Health) {
        // Image defines a HEALTHCHECK: wait for Docker to report it.
        await sleep(1500);
        continue;
      }
      const ip = st.NetworkSettings?.Networks?.[envNet]?.IPAddress || internalIp;
      if (ip) {
        const ok =
          check === 'tcp'
            ? await isTcpHealthy(ip, port)
            : await isHttpHealthy(ip, port, spec.healthcheckPath || '/');
        if (ok) {
          healthy = true;
          break;
        }
      }
      await sleep(1500);
    }
    if (!healthy) {
      throw new Error(
        `Health check timed out after ${Math.round(timeoutMs / 1000)}s (${check} on port ${port})${
          internalIp ? '' : ' — container has no network IP'
        }\n${await containerLogTail(containerId)}`
      );
    }
    void log(`Health check passed (${check}, port ${port})`);
    return { containerId, containerName, hostPort, internalIp };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

/** Stop and remove every container of a service in an environment, except keepId. */
export async function removeServiceContainers(
  serviceId: string,
  environmentId: string,
  keepId?: string
): Promise<number> {
  const containers = await docker.listContainers({
    all: true,
    filters: {
      label: [`railclone.service_id=${serviceId}`, `railclone.environment_id=${environmentId}`],
    },
  });
  let removed = 0;
  for (const c of containers) {
    if (keepId && c.Id === keepId) continue;
    try {
      const container = docker.getContainer(c.Id);
      await container.remove({ force: true });
      removed++;
    } catch {
      /* ignore */
    }
  }
  return removed;
}

export async function stopContainerById(containerId: string): Promise<void> {
  try {
    await docker.getContainer(containerId).stop({ t: 10 });
  } catch {
    /* already stopped */
  }
}

export async function removeContainerById(containerId: string): Promise<void> {
  try {
    await docker.getContainer(containerId).remove({ force: true });
  } catch {
    /* already removed */
  }
}

export async function containerLogTailById(containerId: string, lines = 50): Promise<string> {
  return containerLogTail(containerId, lines);
}

export interface DockerPruneResult {
  imagesDeleted: number;
  imagesReclaimedBytes: number;
  buildCacheReclaimedBytes: number;
  networksDeleted: number;
}

/**
 * Safely reclaim disk space used by junk Docker artifacts:
 * - Dangling images (<none>:<none>)
 * - Unused images not attached to any container older than `unusedAge` (default 24h)
 * - BuildKit / Docker build cache
 * - Unused networks
 * Never deletes running containers, images in use by containers, or named volumes.
 */
export async function pruneDockerJunk(opts: { unusedAge?: string; includeBuildCache?: boolean } = {}): Promise<DockerPruneResult> {
  let imagesDeleted = 0;
  let imagesReclaimedBytes = 0;
  let buildCacheReclaimedBytes = 0;
  let networksDeleted = 0;

  try {
    const dangling = await docker.pruneImages({ filters: { dangling: { true: true } } });
    imagesDeleted += (dangling?.ImagesDeleted || []).length;
    imagesReclaimedBytes += Number(dangling?.SpaceReclaimed || 0);
  } catch {
    /* ignore */
  }

  try {
    const age = opts.unusedAge || config.autoPruneImageAge || '24h';
    const unusedFilters: Record<string, any> = { dangling: { false: true } };
    if (age && age !== '0' && age !== '0s') {
      unusedFilters.until = { [age]: true };
    }
    const unused = await docker.pruneImages({ filters: unusedFilters });
    imagesDeleted += (unused?.ImagesDeleted || []).length;
    imagesReclaimedBytes += Number(unused?.SpaceReclaimed || 0);
  } catch {
    /* ignore */
  }

  if (opts.includeBuildCache !== false) {
    try {
      const builder = await docker.pruneBuilder({ all: true } as any);
      buildCacheReclaimedBytes += Number((builder as any)?.SpaceReclaimed || 0);
    } catch {
      /* ignore (older daemons may not support /build/prune) */
    }
  }

  try {
    const nets = await docker.pruneNetworks();
    networksDeleted += (nets?.NetworksDeleted || []).length;
  } catch {
    /* ignore */
  }

  return {
    imagesDeleted,
    imagesReclaimedBytes,
    buildCacheReclaimedBytes,
    networksDeleted,
  };
}
