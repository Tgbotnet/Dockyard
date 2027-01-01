export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T = any>(
  path: string,
  opts: { method?: string; body?: any } = {}
): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method || 'GET',
    credentials: 'include',
    headers: opts.body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    throw new ApiError(res.status, data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function wsUrl(path: string): string {
  const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${window.location.host}${path}`;
}

export function timeAgo(iso?: string | null): string {
  if (!iso) return '—';
  const then = new Date(iso).getTime();
  const diff = Math.max(0, Date.now() - then);
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function formatBytes(n?: number | null): string {
  if (!n || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

// Functional status accents harmonized with pure monochrome obsidian glass.
export const STATUS_STYLES: Record<
  string,
  { label: string; dot: string; text: string; bg: string; border: string }
> = {
  active: { label: 'Active', dot: 'bg-ok-400', text: 'text-ok-300', bg: 'bg-ok-950/75', border: 'border-ok-400/25' },
  building: { label: 'Building', dot: 'bg-warn-400', text: 'text-warn-300', bg: 'bg-warn-950/75', border: 'border-warn-400/25' },
  deploying: { label: 'Deploying', dot: 'bg-info-300', text: 'text-info-300', bg: 'bg-info-950/75', border: 'border-info-400/25' },
  queued: { label: 'Queued', dot: 'bg-ink-300', text: 'text-ink-300', bg: 'bg-white/[0.06]', border: 'border-white/[0.12]' },
  failed: { label: 'Failed', dot: 'bg-err-400', text: 'text-err-300', bg: 'bg-err-950/75', border: 'border-err-400/30' },
  crashed: { label: 'Crashed', dot: 'bg-err-400', text: 'text-err-300', bg: 'bg-err-950/75', border: 'border-err-400/30' },
  stopped: { label: 'Stopped', dot: 'bg-ink-500', text: 'text-ink-400', bg: 'bg-white/[0.04]', border: 'border-white/[0.09]' },
  removed: { label: 'Removed', dot: 'bg-ink-500', text: 'text-ink-500', bg: 'bg-white/[0.03]', border: 'border-white/[0.07]' },
  rolled_back: { label: 'Rolled back', dot: 'bg-white', text: 'text-ink-100', bg: 'bg-white/[0.09]', border: 'border-white/[0.18]' },
  idle: { label: 'Not deployed', dot: 'bg-ink-500', text: 'text-ink-400', bg: 'bg-white/[0.04]', border: 'border-white/[0.09]' },
};

export function statusStyle(status?: string) {
  return STATUS_STYLES[status || 'idle'] || STATUS_STYLES.idle;
}
