import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Box,
  Cpu,
  Database,
  HardDrive,
  Loader2,
  MemoryStick,
  Network,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api, formatBytes, statusStyle, timeAgo } from '../api';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import Sidebar, { MobileTopBar } from '../components/Sidebar';
import DoctorPanel from '../components/DoctorPanel';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useToast } from '../components/Toast';

interface ObsService {
  id: string;
  name: string;
  projectId: string;
  projectName: string;
  environmentId: string;
  environmentName: string;
  status: string;
  cpu: number;
  memUsed: number;
  memLimit: number;
  cpuLimit: number | null;
  netRx: number;
  netTx: number;
  restarts: number;
  running: boolean;
}

interface ObsData {
  services: ObsService[];
  summary: {
    total: number;
    running: number;
    byStatus: Record<string, number>;
    cpuTotal: number;
    memTotal: number;
  };
  checkedAt: string;
}

interface UsageData {
  counts: Record<string, number>;
  byStatus: Array<{ status: string; count: number }>;
  projects: Array<{ id: string; name: string; services: number; active: number; deployments: number }>;
}

interface SystemInfo {
  docker: {
    containers: { total: number; running: number; managed: number; bytes: number };
    images: { total: number; bytes: number; reclaimableBytes: number };
    volumes: { total: number; bytes: number };
    networks: { total: number; managed: number };
    buildCacheBytes: number;
  };
  database: { bytes: number; buildLogRows: number; metricsRows: number };
}

type ObsTab = 'services' | 'doctor' | 'system' | 'usage';

