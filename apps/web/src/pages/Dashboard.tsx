import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box,
  ChevronsUpDown,
  Database,
  FolderGit2,
  GitBranch,
  Globe,
  LayoutGrid,
  List,
  LogOut,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { api, timeAgo } from '../api';
import type { CanvasData, Project } from '../types';
import Logo from '../components/Logo';

interface Preview {
  envName: string;
  services: { id: string; name: string; source_type: string; check_type: string; status?: string }[];
}

function OnlineDot({ status }: { status?: string }) {
  const cls =
    status === 'active'
      ? 'bg-ok-400'
      : status === 'failed' || status === 'crashed'
        ? 'bg-err-400'
        : status === 'building' || status === 'deploying' || status === 'queued'
          ? 'bg-info-400 animate-breathe'
          : status === 'stopped'
            ? 'bg-warn-400'
            : 'bg-ink-500';
  return <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${cls}`} />;
}

function ServiceGlyph({ type, db, size = 15 }: { type: string; db: boolean; size?: number }) {
  const Icon = db ? Database : type === 'repo' ? GitBranch : Globe;
  const color = db ? 'text-info-300' : type === 'repo' ? 'text-brand-300' : 'text-ok-400';
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-ink-700 bg-ink-800">
      <Icon size={size} className={color} />
    </span>
  );
}

export default function Dashboard({ onLogout }: { onLogout: () => void }) {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[]>([]);
  const [previews, setPreviews] = useState<Record<string, Preview>>({});
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [me, setMe] = useState<{ user: string; lastLogin: { username: string; at: string } | null } | null>(
    null
  );
  const inputRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    try {
      const list = await api<Project[]>('/projects');
      setProjects(list);
      // Load a small canvas preview (service icons + online count) for each project.
      list.forEach((p) => {
        api<CanvasData>(`/projects/${p.id}`)
          .then((d) =>
            setPreviews((prev) => ({
              ...prev,
              [p.id]: {
                envName: d.environment?.name || 'production',
                services: d.services.map((s) => ({
                  id: s.id,
                  name: s.name,
                  source_type: s.source_type,
                  check_type: s.check_type,
                  status: s.status,
                })),
              },
            }))
          )
          .catch(() => {});
      });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    api('/auth/me')
      .then(setMe)
      .catch(() => {});
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (creating) inputRef.current?.focus();
  }, [creating]);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError('');
    try {
      const p = await api('/projects', { method: 'POST', body: { name: name.trim() } });
      setName('');
      navigate(`/projects/${p.id}`);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(p: Project, e: React.MouseEvent) {
    e.stopPropagation();
    if (!confirm(`Delete project "${p.name}"? All services and containers will be removed.`)) return;
    try {
      await api(`/projects/${p.id}`, { method: 'DELETE' });
      setProjects((prev) => prev.filter((x) => x.id !== p.id));
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function logout() {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {
      /* ignore */
    }
    onLogout();
  }

  const recent = useMemo(() => projects.slice(0, 6), [projects]);

  return (
    <div className="flex h-full overflow-hidden bg-ink-900">
      {/* Sidebar (current Railway dashboard layout) */}
      <aside className="flex w-[236px] shrink-0 flex-col border-r border-ink-700 bg-ink-950">
        <button onClick={() => navigate('/')} className="flex items-center gap-2.5 px-4 pb-3 pt-4 text-left">
          <Logo size={26} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold text-ink-100">RailClone</span>
            <span className="block truncate text-[11px] text-ink-500">Self-hosted</span>
          </span>
          <ChevronsUpDown size={14} className="text-ink-500" />
        </button>

        <nav className="mt-1 space-y-0.5 px-2.5">
          <button className="flex w-full items-center gap-2.5 rounded-lg bg-ink-800 px-2.5 py-2 text-[13px] font-medium text-ink-100">
            <FolderGit2 size={15} className="text-brand-300" /> Projects
          </button>
          <button
            onClick={() => setCreating(true)}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-ink-400 transition-colors duration-150 hover:bg-ink-800/70 hover:text-ink-100"
          >
            <Plus size={15} /> New project
          </button>
        </nav>

        <div className="mt-5 flex-1 overflow-y-auto px-2.5">
          <div className="px-2 pb-2 font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-500">
            Recent projects
          </div>
          {recent.length === 0 && <div className="px-2 text-[12px] text-ink-500">No projects yet</div>}
          <div className="space-y-0.5">
            {recent.map((p) => (
              <button
                key={p.id}
                onClick={() => navigate(`/projects/${p.id}`)}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] text-ink-400 transition-colors duration-150 hover:bg-ink-800/60 hover:text-ink-100"
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-ink-800 text-[9px] font-semibold uppercase text-ink-300">
                  {p.name.slice(0, 1)}
                </span>
                <span className="truncate">{p.name}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="border-t border-ink-700 p-2.5">
          <div className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-ink-700 bg-ink-800 text-[11px] font-semibold text-ink-200">
                {(me?.user || 'admin').slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[12px] font-medium text-ink-200">
                  {me?.user || 'admin'}
                </span>
                <span className="block truncate text-[10px] text-ink-500">
                  {me?.lastLogin ? `Last login ${timeAgo(me.lastLogin.at)}` : 'Local instance'}
                </span>
              </span>
            </div>
            <button
              onClick={logout}
              title="Sign out"
              className="rounded-md p-1.5 text-ink-500 transition-colors duration-150 hover:bg-ink-800 hover:text-ink-100"
            >
              <LogOut size={14} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main */}
      <main className="relative flex-1 overflow-y-auto">
        <div className="nebula" />
        <div className="relative mx-auto max-w-[1240px] px-8 py-8">
          <div className="animate-fade-in flex items-center justify-between gap-4">
            <h1 className="font-display text-[28px] font-semibold leading-[1.12] tracking-[-0.02em] text-ink-100">
              Projects
            </h1>
            <button
              onClick={() => setCreating((c) => !c)}
              className="btn-primary flex h-9 items-center gap-1.5 rounded-[10px] px-3.5 text-[13px] font-semibold text-white"
            >
              {creating ? <X size={14} /> : <Plus size={15} />} {creating ? 'Cancel' : 'New Project'}
            </button>
          </div>

          <div className="mt-3 flex items-center gap-3 text-[12px] text-ink-500">
            <span className="tabular-nums">
              {projects.length} Project{projects.length === 1 ? '' : 's'}
            </span>
            <span className="text-ink-700">|</span>
            <span>Sort by: Recently created</span>
            <div className="ml-auto flex items-center gap-0.5 rounded-lg border border-ink-700 bg-ink-850 p-0.5">
              <button
                onClick={() => setView('grid')}
                title="Grid view"
                className={`rounded-md p-1.5 transition-colors duration-150 ${
                  view === 'grid' ? 'bg-ink-750 text-ink-100' : 'text-ink-500 hover:text-ink-200'
                }`}
              >
                <LayoutGrid size={14} />
              </button>
              <button
                onClick={() => setView('list')}
                title="List view"
                className={`rounded-md p-1.5 transition-colors duration-150 ${
                  view === 'list' ? 'bg-ink-750 text-ink-100' : 'text-ink-500 hover:text-ink-200'
                }`}
              >
                <List size={14} />
              </button>
            </div>
          </div>

          {creating && (
            <form
              onSubmit={create}
              className="animate-slide-down mt-4 flex items-center gap-2 rounded-xl border border-ink-700 bg-ink-850 p-2 shadow-[0_16px_40px_rgba(5,3,12,0.4)]"
            >
              <input
                ref={inputRef}
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="New project name"
                className="h-9 flex-1 rounded-lg border border-ink-700 bg-ink-800 px-3 text-[13px] text-ink-100 placeholder-ink-500 transition-colors duration-150 focus:border-brand-400"
              />
              <button
                type="submit"
                disabled={busy || !name.trim()}
                className="btn-primary h-9 rounded-lg px-3.5 text-[13px] font-semibold text-white disabled:opacity-50"
              >
                {busy ? 'Creating…' : 'Create'}
              </button>
            </form>
          )}

          {error && (
            <div className="animate-pop-in mt-4 rounded-lg border border-err-400/30 bg-err-950 px-3.5 py-2.5 text-[13px] text-err-300">
              {error}
            </div>
          )}

          {loading ? (
            <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-[230px] rounded-[14px] border border-ink-700 bg-ink-850 p-4">
                  <div className="skeleton h-4 w-32 rounded" />
                  <div className="skeleton mt-2 h-3 w-24 rounded" />
                  <div className="skeleton mt-4 h-[92px] rounded-lg" />
                  <div className="skeleton mt-4 h-3 w-40 rounded" />
                </div>
              ))}
            </div>
          ) : projects.length === 0 && !creating ? (
            <div className="relative mt-8 overflow-hidden rounded-[14px] border border-dashed border-ink-700 py-16 text-center">
              <div className="canvas-dots opacity-60" />
              <div className="relative flex flex-col items-center">
                <div className="node-card flex h-12 w-12 items-center justify-center rounded-xl border border-ink-700 bg-ink-850 text-brand-300">
                  <Plus size={20} />
                </div>
                <div className="mt-4 text-[15px] font-semibold text-ink-100">No projects yet</div>
                <p className="mt-1 max-w-sm text-[12px] leading-5 text-ink-400">
                  Create a project, then add a Git repo, a Docker image, or a one-click database.
                </p>
                <button
                  onClick={() => setCreating(true)}
                  className="btn-primary mt-4 flex h-9 items-center gap-1.5 rounded-[10px] px-3.5 text-[13px] font-semibold text-white"
                >
                  <Plus size={14} /> New Project
                </button>
              </div>
            </div>
          ) : view === 'grid' ? (
            <div className="stagger mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {projects.map((p, idx) => {
                const pv = previews[p.id];
                const services = pv?.services || [];
                const online = services.filter((s) => s.status === 'active').length;
                const total = services.length || p.service_count || 0;
                const allOnline = total > 0 && online === total;
                const shown = services.slice(0, 8);
                const extra = total - shown.length;
                return (
                  <div
                    key={p.id}
                    onClick={() => navigate(`/projects/${p.id}`)}
                    style={{ animationDelay: `${Math.min(idx, 8) * 40}ms` }}
                    className="group relative flex cursor-pointer flex-col rounded-[14px] border border-ink-700 bg-ink-850 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-ink-600 hover:shadow-[0_16px_40px_rgba(5,3,12,0.45)]"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate text-[15px] font-semibold leading-5 text-ink-100">{p.name}</div>
                        <div className="mt-1 text-[12px] text-ink-400">
                          {total} service{total === 1 ? '' : 's'} · {p.environment_count ?? 1} environment
                          {(p.environment_count ?? 1) > 1 ? 's' : ''}
                        </div>
                      </div>
                      <button
                        onClick={(e) => remove(p, e)}
                        title="Delete project"
                        className="rounded-md p-1.5 text-ink-500 opacity-0 transition-all duration-150 hover:bg-err-950 hover:text-err-300 group-hover:opacity-100"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>

                    {/* Mini canvas preview with service glyphs */}
                    <div className="relative mt-4 min-h-[96px] overflow-hidden rounded-lg border border-ink-800 bg-ink-900">
                      <div className="canvas-dots opacity-50" />
                      <div className="relative flex flex-wrap items-center justify-center gap-2 px-3 py-4">
                        {shown.length === 0 ? (
                          <span className="flex items-center gap-1.5 rounded-lg border border-dashed border-ink-700 px-2.5 py-1.5 text-[11px] text-ink-500">
                            <Plus size={12} /> Add a service
                          </span>
                        ) : (
                          shown.map((s) => (
                            <span
                              key={s.id}
                              title={`${s.name}${s.status ? ` · ${s.status}` : ''}`}
                              className="node-card"
                            >
                              <ServiceGlyph type={s.source_type} db={s.check_type === 'tcp'} />
                            </span>
                          ))
                        )}
                        {extra > 0 && (
                          <span className="rounded-md border border-ink-700 bg-ink-800 px-1.5 py-1 font-mono text-[10px] text-ink-400">
                            +{extra}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-3.5 flex items-center justify-between gap-2 text-[12px]">
                      <span className="flex min-w-0 items-center gap-1.5 text-ink-400">
                        <OnlineDot status={total === 0 ? 'idle' : allOnline ? 'active' : 'building'} />
                        <span className="truncate">
                          {pv?.envName || 'production'}
                          {total > 0 ? ` · ${online}/${total} services online` : ' · empty'}
                        </span>
                      </span>
                      <span className="shrink-0 tabular-nums text-ink-500">{timeAgo(p.created_at)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="stagger mt-6 overflow-hidden rounded-[14px] border border-ink-700 bg-ink-850">
              {projects.map((p, idx) => {
                const pv = previews[p.id];
                const total = pv?.services.length || p.service_count || 0;
                const online = (pv?.services || []).filter((s) => s.status === 'active').length;
                return (
                  <div
                    key={p.id}
                    onClick={() => navigate(`/projects/${p.id}`)}
                    style={{ animationDelay: `${Math.min(idx, 8) * 30}ms` }}
                    className="group flex cursor-pointer items-center gap-3 border-b border-ink-800 px-4 py-3 transition-colors duration-150 last:border-b-0 hover:bg-ink-800/60"
                  >
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-ink-700 bg-ink-800 text-[11px] font-semibold uppercase text-ink-300">
                      {p.name.slice(0, 1)}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink-100">{p.name}</span>
                    <span className="hidden items-center gap-1.5 text-[12px] text-ink-400 sm:flex">
                      <OnlineDot status={total === 0 ? 'idle' : online === total ? 'active' : 'building'} />
                      {online}/{total} online
                    </span>
                    <span className="w-20 shrink-0 text-right text-[12px] tabular-nums text-ink-500">
                      {timeAgo(p.created_at)}
                    </span>
                    <button
                      onClick={(e) => remove(p, e)}
                      title="Delete project"
                      className="rounded-md p-1.5 text-ink-500 opacity-0 transition-all duration-150 hover:bg-err-950 hover:text-err-300 group-hover:opacity-100"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {!loading && projects.length > 0 && (
            <div className="mt-8 flex items-center gap-2 text-[11px] text-ink-500">
              <Box size={12} /> Select a project to open its canvas
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
