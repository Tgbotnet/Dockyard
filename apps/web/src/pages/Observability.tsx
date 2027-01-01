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
import IosSegmented from '../components/IosSegmented';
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

function trackSpotlight(e: React.PointerEvent<HTMLElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--sx', `${e.clientX - rect.left}px`);
  e.currentTarget.style.setProperty('--sy', `${e.clientY - rect.top}px`);
}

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
  const [refreshing, setRefreshing] = useState(false);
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

  const refreshAll = async () => {
    setRefreshing(true);
    await Promise.all([load(), loadSystem()]);
    window.setTimeout(() => setRefreshing(false), 320);
  };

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

        <div className="page-enter ios-scroll pb-safe-dock relative flex-1 overflow-y-auto px-4 pt-5 sm:px-8 sm:py-8 md:pb-8">
          <div className="mx-auto max-w-[1160px]">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="mb-1 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-500">
                  <span className="h-1.5 w-1.5 rounded-full bg-ok-400 text-ok-400 status-beacon" />
                  Telemetry
                </div>
                <h1 className="font-display text-[32px] font-semibold leading-[1.05] tracking-[-0.035em] text-white sm:text-[36px]">
                  Observability
                </h1>
                <p className="mt-1.5 text-[13.5px] text-ink-400">
                  Live container telemetry, Docker storage footprint, and workspace resource rollups.
                  {data?.checkedAt ? ` · Updated ${timeAgo(data.checkedAt)}` : ''}
                </p>
              </div>
              <button
                onClick={() => void refreshAll()}
                className="ios-control inline-flex h-9 items-center gap-1.5 rounded-[11px] px-3.5 text-[12px] font-medium text-ink-100"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin-once' : ''}`} /> Refresh
              </button>
            </div>

            {/* Summary KPIs */}
            <div className="stagger mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                {
                  label: 'Services',
                  value: data?.summary.total ?? '—',
                  sub: `${data?.summary.running ?? 0} running`,
                  dot: 'bg-white',
                },
                {
                  label: 'Avg CPU (running)',
                  value: `${avgCpu.toFixed(2)}%`,
                  sub: `Total ${data?.summary.cpuTotal.toFixed(2) ?? '0.00'}%`,
                  dot: 'bg-info-400',
                },
                {
                  label: 'Memory in use',
                  value: formatBytes(data?.summary.memTotal),
                  sub: 'Working set across live containers',
                  dot: 'bg-ok-400',
                },
                {
                  label: 'Reclaimable images',
                  value: formatBytes(sysInfo?.docker.images.reclaimableBytes),
                  sub: `${sysInfo?.docker.images.total ?? 0} total images`,
                  dot: 'bg-warn-400',
                },
              ].map((kpi) => (
                <div
                  key={kpi.label}
                  onPointerMove={trackSpotlight}
                  className="spotlight-card rounded-[18px] border border-white/[0.095] bg-ink-850/82 p-4 backdrop-blur-xl"
                >
                  <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500">
                    <span className={`h-1.5 w-1.5 rounded-full ${kpi.dot}`} />
                    {kpi.label}
                  </div>
                  <div className="mt-2 font-display text-[28px] font-semibold leading-none tracking-[-0.03em] text-white tabular-nums">
                    {kpi.value}
                  </div>
                  <div className="mt-1.5 text-[11px] text-ink-500">{kpi.sub}</div>
                </div>
              ))}
            </div>

            {/* Tabs */}
            <div className="mt-6 flex gap-6 overflow-x-auto whitespace-nowrap border-b border-white/[0.08] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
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
                    <span className="animate-badge-pop rounded-full border border-warn-400/35 bg-warn-950/80 px-1.5 py-0.5 font-mono text-[9.5px] leading-none text-warn-300">
                      {t.badge}
                    </span>
                  )}
                </button>
              ))}
            </div>

            <div key={tab} className="animate-fade-in">
              {tab === 'doctor' && <DoctorPanel onWarningsCount={setDoctorWarnings} />}

              {tab === 'services' && (
                <div className="mt-5">
                  <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="relative w-full sm:w-[250px]">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-500" />
                      <input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Filter services…"
                        className="ios-input h-9 w-full rounded-[11px] pl-9 pr-3 text-[12.5px]"
                      />
                    </div>
                    <IosSegmented<'project' | 'cpu' | 'mem' | 'restarts'>
                      ariaLabel="Sort services"
                      variant="subtle"
                      size="xs"
                      value={sort}
                      onChange={setSort}
                      options={[
                        { value: 'project', label: 'By project' },
                        { value: 'cpu', label: 'By CPU' },
                        { value: 'mem', label: 'By memory' },
                        { value: 'restarts', label: 'Restarts' },
                      ]}
                    />
                  </div>

                  <div className="ios-panel ios-scroll overflow-x-auto rounded-[20px]">
                    <table className="w-full min-w-[680px] text-left text-[12.5px]">
                      <thead>
                        <tr className="border-b border-white/[0.08] font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500">
                          <th className="px-4 py-3.5 font-medium">Service</th>
                          <th className="px-4 py-3.5 font-medium">Project</th>
                          <th className="px-4 py-3.5 font-medium">CPU</th>
                          <th className="px-4 py-3.5 font-medium">Memory</th>
                          <th className="px-4 py-3.5 font-medium">Network</th>
                          <th className="px-4 py-3.5 text-right font-medium">Restarts</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-12 text-center text-ink-500">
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
                                className="cursor-pointer border-t border-white/[0.06] transition hover:bg-white/[0.045]"
                              >
                                <td className="px-4 py-3.5">
                                  <div className="flex items-center gap-2.5">
                                    <span
                                      className={`h-2 w-2 rounded-full ${st.dot} ${
                                        s.status === 'active' ? 'status-beacon text-ok-400' : ''
                                      }`}
                                    />
                                    <div>
                                      <div className="font-display font-semibold text-white">{s.name}</div>
                                      <div className={`text-[10.5px] ${st.text}`}>{st.label}</div>
                                    </div>
                                  </div>
                                </td>
                                <td className="px-4 py-3.5 text-ink-300">
                                  {s.projectName}{' '}
                                  <span className="text-[11px] text-ink-500">· {s.environmentName}</span>
                                </td>
                                <td className="px-4 py-3.5 font-mono text-ink-100 tabular-nums">
                                  <span className="inline-flex items-center gap-1.5">
                                    <Cpu className="h-3.5 w-3.5 text-ink-400" />
                                    {s.cpu.toFixed(2)}%
                                  </span>
                                </td>
                                <td className="px-4 py-3.5">
                                  <div className="flex items-center gap-2 font-mono text-[12px] text-ink-100 tabular-nums">
                                    <MemoryStick className="h-3.5 w-3.5 text-ok-300" />
                                    <span>{formatBytes(s.memUsed)}</span>
                                    {s.memLimit > 0 && (
                                      <span className="text-[10px] text-ink-500">
                                        ({memPct.toFixed(0)}%)
                                      </span>
                                    )}
                                  </div>
                                  {s.memLimit > 0 && (
                                    <div className="mt-1.5 h-1.5 w-32 overflow-hidden rounded-full bg-white/[0.07]">
                                      <div
                                        className={`h-full rounded-full transition-all duration-500 ${
                                          memPct > 85 ? 'bg-err-400' : memPct > 65 ? 'bg-warn-400' : 'bg-ok-400'
                                        }`}
                                        style={{ width: `${Math.max(2, memPct)}%` }}
                                      />
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3.5 font-mono text-[11px] text-ink-400 tabular-nums">
                                  ↓ {formatBytes(s.netRx)} · ↑ {formatBytes(s.netTx)}
                                </td>
                                <td className="px-4 py-3.5 text-right font-mono text-ink-200 tabular-nums">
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
                      <div className="stagger grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
                              onPointerMove={trackSpotlight}
                              className="spotlight-card rounded-[18px] border border-white/[0.095] bg-ink-850/82 p-4 backdrop-blur-xl"
                            >
                              <div className="flex items-center justify-between text-ink-500">
                                <span className="font-mono text-[10px] uppercase tracking-[0.1em]">
                                  {card.label}
                                </span>
                                <Icon className="h-4 w-4 text-ink-400" />
                              </div>
                              <div className="mt-2 font-display text-[28px] font-semibold leading-none tracking-[-0.03em] text-white tabular-nums">
                                {card.value}
                              </div>
                              <div className="mt-1.5 text-[11px] text-ink-500">{card.sub}</div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="ios-panel flex flex-wrap items-center justify-between gap-4 rounded-[20px] p-5">
                        <div>
                          <h3 className="font-display text-[16px] font-semibold text-white">
                            Storage &amp; Maintenance
                          </h3>
                          <p className="mt-1 text-[12.5px] text-ink-400">
                            Control-plane DB:{' '}
                            <strong className="text-ink-100">{formatBytes(sysInfo.database.bytes)}</strong>{' '}
                            ({sysInfo.database.buildLogRows.toLocaleString()} build log rows ·{' '}
                            {sysInfo.database.metricsRows.toLocaleString()} metric samples). Build cache:{' '}
                            <strong className="text-ink-100">{formatBytes(sysInfo.docker.buildCacheBytes)}</strong>.
                          </p>
                        </div>
                        <button
                          onClick={() => setPruneOpen(true)}
                          className="inline-flex h-10 items-center gap-2 rounded-[12px] border border-warn-400/35 bg-warn-950/75 px-4 text-[12.5px] font-medium text-warn-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition hover:border-warn-400/55 hover:bg-warn-400/15"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Prune unused resources
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="skeleton h-40 rounded-[20px] border border-white/[0.08]" />
                  )}
                </div>
              )}

              {tab === 'usage' && usage && (
                <div className="mt-5 space-y-5">
                  <div className="stagger grid grid-cols-2 gap-3 sm:grid-cols-4">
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
                        onPointerMove={trackSpotlight}
                        className="spotlight-card rounded-[16px] border border-white/[0.095] bg-ink-850/82 px-4 py-3.5 backdrop-blur-xl"
                      >
                        <div className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500">
                          {k}
                        </div>
                        <div className="mt-1.5 font-display text-[24px] font-semibold leading-none text-white tabular-nums">
                          {v}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="ios-panel overflow-hidden rounded-[20px]">
                    <div className="border-b border-white/[0.08] px-4 py-3.5 font-display text-[13.5px] font-semibold text-white">
                      Per-project breakdown
                    </div>
                    {usage.projects.map((p, idx) => (
                      <div
                        key={p.id}
                        onClick={() => navigate(`/projects/${p.id}`)}
                        className={`flex cursor-pointer items-center justify-between px-4 py-3.5 text-[13px] transition hover:bg-white/[0.05] ${
                          idx > 0 ? 'border-t border-white/[0.065]' : ''
                        }`}
                      >
                        <span className="font-display font-semibold text-white">{p.name}</span>
                        <span className="font-mono text-[11.5px] text-ink-400 tabular-nums">
                          {p.active}/{p.services} active · {p.deployments} deploys
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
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
        <div className="ios-sheet fixed bottom-[max(88px,calc(76px+env(safe-area-inset-bottom)))] left-5 z-[90] flex items-center gap-2 rounded-full px-3.5 py-2 text-[12px] text-white md:bottom-5">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-white" /> Pruning…
        </div>
      )}
    </div>
  );
}
