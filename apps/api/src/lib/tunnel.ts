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
    return info.State?.Running && !info.State?.Restarting ? 'running' : 'stopped';
  } catch (err: any) {
    if (err?.statusCode === 404) return 'missing';
    return 'error';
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
    if (hasSameToken && usesHostNetwork && runsAsRoot && !info.State?.Restarting) {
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
    Cmd: ['tunnel', '--no-autoupdate', 'run'],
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
