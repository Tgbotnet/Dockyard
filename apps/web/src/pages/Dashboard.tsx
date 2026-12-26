import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box,
  CheckCircle2,
  Database,
  GitBranch,
  Globe,
  LayoutGrid,
  List,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { api, timeAgo } from '../api';
import type { CanvasData, Project, TemplateInfo } from '../types';
import Sidebar, { MobileTopBar } from '../components/Sidebar';

interface Preview {
  envName: string;
  services: { id: string; name: string; source_type: string; check_type: string; status?: string }[];
}

/** Railway-style idea cards on the /new deploy entry. */
const IDEAS = [
  { id: 'landing', label: 'Landing page', icon: Globe, hint: 'Static site from a repo or Docker image' },
  { id: 'admin', label: 'Admin dashboard', icon: LayoutGrid, hint: 'Internal tool with a database' },
  { id: 'api', label: 'REST API', icon: Box, hint: 'Backend service with a public domain' },
  { id: 'chat', label: 'AI chat app', icon: Sparkles, hint: 'Streaming app with environment variables' },
  { id: 'worker', label: 'Background worker', icon: Zap, hint: 'Queue consumer, no public domain' },
  { id: 'webhook', label: 'Webhook receiver', icon: GitBranch, hint: 'Endpoint that reacts to events' },
];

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
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [previews, setPreviews] = useState<Record<string, Preview>>({});
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'ideas' | 'github' | 'templates' | 'databases'>('ideas');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [query, setQuery] = useState('');
  const [me, setMe] = useState<{ user: string; lastLogin: { username: string; at: string } | null } | null>(
    null
  );
  const [emptyName, setEmptyName] = useState('');
  const [emptyOpen, setEmptyOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = async () => {
    try {
      const list = await api<Project[]>('/projects');
      setProjects(list);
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
    api<TemplateInfo[]>('/templates').then(setTemplates).catch(() => {});
    api('/auth/me')
      .then(setMe)
      .catch(() => {});
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (emptyOpen) inputRef.current?.focus();
  }, [emptyOpen]);

  async function createEmpty(e: FormEvent) {
    e.preventDefault();
    const clean = emptyName.trim();
    if (!clean) return;
    setBusy(true);
    setError('');
    try {
      const p = await api('/projects', { method: 'POST', body: { name: clean } });
      setEmptyName('');
      setEmptyOpen(false);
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

  const visible = useMemo(
    () =>
      query.trim()
        ? projects.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase()))
        : projects,
    [projects, query]
  );

  const dbTemplates = templates.filter((t) => ['postgres', 'redis', 'mysql', 'mongodb'].includes(t.id));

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
        active="projects"
        projects={projects}
        me={me}
        onNewProject={() => setEmptyOpen(true)}
        onLogout={logout}
        mobileOpen={menuOpen}
        onMobileClose={() => setMenuOpen(false)}
      />

      <main className="relative flex flex-1 flex-col overflow-hidden">
        <MobileTopBar onMenu={() => setMenuOpen(true)} />
        <div className="relative flex-1 overflow-y-auto">
          <div className="nebula" />

          {/* ---- Deploy entry (Railway /new) ---- */}
          <section className="relative mx-auto max-w-[1080px] px-4 pb-6 pt-8 sm:px-6 sm:pt-12">
            {/* Tabs */}
            <div className="mx-auto flex w-full max-w-[620px] flex-wrap items-center gap-1">
              {(
                [
                  ['ideas', 'Ideas'],
                  ['github', 'GitHub'],
                  ['templates', 'Templates'],
                  ['databases', 'Databases'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setTab(id)}
                  aria-selected={tab === id}
                  className={`rounded-lg px-3 py-1.5 text-[12px] transition-colors duration-150 ${
                    tab === id
                      ? 'bg-ink-800 font-medium text-ink-100'
                      : 'text-ink-400 hover:bg-ink-800/60 hover:text-ink-100'
                  }`}
                >
                  {label}
                </button>
              ))}
              <button
                onClick={() => setEmptyOpen(true)}
                className="ml-auto flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] text-ink-400 transition-colors duration-150 hover:bg-ink-800/60 hover:text-ink-100"
              >
                <Plus size={13} /> Empty project
              </button>
            </div>

            {/* Tab panels */}
            <div className="mx-auto mt-4 w-full max-w-[620px]">
              {tab === 'ideas' && (
                <div className="animate-fade-in space-y-0.5">
                  {IDEAS.map((idea) => (
                    <button
                      key={idea.id}
                      onClick={() => setEmptyOpen(true)}
                      className="group flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors duration-150 hover:bg-ink-800/60"
                    >
                      <idea.icon size={14} className="shrink-0 text-ink-500 group-hover:text-brand-300" />
                      <span className="min-w-0 flex-1 truncate text-[13px] text-ink-300 group-hover:text-ink-100">
                        {idea.label}
                      </span>
                      <span className="hidden truncate text-[11px] text-ink-600 sm:block">{idea.hint}</span>
                    </button>
                  ))}
                </div>
              )}

              {tab === 'github' && (
                <div className="animate-fade-in rounded-[12px] border border-dashed border-ink-700 px-4 py-8 text-center">
                  <GitBranch size={18} className="mx-auto text-ink-500" />
                  <p className="mt-2 text-[12.5px] text-ink-300">
                    Connect a repository from the project canvas.
                  </p>
                  <p className="mt-1 text-[11px] text-ink-500">
                    A service deploys from any public or private Git URL with a Dockerfile or zero-config build.
                  </p>
                </div>
              )}

              {tab === 'templates' && (
                <div className="animate-fade-in space-y-0.5">
                  {templates.length === 0 && (
                    <div className="px-3 py-6 text-center text-[12px] text-ink-500">No templates available.</div>
                  )}
                  {templates.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center gap-3 rounded-lg px-2.5 py-2 transition-colors duration-150 hover:bg-ink-800/60"
                    >
                      <ServiceGlyph type="image" db size={14} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] text-ink-100">{t.label}</span>
                        <span className="block truncate text-[11px] text-ink-500">{t.description}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-ink-600">{t.image}</span>
                    </div>
                  ))}
                </div>
              )}

              {tab === 'databases' && (
                <div className="animate-fade-in grid gap-2 sm:grid-cols-2">
                  {dbTemplates.map((t) => (
                    <button
                      key={t.id}
                      onClick={() => setEmptyOpen(true)}
                      className="flex items-center gap-2.5 rounded-lg border border-ink-700 bg-ink-850 px-3 py-2.5 text-left transition-all duration-150 hover:-translate-y-0.5 hover:border-ink-600"
                    >
                      <ServiceGlyph type="image" db size={14} />
                      <span className="min-w-0 flex-1 truncate text-[13px] text-ink-100">{t.label}</span>
                      <span className="shrink-0 text-[11px] text-ink-500">Deploy</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {emptyOpen && (
              <form
                onSubmit={createEmpty}
                className="animate-slide-down mx-auto mt-4 flex w-full max-w-[620px] flex-col gap-2 rounded-[12px] border border-ink-700 bg-ink-850 p-2 sm:flex-row sm:items-center"
              >
                <input
                  ref={inputRef}
                  value={emptyName}
                  onChange={(e) => setEmptyName(e.target.value)}
                  placeholder="New project name"
                  className="h-9 flex-1 rounded-lg border border-ink-700 bg-ink-800 px-3 text-[13px] text-ink-100 placeholder-ink-500 transition-colors duration-150 focus:border-brand-400"
                />
                <button
                  type="submit"
                  disabled={busy || !emptyName.trim()}
                  className="btn-sheen btn-primary h-9 shrink-0 rounded-lg px-3.5 text-[13px] font-semibold text-white disabled:opacity-50"
                >
                  {busy ? 'Creating…' : 'Create'}
                </button>
                <button
                  type="button"
                  onClick={() => setEmptyOpen(false)}
                  className="h-9 rounded-lg border border-ink-700 px-3 text-[13px] text-ink-300 transition-colors duration-150 hover:border-ink-600 hover:text-ink-100"
                >
                  Cancel
                </button>
              </form>
            )}
          </section>

          {/* ---- Projects ---- */}
          <section className="relative mx-auto max-w-[1240px] px-4 pb-10 sm:px-6">
            <div className="flex items-center justify-between gap-3 border-t border-ink-800 pt-6">
              <h2 className="font-display text-[19px] font-semibold tracked-[-0.02em] text-ink-100">
                Your projects
              </h2>
              <span className="tabular-nums text-[12px] text-ink-500">
                {projects.length} project{projects.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-[12px] text-ink-500">
              <span className="hidden sm:inline">Sort by: Recently created</span>
              <div className="ml-auto flex items-center gap-2">
                <label className="focus-ring flex h-8 items-center gap-2 rounded-lg border border-ink-700 bg-ink-850 px-2.5 transition-colors duration-150">
                  <Search size={13} className="shrink-0 text-ink-500" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search projects"
                    aria-label="Search projects"
                    className="no-ring w-[110px] bg-transparent text-[12px] text-ink-100 placeholder-ink-500 sm:w-[150px]"
                  />
                  {query && (
                    <button onClick={() => setQuery('')} aria-label="Clear search" className="rounded p-0.5 text-ink-500 hover:text-ink-100">
                      <X size={12} />
                    </button>
                  )}
                </label>
                <div className="flex items-center gap-0.5 rounded-lg border border-ink-700 bg-ink-850 p-0.5">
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
            </div>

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
            ) : visible.length === 0 ? (
              <div className="animate-pop-in mt-6 rounded-[14px] border border-dashed border-ink-700 py-14 text-center">
                <div className="text-[14px] font-semibold text-ink-100">
                  {projects.length === 0 ? 'No projects yet' : `No projects match "${query.trim()}"`}
                </div>
                <p className="mt-1 max-w-sm mx-auto text-[12px] leading-5 text-ink-400">
                  {projects.length === 0
                    ? 'Create an empty project, or add a service from a template.'
                    : 'Clear the search to see every project.'}
                </p>
                {projects.length > 0 ? (
                  <button onClick={() => setQuery('')} className="mt-3 text-[12px] text-brand-300 hover:underline">
                    Clear search
                  </button>
                ) : (
                  <button
                    onClick={() => setEmptyOpen(true)}
                    className="btn-sheen btn-primary mt-4 inline-flex h-9 items-center gap-1.5 rounded-[10px] px-3.5 text-[13px] font-semibold text-white"
                  >
                    <Plus size={14} /> New Project
                  </button>
                )}
              </div>
            ) : view === 'grid' ? (
              <div className="stagger mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {visible.map((p, idx) => {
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
                          className="rounded-md p-1.5 text-ink-500 opacity-100 transition-all duration-150 hover:bg-err-950 hover:text-err-300 sm:opacity-0 sm:group-hover:opacity-100"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>

                      <div className="relative mt-4 min-h-[96px] overflow-hidden rounded-lg border border-ink-800 bg-ink-900">
                        <div className="canvas-dots opacity-50" />
                        <div className="relative flex flex-wrap items-center justify-center gap-2 px-3 py-4">
                          {shown.length === 0 ? (
                            <span className="flex items-center gap-1.5 rounded-lg border border-dashed border-ink-700 px-2.5 py-1.5 text-[11px] text-ink-500">
                              <Plus size={12} /> Add a service
                            </span>
                          ) : (
                            shown.map((s) => (
                              <span key={s.id} title={`${s.name}${s.status ? ` · ${s.status}` : ''}`} className="node-card">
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
                {visible.map((p, idx) => {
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
                        className="rounded-md p-1.5 text-ink-500 opacity-100 transition-all duration-150 hover:bg-err-950 hover:text-err-300 sm:opacity-0 sm:group-hover:opacity-100"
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
                <CheckCircle2 size={12} /> Select a project to open its canvas
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
