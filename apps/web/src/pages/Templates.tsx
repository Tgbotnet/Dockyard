import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Database,
  Globe,
  HardDrive,
  Layers,
  Loader2,
  Mail,
  Plus,
  Search,
  Table2,
  Terminal,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { Project, TemplateInfo } from '../types';
import { useAuth } from '../context/AuthContext';
import { useSheetDrag } from '../hooks/useSheetDrag';
import Sidebar, { MobileTopBar } from '../components/Sidebar';
import IosSegmented from '../components/IosSegmented';
import { useToast } from '../components/Toast';

const ICON_MAP: Record<string, any> = {
  database: Database,
  zap: Zap,
  table: Table2,
  mail: Mail,
  activity: Activity,
  'bar-chart': BarChart3,
  workflow: Workflow,
  'hard-drive': HardDrive,
  globe: Globe,
  terminal: Terminal,
};

const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'database', label: 'Databases' },
  { id: 'app', label: 'Apps' },
  { id: 'tool', label: 'Tools' },
  { id: 'monitoring', label: 'Monitoring' },
] as const;

function trackSpotlight(e: React.PointerEvent<HTMLElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--sx', `${e.clientX - rect.left}px`);
  e.currentTarget.style.setProperty('--sy', `${e.clientY - rect.top}px`);
}

