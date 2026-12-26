import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Database,
  ExternalLink,
  HardDrive,
  RefreshCw,
  Server,
  XCircle,
  Zap,
} from 'lucide-react';
import { api, formatBytes, timeAgo } from '../api';
import type { Project } from '../types';
import Sidebar, { MobileTopBar } from '../components/Sidebar';

interface PgHealth {
  status: 'ok' | 'error';
  latencyMs?: number;
  version?: string;
  sizeBytes?: number;
  connections?: number;
  maxConnections?: number;
  startedAt?: string;
  counts?: { projects: number; services: number; deployments: number };
  error?: string;
}

interface RedisHealth {
  status: 'ok' | 'error';
  latencyMs?: number;
  version?: string | null;
  memoryUsed?: string | null;
  connectedClients?: number | null;
  uptimeSeconds?: number | null;
  error?: string;
}

interface DbRow {
  id: string;
  serviceId: string;
  projectId: string;
  projectName: string;
  environmentId: string;
  environmentName: string;
  name: string;
  engine: string;
  image?: string | null;
  port?: number | null;
  hostPort?: number | null;
  internalHost: string;
  state: 'healthy' | 'starting' | 'unhealthy' | 'stopped' | 'not_deployed';
  deploymentStatus: string;
  containerName?: string | null;
  containerState?: string | null;
  containerRunning: boolean;
  reachable?: boolean | null;
  latencyMs?: number | null;
  lastDeployedAt?: string | null;
}

interface HealthData {
  ok: boolean;
  checkedAt: string;
  control: {
    postgres: PgHealth;
    redis: RedisHealth;
    docker: { status: string; error?: string };
    cloudflareTunnel: string;
  };
  databases: DbRow[];
  summary: { total: number; healthy: number; unhealthy: number; starting: number; stopped: number };
}

const STATE_STYLE: Record<
  DbRow['state'],
  { label: string; dot: string; text: string; bg: string }
> = {
  healthy: { label: 'Healthy', dot: 'bg-ok-400', text: 'text-ok-400', bg: 'bg-ok-950' },
  starting: { label: 'Starting', dot: 'bg-info-400 animate-breathe', text: 'text-info-300', bg: 'bg-info-950' },
  unhealthy: { label: 'Unhealthy', dot: 'bg-err-400', text: 'text-err-300', bg: 'bg-err-950' },
  stopped: { label: 'Stopped', dot: 'bg-warn-400', text: 'text-warn-300', bg: 'bg-warn-950' },
  not_deployed: { label: 'Not deployed', dot: 'bg-ink-500', text: 'text-ink-400', bg: 'bg-ink-800' },
};

function uptimeSince(iso?: string | null): string {
  if (!iso) return '—';
  const start = new Date(iso).getTime();
  if (Number.isNaN(start)) return '—';
  const s = Math.max(0, Math.floor((Date.now() - start) / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

function StatusPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] font-medium ${
        ok ? 'bg-ok-950 text-ok-400' : 'bg-err-950 text-err-300'
      }`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${ok ? 'bg-ok-400' : 'bg-err-400'}`} />
      {label}
    </span>
  );
}

function Metric({ label, value, mono = true }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="rounded-[10px] border border-ink-700 bg-ink-800/60 px-3 py-2.5">
      <div className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-500">{label}</div>
      <div
        className={`mt-1 truncate text-[13px] font-medium text-ink-100 ${mono ? 'font-mono tabular-nums text-[12px]' : ''}`}
      >
        {value}
      </div>
    </div>
  );
}

