import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, CheckCircle2, Cpu, HardDrive, RefreshCw, Server } from 'lucide-react';
import { api, formatBytes, timeAgo } from '../api';
import Sidebar, { MobileTopBar } from '../components/Sidebar';
import type { Project } from '../types';

interface ObsRow {
  id: string;
  name: string;
  projectId: string;
  projectName: string;
  environmentId: string;
  environmentName: string;
  status: string;
  cpu: number;
  memUsed: number;
  restarts: number;
  running: boolean;
}

interface ObsData {
  services: ObsRow[];
  summary: {
    total: number;
    running: number;
    byStatus: Record<string, number>;
    cpuTotal: number;
    memTotal: number;
  };
  checkedAt: string;
}

export default function ObservabilityPage({ onLogout }: { onLogout: () => void }) {
  const navigate = useNavigate();
  const [data, setData] = useState<ObsData | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [me, setMe] = useState<{ user: string; lastLogin: { username: string; at: string } | null } | null>(null);
  const [error, setError] = useState('');
  const [spinning, setSpinning] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sort, setSort] = useState<'project' | 'cpu' | 'mem'>('project');

  const load = useCallback(async () => {
    try {
      setData(await api<ObsData>('/observability'));
      setError('');
    } catch (err: any) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    api<Project[]>('/projects').then(setProjects).catch(() => {});
    api('/auth/me').then(setMe).catch(() => {});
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

  const rows = [...(data?.services || [])].sort((a, b) =>
    sort === 'cpu' ? b.cpu - a.cpu : sort === 'mem' ? b.memUsed - a.memUsed : a.projectName.localeCompare(b.projectName)
  );

  return (
    <div className="flex h-full overflow-hidden bg-ink-900">
      <Sidebar
        active="usage"
        projects={projects}
        me={me}
        onNewProject={() => navigate('/')}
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
                  Observability
                </h1>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[12px] text-ink-400">
                  <span className={`h-1.5 w-1.5 rounded-full ${data ? 'bg-ok-400 status-pulse' : 'bg-ink-500'}`} />
                  Live service health across every project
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
                  <div key={i} className="h-[120px] rounded-[14px] border border-ink-700 bg-ink-850 p-4">
                    <div className="skeleton h-3 w-24 rounded" />
                    <div className="skeleton mt-3 h-7 w-28 rounded" />
                  </div>
                ))}
              </div>
            ) : (
              <>
                <div className="stagger mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <SummaryTile label="Services" value={String(data.summary.total)} hint={`${data.summary.running} running`} />
                  <SummaryTile
                    label="Avg CPU"
                    value={`${(data.summary.total ? data.summary.cpuTotal / data.summary.total : 0).toFixed(2)}%`}
                    hint="across all running containers"
                  />
                  <SummaryTile label="Memory in use" value={formatBytes(data.summary.memTotal)} hint="sum of live containers" />
                  <SummaryTile
                    label="Active"
                    value={String(data.summary.byStatus.active || 0)}
                    hint={`${data.summary.byStatus.idle || 0} idle`}
                  />
                </div>

                <div className="mt-8 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-500">
                    <Server size={12} /> Services
                  </div>
                  <div className="flex rounded-md border border-ink-700 bg-ink-850 p-0.5 text-[11px]">
                    {(['project', 'cpu', 'mem'] as const).map((s) => (
                      <button
                        key={s}
                        onClick={() => setSort(s)}
                        className={`rounded px-2.5 py-1 transition-colors duration-150 ${
                          sort === s ? 'bg-ink-750 text-ink-100' : 'text-ink-400 hover:text-ink-100'
                        }`}
                      >
                        {s === 'project' ? 'By project' : s === 'cpu' ? 'By CPU' : 'By memory'}
                      </button>
                    ))}
                  </div>
                </div>

                {rows.length === 0 ? (
                  <div className="mt-3 rounded-[14px] border border-dashed border-ink-700 px-4 py-12 text-center text-[12px] text-ink-500">
                    No services yet. Create a project and deploy a service to see live health here.
                  </div>
                ) : (
                  <div className="stagger mt-3 overflow-hidden rounded-[14px] border border-ink-700 bg-ink-850">
                    <div className="hidden grid-cols-[1fr_130px_110px_110px_90px] gap-3 border-b border-ink-800 px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-500 sm:grid">
                      <span>Service</span>
                      <span>Project</span>
                      <span className="text-right">CPU</span>
                      <span className="text-right">Memory</span>
                      <span className="text-right">Restarts</span>
                    </div>
                    {rows.map((r, idx) => (
                      <button
                        key={r.id}
                        onClick={() => navigate(`/projects/${r.projectId}`)}
                        style={{ animationDelay: `${Math.min(idx, 8) * 30}ms` }}
                        className="grid w-full grid-cols-1 gap-1 border-b border-ink-800 px-4 py-3 text-left transition-colors duration-150 last:border-b-0 hover:bg-ink-800/60 sm:grid-cols-[1fr_130px_110px_110px_90px] sm:items-center sm:gap-3"
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              r.status === 'active'
                                ? 'bg-ok-400'
                                : r.status === 'failed' || r.status === 'crashed'
                                  ? 'bg-err-400'
                                  : 'bg-ink-500'
                            }`}
                          />
                          <span className="min-w-0">
                            <span className="block truncate text-[13px] font-medium text-ink-100">{r.name}</span>
                            <span className="block truncate text-[11px] text-ink-500">{r.status}</span>
                          </span>
                        </span>
                        <span className="truncate text-[12px] text-ink-400">{r.projectName}</span>
                        <span className="tabular-nums text-[12px] text-ink-200 sm:text-right">
                          <Cpu size={11} className="mr-1 inline text-ink-500" />
                          {r.cpu.toFixed(2)}%
                        </span>
                        <span className="tabular-nums text-[12px] text-ink-200 sm:text-right">
                          <HardDrive size={11} className="mr-1 inline text-ink-500" />
                          {formatBytes(r.memUsed)}
                        </span>
                        <span className="tabular-nums text-[12px] text-ink-400 sm:text-right">{r.restarts}</span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

function SummaryTile({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-[14px] border border-ink-700 bg-ink-850 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-ink-600 hover:shadow-[0_14px_34px_rgba(5,3,12,0.4)]">
      <div className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-500">{label}</div>
      <div className="mt-1.5 font-display text-[26px] font-semibold leading-[1.1] tabular-nums tracking-[-0.02em] text-ink-100">
        {value}
      </div>
      <div className="mt-1 truncate text-[11px] text-ink-500">{hint}</div>
    </div>
  );
}
