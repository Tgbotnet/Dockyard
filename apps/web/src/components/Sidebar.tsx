import { useNavigate } from 'react-router-dom';
import { Activity, ChevronsUpDown, FolderGit2, Gauge, History, Layers, LogOut, Menu, Plus, X } from 'lucide-react';
import { timeAgo } from '../api';
import type { Project } from '../types';
import Logo from './Logo';

interface Props {
  active: 'projects' | 'health' | 'activity' | 'usage' | 'templates';
  projects: Project[];
  me: { user: string; lastLogin: { username: string; at: string } | null } | null;
  onNewProject: () => void;
  onLogout: () => void;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

export function MobileTopBar({ onMenu }: { onMenu: () => void }) {
  return (
    <div className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2.5 border-b border-ink-700 bg-ink-950/95 px-3 backdrop-blur md:hidden">
      <button
        onClick={onMenu}
        aria-label="Open menu"
        className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-300 transition-colors hover:bg-ink-800 hover:text-ink-100"
      >
        <Menu size={18} />
      </button>
      <span className="flex items-center gap-2">
        <Logo size={22} />
        <span className="text-[13px] font-semibold text-ink-100">RailClone</span>
      </span>
    </div>
  );
}

export default function Sidebar({
  active,
  projects,
  me,
  onNewProject,
  onLogout,
  mobileOpen = false,
  onMobileClose,
}: Props) {
  const navigate = useNavigate();
  const recent = projects.slice(0, 6);

  const go = (path: string) => {
    navigate(path);
    onMobileClose?.();
  };

  const body = (
    <>
      <button onClick={() => go('/')} className="flex items-center gap-2.5 px-4 pb-3 pr-10 pt-4 text-left">
        <Logo size={26} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-ink-100">RailClone</span>
          <span className="block truncate text-[11px] text-ink-500">Self-hosted</span>
        </span>
        <ChevronsUpDown size={14} className="text-ink-500" />
      </button>

      <nav className="mt-1 space-y-0.5 px-2.5">
        <button
          onClick={() => go('/')}
          className={`nav-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] ${
            active === 'projects'
              ? 'bg-ink-800 font-medium text-ink-100'
              : 'text-ink-400 hover:bg-ink-800/70 hover:text-ink-100'
          }`}
        >
          <FolderGit2 size={15} className={active === 'projects' ? 'text-brand-300' : ''} /> Projects
        </button>
        <button
          onClick={() => go('/health')}
          className={`nav-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] ${
            active === 'health'
              ? 'bg-ink-800 font-medium text-ink-100'
              : 'text-ink-400 hover:bg-ink-800/70 hover:text-ink-100'
          }`}
        >
          <Activity size={15} className={active === 'health' ? 'text-brand-300' : ''} /> Database health
        </button>
        <button
          onClick={() => go('/activity')}
          className={`nav-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] ${
            active === 'activity'
              ? 'bg-ink-800 font-medium text-ink-100'
              : 'text-ink-400 hover:bg-ink-800/70 hover:text-ink-100'
          }`}
        >
          <History size={15} className={active === 'activity' ? 'text-brand-300' : ''} /> Activity
        </button>
        <button
          onClick={() => go('/observability')}
          className={`nav-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] ${
            active === 'usage'
              ? 'bg-ink-800 font-medium text-ink-100'
              : 'text-ink-400 hover:bg-ink-800/70 hover:text-ink-100'
          }`}
        >
          <Gauge size={15} className={active === 'usage' ? 'text-brand-300' : ''} /> Observability
        </button>
        <button
          onClick={() => go('/templates')}
          className={`nav-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] ${
            active === 'templates'
              ? 'bg-ink-800 font-medium text-ink-100'
              : 'text-ink-400 hover:bg-ink-800/70 hover:text-ink-100'
          }`}
        >
          <Layers size={15} className={active === 'templates' ? 'text-brand-300' : ''} /> Templates
        </button>
        <button
          onClick={() => {
            onNewProject();
            onMobileClose?.();
          }}
          className="nav-item flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-ink-400 hover:bg-ink-800/70 hover:text-ink-100"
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
              onClick={() => go(`/projects/${p.id}`)}
              className="nav-item flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] text-ink-400 hover:bg-ink-800/60 hover:text-ink-100"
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
              <span className="block truncate text-[12px] font-medium text-ink-200">{me?.user || 'admin'}</span>
              <span className="block truncate text-[10px] text-ink-500">
                {me?.lastLogin ? `Last login ${timeAgo(me.lastLogin.at)}` : 'Local instance'}
              </span>
            </span>
          </div>
          <button
            onClick={onLogout}
            title="Sign out"
            className="rounded-md p-1.5 text-ink-500 transition-colors duration-150 hover:bg-ink-800 hover:text-ink-100"
          >
            <LogOut size={14} />
          </button>
        </div>
      </div>
    </>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden w-[236px] shrink-0 flex-col border-r border-ink-700 bg-ink-950 md:flex">
        {body}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div className="animate-fade-in absolute inset-0 bg-black/65 backdrop-blur-[2px]" onClick={onMobileClose} />
          <aside className="animate-slide-in-left relative flex h-full w-[264px] max-w-[82vw] flex-col border-r border-ink-700 bg-ink-950 shadow-[24px_0_60px_rgba(5,3,12,0.6)]">
            <button
              onClick={onMobileClose}
              aria-label="Close menu"
              className="absolute right-2 top-4 rounded-md p-1.5 text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-100"
            >
              <X size={16} />
            </button>
            {body}
          </aside>
        </div>
      )}
    </>
  );
}
