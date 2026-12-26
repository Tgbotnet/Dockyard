import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, CheckCircle2, Clock, Loader2, Moon, XCircle } from 'lucide-react';
import { api, timeAgo } from '../api';
import Sidebar, { MobileTopBar } from '../components/Sidebar';
import type { Project } from '../types';

interface ActivityRow {
  id: string;
  kind: string;
  at: string;
  project_id: string | null;
  project_name: string | null;
  service_id: string | null;
  service_name: string | null;
  environment_name: string | null;
  status: string | null;
  detail: string | null;
}

const STATUS_ICON: Record<string, { icon: React.ReactNode; cls: string }> = {
  active: { icon: <CheckCircle2 size={14} />, cls: 'text-ok-400' },
  failed: { icon: <XCircle size={14} />, cls: 'text-err-400' },
  crashed: { icon: <XCircle size={14} />, cls: 'text-err-400' },
  building: { icon: <Loader2 size={14} />, cls: 'spin-slow text-info-400' },
  deploying: { icon: <Loader2 size={14} />, cls: 'spin-slow text-info-400' },
  queued: { icon: <Loader2 size={14} />, cls: 'spin-slow text-info-400' },
  stopped: { icon: <Moon size={14} />, cls: 'text-warn-400' },
  rolled_back: { icon: <Clock size={14} />, cls: 'text-brand-400' },
};

export default function ActivityPage({ onLogout }: { onLogout: () => void }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<ActivityRow[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [me, setMe] = useState<{ user: string; lastLogin: { username: string; at: string } | null } | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'active' | 'failed'>('all');
  const [menuOpen, setMenuOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await api<ActivityRow[]>('/activity?limit=100'));
      setError('');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    api<Project[]>('/projects').then(setProjects).catch(() => {});
    api('/auth/me').then(setMe).catch(() => {});
  }, []);

  const visible =
    filter === 'all'
      ? rows
      : filter === 'active'
        ? rows.filter((r) => r.status === 'active')
        : rows.filter((r) => r.status === 'failed' || r.status === 'crashed');

  async function logout() {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      /* ignore */
    }
    onLogout();
  }

  return (
    <div className="flex h-full overflow-hidden bg-ink-900">
      <Sidebar
        active="activity"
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
          <div className="relative mx-auto max-w-[1100px] px-4 py-5 sm:px-6 sm:py-7 lg:px-8 lg:py-8">
            <div className="animate-fade-in flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="font-display text-[24px] font-semibold leading-[1.12] tracking-[-0.02em] text-ink-100 sm:text-[28px]">
                  Activity
                </h1>
                <p className="mt-1.5 text-[12px] text-ink-400">
                  Every deployment across every project, newest first.
                </p>
              </div>
              <div className="flex rounded-md border border-ink-700 bg-ink-850 p-0.5 text-[11px]">
                {(['all', 'active', 'failed'] as const).map((f) => (
                  <button
                    key={f}
                    onClick={() => setFilter(f)}
                    className={`rounded px-2.5 py-1 capitalize transition-colors duration-150 ${
                      filter === f ? 'bg-ink-750 text-ink-100' : 'text-ink-400 hover:text-ink-100'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div className="animate-pop-in mt-4 rounded-lg border border-err-400/30 bg-err-950 px-3.5 py-2.5 text-[13px] text-err-300">
                {error}
              </div>
            )}

            {loading ? (
              <div className="mt-6 space-y-2">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="rounded-[10px] border border-ink-700 bg-ink-850 p-4">
                    <div className="skeleton h-3 w-40 rounded" />
                    <div className="skeleton mt-2 h-3 w-64 rounded" />
                  </div>
                ))}
              </div>
            ) : visible.length === 0 ? (
              <div className="relative mt-8 overflow-hidden rounded-[14px] border border-dashed border-ink-700 py-16 text-center">
                <div className="canvas-dots opacity-60" />
                <div className="relative flex flex-col items-center">
                  <div className="node-card flex h-12 w-12 items-center justify-center rounded-xl border border-ink-700 bg-ink-850 text-brand-300">
                    <Activity size={20} />
                  </div>
                  <div className="mt-4 text-[15px] font-semibold text-ink-100">No activity to show</div>
                  <p className="mt-1 max-w-sm text-[12px] leading-5 text-ink-400">
                    Deploy a service and its deployment history appears here.
                  </p>
                </div>
              </div>
            ) : (
              <div className="stagger mt-6 overflow-hidden rounded-[14px] border border-ink-700 bg-ink-850">
                {visible.map((r, idx) => {
                  const st = STATUS_ICON[r.status || ''] || { icon: <Clock size={14} />, cls: 'text-ink-400' };
                  return (
                    <button
                      key={r.id}
                      onClick={() => r.project_id && navigate(`/projects/${r.project_id}`)}
                      style={{ animationDelay: `${Math.min(idx, 8) * 30}ms` }}
                      className="group flex w-full items-center gap-3 border-b border-ink-800 px-4 py-3 text-left transition-colors duration-150 last:border-b-0 hover:bg-ink-800/60"
                    >
                      <span className={`shrink-0 ${st.cls}`}>{st.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-2">
                          <span className="truncate text-[13px] font-medium text-ink-100">{r.service_name}</span>
                          <span className="truncate text-[12px] text-ink-500">
                            {r.project_name} · {r.environment_name}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate text-[12px] text-ink-400">
                          {r.detail || `Deployment ${r.status}`}
                        </span>
                      </span>
                      <span className="shrink-0 text-[11px] tabular-nums text-ink-500">{timeAgo(r.at)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
