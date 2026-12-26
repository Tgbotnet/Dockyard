import { config } from '../config.js';
import { docker, pullImageIfMissing } from './docker.js';

const TUNNEL_CONTAINER = 'railclone-cloudflared';
const LABEL_ROLE = 'railclone.role';
const LABEL_ROLE_VALUE = 'cloudflare-tunnel';

export type TunnelStatus = 'disabled' | 'running' | 'stopped' | 'missing' | 'error';

export function tunnelEnabled(): boolean {
  return Boolean(config.cloudflareTunnelToken);
}

/** Report the state of the cloudflared container without starting anything. */
export async function getTunnelStatus(): Promise<TunnelStatus> {
  if (!tunnelEnabled()) return 'disabled';
  try {
    const info = await docker.getContainer(TUNNEL_CONTAINER).inspect();
    // A restart loop still reports Running=true; treat it as stopped so the
    // watchdog can recreate the container.
    if (!info.State?.Running || info.State?.Restarting) return 'stopped';
    // Running is not connected: cloudflared keeps retrying forever when it
    // cannot reach Cloudflare's edge. Only call it running when the log shows
    // a registered edge connection and no later failure.
    const connected = await tunnelConnected();
    return connected ? 'running' : 'stopped';
  } catch (err: any) {
    if (err?.statusCode === 404) return 'missing';
    return 'error';
  }
}

/** True when cloudflared's recent log shows a registered edge connection. */
async function tunnelConnected(): Promise<boolean> {
  try {
    const c = docker.getContainer(TUNNEL_CONTAINER);
    const buf = await c.logs({ stdout: true, stderr: true, tail: 60 });
    const lines = String(buf)
      .split('\n')
      .map((l) => l.replace(/^[^\x20-\x7e]+/, '').trim())
      .filter(Boolean);
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (/Registered tunnel connection/.test(line)) return true;
      if (/Connection terminated|Failed to dial|network is unreachable/.test(line)) return false;
    }
    return false;
  } catch {
    // No logs yet: fall back to the container state.
    return true;
  }
}

async function startOrCreate(): Promise<'started' | 'already_running'> {
  const token = config.cloudflareTunnelToken;

  // Reuse an existing container unless its token changed.
  try {
    const existing = docker.getContainer(TUNNEL_CONTAINER);
    const info = await existing.inspect();
    const hasSameToken = (info.Config?.Env || []).includes(`TUNNEL_TOKEN=${token}`);
    const usesHostNetwork = info.HostConfig?.NetworkMode === 'host';
    const runsAsRoot = info.Config?.User === '0';
    const cmd = (info.Config?.Cmd || []).join(' ');
    const pinnedIpv4 = cmd.includes('--edge-ip-version 4') || cmd.includes('--edge-ip-version=4');
    if (hasSameToken && usesHostNetwork && runsAsRoot && pinnedIpv4 && !info.State?.Restarting) {
      if (info.State?.Running) return 'already_running';
      await existing.start();
      return 'started';
    }
    await existing.remove({ force: true });
  } catch (err: any) {
    if (err?.statusCode !== 404) throw err;
  }

  await pullImageIfMissing(config.cloudflareTunnelImage, (line) => {
    if (process.env.LOG_LEVEL !== 'silent') console.log(`[tunnel] ${line}`);
  });

  const container = await docker.createContainer({
    name: TUNNEL_CONTAINER,
    Image: config.cloudflareTunnelImage,
    // This host has no IPv6 route. cloudflared resolves Cloudflare's edge to
    // IPv6 and every QUIC dial then fails with "network is unreachable", so the
    // tunnel never registers a connector and the Cloudflare dashboard lists it
    // as offline. Pin IPv4 + HTTP/2, which is the path that actually works here.
    Cmd: [
      'tunnel',
      '--no-autoupdate',
      '--edge-ip-version',
      '4',
      '--protocol',
      'http2',
      'run',
    ],
    // Some Docker sandboxes (nested Docker-in-Docker) block non-root reads of
    // /etc/resolv.conf and the CA bundle. Root avoids DNS/TLS failures there.
    User: '0',
    Env: [`TUNNEL_TOKEN=${token}`],
    Labels: {
      'railclone.managed': 'true',
      [LABEL_ROLE]: LABEL_ROLE_VALUE,
    },
    HostConfig: {
      // Host network lets the tunnel reach services on localhost (API :4000,
      // Traefik :8080) just like a cloudflared process on the host would.
      // A bridge container would resolve localhost to itself and return 502.
      NetworkMode: 'host',
      RestartPolicy: { Name: 'unless-stopped' },
    },
  });
  await container.start();
  return 'started';
}

let inFlight: Promise<'started' | 'already_running'> | null = null;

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
      if (status === 'running') return;
      const result = await ensureCloudflareTunnel();
      console.log(`[tunnel] cloudflared ensured (${status} -> ${result})`);
    } catch (err: any) {
      console.error('[tunnel] failed to start cloudflared:', err?.message || err);
    }
  };
  void check();
  const timer = setInterval(check, 30_000);
  timer.unref?.();
}
