import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Box,
  Database,
  FolderKanban,
  Gauge,
  GitBranch,
  HeartPulse,
  LayoutGrid,
  Maximize2,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sparkles,
  Square,
  Terminal,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Environment, Service, TemplateInfo } from '../types';

export interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: any;
  iconClass?: string;
  keywords?: string;
  run: () => void;
}

export default function CommandPalette({
  open,
  onClose,
  templates = [],
  environments = [],
  currentEnvId,
  services = [],
  onSelectService,
  onServiceAction,
  onAddImage,
  onAddRepo,
  onAddTemplate,
  onSwitchEnv,
  onCreateEnv,
  onOpenSettings,
  onFitView,
  onAutoLayout,
  onDashboard,
}: {
  open: boolean;
  onClose: () => void;
  templates?: TemplateInfo[];
  environments?: Environment[];
  currentEnvId?: string;
  services?: Service[];
  onSelectService?: (serviceId: string, tab?: 'deployments' | 'variables' | 'metrics' | 'terminal' | 'settings') => void;
  onServiceAction?: (serviceId: string, action: 'redeploy' | 'restart' | 'stop' | 'logs') => void;
  onAddImage?: () => void;
  onAddRepo?: () => void;
  onAddTemplate?: (tpl: TemplateInfo) => void;
  onSwitchEnv?: (envId: string) => void;
  onCreateEnv?: () => void;
  onOpenSettings?: () => void;
  onFitView?: () => void;
  onAutoLayout?: () => void;
  onDashboard?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const { projects, setOpenNewProject } = useAuth();

  useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const out: PaletteItem[] = [];
    const inProject = Boolean(onAddImage || onAddRepo || onSelectService);

    if (onAddRepo) {
      out.push({
        id: 'add-repo',
        group: 'Create',
        label: 'Deploy from Git repository',
        hint: 'Dockerfile or Nixpacks auto-build',
        icon: GitBranch,
        iconClass: 'text-info-300',
        keywords: 'git github repo clone deploy new service',
        run: () => {
          onClose();
          onAddRepo();
        },
      });
    }
    if (onAddImage) {
      out.push({
        id: 'add-image',
        group: 'Create',
        label: 'Deploy Docker image',
        hint: 'Pull from Docker Hub, GHCR, or registry',
        icon: Box,
        iconClass: 'text-brand-300',
        keywords: 'docker container image registry new service',
        run: () => {
          onClose();
          onAddImage();
        },
      });
    }
    if (onCreateEnv) {
      out.push({
        id: 'env-new',
        group: 'Create',
        label: 'New environment',
        hint: 'staging, preview, qa…',
        icon: Plus,
        iconClass: 'text-ink-300',
        keywords: 'environment create add',
        run: () => {
          onClose();
          onCreateEnv();
        },
      });
    }
    if (!inProject) {
      out.push({
        id: 'new-project',
        group: 'Create',
        label: 'Create new project',
        hint: 'Start an empty canvas',
        icon: Plus,
        iconClass: 'text-brand-300',
        keywords: 'project create new',
        run: () => {
          onClose();
          navigate('/');
          setOpenNewProject(true);
        },
      });
    }

    if (onSelectService && services.length > 0) {
      for (const s of services) {
        out.push({
          id: `svc:${s.id}`,
          group: 'Services',
          label: s.name,
          hint: `${s.status || 'idle'} · ${s.source_type === 'repo' ? 'Git' : s.image || 'Image'}`,
          icon: s.check_type === 'tcp' ? Database : Box,
          iconClass: s.status === 'active' ? 'text-ok-400' : 'text-ink-300',
          keywords: `${s.name} ${s.image || ''} ${s.repo_url || ''} service inspect`,
          run: () => {
            onClose();
            onSelectService(s.id, 'deployments');
          },
        });
        if (onServiceAction) {
          out.push({
            id: `svc-logs:${s.id}`,
            group: 'Quick actions',
            label: `Logs · ${s.name}`,
            hint: 'Open build + runtime logs',
            icon: Terminal,
            iconClass: 'text-info-300',
            keywords: `logs tail stdout ${s.name}`,
            run: () => {
              onClose();
              onServiceAction(s.id, 'logs');
            },
          });
          out.push({
            id: `svc-redeploy:${s.id}`,
            group: 'Quick actions',
            label: `Redeploy · ${s.name}`,
            hint: 'Trigger a fresh deploy',
            icon: RefreshCw,
            iconClass: 'text-brand-300',
            keywords: `redeploy deploy rebuild ${s.name}`,
            run: () => {
              onClose();
              onServiceAction(s.id, 'redeploy');
            },
          });
          if (s.status === 'active') {
            out.push({
              id: `svc-stop:${s.id}`,
              group: 'Quick actions',
              label: `Stop · ${s.name}`,
              hint: 'Stop active container',
              icon: Square,
              iconClass: 'text-err-300',
              keywords: `stop kill ${s.name}`,
              run: () => {
                onClose();
                onServiceAction(s.id, 'stop');
              },
            });
          }
        }
      }
    }

    if (onAddTemplate && templates.length > 0) {
      for (const t of templates) {
        out.push({
          id: `tpl:${t.id}`,
          group: 'Templates & Databases',
          label: `Add ${t.label}`,
          hint: t.image,
          icon: t.category === 'database' ? Database : Sparkles,
          iconClass: t.category === 'database' ? 'text-warn-300' : 'text-brand-300',
          keywords: `${t.label} ${t.category || ''} ${t.image} template database`,
          run: () => {
            onClose();
            onAddTemplate(t);
          },
        });
      }
    }

    if (onSwitchEnv && environments.length > 1) {
      for (const e of environments) {
        out.push({
          id: `env:${e.id}`,
          group: 'Environments',
          label: `Switch to ${e.name}`,
          hint: e.id === currentEnvId ? 'Current' : 'Environment',
          icon: Zap,
          iconClass: e.id === currentEnvId ? 'text-ok-400' : 'text-ink-400',
          keywords: `environment switch ${e.name}`,
          run: () => {
            onClose();
            onSwitchEnv(e.id);
          },
        });
      }
    }

    if (onFitView || onAutoLayout || onOpenSettings) {
      if (onAutoLayout) {
        out.push({
          id: 'canvas-auto',
          group: 'Canvas',
          label: 'Auto-layout services',
          hint: 'Arrange nodes cleanly (L)',
          icon: LayoutGrid,
          iconClass: 'text-ink-300',
          keywords: 'auto layout arrange sort canvas',
          run: () => {
            onClose();
            onAutoLayout();
          },
        });
      }
      if (onFitView) {
        out.push({
          id: 'canvas-fit',
          group: 'Canvas',
          label: 'Fit canvas to view',
          hint: 'Center all nodes (F)',
          icon: Maximize2,
          iconClass: 'text-ink-300',
          keywords: 'fit zoom center canvas',
          run: () => {
            onClose();
            onFitView();
          },
        });
      }
      if (onOpenSettings) {
        out.push({
          id: 'proj-settings',
          group: 'Canvas',
          label: 'Open project settings',
          hint: 'Environments, shared vars, danger zone',
          icon: Settings,
          iconClass: 'text-ink-300',
          keywords: 'settings project rename shared variables env diff',
          run: () => {
            onClose();
            onOpenSettings();
          },
        });
      }
    }

    for (const p of projects) {
      out.push({
        id: `proj:${p.id}`,
        group: 'Projects',
        label: p.name,
        hint: `${p.service_count ?? 0} services`,
        icon: FolderKanban,
        iconClass: 'text-brand-300',
        keywords: `project open ${p.name}`,
        run: () => {
          onClose();
          navigate(`/projects/${p.id}`);
        },
      });
    }

    out.push(
      {
        id: 'nav-projects',
        group: 'Navigate',
        label: 'Projects dashboard',
        icon: FolderKanban,
        iconClass: 'text-ink-300',
        keywords: 'home dashboard projects',
        run: () => {
          onClose();
          if (onDashboard) onDashboard();
          else navigate('/');
        },
      },
      {
        id: 'nav-templates',
        group: 'Navigate',
        label: 'Templates catalog',
        icon: Sparkles,
        iconClass: 'text-brand-300',
        keywords: 'templates databases catalog',
        run: () => {
          onClose();
          navigate('/templates');
        },
      },
      {
        id: 'nav-activity',
        group: 'Navigate',
        label: 'Activity & Audit feed',
        icon: Activity,
        iconClass: 'text-ink-300',
        keywords: 'activity audit deployments logins',
        run: () => {
          onClose();
          navigate('/activity');
        },
      },
      {
        id: 'nav-observability',
        group: 'Navigate',
        label: 'Observability & Storage',
        icon: Gauge,
        iconClass: 'text-info-300',
        keywords: 'observability metrics cpu memory docker prune storage',
        run: () => {
          onClose();
          navigate('/observability');
        },
      },
      {
        id: 'nav-doctor',
        group: 'Navigate',
        label: 'Dockyard Doctor',
        hint: 'Health score, diagnostics & one-click repairs',
        icon: Shield,
        iconClass: 'text-ok-300',
        keywords: 'doctor repair heal diagnostics oom disk network cleanup',
        run: () => {
          onClose();
          navigate('/observability?tab=doctor');
        },
      },
      {
        id: 'nav-proxy',
        group: 'Navigate',
        label: 'Network proxy',
        hint: 'Selective HTTP proxy & blocked sites',
        icon: Shield,
        iconClass: 'text-warn-300',
        keywords: 'proxy http telegram mtproto blocked websites direct bypass bandwidth',
        run: () => {
          onClose();
          navigate('/proxy');
        },
      },
      {
        id: 'nav-health',
        group: 'Navigate',
        label: 'Database health',
        icon: HeartPulse,
        iconClass: 'text-ok-400',
        keywords: 'health postgres redis docker tunnel databases',
        run: () => {
          onClose();
          navigate('/health');
        },
      }
    );

    return out;
  }, [
    onAddImage,
    onAddRepo,
    onAddTemplate,
    onAutoLayout,
    onClose,
    onCreateEnv,
    onDashboard,
    onFitView,
    onOpenSettings,
    onSelectService,
    onServiceAction,
    onSwitchEnv,
    currentEnvId,
    environments,
    navigate,
    projects,
    services,
    setOpenNewProject,
    templates,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items.slice(0, 40);
    return items
      .filter((it) =>
        `${it.label} ${it.hint || ''} ${it.group} ${it.keywords || ''}`.toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [items, query]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    if (!open || !filtered[active]) return;
    const el = document.getElementById(`palette-opt-${filtered[active].id}`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, open, filtered]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((a) => Math.min(filtered.length - 1, a + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((a) => Math.max(0, a - 1));
      } else if (e.key === 'Enter' && filtered[active]) {
        e.preventDefault();
        filtered[active].run();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, filtered, active, onClose]);

  if (!open) return null;

  const grouped: Array<{ group: string; entries: Array<{ item: PaletteItem; index: number }> }> = [];
  filtered.forEach((item, index) => {
    let g = grouped.find((x) => x.group === item.group);
    if (!g) {
      g = { group: item.group, entries: [] };
      grouped.push(g);
    }
    g.entries.push({ item, index });
  });

  return (
    <div
      className="animate-backdrop-in fixed inset-0 z-[65] flex items-start justify-center bg-black/62 px-3 pt-[max(14px,env(safe-area-inset-top))] backdrop-blur-md sm:pt-[12vh]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(e) => e.stopPropagation()}
        className="animate-pop-in ios-sheet mt-6 w-full max-w-[600px] overflow-hidden rounded-[22px] sm:mt-0"
      >
        <div className="flex items-center gap-3 border-b border-white/[0.08] bg-white/[0.02] px-4 py-3.5">
          <Search className="h-[18px] w-[18px] shrink-0 text-ink-400" />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-listbox"
            aria-activedescendant={filtered[active] ? `palette-opt-${filtered[active].id}` : undefined}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a project, service, action, or template…"
            className="no-ring w-full bg-transparent text-[16px] text-white placeholder-ink-500 sm:text-[14px]"
          />
          <kbd className="hidden rounded-[6px] border border-white/12 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-ink-300 sm:inline">
            ESC
          </kbd>
        </div>

        <div id="palette-listbox" role="listbox" className="ios-scroll max-h-[56dvh] overflow-y-auto p-2">
          {grouped.length === 0 ? (
            <p className="px-3 py-10 text-center text-[13px] text-ink-500">
              No matches for “{query}”
            </p>
          ) : (
            grouped.map((g) => (
              <div key={g.group} className="mb-2.5 last:mb-0">
                <div className="px-2.5 pb-1 pt-1.5 font-mono text-[9.5px] font-semibold uppercase tracking-[0.11em] text-ink-500">
                  {g.group}
                </div>
                {g.entries.map(({ item, index }) => {
                  const Icon = item.icon;
                  const isActive = index === active;
                  return (
                    <button
                      key={item.id}
                      id={`palette-opt-${item.id}`}
                      role="option"
                      aria-selected={isActive}
                      onMouseEnter={() => setActive(index)}
                      onClick={item.run}
                      className={`relative flex w-full items-center gap-3 rounded-[12px] px-2.5 py-2 text-left transition-all duration-150 ${
                        isActive
                          ? 'bg-white/[0.11] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]'
                          : 'text-ink-300 hover:bg-white/[0.05]'
                      }`}
                    >
                      {isActive && (
                        <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-[#a1a39a] shadow-[0_0_10px_rgba(161,163,154,0.8)]" />
                      )}
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] border transition ${
                          isActive
                            ? 'border-white/20 bg-white/[0.1]'
                            : 'border-white/[0.08] bg-white/[0.04]'
                        }`}
                      >
                        <Icon className={`h-3.5 w-3.5 ${item.iconClass || 'text-ink-300'}`} />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                        {item.label}
                      </span>
                      {item.hint && (
                        <span className="hidden max-w-[40%] truncate font-mono text-[10.5px] text-ink-500 sm:inline">
                          {item.hint}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.07] bg-black/35 px-4 py-2.5 text-[10.5px] text-ink-500">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="rounded-[5px] border border-white/12 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9.5px] text-ink-300">
                ↑↓
              </kbd>{' '}
              navigate
            </span>
            <span>
              <kbd className="rounded-[5px] border border-white/12 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9.5px] text-ink-300">
                ↵
              </kbd>{' '}
              select
            </span>
          </div>
          <span className="font-mono tabular-nums">{filtered.length} commands</span>
        </div>
      </div>
    </div>
  );
}
