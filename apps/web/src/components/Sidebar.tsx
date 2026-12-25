import { useNavigate } from 'react-router-dom';
import { Activity, ChevronsUpDown, FolderGit2, LogOut, Plus } from 'lucide-react';
import { timeAgo } from '../api';
import type { Project } from '../types';
import Logo from './Logo';

interface Props {
  active: 'projects' | 'health';
  projects: Project[];
  me: { user: string; lastLogin: { username: string; at: string } | null } | null;
  onNewProject: () => void;
  onLogout: () => void;
}

export default function Sidebar({ active, projects, me, onNewProject, onLogout }: Props) {
  const navigate = useNavigate();
  const recent = projects.slice(0, 6);

  return (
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
        <button
          onClick={() => navigate('/')}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition-colors duration-150 ${
            active === 'projects'
              ? 'bg-ink-800 font-medium text-ink-100'
              : 'text-ink-400 hover:bg-ink-800/70 hover:text-ink-100'
          }`}
        >
          <FolderGit2 size={15} className={active === 'projects' ? 'text-brand-300' : ''} /> Projects
        </button>
        <button
          onClick={() => navigate('/health')}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition-colors duration-150 ${
            active === 'health'
              ? 'bg-ink-800 font-medium text-ink-100'
              : 'text-ink-400 hover:bg-ink-800/70 hover:text-ink-100'
          }`}
        >
          <Activity size={15} className={active === 'health' ? 'text-brand-300' : ''} /> Database health
        </button>
        <button
          onClick={onNewProject}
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
    </aside>
  );
}
