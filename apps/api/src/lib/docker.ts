import Docker from 'dockerode';
import { config } from '../config.js';
import { internalHostname } from '@railclone/shared';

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
  try {
    await docker.getVolume(dockerName).remove();
  } catch {
    /* volume may still be attached or already gone */
  }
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

/** Make sure an image is present locally; pull it when missing. Returns progress log lines. */
export async function pullImageIfMissing(
  image: string,
  onLine: (line: string) => void | Promise<void>
): Promise<void> {
  try {
    await docker.getImage(image).inspect();
    return;
  } catch {
    /* need pull */
  }
  await pullImage(image, onLine);
}

export async function pullImage(
  image: string,
  onLine: (line: string) => void | Promise<void>
): Promise<void> {
  const stream = await docker.pull(image);
  await new Promise<void>((resolve, reject) => {
    docker.modem.followProgress(
      stream,
      (err: any, output: any[]) => {
        if (err) return reject(err);
        const failure = (output || []).find((o) => o?.error);
        if (failure) return reject(new Error(failure.error));
        resolve();
      },
      (event: any) => {
        const line = event?.status
          ? `${event.status}${event.id ? ` ${event.id}` : ''}${event.progress ? ` ${event.progress}` : ''}`
          : event?.stream || '';
        if (line && String(line).trim()) void onLine(String(line).trim());
      }
    );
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
    const buf = await c.logs({ stdout: true, stderr: true, tail: lines });
    return String(buf)
      .split('\n')
      .map((l) => l.replace(/^[\x00-\x08\x0b-\x1f]?[\x01\x02][\x00\x00\x00\x00]/, '').trimEnd())
      .filter(Boolean)
      .join('\n');
  } catch {
    return '';
  }
}

/**
 * Create and start a container, wait until it is healthy, then return its handle info.
 * Throws (after removing the failed container) if the health gate fails.
 */
export async function startContainer(
  spec: RunSpec,
  log: (line: string) => void | Promise<void>,
  timeoutMs = 90000
): Promise<StartedContainer> {
  const envNet = envNetworkName(spec.environmentId);
  await ensureNetwork(spec.environmentId, spec.projectId);
  await attachSelfToNetwork(envNet);
  await ensureNamedNetwork(config.traefikNetwork);
  for (const v of spec.volumes) await ensureVolume(v.dockerName);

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

  const envArray = Object.entries(spec.env).map(([k, v]) => `${k}=${v}`);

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

  const hostConfig: any = {
    NetworkMode: envNet,
    RestartPolicy: { Name: 'unless-stopped' },
    Binds: spec.volumes.map((v) => `${v.dockerName}:${v.mountPath}`),
    PortBindings: portBindings,
  };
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
    const ep: string[] = (imgInfo.Config?.Entrypoint as string[]) || [];
    const cmd: string[] = (imgInfo.Config?.Cmd as string[]) || [];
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
    void log(`Container started (${containerName})`);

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
      await sleep(1000);
      const after = await container.inspect();
      if (!after.State.Running) {
        throw new Error(
          `Container exited with code ${after.State.ExitCode}\n${await containerLogTail(containerId)}`
        );
      }
      return { containerId, containerName, hostPort, internalIp };
    }

    let healthy = false;
    while (Date.now() < deadline) {
      const st = await container.inspect();
      if (!st.State.Running) {
        throw new Error(
          `Container exited with code ${st.State.ExitCode}\n${await containerLogTail(containerId)}`
        );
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
