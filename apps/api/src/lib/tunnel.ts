import { config } from '../config.js';
import { docker, pullImageIfMissing } from './docker.js';

const TUNNEL_CONTAINER = 'railclone-cloudflared';
const LABEL_ROLE = 'railclone.role';
const LABEL_ROLE_VALUE = 'cloudflare-tunnel';

export type TunnelStatus = 'disabled' | 'running' | 'stopped' | 'missing' | 'error';

export function tunnelEnabled(): boolean {
  return Boolean(config.cloudflareTunnelToken);
}

/** Check cloudflared's built-in /ready HTTP endpoint (works on host or via host.docker.internal). */
async function probeReadyEndpoint(): Promise<{ reachable: boolean; ready: boolean; connections: number }> {
  const candidates = [
    process.env.CLOUDFLARE_TUNNEL_METRICS_URL,
    'http://127.0.0.1:20241/ready',
    'http://host.docker.internal:20241/ready',
  ].filter(Boolean) as string[];

  for (const url of candidates) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 1500);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as { readyConnections?: number };
        const connections = Number(body.readyConnections || 0);
        return { reachable: true, ready: connections > 0, connections };
      }
      if (res.status === 503) {
        return { reachable: true, ready: false, connections: 0 };
      }
    } catch {
      /* try next candidate */
    }
  }
  return { reachable: false, ready: false, connections: 0 };
}

/** Strip Docker 8-byte multiplexed log headers cleanly. */
function decodeDockerLogs(raw: unknown): string {
  if (!Buffer.isBuffer(raw)) return String(raw || '');
  const parts: string[] = [];
  let offset = 0;
  let framed = false;
  while (offset + 8 <= raw.length) {
    const stream = raw[offset];
    if ((stream === 1 || stream === 2) && raw[offset + 1] === 0 && raw[offset + 2] === 0 && raw[offset + 3] === 0) {
      const size = raw.readUInt32BE(offset + 4);
      if (offset + 8 + size <= raw.length) {
        parts.push(raw.subarray(offset + 8, offset + 8 + size).toString('utf8'));
        offset += 8 + size;
        framed = true;
        continue;
      }
    }
    break;
  }
  return framed ? parts.join('') : raw.toString('utf8');
}

/** True when cloudflared is actively connected to Cloudflare's edge. */
async function tunnelConnected(): Promise<boolean> {
  // Prefer cloudflared's authoritative /ready endpoint over log scraping so high
  // volumes of origin proxy logs never trigger false-positive tunnel restarts.
  const ready = await probeReadyEndpoint();
  if (ready.reachable) return ready.ready;

  try {
    const c = docker.getContainer(TUNNEL_CONTAINER);
    const buf = await c.logs({ stdout: true, stderr: true, tail: 250 });
    const lines = decodeDockerLogs(buf)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    let sawEdgeFailure = false;
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (/Registered tunnel connection/.test(line)) return true;
      // Only treat genuine edge/auth failures as disconnected — NOT origin EOF or context canceled errors.
      if (
        /Connection terminated|Failed to dial|network is unreachable|Unauthorized|Tunnel not found|invalid tunnel token/i.test(
          line
        )
      ) {
        sawEdgeFailure = true;
        break;
      }
    }
    return !sawEdgeFailure;
  } catch {
    return false;
  }
}

/** Report the state of the cloudflared container without starting anything. */
export async function getTunnelStatus(): Promise<TunnelStatus> {
  if (!tunnelEnabled()) return 'disabled';
  try {
    const info = await docker.getContainer(TUNNEL_CONTAINER).inspect();
    if (!info.State?.Running || info.State?.Restarting || info.State?.Paused || info.State?.Dead) {
      return 'stopped';
    }
    const connected = await tunnelConnected();
    return connected ? 'running' : 'stopped';
  } catch (err: any) {
    if (err?.statusCode === 404) return 'missing';
    return 'error';
  }
}

async function ensureImagePresent(): Promise<void> {
  try {
    await pullImageIfMissing(config.cloudflareTunnelImage, (line) => {
      if (process.env.LOG_LEVEL !== 'silent') console.log(`[tunnel] ${line}`);
    });
  } catch (err: any) {
    // If the image already exists locally, continue even if the registry is briefly unreachable.
    try {
      await docker.getImage(config.cloudflareTunnelImage).inspect();
      console.warn(`[tunnel] pull failed (${err?.message || err}); using cached image`);
    } catch {
      throw err;
    }
  }
}