export default function TemplatesPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { projects, refreshProjects } = useAuth();
  const [items, setItems] = useState<(TemplateInfo & { icon?: string })[]>([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);

  // Deploy-to-project modal
  const [deployTarget, setDeployTarget] = useState<TemplateInfo | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('__new__');
  const [newProjName, setNewProjName] = useState('');
  const [serviceName, setServiceName] = useState('');
  const [busy, setBusy] = useState(false);
  const { grabberProps, sheetStyle } = useSheetDrag(() => setDeployTarget(null));

  useEffect(() => {
    api<TemplateInfo[]>('/templates/catalog')
      .then((res) => setItems(res))
      .catch(() => toast.err('Failed to load templates'))
      .finally(() => setLoading(false));
  }, [toast]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((t) => {
      if (category !== 'all' && t.category !== category) return false;
      if (q && !`${t.label} ${t.description} ${t.image} ${t.category || ''}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [items, category, search]);

  const openDeploy = (t: TemplateInfo) => {
    setDeployTarget(t);
    setServiceName(t.id);
    if (projects.length > 0) setSelectedProjectId(projects[0].id);
    else setSelectedProjectId('__new__');
    setNewProjName(`${t.id}-stack`);
  };

  async function confirmDeploy() {
    if (!deployTarget) return;
    setBusy(true);
    try {
      let projectId = selectedProjectId;
      let envId: string | undefined;
      if (projectId === '__new__') {
        if (!newProjName.trim()) {
          toast.err('Enter a project name');
          setBusy(false);
          return;
        }
        const created = await api<Project & { environment?: { id: string } }>('/projects', {
          method: 'POST',
          body: { name: newProjName.trim() },
        });
        projectId = created.id;
        envId = created.environment?.id;
        await refreshProjects();
      }
      const res = await api<{ service: { id: string }; environmentId: string }>(
        `/projects/${projectId}/templates`,
        {
          method: 'POST',
          body: { type: deployTarget.id, name: serviceName.trim() || undefined, environmentId: envId },
        }
      );
      toast.ok(`Deploying ${deployTarget.label}…`);
      setDeployTarget(null);
      navigate(`/projects/${projectId}?env=${res.environmentId}&service=${res.service.id}`);
    } catch (e: any) {
      toast.err(e.message || 'Failed to deploy template');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full text-ink-100">
      <Sidebar mobileOpen={menuOpen} onMobileClose={() => setMenuOpen(false)} />

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <MobileTopBar title="Templates" onMenu={() => setMenuOpen(true)} />

        <div className="page-enter ios-scroll pb-safe-dock relative flex-1 overflow-y-auto px-4 pt-5 sm:px-8 sm:py-8 md:pb-8">
          <div className="mx-auto max-w-[1160px]">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="mb-1 flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-ink-500">
                  <span className="h-1.5 w-1.5 rounded-full bg-white/80" />
                  Catalog
                </div>
                <h1 className="font-display text-[32px] font-semibold leading-[1.05] tracking-[-0.035em] text-white sm:text-[36px]">
                  Templates
                </h1>
                <p className="mt-1.5 text-[13.5px] text-ink-400">
                  One-click databases, developer tools, apps, and monitoring stacks with volumes &amp; credentials auto-provisioned.
                </p>
              </div>
              <div className="relative w-full sm:w-[250px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-500" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search templates…"
                  className="ios-input h-9 w-full rounded-[11px] pl-9 pr-3 text-[12.5px]"
                />
              </div>
            </div>

            {/* Category filter segmented bar */}
            <div className="mt-6">
              <IosSegmented
                ariaLabel="Template categories"
                variant="solid"
                size="sm"
                value={category}
                onChange={setCategory}
                options={CATEGORIES.map((c) => ({
                  value: c.id,
                  label: c.label,
                  count:
                    c.id === 'all' ? items.length : items.filter((t) => t.category === c.id).length,
                }))}
              />
            </div>

            {loading ? (
              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="skeleton h-[196px] rounded-[18px] border border-white/[0.08]" />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="ios-panel mt-6 rounded-[20px] border-dashed !border-white/[0.14] py-14 text-center text-[13px] text-ink-400">
                No templates match “{search}”.
              </div>
            ) : (
              <div className="stagger mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filtered.map((t) => {
                  const Icon = ICON_MAP[t.icon || ''] || Database;
                  const iconTint =
                    t.category === 'database'
                      ? 'border-info-400/20 bg-info-950/75 text-info-300'
                      : t.category === 'monitoring'
                        ? 'border-ok-400/20 bg-ok-950/75 text-ok-300'
                        : t.category === 'tool'
                          ? 'border-warn-400/20 bg-warn-950/75 text-warn-300'
                          : 'border-white/14 bg-white/[0.06] text-white';
                  return (
                    <div
                      key={t.id}
                      onPointerMove={trackSpotlight}
                      className="spotlight-card group flex flex-col justify-between rounded-[20px] border border-white/[0.095] bg-ink-850/82 p-4 backdrop-blur-xl"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-3">
                            <span
                              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] border shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] transition-transform duration-300 group-hover:scale-105 ${iconTint}`}
                            >
                              <Icon className="h-5 w-5" />
                            </span>
                            <div>
                              <h2 className="font-display text-[15.5px] font-semibold tracking-[-0.015em] text-white">
                                {t.label}
                              </h2>
                              <div className="mt-0.5 flex items-center gap-1.5">
                                <span className="font-mono text-[9.5px] uppercase tracking-[0.09em] text-ink-500">
                                  {t.category || 'template'}
                                </span>
                                {(t.inUse ?? 0) > 0 && (
                                  <span className="rounded-full border border-ok-400/25 bg-ok-950/75 px-1.5 py-0.5 text-[9.5px] font-medium text-ok-300">
                                    {t.inUse} deployed
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                        <p className="mt-3 text-[12.5px] leading-relaxed text-ink-400">
                          {t.description}
                        </p>
                        <div className="mt-3.5 flex flex-wrap gap-1.5 text-[10.5px]">
                          <span className="rounded-[7px] border border-white/[0.09] bg-white/[0.04] px-2 py-0.5 font-mono text-ink-200">
                            :{t.port}
                          </span>
                          {t.mountPath && (
                            <span className="inline-flex items-center gap-1 rounded-[7px] border border-white/[0.09] bg-white/[0.04] px-2 py-0.5 font-mono text-ink-400">
                              <HardDrive className="h-2.5 w-2.5" /> {t.mountPath}
                            </span>
                          )}
                          {t.publicNetworking && (
                            <span className="inline-flex items-center gap-1 rounded-[7px] border border-info-400/20 bg-info-950/65 px-2 py-0.5 text-info-300">
                              <Globe className="h-2.5 w-2.5" /> public
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/[0.07] pt-3.5">
                        <span className="truncate font-mono text-[10.5px] text-ink-500">
                          {t.image}
                        </span>
                        <button
                          onClick={() => openDeploy(t)}
                          className="btn-primary btn-sheen inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] px-3.5 text-[12px] font-semibold text-ink-950"
                        >
                          <Layers className="h-3.5 w-3.5" /> Deploy
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Deploy Template Picker Sheet / Modal */}
      {deployTarget && (
        <div
          className="animate-backdrop-in fixed inset-0 z-[65] flex items-end justify-center bg-black/62 p-0 backdrop-blur-md sm:items-center sm:p-4"
          onClick={() => setDeployTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Deploy ${deployTarget.label}`}
            style={sheetStyle}
            onClick={(e) => e.stopPropagation()}
            className="animate-sheet-up sm:animate-pop-in ios-sheet w-full rounded-t-[28px] border-b-0 px-5 pt-2.5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:max-w-[448px] sm:rounded-[22px] sm:border-b sm:p-6"
          >
            <div
              {...grabberProps}
              className="mb-3 flex cursor-grab justify-center py-1 active:cursor-grabbing sm:hidden"
            >
              <span className="ios-grabber" />
            </div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-[18px] font-semibold tracking-[-0.02em] text-white">
                  Deploy {deployTarget.label}
                </h2>
                <p className="mt-0.5 text-[12.5px] text-ink-400">
                  Choose which project should host this service.
                </p>
              </div>
              <button
                onClick={() => setDeployTarget(null)}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-full text-ink-500 transition hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-ink-300">Project</label>
                <select
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="ios-input h-11 w-full rounded-[12px] px-3 text-[13px] sm:h-10 sm:rounded-[11px]"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                  <option value="__new__">+ Create a new project…</option>
                </select>
              </div>

              {selectedProjectId === '__new__' && (
                <div className="animate-slide-down">
                  <label className="mb-1.5 block text-[12px] font-medium text-ink-300">
                    New project name
                  </label>
                  <input
                    value={newProjName}
                    onChange={(e) => setNewProjName(e.target.value)}
                    placeholder="my-stack"
                    className="ios-input h-11 w-full rounded-[12px] px-3.5 text-[13px] sm:h-10 sm:rounded-[11px]"
                  />
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-ink-300">
                  Service name
                </label>
                <input
                  value={serviceName}
                  onChange={(e) => setServiceName(e.target.value)}
                  className="ios-input h-11 w-full rounded-[12px] px-3.5 text-[13px] sm:h-10 sm:rounded-[11px]"
                />
              </div>
            </div>

            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                onClick={() => setDeployTarget(null)}
                className="ios-control h-11 rounded-[12px] px-4 text-[13px] font-medium text-ink-200 sm:h-9 sm:rounded-[10px] sm:text-[12.5px]"
              >
                Cancel
              </button>
              <button
                onClick={() => void confirmDeploy()}
                disabled={busy}
                className="btn-primary btn-sheen inline-flex h-11 items-center justify-center gap-1.5 rounded-[12px] px-4 text-[13px] font-semibold text-ink-950 disabled:opacity-45 sm:h-9 sm:rounded-[10px] sm:text-[12.5px]"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                Deploy now
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
