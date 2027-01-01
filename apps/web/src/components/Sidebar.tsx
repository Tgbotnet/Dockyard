import { useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Command,
  FolderKanban,
  Gauge,
  HeartPulse,
  LayoutGrid,
  LogOut,
  Plus,
  Search,
  Shield,
} from 'lucide-react';
import { timeAgo } from '../api';
import { useAuth } from '../context/AuthContext';
import Logo from './Logo';
import MobileDock from './MobileDock';

/**
 * Native iOS-style mobile top bar — NO hamburger menu button!
 * Navigation lives in the floating frosted-glass iOS Dock at the bottom.
 */
export function MobileTopBar({
  title,
  right,
}: {
  title?: string;
  onMenu?: () => void;
  right?: React.ReactNode;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();
  const initial = (user?.user || 'A').slice(0, 1).toUpperCase();
  const onProxy = location.pathname === '/proxy';

  return (
    <header
      className="sticky top-0 z-20 flex shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] bg-ink-950/72 pb-2.5 backdrop-blur-2xl md:hidden"
      style={{
        paddingTop: 'max(10px, env(safe-area-inset-top))',
        paddingLeft: 'max(16px, env(safe-area-inset-left))',
        paddingRight: 'max(16px, env(safe-area-inset-right))',
      }}
    >
      <button
        onClick={() => navigate('/')}
        className="flex min-w-0 items-center gap-2.5 rounded-[10px] py-0.5 text-left"
      >
        <Logo size={27} />
        <span className="truncate font-display text-[17.5px] font-semibold tracking-[-0.025em] text-white">
          {title || 'Dockyard'}
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-2">
        {right}
        <button
          onClick={() => navigate('/proxy')}
          aria-label="Network proxy"
          title="Network proxy"
          className={`ios-control flex h-9 w-9 items-center justify-center rounded-full ${
            onProxy ? '!border-white/45 !bg-white/[0.18] text-white' : 'text-ink-300'
          }`}
        >
          <Shield className="h-[15px] w-[15px]" />
        </button>
        <button
          onClick={() => void logout()}
          aria-label="Sign out"
          title="Sign out"
          className="ios-control flex h-9 w-9 items-center justify-center rounded-full text-[12px] font-semibold text-white"
        >
          {initial}
        </button>
      </div>
    </header>
  );
}

export default function Sidebar({
  onNewProject,
}: {
  onNewProject?: () => void;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, projects, logout, setOpenNewProject, setPaletteOpen } = useAuth();

  const handleNewProject = () => {
    if (onNewProject) {
      onNewProject();
    } else {
      navigate('/');
      setOpenNewProject(true);
    }
  };

  const navItems = [
    { label: 'Projects', path: '/', icon: FolderKanban, active: location.pathname === '/' },
    { label: 'Templates', path: '/templates', icon: LayoutGrid, active: location.pathname === '/templates' },
    { label: 'Activity', path: '/activity', icon: Activity, active: location.pathname === '/activity' },
    { label: 'Observability', path: '/observability', icon: Gauge, active: location.pathname === '/observability' },
    { label: 'Network proxy', path: '/proxy', icon: Shield, active: location.pathname === '/proxy' },
    { label: 'Database health', path: '/health', icon: HeartPulse, active: location.pathname === '/health' },
  ];

  const userName = user?.user || 'admin';
  const lastLoginAt = user?.lastLogin?.at || null;

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden h-full w-[252px] shrink-0 flex-col border-r border-white/[0.08] bg-gradient-to-b from-ink-950/88 to-[#050705]/94 backdrop-blur-2xl md:flex">
        <div className="flex items-center justify-between gap-2 px-3.5 py-4">
          <button
            onClick={() => navigate('/')}
            className="group flex min-w-0 flex-1 items-center gap-2.5 rounded-[12px] px-1.5 py-1.5 text-left transition hover:bg-white/[0.05]"
          >
            <span className="transition-transform duration-300 group-hover:scale-105">
              <Logo size={28} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate font-display text-[15.5px] font-semibold tracking-[-0.025em] text-white">
                Dockyard
              </div>
              <div className="truncate font-mono text-[9.5px] uppercase tracking-[0.08em] text-ink-500">
                PaaS Console
              </div>
            </div>
          </button>
        </div>

        {/* Quick command palette trigger */}
        <div className="px-3 pb-2.5">
          <button
            onClick={() => setPaletteOpen(true)}
            className="flex h-9 w-full items-center gap-2 rounded-[11px] border border-white/[0.09] bg-white/[0.035] px-2.5 text-[12px] text-ink-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition hover:border-white/22 hover:bg-white/[0.07] hover:text-white"
          >
            <Search className="h-3.5 w-3.5 shrink-0 text-ink-500" />
            <span className="flex-1 truncate text-left">Jump to…</span>
            <kbd className="hidden items-center gap-0.5 rounded-[5px] border border-white/12 bg-ink-800/80 px-1.5 py-0.5 font-mono text-[9.5px] text-ink-300 sm:inline-flex">
              <Command className="h-2.5 w-2.5" />K
            </kbd>
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2.5 py-1.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.path}
                onClick={() => navigate(item.path)}
                className={`nav-item group relative flex w-full items-center gap-2.5 rounded-[11px] px-2.5 py-2 text-[13px] font-medium ${
                  item.active
                    ? 'bg-white/[0.11] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_4px_16px_rgba(0,0,0,0.3)]'
                    : 'text-ink-400 hover:bg-white/[0.05] hover:text-ink-100'
                }`}
              >
                {item.active && (
                  <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full bg-[#9cb29e] shadow-[0_0_12px_rgba(156,178,158,0.8)]" />
                )}
                <Icon
                  className={`h-4 w-4 transition-transform duration-200 group-hover:scale-105 ${
                    item.active ? 'text-white' : 'text-ink-500 group-hover:text-ink-200'
                  }`}
                />
                <span>{item.label}</span>
              </button>
            );
          })}

          <button
            onClick={handleNewProject}
            className="nav-item mt-2 flex w-full items-center gap-2.5 rounded-[11px] border border-dashed border-white/15 px-2.5 py-2 text-[12.5px] font-medium text-ink-300 hover:border-white/35 hover:bg-white/[0.06] hover:text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            New project
          </button>

          {projects.length > 0 && (
            <div className="pt-5">
              <div className="flex items-center justify-between px-2.5 pb-1.5 font-mono text-[9.5px] font-semibold uppercase tracking-[0.1em] text-ink-500">
                <span>Projects</span>
                <span className="text-ink-500">{projects.length}</span>
              </div>
              <div className="space-y-0.5">
                {projects.slice(0, 10).map((p) => {
                  const isActive = location.pathname === `/projects/${p.id}`;
                  const dotColor =
                    p.status === 'active'
                      ? 'bg-ok-400 text-ok-400 status-beacon'
                      : p.status === 'failed'
                        ? 'bg-err-400'
                        : p.status === 'building'
                          ? 'bg-warn-400 animate-breathe'
                          : 'bg-ink-600';
                  return (
                    <button
                      key={p.id}
                      onClick={() => navigate(`/projects/${p.id}`)}
                      className={`nav-item flex w-full items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-[12.5px] ${
                        isActive
                          ? 'bg-white/[0.11] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]'
                          : 'text-ink-400 hover:bg-white/[0.05] hover:text-ink-100'
                      }`}
                    >
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border border-white/12 bg-white/[0.06] font-display text-[10px] font-semibold uppercase text-ink-100">
                        {p.name.slice(0, 1)}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-left">{p.name}</span>
                      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor}`} />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </nav>

        <div className="border-t border-white/[0.07] p-3">
          <div className="flex items-center gap-2.5 rounded-[11px] px-1.5 py-1">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/[0.08] text-[12px] font-semibold uppercase text-ink-100">
              {userName.slice(0, 1)}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12.5px] font-medium text-ink-100">{userName}</div>
              <div className="truncate text-[10px] text-ink-500">
                {lastLoginAt ? `Last login ${timeAgo(lastLoginAt)}` : 'Administrator'}
              </div>
            </div>
            <button
              onClick={() => void logout()}
              title="Sign out"
              aria-label="Sign out"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-ink-500 transition hover:bg-white/[0.08] hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Phone floating iOS Dock */}
      <MobileDock onNewAction={onNewProject} newLabel="New project" />
    </>
  );
}