export default function HealthPage({ onLogout }: { onLogout: () => void }) {
  const navigate = useNavigate();
  const [data, setData] = useState<HealthData | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [me, setMe] = useState<{ user: string; lastLogin: { username: string; at: string } | null } | null>(null);
  const [error, setError] = useState('');
  const [spinning, setSpinning] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await api<HealthData>('/health/databases'));
      setError('');
    } catch (err: any) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    api<Project[]>('/projects')
      .then(setProjects)
      .catch(() => {});
    api('/auth/me')
      .then(setMe)
      .catch(() => {});
  }, []);

  async function refresh() {
    setSpinning(true);
    await load();
    setTimeout(() => setSpinning(false), 450);
  }

  async function logout() {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      /* ignore */
    }
    onLogout();
  }

  const pg = data?.control.postgres;
  const rd = data?.control.redis;
  const allOk = data?.ok ?? false;

  return (
    <div className="flex h-full overflow-hidden bg-ink-900">
      <Sidebar
        active="health"
        projects={projects}
        me={me}
        onNewProject={() => {
          setMenuOpen(false);
          navigate('/');
        }}
        onLogout={logout}
        mobileOpen={menuOpen}
        onMobileClose={() => setMenuOpen(false)}
      />

      <main className="relative flex flex-1 flex-col overflow-hidden">
        <MobileTopBar onMenu={() => setMenuOpen(true)} />
        <div className="relative flex-1 overflow-y-auto">
        <div className="nebula" />
        <div className="relative mx-auto max-w-[1240px] px-4 py-5 sm:px-6 sm:py-7 lg:px-8 lg:py-8">
          <div className="animate-fade-in flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="font-display text-[24px] font-semibold leading-[1.12] tracking-[-0.02em] text-ink-100 sm:text-[28px]">
                Database Health
              </h1>
              <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-ink-400">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    data ? (allOk ? 'bg-ok-400' : 'bg-err-400') : 'bg-ink-500'
                  } ${data && !allOk ? '' : 'status-pulse'}`}
                />
                Control-plane data stores and managed database services
                {data && (
                  <>
                    <span className="text-ink-600">·</span>
                    <span className="tabular-nums text-ink-500">Updated {timeAgo(data.checkedAt)}</span>
                  </>
                )}
              </p>
            </div>
            <button
              onClick={refresh}
              className="flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] border border-ink-700 bg-ink-850 px-3.5 text-[13px] text-ink-200 transition-colors duration-150 hover:border-ink-600 hover:bg-ink-800"
            >
              <RefreshCw size={14} className={spinning ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>

          {error && (
            <div className="animate-pop-in mt-4 rounded-lg border border-err-400/30 bg-err-950 px-3.5 py-2.5 text-[13px] text-err-300">
              {error}
            </div>
          )}

          {!data ? (
            <div className="mt-6 grid gap-4 lg:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-[150px] rounded-[14px] border border-ink-700 bg-ink-850 p-4">
                  <div className="skeleton h-3 w-24 rounded" />
                  <div className="skeleton mt-3 h-7 w-28 rounded" />
                  <div className="skeleton mt-4 h-3 w-40 rounded" />
                </div>
              ))}
            </div>
          ) : (
            <>
              {/* Summary tiles */}
              <div className="stagger mt-6 grid gap-4 lg:grid-cols-3">
                <div
                  className="rounded-[14px] border border-ink-700 bg-ink-850 p-4 transition-colors duration-200 hover:border-ink-600"
                  style={{ animationDelay: '0ms' }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-500">
                      Control-plane PostgreSQL
                    </div>
                    <StatusPill ok={pg?.status === 'ok'} label={pg?.status === 'ok' ? 'Online' : 'Down'} />
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-display text-[26px] font-semibold leading-[1.1] tabular-nums tracking-[-0.02em] text-ink-100">
                      {pg?.status === 'ok' ? `${pg.latencyMs ?? 0} ms` : '—'}
                    </span>
                    <span className="text-[12px] text-ink-400">query latency</span>
                  </div>
                  <div className="mt-2 truncate text-[11px] text-ink-500">
                    {pg?.status === 'ok'
                      ? `${pg.version || 'PostgreSQL'} · ${formatBytes(pg.sizeBytes)} · ${pg.connections}/${pg.maxConnections} connections`
                      : pg?.error || 'Cannot reach the control-plane database'}
                  </div>
                </div>

                <div
                  className="rounded-[14px] border border-ink-700 bg-ink-850 p-4 transition-colors duration-200 hover:border-ink-600"
                  style={{ animationDelay: '60ms' }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-500">
                      Redis queue
                    </div>
                    <StatusPill ok={rd?.status === 'ok'} label={rd?.status === 'ok' ? 'Online' : 'Down'} />
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-display text-[26px] font-semibold leading-[1.1] tabular-nums tracking-[-0.02em] text-ink-100">
                      {rd?.status === 'ok' ? `${rd.latencyMs ?? 0} ms` : '—'}
                    </span>
                    <span className="text-[12px] text-ink-400">ping latency</span>
                  </div>
                  <div className="mt-2 truncate text-[11px] text-ink-500">
                    {rd?.status === 'ok'
                      ? `Redis ${rd.version || ''} · ${rd.memoryUsed || '—'} · ${rd.connectedClients ?? 0} clients`
                      : rd?.error || 'Cannot reach Redis'}
                  </div>
                </div>

                <div
                  className="rounded-[14px] border border-ink-700 bg-ink-850 p-4 transition-colors duration-200 hover:border-ink-600"
                  style={{ animationDelay: '120ms' }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-500">
                      Managed databases
                    </div>
                    <span className="flex items-center gap-1.5 text-[12px] font-medium text-ink-400">
                      <Database size={13} /> {data.summary.healthy}/{data.summary.total} healthy
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2">
                    <span className="font-display text-[26px] font-semibold leading-[1.1] tabular-nums tracking-[-0.02em] text-ink-100">
                      {data.summary.total === 0
                        ? '—'
                        : data.summary.unhealthy > 0
                          ? `${data.summary.unhealthy} failing`
                          : data.summary.starting > 0
                            ? `${data.summary.starting} starting`
                            : 'All healthy'}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-500">
                    <span>{data.summary.healthy} healthy</span>
                    {data.summary.starting > 0 && <span>{data.summary.starting} starting</span>}
                    {data.summary.unhealthy > 0 && <span className="text-err-300">{data.summary.unhealthy} unhealthy</span>}
                    {data.summary.stopped > 0 && <span>{data.summary.stopped} stopped</span>}
                  </div>
                </div>
              </div>

              {/* Control plane */}
              <div className="mt-8 flex items-center gap-2 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-500">
                <Server size={12} /> Control plane
              </div>
              <div className="mt-3 grid gap-4 lg:grid-cols-2">
                <div className="animate-pop-in rounded-[14px] border border-ink-700 bg-ink-850 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-ink-700 bg-ink-800 text-info-300">
                        <Database size={15} />
                      </span>
                      <div>
                        <div className="text-[14px] font-semibold text-ink-100">PostgreSQL</div>
                        <div className="text-[11px] text-ink-500">RailClone state database (DATABASE_URL)</div>
                      </div>
                    </div>
                    <StatusPill ok={pg?.status === 'ok'} label={pg?.status === 'ok' ? 'Healthy' : 'Error'} />
                  </div>
                  {pg?.status === 'ok' ? (
                    <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                      <Metric label="Latency" value={`${pg.latencyMs ?? 0} ms`} />
                      <Metric label="Version" value={pg.version || '—'} />
                      <Metric label="Database size" value={formatBytes(pg.sizeBytes)} />
                      <Metric label="Connections" value={`${pg.connections ?? 0} / ${pg.maxConnections ?? 0}`} />
                      <Metric label="Uptime" value={uptimeSince(pg.startedAt)} />
                      <Metric
                        label="Objects"
                        value={`${pg.counts?.projects ?? 0}p · ${pg.counts?.services ?? 0}s · ${pg.counts?.deployments ?? 0}d`}
                      />
                    </div>
                  ) : (
                    <div className="mt-4 flex items-start gap-2 rounded-lg border border-err-400/25 bg-err-950 px-3 py-2 text-[12px] text-err-300">
                      <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                      <span className="break-words">{pg?.error || 'Database check failed.'}</span>
                    </div>
                  )}
                </div>

                <div className="animate-pop-in rounded-[14px] border border-ink-700 bg-ink-850 p-4" style={{ animationDelay: '60ms' }}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-ink-700 bg-ink-800 text-err-300">
                        <Zap size={15} />
                      </span>
                      <div>
                        <div className="text-[14px] font-semibold text-ink-100">Redis</div>
                        <div className="text-[11px] text-ink-500">Build queue and live log pub/sub (REDIS_URL)</div>
                      </div>
                    </div>
                    <StatusPill ok={rd?.status === 'ok'} label={rd?.status === 'ok' ? 'Healthy' : 'Error'} />
                  </div>
                  {rd?.status === 'ok' ? (
                    <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                      <Metric label="Ping" value={`${rd.latencyMs ?? 0} ms`} />
                      <Metric label="Version" value={rd.version || '—'} />
                      <Metric label="Memory used" value={rd.memoryUsed || '—'} />
                      <Metric label="Clients" value={`${rd.connectedClients ?? 0}`} />
                      <Metric label="Uptime" value={rd.uptimeSeconds != null ? uptimeSince(new Date(Date.now() - rd.uptimeSeconds * 1000).toISOString()) : '—'} />
                      <Metric label="Mode" value="Queue + pub/sub" mono={false} />
                    </div>
                  ) : (
                    <div className="mt-4 flex items-start gap-2 rounded-lg border border-err-400/25 bg-err-950 px-3 py-2 text-[12px] text-err-300">
                      <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                      <span className="break-words">{rd?.error || 'Redis check failed.'}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Infrastructure chips */}
              <div className="mt-4 flex flex-wrap items-center gap-2 text-[12px]">
                <span className="flex items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-850 px-2.5 py-1.5 text-ink-400">
                  {data.control.docker.status === 'ok' ? (
                    <CheckCircle2 size={13} className="text-ok-400" />
                  ) : (
                    <XCircle size={13} className="text-err-400" />
                  )}
                  Docker Engine
                  <span className="text-ink-500">· {data.control.docker.status}</span>
                </span>
                <span className="flex items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-850 px-2.5 py-1.5 text-ink-400">
                  {data.control.cloudflareTunnel === 'running' ? (
                    <CheckCircle2 size={13} className="text-ok-400" />
                  ) : (
                    <Clock size={13} className="text-ink-500" />
                  )}
                  Cloudflare Tunnel
                  <span className="text-ink-500">· {data.control.cloudflareTunnel}</span>
                </span>
              </div>

              {/* Managed databases */}
              <div className="mt-8 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-500">
                  <HardDrive size={12} /> Managed database services
                  <span className="rounded-md bg-ink-800 px-1.5 py-0.5 normal-case tracking-normal text-ink-400">
                    {data.summary.total}
                  </span>
                </div>
                <span className="text-[11px] text-ink-500">Live check every 5s</span>
              </div>

              {data.databases.length === 0 ? (
                <div className="relative mt-3 overflow-hidden rounded-[14px] border border-dashed border-ink-700 py-14 text-center">
                  <div className="canvas-dots opacity-60" />
                  <div className="relative flex flex-col items-center">
                    <div className="node-card flex h-12 w-12 items-center justify-center rounded-xl border border-ink-700 bg-ink-850 text-info-300">
                      <Database size={20} />
                    </div>
                    <div className="mt-4 text-[15px] font-semibold text-ink-100">No database services yet</div>
                    <p className="mt-1 max-w-sm text-[12px] leading-5 text-ink-400">
                      Add a PostgreSQL, Redis, MySQL or MongoDB service from a project canvas to see its health here.
                    </p>
                    <button
                      onClick={() => navigate('/')}
                      className="btn-primary mt-4 flex h-9 items-center gap-1.5 rounded-[10px] px-3.5 text-[13px] font-semibold text-white"
                    >
                      Open projects
                    </button>
                  </div>
                </div>
              ) : (
                <div className="stagger mt-3 overflow-hidden rounded-[14px] border border-ink-700 bg-ink-850">
                  {data.databases.map((db, idx) => {
                    const st = STATE_STYLE[db.state];
                    const isRedis = db.engine === 'Redis';
                    return (
                      <div
                        key={db.id}
                        style={{ animationDelay: `${Math.min(idx, 8) * 40}ms` }}
                        className="flex flex-wrap items-center gap-3 border-b border-ink-800 px-4 py-3 transition-colors duration-150 last:border-b-0 hover:bg-ink-800/50 sm:flex-nowrap"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-ink-700 bg-ink-800 text-info-300">
                          {isRedis ? <Zap size={16} /> : <Database size={16} />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-[13px] font-semibold text-ink-100">{db.name}</span>
                            <span className="shrink-0 rounded-md border border-ink-700 bg-ink-800 px-1.5 py-0.5 text-[10px] text-ink-400">
                              {db.engine}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-ink-500">
                            {db.projectName} / {db.environmentName} · {db.image || '—'}
                          </div>
                        </div>

                        <div className="hidden min-w-0 flex-col text-right md:flex">
                          <span className="truncate font-mono text-[11px] text-ink-300">
                            {db.hostPort ? `127.0.0.1:${db.hostPort}` : db.internalHost}
                          </span>
                          <span className="mt-0.5 truncate text-[11px] text-ink-500">
                            {db.reachable === true
                              ? `TCP ok · ${db.latencyMs ?? 0} ms`
                              : db.reachable === false
                                ? 'TCP probe failed'
                                : db.containerRunning
                                  ? 'Container running'
                                  : db.containerState
                                    ? `Container ${db.containerState}`
                                    : 'No container'}
                          </span>
                        </div>

                        <div className="hidden w-[86px] shrink-0 text-right text-[11px] tabular-nums text-ink-500 lg:block">
                          {timeAgo(db.lastDeployedAt)}
                        </div>

                        <span
                          className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-medium ${st.bg} ${st.text}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
                          {st.label}
                        </span>

                        <button
                          onClick={() => navigate(`/projects/${db.projectId}`)}
                          title="Open project"
                          className="flex h-7 shrink-0 items-center gap-1 rounded-lg border border-ink-700 bg-ink-900 px-2 text-[11px] text-ink-300 transition-colors duration-150 hover:border-ink-600 hover:text-ink-100"
                        >
                          <ExternalLink size={11} /> Open
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="mt-8 flex items-center gap-2 text-[11px] text-ink-500">
                <Activity size={12} /> Probes run from the API process: SQL query for PostgreSQL, PING for Redis, TCP connect for managed databases.
              </div>
            </>
          )}
        </div>
        </div>
      </main>
    </div>
  );
}
