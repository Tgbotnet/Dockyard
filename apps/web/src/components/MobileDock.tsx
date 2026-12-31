import { useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  FolderKanban,
  Gauge,
  HeartPulse,
  LayoutGrid,
  Plus,
  Search,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function MobileDock({
  onNewAction,
  newLabel = 'New',
}: {
  onNewAction?: () => void;
  newLabel?: string;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { setOpenNewProject, setPaletteOpen } = useAuth();

  const items = [
    { id: 'projects', label: 'Home', path: '/', icon: FolderKanban },
    { id: 'templates', label: 'Apps', path: '/templates', icon: LayoutGrid },
    { id: 'activity', label: 'Feed', path: '/activity', icon: Activity },
    { id: 'observability', label: 'Stats', path: '/observability', icon: Gauge },
    { id: 'health', label: 'Health', path: '/health', icon: HeartPulse },
  ];

  const handleNew = () => {
    if (onNewAction) {
      onNewAction();
    } else {
      navigate('/');
      setOpenNewProject(true);
    }
  };

  return (
    <div
      className="fixed inset-x-0 z-40 flex justify-center px-3 md:hidden"
      style={{ bottom: 'max(12px, env(safe-area-inset-bottom))' }}
    >
      <nav
        aria-label="Mobile dock"
        className="ios-dock flex w-full max-w-[430px] items-center justify-between gap-0.5 rounded-[26px] p-1.5"
      >
        {items.map((item) => {
          const Icon = item.icon;
          const active = location.pathname === item.path;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigate(item.path)}
              aria-label={item.label}
              aria-current={active ? 'page' : undefined}
              className={`dock-item relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-[19px] py-2 ${
                active
                  ? 'bg-white/[0.15] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]'
                  : 'text-ink-400 hover:text-ink-100'
              }`}
            >
              {active && (
                <span className="absolute left-1/2 top-1 h-[2.5px] w-4 -translate-x-1/2 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.75)]" />
              )}
              <Icon className={`h-[18px] w-[18px] transition-transform duration-200 ${active ? 'scale-105' : ''}`} />
              <span className="truncate text-[9.5px] font-medium leading-none tracking-[0.015em]">
                {item.label}
              </span>
            </button>
          );
        })}

        <span className="mx-0.5 h-6 w-px shrink-0 bg-white/10" />

        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          aria-label="Search"
          className="dock-item flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-300 transition hover:bg-white/10 hover:text-white"
        >
          <Search className="h-[18px] w-[18px]" />
        </button>

        <button
          type="button"
          onClick={handleNew}
          aria-label={newLabel}
          className="btn-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-950 shadow-[0_4px_16px_rgba(255,255,255,0.25)]"
        >
          <Plus className="h-5 w-5 stroke-[2.3]" />
        </button>
      </nav>
    </div>
  );
}
