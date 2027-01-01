import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  KeyRound,
  RefreshCw,
  Search,
  Shield,
  Terminal,
  XCircle,
} from 'lucide-react';
import { api, statusStyle, timeAgo } from '../api';
import { useAuth } from '../context/AuthContext';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import Sidebar, { MobileTopBar } from '../components/Sidebar';
import IosSegmented from '../components/IosSegmented';

interface ActivityRow {
  id: string;
  kind: 'deployment' | 'audit' | 'login';
  at: string;
  created_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  project_id: string | null;
  project_name: string | null;
  service_id: string | null;
  service_name: string | null;
  environment_id: string | null;
  environment_name: string | null;
  status: string;
  detail: string | null;
}

function duration(start?: string | null, end?: string | null): string | null {
  if (!start || !end) return null;
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${ms}ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

export default function ActivityPage() {
  const navigate = useNavigate();
  const { projects } = useAuth();
  const [rows, setRows] = useState<ActivityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [kindFilter, setKindFilter] = useState<'all' | 'deployment' | 'audit' | 'login'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'failed'>('all');
  const [projectId, setProjectId] = useState('');
  const [search, setSearch] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);

  const load = useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true);
      try {
        const qs = new URLSearchParams({ limit: '120', type: kindFilter });
        if (projectId) qs.set('projectId', projectId);
        const data = await api<ActivityRow[]>(`/activity?${qs.toString()}`);
        setRows(data);
      } catch {
        /* ignore */
      } finally {
        setLoading(false);
        if (manual) window.setTimeout(() => setRefreshing(false), 320);
      }
    },
    [kindFilter, projectId]
  );

  useEffect(() => {
    void load();
  }, [load]);

  useVisibilityPolling(() => load(false), 6000, true);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter === 'active' && r.status !== 'active') return false;
      if (
        statusFilter === 'failed' &&
        !['failed', 'crashed', 'login_failed'].includes(r.status)
      ) {
        return false;
      }
      if (
        q &&
        !`${r.service_name || ''} ${r.project_name || ''} ${r.status || ''} ${r.detail || ''}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [rows, statusFilter, search]);

  return (
    <div className="flex h-full text-ink-100">
      <Sidebar mobileOpen={menuOpen} onMobileClose={() => setMenuOpen(false)} />

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <MobileTopBar title="Activity" onMenu={() => setMenuOpen(true)} />

        <div className="page-enter ios-scroll pb-safe-dock relative flex-1 overflow-y-auto px-4 pt-5 sm:px-8 sm:py-8 md:pb-8">
          <div className="mx-auto max-w-[1160px]">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="mb-1 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-500">
                  <span className="h-1.5 w-1.5 rounded-full bg-white/80" />
                  Audit Timeline
                </div>
                <h1 className="font-display text-[32px] font-semibold leading-[1.05] tracking-[-0.035em] text-white sm:text-[36px]">
                  Activity &amp; Audit
                </h1>
                <p className="mt-1.5 text-[13.5px] text-ink-400">
                  Unified feed of deployments, configuration changes, and admin sign-ins across every project. Activity auto-deletes after 7 days; deployment history after 10 days.
                </p>
              </div>
              <button
                onClick={() => void load(true)}
                className="ios-control inline-flex h-9 items-center gap-1.5 rounded-[11px] px-3.5 text-[12px] font-medium text-ink-100"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin-once' : ''}`} /> Refresh
              </button>
            </div>

            {/* Filters */}
            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <IosSegmented<'all' | 'deployment' | 'audit' | 'login'>
                ariaLabel="Filter by event type"
                variant="solid"
                size="xs"
                value={kindFilter}
                onChange={setKindFilter}
                options={[
                  { value: 'all', label: 'All events' },
                  { value: 'deployment', label: 'Deployments' },
                  { value: 'audit', label: 'Audit' },
                  { value: 'login', label: 'Logins' },
                ]}
              />
              <IosSegmented<'all' | 'active' | 'failed'>
                ariaLabel="Filter by status"
                variant="subtle"
                size="xs"
                value={statusFilter}
                onChange={setStatusFilter}
                options={[
                  { value: 'all', label: 'Any status' },
                  { value: 'active', label: 'Active' },
                  { value: 'failed', label: 'Failed' },
                ]}
              />
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="ios-input h-9 rounded-[11px] px-2.5 text-[12px] text-ink-200"
              >
                <option value="">All projects</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <div className="relative min-w-[180px] flex-1 sm:max-w-[260px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-500" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search events…"
                  className="ios-input h-9 w-full rounded-[11px] pl-9 pr-3 text-[12.5px]"
                />
              </div>
            </div>

            {/* Feed (iOS Inset Grouped Glass List) */}
            <div className="mt-5">
              {loading ? (
                <div className="space-y-2.5">
                  {[0, 1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="skeleton h-[70px] rounded-[16px] border border-white/[0.08]"
                    />
                  ))}
                </div>
              ) : filtered.length === 0 ? (
                <div className="ios-panel rounded-[20px] border-dashed !border-white/[0.14] py-14 text-center text-[13px] text-ink-400">
                  No activity events match the selected filters.
                </div>
              ) : (
                <div className="ios-panel stagger overflow-hidden rounded-[20px]">
                  {filtered.map((r, idx) => {
                    const isDeploy = r.kind === 'deployment';
                    const isLogin = r.kind === 'login';
                    const st = statusStyle(r.status);
                    const dur = isDeploy ? duration(r.started_at, r.finished_at) : null;
                    const canOpen = Boolean(r.project_id);

                    return (
                      <div
                        key={`${r.kind}-${r.id}`}
                        onClick={() => {
                          if (!canOpen) return;
                          const qs = new URLSearchParams();
                          if (r.environment_id) qs.set('env', r.environment_id);
                          if (r.service_id && isDeploy) {
                            qs.set('service', r.service_id);
                            qs.set('tab', 'deployments');
                          }
                          navigate(`/projects/${r.project_id}${qs.toString() ? `?${qs}` : ''}`);
                        }}
                        className={`flex items-center justify-between gap-3 px-4 py-3.5 transition ${
                          idx > 0 ? 'border-t border-white/[0.065]' : ''
                        } ${canOpen ? 'cursor-pointer hover:bg-white/[0.05]' : ''}`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] border shadow-[inset_0_1px_0_rgba(255,255,255,0.1)] ${
                              isLogin
                                ? r.status === 'login_ok'
                                  ? 'border-ok-400/25 bg-ok-950/75 text-ok-300'
                                  : 'border-err-400/30 bg-err-950/75 text-err-300'
                                : isDeploy
                                  ? `${st.border} ${st.bg} ${st.text}`
                                  : 'border-white/[0.14] bg-white/[0.06] text-white'
                            }`}
                          >
                            {isLogin ? (
                              r.status === 'login_ok' ? (
                                <CheckCircle2 className="h-4 w-4" />
                              ) : (
                                <XCircle className="h-4 w-4" />
                              )
                            ) : isDeploy ? (
                              <Terminal className="h-4 w-4" />
                            ) : r.status.includes('var') ? (
                              <KeyRound className="h-4 w-4" />
                            ) : (
                              <Shield className="h-4 w-4" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-display text-[13.5px] font-semibold text-white">
                                {r.service_name || r.project_name || r.status}
                              </span>
                              {r.project_name && (
                                <span className="text-[11.5px] text-ink-500">
                                  {r.project_name}
                                  {r.environment_name ? ` · ${r.environment_name}` : ''}
                                </span>
                              )}
                              <span
                                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                                  isDeploy
                                    ? `${st.bg} ${st.text} ${st.border}`
                                    : isLogin
                                      ? r.status === 'login_ok'
                                        ? 'border-ok-400/25 bg-ok-950/75 text-ok-300'
                                        : 'border-err-400/30 bg-err-950/75 text-err-300'
                                      : 'border-white/[0.1] bg-white/[0.05] text-ink-300'
                                }`}
                              >
                                {isLogin ? (r.status === 'login_ok' ? 'Login OK' : 'Login failed') : r.status}
                              </span>
                            </div>
                            {r.detail && (
                              <p className="mt-0.5 truncate font-mono text-[11px] text-ink-500">
                                {r.detail}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="font-mono text-[11px] text-ink-300 tabular-nums">
                            {timeAgo(r.at)}
                          </div>
                          {dur && (
                            <div className="font-mono text-[10px] text-ink-500 tabular-nums">
                              {dur}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