async function startOrCreate(): Promise<'started' | 'already_running'> {
  const token = config.cloudflareTunnelToken;

  // Reuse an existing container unless its token, networking, restart policy, or flags changed.
  try {
    const existing = docker.getContainer(TUNNEL_CONTAINER);
    const info = await existing.inspect();
    const hasSameToken = (info.Config?.Env || []).includes(`TUNNEL_TOKEN=${token}`);
    const usesHostNetwork = info.HostConfig?.NetworkMode === 'host';
    const runsAsRoot = info.Config?.User === '0';
    const alwaysRestarts = info.HostConfig?.RestartPolicy?.Name === 'always';
    const cmd = (info.Config?.Cmd || []).join(' ');
    const pinnedIpv4 = cmd.includes('--edge-ip-version 4') || cmd.includes('--edge-ip-version=4');
    const usesHttp2 = cmd.includes('--protocol http2') || cmd.includes('--protocol=http2');

    if (
      hasSameToken &&
      usesHostNetwork &&
      runsAsRoot &&
      pinnedIpv4 &&
      usesHttp2 &&
      alwaysRestarts &&
      !info.State?.Restarting &&
      !info.State?.Dead
    ) {
      if (info.State?.Running && !info.State?.Paused) return 'already_running';
      if (info.State?.Paused) await existing.unpause().catch(() => {});
      try {
        await existing.start();
        return 'started';
      } catch (startErr: any) {
        const msg = String(startErr?.message || startErr);
        // Docker snapshot/storage resets can leave a stopped container with a nil RWLayer.
        // Fall through to remove & recreate it cleanly instead of failing forever.
        console.warn(`[tunnel] failed to restart existing ${TUNNEL_CONTAINER} (${msg}) — recreating`);
      }
    }
    await existing.remove({ force: true });
  } catch (err: any) {
    if (err?.statusCode !== 404) throw err;
  }

  await ensureImagePresent();

  const container = await docker.createContainer({
    name: TUNNEL_CONTAINER,
    Image: config.cloudflareTunnelImage,
    // Pin IPv4 + HTTP/2 so cloudflared connects reliably even on hosts without IPv6 or QUIC/UDP.
    Cmd: [
      'tunnel',
      '--no-autoupdate',
      '--edge-ip-version',
      '4',
      '--protocol',
      'http2',
      '--metrics',
      '0.0.0.0:20241',
      'run',
    ],
    // Root ensures DNS (/etc/resolv.conf) and CA bundles remain readable in restricted Docker hosts.
    User: '0',
    Env: [`TUNNEL_TOKEN=${token}`],
    Labels: {
      'railclone.managed': 'true',
      [LABEL_ROLE]: LABEL_ROLE_VALUE,
    },
    HostConfig: {
      // Host network lets cloudflared reach localhost:4000 (API) and localhost:8080 (Traefik).
      NetworkMode: 'host',
      // Always restart whenever Docker restarts (e.g. after server reboot).
      RestartPolicy: { Name: 'always' },
    },
  });
  await container.start();
  return 'started';
}

let inFlight: Promise<'started' | 'already_running'> | null = null;
let consecutiveUnhealthy = 0;

/**
 * Make sure the cloudflared container runs with the configured tunnel token.
 * Idempotent and safe to call repeatedly (startup + watchdog).
 */
export async function ensureCloudflareTunnel(): Promise<'disabled' | 'started' | 'already_running'> {
  if (!tunnelEnabled()) return 'disabled';
  if (!inFlight) {
    inFlight = (async () => {
      try {
        const result = await startOrCreate();
        if (result === 'started') console.log('[tunnel] cloudflared container started');
        return result;
      } finally {
        inFlight = null;
      }
    })();
  }
  return inFlight;
}

/** Start the tunnel when a token is set, then keep it alive with a light watchdog. */
export function startCloudflareTunnelWatchdog(): void {
  if (!tunnelEnabled()) {
    console.log('[tunnel] CLOUDFLARE_TUNNEL_TOKEN not set — tunnel disabled');
    return;
  }
  const check = async () => {
    try {
      const status = await getTunnelStatus();
      if (status === 'running') {
        consecutiveUnhealthy = 0;
        // Still ensure restart policy / config matches on first boot tick.
        await ensureCloudflareTunnel();
        return;
      }
      consecutiveUnhealthy += 1;
      if (status === 'missing' || status === 'error' || consecutiveUnhealthy >= 2) {
        if (status === 'stopped' && consecutiveUnhealthy >= 2) {
          // Force a clean restart when a running container stays disconnected across two ticks.
          await docker.getContainer(TUNNEL_CONTAINER).restart({ t: 5 }).catch(() => {});
        }
        const result = await ensureCloudflareTunnel();
        console.log(`[tunnel] cloudflared ensured (${status} -> ${result})`);
        consecutiveUnhealthy = 0;
      }
    } catch (err: any) {
      console.error('[tunnel] failed to start cloudflared:', err?.message || err);
    }
  };
  void check();
  const timer = setInterval(check, 30_000);
  timer.unref?.();
}
