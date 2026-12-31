import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Box,
  Database,
  FolderPlus,
  GitBranch,
  Globe,
  HardDrive,
  LayoutGrid,
  List,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api, statusStyle, timeAgo } from '../api';
import { Project, TemplateInfo } from '../types';
import { useAuth } from '../context/AuthContext';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import Sidebar, { MobileTopBar } from '../components/Sidebar';
import { useToast } from '../components/Toast';
import { ConfirmDialog } from '../components/ConfirmDialog';

type SortMode = 'recent' | 'name' | 'services' | 'status';
type StatusFilter = 'all' | 'active' | 'building' | 'failed' | 'idle';

function trackSpotlight(e: React.PointerEvent<HTMLElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--sx', `${e.clientX - rect.left}px`);
  e.currentTarget.style.setProperty('--sy', `${e.clientY - rect.top}px`);
}

export default function Dashboard() {
  const navigate = useNavigate();
  const toast = useToast();
  const { projects, projectsLoaded, refreshProjects, openNewProject, setOpenNewProject } = useAuth();
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);

  const [createName, setCreateName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createMode, setCreateMode] = useState<'empty' | 'repo' | 'image' | 'template'>('empty');
  const [selectedTpl, setSelectedTpl] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortMode>('recent');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [migration, setMigration] = useState<{
    totalServices: number;
    runningHere: number;
    onOtherServer: number;
    missingHere: number;
    autoBootstrapDeploy: boolean;
    serverId: string | null;
  } | null>(null);
  const [restoring, setRestoring] = useState(false);

  const loadMigration = () => {
    api<any>('/server/migration-status').then(setMigration).catch(() => {});
  };

  useEffect(() => {
    void refreshProjects();
    loadMigration();
    api<TemplateInfo[]>('/templates').then(setTemplates).catch(() => {});
  }, [refreshProjects]);

  useVisibilityPolling(() => {
    void refreshProjects();
    loadMigration();
  }, 6000, true);

  async function restoreAllOnServer() {
    setRestoring(true);
    try {
      const res = await api<{ queued: Array<{ serviceName: string }> }>('/server/redeploy-all', {
        method: 'POST',
        body: {},
      });
      if (res.queued.length > 0) {
        toast.ok(`Queued ${res.queued.length} service(s) to deploy on this server`);
      } else {
        toast.info('All deployable services are already running here');
      }
      await refreshProjects();
      loadMigration();
    } catch (err: any) {
      toast.err(err?.message || 'Failed to restore services');
    } finally {
      setRestoring(false);
    }
  }

  const totals = useMemo(() => {
    const services = projects.reduce((a, p) => a + (p.service_count || 0), 0);
    const active = projects.reduce((a, p) => a + (p.activeCount || 0), 0);
    const building = projects.reduce((a, p) => a + (p.buildingCount || 0), 0);
    const failed = projects.reduce((a, p) => a + (p.failedCount || 0), 0);
    return { projects: projects.length, services, active, building, failed };
  }, [projects]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = projects.filter((p) => {
      if (statusFilter !== 'all' && (p.status || 'idle') !== statusFilter) return false;
      if (q) {
        const svcNames = (p.servicesPreview || []).map((s) => s.name).join(' ');
        if (!`${p.name} ${svcNames}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });
    const statusOrder: Record<string, number> = { failed: 0, building: 1, active: 2, stopped: 3, idle: 4 };
    list = [...list].sort((a, b) => {
      if (sort === 'name') return a.name.localeCompare(b.name);
      if (sort === 'services') return (b.service_count || 0) - (a.service_count || 0);
      if (sort === 'status') {
        return (statusOrder[a.status || 'idle'] ?? 5) - (statusOrder[b.status || 'idle'] ?? 5);
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
    return list;
  }, [projects, search, sort, statusFilter]);

  async function createProject(e: FormEvent) {
    e.preventDefault();
    const clean = createName.trim();
    if (!clean) return;
    setCreating(true);
    try {
      const p = await api<Project & { environment?: { id: string } }>('/projects', {
        method: 'POST',
        body: { name: clean },
      });
      if (createMode === 'template' && selectedTpl && p.environment?.id) {
        await api(`/projects/${p.id}/templates`, {
          method: 'POST',
          body: { type: selectedTpl, environmentId: p.environment.id },
        });
      }
      await refreshProjects();
      setOpenNewProject(false);
      setCreateName('');
      setSelectedTpl(null);
      const q =
        createMode === 'repo'
          ? '?new=repo'
          : createMode === 'image'
            ? '?new=image'
            : '';
      navigate(`/projects/${p.id}${q}`);
    } catch (err: any) {
      toast.err(err.message || 'Failed to create project');
    } finally {
      setCreating(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api(`/projects/${deleteTarget.id}`, { method: 'DELETE' });
      toast.ok(`Deleted project “${deleteTarget.name}”`);
      setDeleteTarget(null);
      await refreshProjects();
    } catch (err: any) {
      toast.err(err.message || 'Failed to delete project');
    } finally {
      setDeleting(false);
    }
  }

  const startLauncher = (mode: 'empty' | 'repo' | 'image' | 'template', tplId?: string, defaultName?: string) => {
    setCreateMode(mode);
    setSelectedTpl(tplId || null);
    if (defaultName && !createName) setCreateName(defaultName);
    setOpenNewProject(true);
  };

  const quickActions = [
    {
      id: 'repo',
      title: 'Deploy Git repo',
      desc: 'Dockerfile or Nixpacks auto-build',
      icon: GitBranch,
      color: 'text-info-300 bg-info-950 border-info-400/20',
      onClick: () => startLauncher('repo', undefined, ''),
    },
    {
      id: 'image',
      title: 'Deploy Docker image',
      desc: 'Docker Hub, GHCR, or custom registry',
      icon: Box,
      color: 'text-ink-100 bg-ink-800 border-ink-600/70',
      onClick: () => startLauncher('image', undefined, ''),
    },
    {
      id: 'postgres',
      title: 'PostgreSQL database',
      desc: 'Volume + credentials provisioned',
      icon: Database,
      color: 'text-ok-300 bg-ok-950 border-ok-400/20',
      onClick: () => startLauncher('template', 'postgres', 'postgres-app'),
    },
    {
      id: 'redis',
      title: 'Redis cache / queue',
      desc: 'Redis 7 with AOF persistence',
      icon: Activity,
      color: 'text-warn-300 bg-warn-950 border-warn-400/20',
      onClick: () => startLauncher('template', 'redis', 'redis-stack'),
    },
    {
      id: 'templates',
      title: 'Browse templates',
      desc: `${templates.length || 12} one-click apps & DBs`,
      icon: Sparkles,
      color: 'text-ink-100 bg-ink-800 border-ink-600/70',
      onClick: () => navigate('/templates'),
    },
  ];

  return (
    <div className="flex h-full text-ink-100">
      <Sidebar
        mobileOpen={menuOpen}
        onMobileClose={() => setMenuOpen(false)}
        onNewProject={() => startLauncher('empty')}
      />

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <MobileTopBar
          title="Dockyard"
          onMenu={() => setMenuOpen(true)}
        />

        <div className="page-enter relative flex-1 overflow-y-auto px-4 pb-28 pt-5 sm:px-8 sm:py-8 md:pb-8">
          <div className="mx-auto max-w-[1160px]">
            {/* Header */}
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="mb-1 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-500">
                  <span className="h-1.5 w-1.5 rounded-full bg-ok-400 text-ok-400 status-beacon" />
                  Control Plane
                </div>
                <h1 className="font-display text-[32px] font-semibold leading-[1.05] tracking-[-0.035em] text-white sm:text-[38px]">
                  Workspace
                </h1>
                <p className="mt-1.5 text-[13.5px] text-ink-400">
                  Manage your projects, services, databases, and live deployments.
                </p>
              </div>
              <button
                onClick={() => startLauncher('empty')}
                className="btn-primary btn-sheen hidden h-10 items-center gap-2 rounded-[12px] px-4 text-[13px] font-semibold text-ink-950 sm:inline-flex"
              >
                <FolderPlus className="h-4 w-4" /> New Project
              </button>
            </div>

            {/* Server Migration / One-Click Restore Banner */}
            {migration && migration.missingHere > 0 && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[16px] border border-white/15 bg-ink-850/85 px-4 py-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur-xl">
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-ink-100">
                    {migration.onOtherServer > 0
                      ? `${migration.onOtherServer} service${migration.onOtherServer === 1 ? '' : 's'} running on another server`
                      : `${migration.missingHere} service${migration.missingHere === 1 ? '' : 's'} not running on this server`}
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-ink-400">
                    {migration.autoBootstrapDeploy
                      ? 'Automatic restore is enabled; missing services are starting on this server.'
                      : 'Moved servers? All projects, domains, variables, and encrypted credentials are saved in Postgres. Deploy everything here in one click.'}
                  </p>
                </div>
                {!migration.autoBootstrapDeploy && (
                  <button
                    disabled={restoring}
                    onClick={() => void restoreAllOnServer()}
                    className="btn-primary btn-sheen inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[10px] px-3.5 text-[12px] font-semibold text-ink-950 disabled:opacity-45"
                  >
                    {restoring ? 'Queueing…' : `Restore on this server (${migration.missingHere})`}
                  </button>
                )}
              </div>
            )}

            {/* KPI Strip */}
            <div className="stagger mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                { label: 'Projects', value: totals.projects, sub: 'Total workspaces', dot: 'bg-white', beacon: false },
                { label: 'Services', value: totals.services, sub: 'Across default envs', dot: 'bg-info-400', beacon: false },
                { label: 'Online', value: totals.active, sub: `${totals.building} deploying`, dot: 'bg-ok-400 text-ok-400', beacon: totals.active > 0 },
                {
                  label: 'Needs attention',
                  value: totals.failed,
                  sub: totals.failed === 0 ? 'All healthy' : 'Failed or crashed',
                  dot: totals.failed > 0 ? 'bg-err-400 text-err-400' : 'bg-ink-600',
                  beacon: totals.failed > 0,
                },
              ].map((kpi) => (
                <div
                  key={kpi.label}
                  onPointerMove={trackSpotlight}
                  className="spotlight-card rounded-[16px] border border-white/[0.09] bg-ink-850/85 px-4 py-4 backdrop-blur-xl"
                >
                  <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500">
                    <span className={`h-1.5 w-1.5 rounded-full ${kpi.dot} ${kpi.beacon ? 'status-beacon' : ''}`} />
                    {kpi.label}
                  </div>
                  <div className="mt-2 font-display text-[30px] font-semibold leading-none tracking-[-0.035em] text-white tabular-nums">
                    {kpi.value}
                  </div>
                  <div className="mt-1.5 text-[11.5px] text-ink-500">{kpi.sub}</div>
                </div>
              ))}
            </div>

            {/* Quick Start Launcher */}
            <div className="mt-7">
              <div className="mb-2.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-ink-500">
                Quick start
              </div>
              <div className="stagger grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
                {quickActions.map((qa) => {
                  const Icon = qa.icon;
                  return (
                    <button
                      key={qa.id}
                      onClick={qa.onClick}
                      onPointerMove={trackSpotlight}
                      className="spotlight-card group flex items-start gap-3 rounded-[14px] border border-white/[0.09] bg-ink-850/80 p-3.5 text-left backdrop-blur-xl"
                    >
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border transition-transform duration-200 group-hover:scale-105 ${qa.color}`}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-display text-[13px] font-semibold tracking-[-0.01em] text-white">
                          {qa.title}
                        </div>
                        <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-ink-500">
                          {qa.desc}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Inline Create Project Panel */}
            {openNewProject && (
              <form
                onSubmit={createProject}
                className="animate-slide-down mt-6 rounded-[14px] border border-brand-400/40 bg-ink-850 p-4 shadow-[0_16px_44px_rgba(0,0,0,0.45)] sm:p-5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-[14.5px] font-semibold text-ink-100">
                      {createMode === 'template' && selectedTpl
                        ? `New project with ${templates.find((t) => t.id === selectedTpl)?.label || selectedTpl}`
                        : createMode === 'repo'
                          ? 'New project · deploy from Git'
                          : createMode === 'image'
                            ? 'New project · deploy Docker image'
                            : 'Create an empty project'}
                    </h2>
                    <p className="mt-0.5 text-[12px] text-ink-400">
                      A default <code className="font-mono text-ink-300">production</code> environment will be created automatically.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOpenNewProject(false)}
                    aria-label="Cancel"
                    className="rounded-[7px] p-1 text-ink-500 hover:bg-ink-800 hover:text-ink-200"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-3.5 flex flex-col gap-2.5 sm:flex-row">
                  <input
                    autoFocus
                    value={createName}
                    onChange={(e) => setCreateName(e.target.value)}
                    placeholder="Project name (e.g. billing-api)"
                    className="h-10 flex-1 rounded-[10px] border border-ink-700 bg-ink-900 px-3 text-[13px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                  />
                  <div className="flex gap-2">
                    <button
                      type="submit"
                      disabled={creating || !createName.trim()}
                      className="btn-primary btn-sheen h-10 flex-1 rounded-[11px] px-4 text-[13px] font-semibold text-ink-950 disabled:opacity-45 sm:flex-none"
                    >
                      {creating ? 'Creating…' : 'Create & open'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpenNewProject(false)}
                      className="h-10 rounded-[10px] border border-ink-700 bg-ink-800 px-3.5 text-[13px] text-ink-300 hover:bg-ink-750"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* Projects Toolbar */}
            <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-[18px] font-semibold tracking-[-0.02em] text-ink-100">
                  Your projects
                </h2>
                <span className="rounded-full border border-ink-700 bg-ink-850 px-2 py-0.5 font-mono text-[10.5px] text-ink-400">
                  {filtered.length}
                </span>
                <div className="ml-1 flex rounded-[8px] border border-ink-700 bg-ink-950 p-0.5 text-[11px]">
                  {(
                    [
                      ['all', 'All'],
                      ['active', 'Online'],
                      ['building', 'Deploying'],
                      ['failed', 'Failed'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      onClick={() => setStatusFilter(val)}
                      className={`rounded-[6px] px-2 py-1 font-medium transition ${
                        statusFilter === val
                          ? 'bg-ink-750 text-ink-100'
                          : 'text-ink-500 hover:text-ink-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-500" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter projects or services…"
                    className="h-9 w-full rounded-[9px] border border-ink-700 bg-ink-850 pl-8 pr-3 text-[12.5px] text-ink-100 placeholder-ink-500 focus:border-brand-400 sm:w-[220px]"
                  />
                </div>
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value as SortMode)}
                  aria-label="Sort projects"
                  className="h-9 rounded-[9px] border border-ink-700 bg-ink-850 px-2.5 text-[12px] text-ink-300"
                >
                  <option value="recent">Recent</option>
                  <option value="name">Name (A–Z)</option>
                  <option value="services">Most services</option>
                  <option value="status">Needs attention</option>
                </select>
                <div className="flex rounded-[9px] border border-ink-700 bg-ink-850 p-0.5">
                  <button
                    onClick={() => setView('grid')}
                    aria-label="Grid view"
                    className={`rounded-[6px] p-1.5 transition ${
                      view === 'grid' ? 'bg-ink-750 text-ink-100' : 'text-ink-500 hover:text-ink-200'
                    }`}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => setView('list')}
                    aria-label="List view"
                    className={`rounded-[6px] p-1.5 transition ${
                      view === 'list' ? 'bg-ink-750 text-ink-100' : 'text-ink-500 hover:text-ink-200'
                    }`}
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Project Cards */}
            <div className="mt-4">
              {!projectsLoaded ? (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="skeleton h-[196px] rounded-[14px] border border-ink-700" />
                  ))}
                </div>
              ) : filtered.length === 0 ? (
                <div className="rounded-[14px] border border-dashed border-ink-700 bg-ink-850/40 px-6 py-14 text-center">
                  <p className="text-[14px] font-medium text-ink-200">
                    {projects.length === 0
                      ? 'No projects yet'
                      : 'No projects match your filter'}
                  </p>
                  <p className="mt-1 text-[12.5px] text-ink-500">
                    {projects.length === 0
                      ? 'Pick a quick start card above or create an empty project to begin.'
                      : 'Try clearing the search query or status filter.'}
                  </p>
                  {projects.length > 0 ? (
                    <button
                      onClick={() => {
                        setSearch('');
                        setStatusFilter('all');
                      }}
                      className="mt-4 h-9 rounded-[9px] border border-ink-700 bg-ink-800 px-3.5 text-[12.5px] text-ink-200 hover:bg-ink-750"
                    >
                      Clear filters
                    </button>
                  ) : (
                    <button
                      onClick={() => startLauncher('empty')}
                      className="btn-primary btn-sheen mt-4 inline-flex h-9 items-center gap-1.5 rounded-[10px] px-4 text-[12.5px] font-semibold text-ink-950"
                    >
                      <Plus className="h-3.5 w-3.5" /> New Project
                    </button>
                  )}
                </div>
              ) : view === 'grid' ? (
                <div className="stagger grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {filtered.map((p) => {
                    const st = statusStyle(p.status);
                    const svcs = p.servicesPreview || [];
                    return (
                      <div
                        key={p.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => navigate(`/projects/${p.id}`)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            navigate(`/projects/${p.id}`);
                          }
                        }}
                        onPointerMove={trackSpotlight}
                        className="spotlight-card group relative flex cursor-pointer flex-col rounded-[18px] border border-white/[0.1] bg-ink-850/85 p-4 text-left backdrop-blur-xl"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="truncate font-display text-[17px] font-semibold tracking-[-0.025em] text-white">
                              {p.name}
                            </h3>
                            <p className="mt-0.5 font-mono text-[11px] text-ink-500">
                              {p.service_count ?? 0} service{p.service_count === 1 ? '' : 's'} ·{' '}
                              {p.environment_count ?? 1} env
                            </p>
                          </div>
                          <button
                            type="button"
                            aria-label={`Delete project ${p.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteTarget(p);
                            }}
                            className="rounded-[8px] p-1.5 text-ink-500 opacity-100 transition hover:bg-err-950 hover:text-err-300 sm:opacity-0 sm:group-hover:opacity-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {/* Mini canvas preview */}
                        <div className="relative mt-3.5 flex h-[88px] items-center justify-center overflow-hidden rounded-[12px] border border-white/[0.08] bg-[#070709]/90 shadow-[inset_0_2px_10px_rgba(0,0,0,0.45)]">
                          <div className="canvas-dots opacity-60" />
                          {svcs.length === 0 ? (
                            <span className="relative font-mono text-[10.5px] uppercase tracking-[0.08em] text-ink-500">
                              Empty canvas
                            </span>
                          ) : (
                            <div className="relative flex flex-wrap items-center justify-center gap-2 px-3">
                              {svcs.slice(0, 6).map((s) => {
                                const isDb = s.check_type === 'tcp';
                                const dotCls = statusStyle(s.status).dot;
                                return (
                                  <span
                                    key={s.id}
                                    title={`${s.name} (${s.status})`}
                                    className="relative flex h-9 w-9 items-center justify-center rounded-[10px] border border-white/[0.1] bg-ink-850/95 text-ink-300 shadow-[0_6px_16px_rgba(0,0,0,0.5),inset_0_1px_0_rgba(255,255,255,0.08)] transition-transform duration-200 group-hover:scale-[1.03]"
                                  >
                                    {isDb ? (
                                      <Database className="h-4 w-4 text-info-300" />
                                    ) : s.source_type === 'repo' ? (
                                      <GitBranch className="h-4 w-4 text-white" />
                                    ) : (
                                      <Globe className="h-4 w-4 text-ok-300" />
                                    )}
                                    <span
                                      className={`absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full ring-2 ring-[#070709] ${dotCls}`}
                                    />
                                  </span>
                                );
                              })}
                              {svcs.length > 6 && (
                                <span className="flex h-9 items-center rounded-[10px] border border-white/[0.1] bg-ink-850 px-2 font-mono text-[10px] text-ink-400">
                                  +{svcs.length - 6}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="mt-3.5 flex items-center justify-between text-[11.5px]">
                          <span className="flex items-center gap-2 text-ink-400">
                            <span
                              className={`h-2 w-2 rounded-full ${st.dot} ${
                                p.status === 'active' ? 'status-beacon text-ok-400' : ''
                              }`}
                            />
                            <span className="truncate">
                              {p.defaultEnvironment?.name || 'production'} ·{' '}
                              <span className="font-mono text-[11px] text-ink-300">
                                {p.activeCount ?? 0}/{p.service_count ?? 0}
                              </span>{' '}
                              online
                            </span>
                          </span>
                          <span className="font-mono text-[10.5px] text-ink-500">{timeAgo(p.created_at)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="overflow-hidden rounded-[14px] border border-ink-700 bg-ink-850">
                  {filtered.map((p, idx) => {
                    const st = statusStyle(p.status);
                    return (
                      <div
                        key={p.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => navigate(`/projects/${p.id}`)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            navigate(`/projects/${p.id}`);
                          }
                        }}
                        className={`flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5 transition hover:bg-ink-800 ${
                          idx > 0 ? 'border-t border-ink-700/70' : ''
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-ink-700 bg-ink-800 font-display text-[13px] font-semibold uppercase text-brand-300">
                            {p.name.slice(0, 1)}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-[13.5px] font-semibold text-ink-100">
                              {p.name}
                            </div>
                            <div className="flex items-center gap-2 text-[11.5px] text-ink-500">
                              <span className="inline-flex items-center gap-1">
                                <HardDrive className="h-3 w-3" /> {p.service_count ?? 0} services
                              </span>
                              <span>·</span>
                              <span>{p.environment_count ?? 1} envs</span>
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <span
                            className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium sm:inline-flex ${st.bg} ${st.text} ${st.border}`}
                          >
                            <span className={`h-1.5 w-1.5 rounded-full ${st.dot}`} />
                            {p.activeCount ?? 0}/{p.service_count ?? 0} online
                          </span>
                          <span className="hidden text-[11.5px] text-ink-500 md:inline">
                            {timeAgo(p.created_at)}
                          </span>
                          <button
                            type="button"
                            aria-label={`Delete project ${p.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteTarget(p);
                            }}
                            className="rounded-[7px] p-1.5 text-ink-500 hover:bg-err-950 hover:text-err-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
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

      <ConfirmDialog
        open={deleteTarget !== null}
        title={`Delete project “${deleteTarget?.name || ''}”?`}
        description="This permanently stops and deletes all services, deployments, volumes, domains, and variables in this project."
        confirmLabel="Delete project"
        danger
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
