import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  ExternalLink,
  RefreshCw,
  RotateCw,
  Server,
  XCircle,
  Zap,
} from 'lucide-react';
import { api, formatBytes, timeAgo } from '../api';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import Sidebar, { MobileTopBar } from '../components/Sidebar';
import { useToast } from '../components/Toast';

interface ManagedDb {
  id: string;
  serviceId: string;
  projectId: string;
  projectName: string;
  environmentId: string;
  environmentName: string;
  name: string;
  engine: string;
  image: string;
  port: number;
  hostPort: number | null;
  internalHost: string;
  state: 'healthy' | 'starting' | 'unhealthy' | 'stopped' | 'not_deployed';
  deploymentStatus: string;
  containerState: string | null;
  reachable: boolean | null;
  latencyMs: number | null;
  error?: string | null;
  lastDeployedAt: string | null;
}

interface HealthData {
  ok: boolean;
  checkedAt: string;
  control: {
    postgres: any;
    redis: any;
    docker: { status: string; error?: string };
    cloudflareTunnel: string;
  };
  databases: ManagedDb[];
  summary: { total: number; healthy: number; unhealthy: number; starting: number; stopped: number };
}

function formatUptime(sec?: number | null): string {
  if (!sec || sec < 0) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${Math.floor(sec % 60)}s`;
}

function trackSpotlight(e: React.PointerEvent<HTMLElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--sx', `${e.clientX - rect.left}px`);
  e.currentTarget.style.setProperty('--sy', `${e.clientY - rect.top}px`);
}

export default function HealthPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [data, setData] = useState<HealthData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [restarting, setRestarting] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      const res = await api<HealthData>('/health/databases');
      setData(res);
      setError('');
    } catch (e: any) {
      setError(e.message || 'Failed to check database health');
    } finally {
      setLoading(false);
      if (manual) window.setTimeout(() => setRefreshing(false), 320);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useVisibilityPolling(() => load(false), 5000, true);

  async function restartDb(db: ManagedDb) {
    setRestarting(db.id);
    try {
      await api(`/services/${db.serviceId}/restart`, {
        method: 'POST',
        body: { environmentId: db.environmentId },
      });
      toast.ok(`Restarted ${db.name}`);
      await load();
    } catch (e: any) {
      toast.err(e.message || 'Restart failed');
    } finally {
      setRestarting(null);
    }
  }

  const pgUptime = data?.control.postgres.startedAt
    ? Math.max(0, (Date.now() - new Date(data.control.postgres.startedAt).getTime()) / 1000)
    : null;

  return (
    <div className="flex h-full text-ink-100">
      <Sidebar mobileOpen={menuOpen} onMobileClose={() => setMenuOpen(false)} />

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <MobileTopBar title="Database Health" onMenu={() => setMenuOpen(true)} />

        <div className="page-enter ios-scroll pb-safe-dock relative flex-1 overflow-y-auto px-4 pt-5 sm:px-8 sm:py-8 md:pb-8">
          <div className="mx-auto max-w-[1160px]">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="mb-1 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-500">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      data?.ok
                        ? 'bg-ok-400 text-ok-400 status-beacon'
                        : error
                          ? 'bg-err-400 text-err-400 status-beacon'
                          : 'bg-warn-400'
                    }`}
                  />
                  Data Stores
                </div>
                <h1 className="font-display text-[32px] font-semibold leading-[1.05] tracking-[-0.035em] text-white sm:text-[36px]">
                  Database Health
                </h1>
                <p className="mt-1.5 text-[13.5px] text-ink-400">
                  Control-plane data stores &amp; managed database probes
                  {data?.checkedAt ? ` · Updated ${timeAgo(data.checkedAt)}` : ''}
                </p>
              </div>
              <button
                onClick={() => void load(true)}
                className="ios-control inline-flex h-9 items-center gap-1.5 rounded-[11px] px-3.5 text-[12px] font-medium text-ink-100"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin-once' : ''}`} /> Refresh
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="animate-pop-in mt-5 flex items-center justify-between gap-3 rounded-[16px] border border-err-400/30 bg-err-950/75 px-4 py-3 text-[13px] text-err-300 backdrop-blur-xl"
              >
                <span className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" /> {error}
                </span>
                <button
                  onClick={() => void load(true)}
                  className="ios-control-danger rounded-[9px] px-3 py-1 text-[12px] font-medium"
                >
                  Retry
                </button>
              </div>
            )}

            {loading && !data ? (
              <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="skeleton h-48 rounded-[20px] border border-white/[0.08]" />
                <div className="skeleton h-48 rounded-[20px] border border-white/[0.08]" />
              </div>
            ) : data ? (
              <>
                {/* Control Plane Cards */}
                <div className="stagger mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div
                    onPointerMove={trackSpotlight}
                    className="spotlight-card rounded-[20px] border border-white/[0.095] bg-ink-850/82 p-5 backdrop-blur-xl"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span className="flex h-10 w-10 items-center justify-center rounded-[12px] border border-info-400/20 bg-info-950/75 text-info-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
                          <Database className="h-5 w-5" />
                        </span>
                        <div>
                          <div className="font-display text-[16px] font-semibold tracking-[-0.015em] text-white">
                            PostgreSQL
                          </div>
                          <div className="text-[11.5px] text-ink-500">
                            State database (DATABASE_URL)
                          </div>
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                          data.control.postgres.status === 'ok'
                            ? 'border-ok-400/25 bg-ok-950/75 text-ok-300'
                            : 'border-err-400/30 bg-err-950/75 text-err-300'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            data.control.postgres.status === 'ok'
                              ? 'bg-ok-400 text-ok-400 status-beacon'
                              : 'bg-err-400'
                          }`}
                        />
                        {data.control.postgres.status === 'ok' ? 'Healthy' : 'Error'}
                      </span>
                    </div>
                    <div className="mt-4 grid grid-cols-3 gap-2.5 text-[12px]">
                      {[
                        ['Latency', `${data.control.postgres.latencyMs ?? '—'} ms`],
                        ['Version', data.control.postgres.version || '—'],
                        ['DB size', formatBytes(data.control.postgres.sizeBytes)],
                        [
                          'Connections',
                          `${data.control.postgres.connections ?? 0}/${data.control.postgres.maxConnections ?? 0}`,
                        ],
                        ['Uptime', formatUptime(pgUptime)],
                        [
                          'Objects',
                          `${data.control.postgres.counts?.projects ?? 0}p · ${data.control.postgres.counts?.services ?? 0}s`,
                        ],
                      ].map(([k, v]) => (
                        <div key={String(k)} className="ios-tile rounded-[12px] p-2.5">
                          <div className="font-mono text-[9.5px] uppercase tracking-[0.09em] text-ink-500">
                            {k}
                          </div>
                          <div className="mt-1 truncate font-mono text-[12.5px] font-medium text-white tabular-nums">
                            {v}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div
                    onPointerMove={trackSpotlight}
                    className="spotlight-card rounded-[20px] border border-white/[0.095] bg-ink-850/82 p-5 backdrop-blur-xl"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span className="flex h-10 w-10 items-center justify-center rounded-[12px] border border-err-400/20 bg-err-950/75 text-err-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)]">
                          <Zap className="h-5 w-5" />
                        </span>
                        <div>
                          <div className="font-display text-[16px] font-semibold tracking-[-0.015em] text-white">
                            Redis
                          </div>
                          <div className="text-[11.5px] text-ink-500">
                            Build queue &amp; live pub/sub (REDIS_URL)
                          </div>
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                          data.control.redis.status === 'ok'
                            ? 'border-ok-400/25 bg-ok-950/75 text-ok-300'
                            : 'border-err-400/30 bg-err-950/75 text-err-300'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            data.control.redis.status === 'ok'
                              ? 'bg-ok-400 text-ok-400 status-beacon'
                              : 'bg-err-400'
                          }`}
                        />
                        {data.control.redis.status === 'ok' ? 'Healthy' : 'Error'}
                      </span>
                    </div>
                    <div className="mt-4 grid grid-cols-3 gap-2.5 text-[12px]">
                      {[
                        ['Ping', `${data.control.redis.latencyMs ?? '—'} ms`],
                        ['Version', data.control.redis.version || '—'],
                        ['Memory', data.control.redis.memoryUsed || '—'],
                        ['Clients', data.control.redis.connectedClients ?? '—'],
                        ['Uptime', formatUptime(data.control.redis.uptimeSeconds)],
                        ['Role', 'Queue + bus'],
                      ].map(([k, v]) => (
                        <div key={String(k)} className="ios-tile rounded-[12px] p-2.5">
                          <div className="font-mono text-[9.5px] uppercase tracking-[0.09em] text-ink-500">
                            {k}
                          </div>
                          <div className="mt-1 truncate font-mono text-[12.5px] font-medium text-white tabular-nums">
                            {v}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Infra chips */}
                <div className="mt-4 flex flex-wrap gap-2.5">
                  <div className="ios-panel inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[12px]">
                    <Server className="h-3.5 w-3.5 text-ink-400" />
                    <span className="text-ink-200">Docker Engine</span>
                    <span
                      className={`font-mono text-[11px] ${
                        data.control.docker.status === 'ok' ? 'text-ok-300' : 'text-err-300'
                      }`}
                    >
                      {data.control.docker.status}
                    </span>
                  </div>
                  <div className="ios-panel inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[12px]">
                    <CheckCircle2
                      className={`h-3.5 w-3.5 ${
                        data.control.cloudflareTunnel === 'running'
                          ? 'text-ok-400'
                          : data.control.cloudflareTunnel === 'disabled'
                            ? 'text-ink-500'
                            : 'text-warn-400'
                      }`}
                    />
                    <span className="text-ink-200">Cloudflare Tunnel</span>
                    <span className="font-mono text-[11px] text-ink-400">
                      {data.control.cloudflareTunnel}
                    </span>
                  </div>
                </div>

                {/* Managed DBs */}
                <div className="mt-8">
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="font-display text-[19px] font-semibold tracking-[-0.025em] text-white">
                      Managed databases{' '}
                      <span className="ml-1 font-mono text-[12px] font-normal text-ink-400 tabular-nums">
                        {data.summary.healthy}/{data.summary.total} healthy
                      </span>
                    </h2>
                  </div>

                  {data.databases.length === 0 ? (
                    <div className="ios-panel rounded-[20px] border-dashed !border-white/[0.14] px-6 py-12 text-center">
                      <Database className="mx-auto h-7 w-7 text-ink-500" />
                      <p className="mt-2.5 font-display text-[15px] font-semibold text-white">
                        No managed databases deployed yet
                      </p>
                      <p className="mt-1 text-[12.5px] text-ink-400">
                        Provision PostgreSQL, Redis, MySQL, or MongoDB from the Templates catalog in one click.
                      </p>
                      <button
                        onClick={() => navigate('/templates')}
                        className="btn-primary btn-sheen mt-4 inline-flex h-10 items-center gap-1.5 rounded-[12px] px-4 text-[12.5px] font-semibold text-ink-950"
                      >
                        Browse templates
                      </button>
                    </div>
                  ) : (
                    <div className="ios-panel ios-scroll overflow-x-auto rounded-[20px]">
                      <table className="w-full min-w-[720px] text-left text-[12.5px]">
                        <thead>
                          <tr className="border-b border-white/[0.08] font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500">
                            <th className="px-4 py-3.5 font-medium">Database</th>
                            <th className="px-4 py-3.5 font-medium">Project / Env</th>
                            <th className="px-4 py-3.5 font-medium">State</th>
                            <th className="px-4 py-3.5 font-medium">Internal Endpoint</th>
                            <th className="px-4 py-3.5 font-medium">Latency</th>
                            <th className="px-4 py-3.5 text-right font-medium">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {data.databases.map((db) => (
                            <tr
                              key={db.id}
                              className="border-t border-white/[0.06] transition hover:bg-white/[0.04]"
                            >
                              <td className="px-4 py-3.5">
                                <div className="font-display font-semibold text-white">{db.name}</div>
                                <div className="font-mono text-[10.5px] text-ink-500">{db.engine}</div>
                              </td>
                              <td className="px-4 py-3.5 text-ink-400">
                                {db.projectName} · {db.environmentName}
                              </td>
                              <td className="px-4 py-3.5">
                                <span
                                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                                    db.state === 'healthy'
                                      ? 'border-ok-400/25 bg-ok-950/75 text-ok-300'
                                      : db.state === 'starting'
                                        ? 'border-warn-400/25 bg-warn-950/75 text-warn-300'
                                        : 'border-err-400/30 bg-err-950/75 text-err-300'
                                  }`}
                                >
                                  {db.state === 'healthy' ? (
                                    <CheckCircle2 className="h-3 w-3" />
                                  ) : (
                                    <XCircle className="h-3 w-3" />
                                  )}
                                  {db.state}
                                </span>
                                {db.error && (
                                  <div className="mt-1 max-w-[200px] truncate text-[10.5px] text-err-300">
                                    {db.error}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3.5 font-mono text-[11.5px] text-ink-200">
                                {db.internalHost}
                              </td>
                              <td className="px-4 py-3.5 font-mono text-ink-300 tabular-nums">
                                {db.latencyMs !== null ? `${db.latencyMs} ms` : '—'}
                              </td>
                              <td className="px-4 py-3.5 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    onClick={() => void restartDb(db)}
                                    disabled={restarting === db.id}
                                    title="Restart database"
                                    className="ios-control inline-flex h-8 items-center gap-1.5 rounded-[9px] px-2.5 text-[11.5px] font-medium text-ink-200 disabled:opacity-40"
                                  >
                                    <RotateCw
                                      className={`h-3 w-3 ${restarting === db.id ? 'animate-spin' : ''}`}
                                    />
                                    Restart
                                  </button>
                                  <button
                                    onClick={() =>
                                      navigate(
                                        `/projects/${db.projectId}?env=${db.environmentId}&service=${db.serviceId}`
                                      )
                                    }
                                    className="ios-control inline-flex h-8 items-center gap-1.5 rounded-[9px] px-2.5 text-[11.5px] font-medium text-white"
                                  >
                                    Open <ExternalLink className="h-3 w-3" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </div>
        </div>
      </main>
    </div>
  );
}
