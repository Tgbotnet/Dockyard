import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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

const ITEMS = [
  { id: 'projects', label: 'Home', path: '/', icon: FolderKanban },
  { id: 'templates', label: 'Apps', path: '/templates', icon: LayoutGrid },
  { id: 'activity', label: 'Feed', path: '/activity', icon: Activity },
  { id: 'observability', label: 'Stats', path: '/observability', icon: Gauge },
  { id: 'health', label: 'Health', path: '/health', icon: HeartPulse },
] as const;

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
  const trackRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [pill, setPill] = useState<{ left: number; width: number; show: boolean }>({
    left: 0,
    width: 0,
    show: false,
  });

  const activeItem = ITEMS.find((it) => it.path === location.pathname);

  const measure = useCallback(() => {
    const btn = activeItem ? btnRefs.current.get(activeItem.id) : null;
    if (!btn) {
      setPill((p) => (p.show ? { ...p, show: false } : p));
      return;
    }
    const left = btn.offsetLeft;
    const width = btn.offsetWidth;
    setPill((prev) =>
      Math.abs(prev.left - left) < 0.5 && Math.abs(prev.width - width) < 0.5 && prev.show
        ? prev
        : { left, width, show: true }
    );
  }, [activeItem]);

  useLayoutEffect(() => {
    measure();
  }, [measure]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    window.addEventListener('resize', measure, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(track);
    return () => {
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, [measure]);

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
      className="animate-dock-in pointer-events-none fixed inset-x-0 z-40 flex justify-center md:hidden"
      style={{
        bottom: 'max(12px, env(safe-area-inset-bottom))',
        paddingLeft: 'max(12px, env(safe-area-inset-left))',
        paddingRight: 'max(12px, env(safe-area-inset-right))',
      }}
    >
      <nav
        aria-label="Mobile dock"
        className="ios-dock pointer-events-auto flex w-full max-w-[430px] items-center gap-1 rounded-[28px] p-1.5"
      >
        <div ref={trackRef} className="relative flex min-w-0 flex-1 items-center gap-0.5">
          {/* Sliding Liquid Glass active lens */}
          <span
            aria-hidden="true"
            className="ios-dock-pill pointer-events-none absolute inset-y-0 left-0 rounded-[20px]"
            style={{
              width: pill.width,
              transform: `translateX(${pill.left}px)`,
              opacity: pill.show ? 1 : 0,
            }}
          >
            <span className="absolute left-1/2 top-[3px] h-[2px] w-4 -translate-x-1/2 rounded-full bg-[#a1a39a] shadow-[0_0_10px_rgba(161,163,154,0.88)]" />
          </span>

          {ITEMS.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.path;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  if (el) btnRefs.current.set(item.id, el);
                  else btnRefs.current.delete(item.id);
                }}
                type="button"
                onClick={() => navigate(item.path)}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                className={`dock-item relative z-10 flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-[20px] pb-[7px] pt-[11px] ${
                  active ? 'text-white' : 'text-ink-400 hover:text-ink-100'
                }`}
              >
                <Icon
                  className={`h-[17px] w-[17px] transition-transform duration-300 ${
                    active ? 'scale-105' : ''
                  }`}
                />
                <span className="truncate text-[10px] font-medium leading-none tracking-[0.01em]">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>

        <span className="mx-0.5 h-6 w-px shrink-0 bg-white/12" />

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
          className="btn-primary flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-950 shadow-[0_4px_20px_rgba(161,163,154,0.34)]"
        >
          <Plus className="h-5 w-5 stroke-[2.3]" />
        </button>
      </nav>
    </div>
  );
}
