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
import Sidebar, { MobileTopBar } from '../components/Sidebar';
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

        <div className="page-enter relative flex-1 overflow-y-auto px-4 pb-28 pt-5 sm:px-8 sm:py-8 md:pb-8">
          <div className="mx-auto max-w-[1160px]">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="font-display text-[28px] font-semibold tracking-[-0.025em] text-ink-100 sm:text-[32px]">
                  Templates
                </h1>
                <p className="mt-1 text-[13px] text-ink-400">
                  One-click databases, developer tools, apps, and monitoring stacks with volumes &amp; credentials auto-provisioned.
                </p>
              </div>
              <div className="relative w-full sm:w-[240px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-500" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search templates…"
                  className="h-9 w-full rounded-[9px] border border-ink-700 bg-ink-850 pl-8 pr-3 text-[12.5px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
                />
              </div>
            </div>

            {/* Category filter pills */}
            <div className="mt-5 flex flex-wrap gap-1.5">
              {CATEGORIES.map((c) => {
                const count =
                  c.id === 'all' ? items.length : items.filter((t) => t.category === c.id).length;
                return (
                  <button
                    key={c.id}
                    onClick={() => setCategory(c.id)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium transition ${
                      category === c.id
                        ? 'border-brand-400/50 bg-brand-50 text-brand-300'
                        : 'border-ink-700 bg-ink-850 text-ink-400 hover:text-ink-100'
                    }`}
                  >
                    {c.label}
                    <span className="font-mono text-[10px] opacity-70">{count}</span>
                  </button>
                );
              })}
            </div>

            {loading ? (
              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i} className="skeleton h-[184px] rounded-[14px] border border-ink-700" />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="mt-6 rounded-[14px] border border-dashed border-ink-700 py-14 text-center text-[13px] text-ink-500">
                No templates match “{search}”.
              </div>
            ) : (
              <div className="stagger mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {filtered.map((t) => {
                  const Icon = ICON_MAP[t.icon || ''] || Database;
                  return (
                    <div
                      key={t.id}
                      className="flex flex-col justify-between rounded-[14px] border border-ink-700 bg-ink-850 p-4 transition duration-200 hover:-translate-y-[2px] hover:border-brand-400/45 hover:bg-ink-800/80"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-3">
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] border border-ink-700 bg-ink-800 text-brand-300">
                              <Icon className="h-5 w-5" />
                            </span>
                            <div>
                              <h2 className="font-display text-[15px] font-semibold text-ink-100">
                                {t.label}
                              </h2>
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10.5px] uppercase tracking-wider text-ink-500">
                                  {t.category || 'template'}
                                </span>
                                {(t.inUse ?? 0) > 0 && (
                                  <span className="rounded-full border border-ok-900 bg-ok-950 px-1.5 py-0.5 text-[9.5px] font-medium text-ok-300">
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
                        <div className="mt-3 flex flex-wrap gap-1.5 text-[10.5px]">
                          <span className="rounded-[6px] border border-ink-700 bg-ink-900 px-2 py-0.5 font-mono text-ink-300">
                            :{t.port}
                          </span>
                          {t.mountPath && (
                            <span className="inline-flex items-center gap-1 rounded-[6px] border border-ink-700 bg-ink-900 px-2 py-0.5 font-mono text-ink-400">
                              <HardDrive className="h-2.5 w-2.5" /> {t.mountPath}
                            </span>
                          )}
                          {t.publicNetworking && (
                            <span className="inline-flex items-center gap-1 rounded-[6px] border border-info-950 bg-info-950/60 px-2 py-0.5 text-info-300">
                              <Globe className="h-2.5 w-2.5" /> public
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="mt-4 flex items-center justify-between gap-2 border-t border-ink-700/70 pt-3">
                        <span className="truncate font-mono text-[10.5px] text-ink-500">
                          {t.image}
                        </span>
                        <button
                          onClick={() => openDeploy(t)}
                          className="btn-primary btn-sheen inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[9px] px-3 text-[12px] font-semibold text-ink-950"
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

      {/* Deploy Template Picker Modal */}
      {deployTarget && (
        <div
          className="animate-fade-in fixed inset-0 z-[65] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setDeployTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Deploy ${deployTarget.label}`}
            onClick={(e) => e.stopPropagation()}
            className="animate-pop-in w-full max-w-[440px] rounded-[14px] border border-ink-700 bg-ink-850 p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between">
              <div>
                <h2 className="font-display text-[17px] font-semibold text-ink-100">
                  Deploy {deployTarget.label}
                </h2>
                <p className="mt-0.5 text-[12px] text-ink-400">
                  Choose which project should host this service.
                </p>
              </div>
              <button
                onClick={() => setDeployTarget(null)}
                aria-label="Close"
                className="rounded-[7px] p-1 text-ink-500 hover:bg-ink-800 hover:text-ink-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-ink-400">Project</label>
                <select
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(e.target.value)}
                  className="h-10 w-full rounded-[10px] border border-ink-700 bg-ink-900 px-3 text-[13px] text-ink-100"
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
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-ink-400">
                    New project name
                  </label>
                  <input
                    value={newProjName}
                    onChange={(e) => setNewProjName(e.target.value)}
                    placeholder="my-stack"
                    className="h-10 w-full rounded-[10px] border border-ink-700 bg-ink-900 px-3 text-[13px] text-ink-100 focus:border-brand-400"
                  />
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-[12px] font-medium text-ink-400">
                  Service name
                </label>
                <input
                  value={serviceName}
                  onChange={(e) => setServiceName(e.target.value)}
                  className="h-10 w-full rounded-[10px] border border-ink-700 bg-ink-900 px-3 text-[13px] text-ink-100 focus:border-brand-400"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setDeployTarget(null)}
                className="h-9 rounded-[9px] border border-ink-700 bg-ink-800 px-3.5 text-[12.5px] text-ink-200 hover:bg-ink-750"
              >
                Cancel
              </button>
              <button
                onClick={() => void confirmDeploy()}
                disabled={busy}
                className="btn-primary btn-sheen inline-flex h-9 items-center gap-1.5 rounded-[10px] px-4 text-[12.5px] font-semibold text-ink-950 disabled:opacity-45"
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
