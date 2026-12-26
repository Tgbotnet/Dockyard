import { useEffect, useMemo, useRef, useState } from 'react';
import { Box, Database, FolderGit2, GitBranch, Globe, Plus, Search, Terminal, Zap } from 'lucide-react';
import type { Environment, TemplateInfo } from '../types';

export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  group: string;
  icon: React.ReactNode;
  run: () => void;
}

interface Props {
  open: boolean;
  onClose: () => void;
  templates: TemplateInfo[];
  environments: Environment[];
  currentEnvId?: string;
  onAddImage: () => void;
  onAddRepo: () => void;
  onAddTemplate: (templateId: string) => void;
  onSelectEnv: (envId: string) => void;
  onCreateEnv: () => void;
  onGoProjects: () => void;
}

export default function CommandPalette({
  open,
  onClose,
  templates,
  environments,
  currentEnvId,
  onAddImage,
  onAddRepo,
  onAddTemplate,
  onSelectEnv,
  onCreateEnv,
  onGoProjects,
}: Props) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const actions = useMemo<PaletteAction[]>(() => {
    const list: PaletteAction[] = [
      {
        id: 'add-image',
        label: 'Add service from Docker image',
        hint: 'Deploy any public or private image',
        group: 'Services',
        icon: <Box size={15} />,
        run: onAddImage,
      },
      {
        id: 'add-repo',
        label: 'Add service from Git repository',
        hint: 'Dockerfile or zero-config build',
        group: 'Services',
        icon: <GitBranch size={15} />,
        run: onAddRepo,
      },
      ...templates.map((t) => ({
        id: `tpl-${t.id}`,
        label: `Add ${t.label} database`,
        hint: `${t.image} · persistent volume · credentials`,
        group: 'Databases',
        icon: t.id === 'redis' ? <Zap size={15} /> : <Database size={15} />,
        run: () => onAddTemplate(t.id),
      })),
      ...environments.map((e) => ({
        id: `env-${e.id}`,
        label: `Switch to environment: ${e.name}`,
        hint: e.id === currentEnvId ? 'Current' : undefined,
        group: 'Environments',
        icon: <Globe size={15} />,
        run: () => onSelectEnv(e.id),
      })),
      {
        id: 'env-new',
        label: 'Create new environment',
        hint: 'Isolated network, variables and deployments',
        group: 'Environments',
        icon: <Plus size={15} />,
        run: onCreateEnv,
      },
      {
        id: 'go-projects',
        label: 'Go to all projects',
        hint: 'Dashboard',
        group: 'Navigation',
        icon: <FolderGit2 size={15} />,
        run: onGoProjects,
      },
    ];
    return list;
  }, [templates, environments, currentEnvId, onAddImage, onAddRepo, onAddTemplate, onSelectEnv, onCreateEnv, onGoProjects]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter((a) => `${a.label} ${a.hint || ''} ${a.group}`.toLowerCase().includes(q));
  }, [actions, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector(`[data-index="${active}"]`) as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  if (!open) return null;

  const grouped: { group: string; items: (PaletteAction & { index: number })[] }[] = [];
  filtered.forEach((a, index) => {
    let g = grouped.find((x) => x.group === a.group);
    if (!g) {
      g = { group: a.group, items: [] };
      grouped.push(g);
    }
    g.items.push({ ...a, index });
  });

  function choose(action?: PaletteAction) {
    if (!action) return;
    onClose();
    action.run();
  }

  return (
    <div
      className="animate-fade-in fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-3 pt-[10vh] backdrop-blur-[3px] sm:pt-[12vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="animate-pop-in w-full max-w-[580px] overflow-hidden rounded-[14px] border border-ink-700 bg-ink-850 shadow-[0_24px_80px_rgba(5,3,12,0.65)]">
        <div className="flex items-center gap-2.5 border-b border-ink-800 px-4">
          <Search size={16} className="text-ink-500" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActive((a) => Math.min(filtered.length - 1, a + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActive((a) => Math.max(0, a - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                choose(filtered[active]);
              } else if (e.key === 'Escape') {
                onClose();
              }
            }}
            placeholder="Search services, databases, environments…"
            className="no-ring w-full bg-transparent py-3.5 text-[14px] text-ink-100 placeholder-ink-500"
          />
          <kbd className="rounded border border-ink-700 px-1.5 py-0.5 font-mono text-[10px] text-ink-500">ESC</kbd>
        </div>
        <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
          {filtered.length === 0 && (
            <div className="px-3 py-8 text-center text-[13px] text-ink-400">No matching actions</div>
          )}
          {grouped.map((g) => (
            <div key={g.group} className="mb-1.5">
              <div className="px-3 pb-1.5 pt-2.5 text-[11px] font-medium text-ink-500">{g.group}</div>
              {g.items.map((a) => (
                <button
                  key={a.id}
                  data-index={a.index}
                  onMouseMove={() => setActive(a.index)}
                  onClick={() => choose(a)}
                  className={`flex w-full items-center gap-3 rounded-[10px] px-3 py-2 text-left transition-colors duration-150 ${
                    active === a.index ? 'bg-ink-800 text-ink-100' : 'text-ink-300 hover:bg-ink-800/60'
                  }`}
                >
                  <span
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${
                      active === a.index
                        ? 'border-ink-600 bg-ink-750 text-ink-100'
                        : 'border-ink-700 bg-ink-900 text-ink-400'
                    }`}
                  >
                    {a.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px]">{a.label}</span>
                    {a.hint && <span className="block truncate text-[11px] text-ink-500">{a.hint}</span>}
                  </span>
                  {active === a.index && (
                    <span className="flex shrink-0 items-center gap-1 text-[10px] text-ink-500">
                      <Terminal size={11} /> Enter
                    </span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