export default function ObservabilityPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const toast = useToast();
  const initialTab = (() => {
    const t = searchParams.get('tab');
    return t === 'doctor' || t === 'system' || t === 'usage' ? t : 'services';
  })();
  const [tab, setTab] = useState<ObsTab>(initialTab);
  const [doctorWarnings, setDoctorWarnings] = useState<number>(0);
  const [data, setData] = useState<ObsData | null>(null);
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [sysInfo, setSysInfo] = useState<SystemInfo | null>(null);
  const [sort, setSort] = useState<'project' | 'cpu' | 'mem' | 'restarts'>('project');
  const [search, setSearch] = useState('');
  const [pruneOpen, setPruneOpen] = useState(false);
  const [pruning, setPruning] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const selectTab = (next: ObsTab) => {
    setTab(next);
    const params = new URLSearchParams(searchParams);
    if (next === 'services') params.delete('tab');
    else params.set('tab', next);
    setSearchParams(params, { replace: true });
  };

  useEffect(() => {
    const t = searchParams.get('tab');
    if (t === 'doctor' || t === 'system' || t === 'usage') setTab(t);
    else if (!t) setTab('services');
  }, [searchParams]);

  const load = useCallback(async () => {
    try {
      const [obs, usg] = await Promise.all([
        api<ObsData>('/observability'),
        api<UsageData>('/usage'),
      ]);
      setData(obs);
      setUsage(usg);
    } catch {
      /* ignore */
    }
  }, []);

  const loadSystem = useCallback(async () => {
    try {
      setSysInfo(await api<SystemInfo>('/system/info'));
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void load();
    void loadSystem();
    api<{ warnings?: unknown[] }>('/system/doctor')
      .then((res) => setDoctorWarnings(res.warnings?.length || 0))
      .catch(() => {});
  }, [load, loadSystem]);

  useVisibilityPolling(load, 5000, tab === 'services' || tab === 'usage');

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (data?.services || []).filter(
      (s) => !q || `${s.name} ${s.projectName} ${s.status}`.toLowerCase().includes(q)
    );
    return [...list].sort((a, b) => {
      if (sort === 'cpu') return b.cpu - a.cpu;
      if (sort === 'mem') return b.memUsed - a.memUsed;
      if (sort === 'restarts') return b.restarts - a.restarts;
      return `${a.projectName}/${a.name}`.localeCompare(`${b.projectName}/${b.name}`);
    });
  }, [data, search, sort]);

  // Fixed Avg CPU denominator: divide by running services, not total services.
  const avgCpu =
    data && data.summary.running > 0 ? data.summary.cpuTotal / data.summary.running : 0;

  async function runPrune() {
    setPruning(true);
    try {
      const res = await api<any>('/system/prune', { method: 'POST' });
      toast.ok(
        `Reclaimed ${formatBytes(res.imagesReclaimedBytes)} (${res.imagesDeleted} images, ${res.networksDeleted} networks, ${res.buildLogsDeleted} old logs)`
      );
      setPruneOpen(false);
      await loadSystem();
    } catch (e: any) {
      toast.err(e.message || 'Prune failed');
    } finally {
      setPruning(false);
    }
  }

  return (
    <div className="flex h-full text-ink-100">
      <Sidebar mobileOpen={menuOpen} onMobileClose={() => setMenuOpen(false)} />

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <MobileTopBar title="Observability" onMenu={() => setMenuOpen(true)} />

        <div className="page-enter relative flex-1 overflow-y-auto px-4 pb-28 pt-5 sm:px-8 sm:py-8 md:pb-8">
          <div className="mx-auto max-w-[1160px]">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="font-display text-[28px] font-semibold tracking-[-0.025em] text-ink-100 sm:text-[32px]">
                  Observability
                </h1>
                <p className="mt-1 text-[13px] text-ink-400">
                  Live container telemetry, Docker storage footprint, and workspace resource rollups.
                  {data?.checkedAt ? ` · Updated ${timeAgo(data.checkedAt)}` : ''}
                </p>
              </div>
              <button
                onClick={() => {
                  void load();
                  void loadSystem();
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-[9px] border border-ink-700 bg-ink-850 px-3 text-[12px] text-ink-200 hover:bg-ink-800"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Refresh
              </button>
            </div>

            {/* Summary KPIs */}
            <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-[12px] border border-ink-700 bg-ink-850 p-4">
                <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-500">
                  Services
                </div>
                <div className="mt-1.5 font-display text-[26px] font-semibold leading-none tabular-nums">
                  {data?.summary.total ?? '—'}
                </div>
                <div className="mt-1 text-[11px] text-ink-500">
                  {data?.summary.running ?? 0} running
                </div>
              </div>
              <div className="rounded-[12px] border border-ink-700 bg-ink-850 p-4">
                <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-500">
                  Avg CPU (running)
                </div>
                <div className="mt-1.5 font-display text-[26px] font-semibold leading-none tabular-nums">
                  {avgCpu.toFixed(2)}%
                </div>
                <div className="mt-1 text-[11px] text-ink-500">
                  Total {data?.summary.cpuTotal.toFixed(2) ?? '0.00'}%
                </div>
              </div>
              <div className="rounded-[12px] border border-ink-700 bg-ink-850 p-4">
                <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-500">
                  Memory in use
                </div>
                <div className="mt-1.5 font-display text-[26px] font-semibold leading-none tabular-nums">
                  {formatBytes(data?.summary.memTotal)}
                </div>
                <div className="mt-1 text-[11px] text-ink-500">Working set across live containers</div>
              </div>
              <div className="rounded-[12px] border border-ink-700 bg-ink-850 p-4">
                <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-500">
                  Reclaimable images
                </div>
                <div className="mt-1.5 font-display text-[26px] font-semibold leading-none tabular-nums">
                  {formatBytes(sysInfo?.docker.images.reclaimableBytes)}
                </div>
                <div className="mt-1 text-[11px] text-ink-500">
                  {sysInfo?.docker.images.total ?? 0} total images
                </div>
              </div>
            </div>

            {/* Tabs */}
            <div className="mt-6 flex gap-6 overflow-x-auto whitespace-nowrap border-b border-white/[0.08]">
              {[
                { id: 'services' as const, label: 'Live Services' },
                { id: 'doctor' as const, label: 'Dockyard Doctor', badge: doctorWarnings },
                { id: 'system' as const, label: 'System & Storage' },
                { id: 'usage' as const, label: 'Workspace Usage' },
              ].map((t) => (
                <button
                  key={t.id}
                  data-active={tab === t.id}
                  onClick={() => selectTab(t.id)}
                  className={`tab-underline relative inline-flex shrink-0 items-center gap-1.5 pb-3 text-[13px] font-medium transition ${
                    tab === t.id ? 'text-white' : 'text-ink-400 hover:text-ink-200'
                  }`}
                >
                  {t.id === 'doctor' && <ShieldCheck className="h-3.5 w-3.5" />}
                  {t.label}
                  {typeof t.badge === 'number' && t.badge > 0 && (
                    <span className="rounded-full border border-warn-400/35 bg-warn-950 px-1.5 py-0.5 font-mono text-[9.5px] leading-none text-warn-300">
                      {t.badge}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {tab === 'doctor' && <DoctorPanel onWarningsCount={setDoctorWarnings} />}

            {tab === 'services' && (
              <div className="mt-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="relative w-full sm:w-[240px]">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-500" />
                    <input
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Filter services…"
                      className="h-8 w-full rounded-[8px] border border-ink-700 bg-ink-850 pl-8 pr-2.5 text-[12px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                    />
                  </div>
                  <div className="flex rounded-[8px] border border-ink-700 bg-ink-950 p-0.5 text-[11px]">
                    {(
                      [
                        ['project', 'By project'],
                        ['cpu', 'By CPU'],
                        ['mem', 'By memory'],
                        ['restarts', 'Restarts'],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        onClick={() => setSort(k)}
                        className={`rounded-[6px] px-2.5 py-1 font-medium transition ${
                          sort === k ? 'bg-ink-750 text-ink-100' : 'text-ink-500 hover:text-ink-200'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="overflow-x-auto rounded-[12px] border border-ink-700 bg-ink-850">
                  <table className="w-full min-w-[680px] text-left text-[12.5px]">
                    <thead>
                      <tr className="border-b border-ink-700 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-500">
                        <th className="px-4 py-3 font-medium">Service</th>
                        <th className="px-4 py-3 font-medium">Project</th>
                        <th className="px-4 py-3 font-medium">CPU</th>
                        <th className="px-4 py-3 font-medium">Memory</th>
                        <th className="px-4 py-3 font-medium">Network</th>
                        <th className="px-4 py-3 text-right font-medium">Restarts</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-10 text-center text-ink-500">
                            No services found.
                          </td>
                        </tr>
                      ) : (
                        rows.map((s) => {
                          const st = statusStyle(s.status);
                          const memPct =
                            s.memLimit > 0 ? Math.min(100, (s.memUsed / s.memLimit) * 100) : 0;
                          return (
                            <tr
                              key={s.id}
                              onClick={() =>
                                navigate(
                                  `/projects/${s.projectId}?env=${s.environmentId}&service=${s.id}&tab=metrics`
                                )
                              }
                              className="cursor-pointer border-t border-ink-700/60 transition hover:bg-ink-800/80"
                            >
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-2.5">
                                  <span className={`h-2 w-2 rounded-full ${st.dot}`} />
                                  <div>
                                    <div className="font-medium text-ink-100">{s.name}</div>
                                    <div className={`text-[10.5px] ${st.text}`}>{st.label}</div>
                                  </div>
                                </div>
                              </td>
                              <td className="px-4 py-3 text-ink-400">
                                {s.projectName}{' '}
                                <span className="text-[11px] text-ink-500">· {s.environmentName}</span>
                              </td>
                              <td className="px-4 py-3 font-mono text-ink-200 tabular-nums">
                                <span className="inline-flex items-center gap-1">
                                  <Cpu className="h-3 w-3 text-brand-300" />
                                  {s.cpu.toFixed(2)}%
                                </span>
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-2 font-mono text-[12px] text-ink-200 tabular-nums">
                                  <MemoryStick className="h-3 w-3 text-ok-300" />
                                  <span>{formatBytes(s.memUsed)}</span>
                                  {s.memLimit > 0 && (
                                    <span className="text-[10px] text-ink-500">
                                      ({memPct.toFixed(0)}%)
                                    </span>
                                  )}
                                </div>
                                {s.memLimit > 0 && (
                                  <div className="mt-1 h-1 w-28 overflow-hidden rounded-full bg-ink-750">
                                    <div
                                      className={`h-full rounded-full ${
                                        memPct > 85 ? 'bg-err-400' : memPct > 65 ? 'bg-warn-400' : 'bg-ok-400'
                                      }`}
                                      style={{ width: `${Math.max(2, memPct)}%` }}
                                    />
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3 font-mono text-[11px] text-ink-400 tabular-nums">
                                ↓ {formatBytes(s.netRx)} · ↑ {formatBytes(s.netTx)}
                              </td>
                              <td className="px-4 py-3 text-right font-mono text-ink-300 tabular-nums">
                                {s.restarts}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {tab === 'system' && (
              <div className="mt-5 space-y-5">
                {sysInfo ? (
                  <>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      {[
                        {
                          label: 'Containers',
                          value: `${sysInfo.docker.containers.running}/${sysInfo.docker.containers.total}`,
                          sub: `${sysInfo.docker.containers.managed} managed · ${formatBytes(sysInfo.docker.containers.bytes)}`,
                          icon: Box,
                        },
                        {
                          label: 'Images',
                          value: sysInfo.docker.images.total,
                          sub: `${formatBytes(sysInfo.docker.images.bytes)} total`,
                          icon: HardDrive,
                        },
                        {
                          label: 'Volumes',
                          value: sysInfo.docker.volumes.total,
                          sub: `${formatBytes(sysInfo.docker.volumes.bytes)} used`,
                          icon: Database,
                        },
                        {
                          label: 'Networks',
                          value: sysInfo.docker.networks.total,
                          sub: `${sysInfo.docker.networks.managed} Dockyard nets`,
                          icon: Network,
                        },
                      ].map((card) => {
                        const Icon = card.icon;
                        return (
                          <div
                            key={card.label}
                            className="rounded-[12px] border border-ink-700 bg-ink-850 p-4"
                          >
                            <div className="flex items-center justify-between text-ink-500">
                              <span className="font-mono text-[10px] uppercase tracking-[0.08em]">
                                {card.label}
                              </span>
                              <Icon className="h-4 w-4" />
                            </div>
                            <div className="mt-2 font-display text-[26px] font-semibold leading-none text-ink-100 tabular-nums">
                              {card.value}
                            </div>
                            <div className="mt-1.5 text-[11px] text-ink-500">{card.sub}</div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 rounded-[14px] border border-ink-700 bg-ink-850 p-5">
                      <div>
                        <h3 className="text-[14.5px] font-semibold text-ink-100">
                          Storage &amp; Maintenance
                        </h3>
                        <p className="mt-1 text-[12.5px] text-ink-400">
                          Control-plane DB: <strong className="text-ink-200">{formatBytes(sysInfo.database.bytes)}</strong>{' '}
                          ({sysInfo.database.buildLogRows.toLocaleString()} build log rows ·{' '}
                          {sysInfo.database.metricsRows.toLocaleString()} metric samples). Build cache:{' '}
                          <strong className="text-ink-200">{formatBytes(sysInfo.docker.buildCacheBytes)}</strong>.
                        </p>
                      </div>
                      <button
                        onClick={() => setPruneOpen(true)}
                        className="inline-flex h-9 items-center gap-2 rounded-[9px] border border-warn-400/35 bg-warn-950 px-3.5 text-[12.5px] font-medium text-warn-300 transition hover:bg-warn-400/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Prune unused resources
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="skeleton h-40 rounded-[14px]" />
                )}
              </div>
            )}

            {tab === 'usage' && usage && (
              <div className="mt-5 space-y-5">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    ['Projects', usage.counts.projects],
                    ['Environments', usage.counts.environments],
                    ['Volumes', usage.counts.volumes],
                    ['Domains', usage.counts.domains],
                    ['Variables', usage.counts.variables],
                    ['Deployments', usage.counts.deployments],
                    ['Active', usage.counts.activeDeployments],
                    ['Services', usage.counts.services],
                  ].map(([k, v]) => (
                    <div
                      key={String(k)}
                      className="rounded-[12px] border border-ink-700 bg-ink-850 px-4 py-3"
                    >
                      <div className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-500">
                        {k}
                      </div>
                      <div className="mt-1 font-display text-[22px] font-semibold text-ink-100 tabular-nums">
                        {v}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="overflow-hidden rounded-[12px] border border-ink-700 bg-ink-850">
                  <div className="border-b border-ink-700 px-4 py-3 text-[12.5px] font-semibold text-ink-100">
                    Per-project breakdown
                  </div>
                  {usage.projects.map((p, idx) => (
                    <div
                      key={p.id}
                      onClick={() => navigate(`/projects/${p.id}`)}
                      className={`flex cursor-pointer items-center justify-between px-4 py-3 text-[13px] transition hover:bg-ink-800 ${
                        idx > 0 ? 'border-t border-ink-700/60' : ''
                      }`}
                    >
                      <span className="font-medium text-ink-100">{p.name}</span>
                      <span className="text-[12px] text-ink-400 tabular-nums">
                        {p.active}/{p.services} active · {p.deployments} deploys
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </main>

      <ConfirmDialog
        open={pruneOpen}
        title="Prune unused resources?"
        description="Removes dangling Docker images, unused networks, build logs older than 14 days, and metric samples older than 24 hours. Running containers and volumes are NOT touched."
        confirmLabel={pruning ? 'Pruning…' : 'Prune now'}
        busy={pruning}
        onConfirm={() => void runPrune()}
        onCancel={() => setPruneOpen(false)}
      />
      {pruning && (
        <div className="fixed bottom-5 left-5 z-[90] flex items-center gap-2 rounded-[10px] border border-ink-700 bg-ink-850 px-3 py-2 text-[12px] text-ink-200 shadow-lg">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-300" /> Pruning…
        </div>
      )}
    </div>
  );
}
