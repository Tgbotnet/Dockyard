import { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastKind = 'ok' | 'err' | 'info';

interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
  durationMs: number;
}

interface ToastContextValue {
  push: (text: string, kind?: ToastKind) => void;
  ok: (text: string) => void;
  err: (text: string) => void;
  info: (text: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const itemsRef = useRef<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef<Map<number, number>>(new Map());

  const updateItems = useCallback((fn: (prev: ToastItem[]) => ToastItem[]) => {
    setItems((prev) => {
      const next = fn(prev);
      itemsRef.current = next;
      return next;
    });
  }, []);

  const dismiss = useCallback(
    (id: number) => {
      const t = timers.current.get(id);
      if (t) {
        window.clearTimeout(t);
        timers.current.delete(id);
      }
      updateItems((prev) => prev.filter((x) => x.id !== id));
    },
    [updateItems]
  );

  const push = useCallback(
    (text: string, kind: ToastKind = 'info') => {
      const durationMs = kind === 'err' ? 5200 : 3200;
      const existing = itemsRef.current.find((x) => x.kind === kind && x.text === text);
      if (existing) {
        const oldTimer = timers.current.get(existing.id);
        if (oldTimer) window.clearTimeout(oldTimer);
        timers.current.set(
          existing.id,
          window.setTimeout(() => dismiss(existing.id), durationMs)
        );
        return;
      }
      const id = nextId.current++;
      updateItems((prev) => [...prev.slice(-3), { id, kind, text, durationMs }]);
      timers.current.set(
        id,
        window.setTimeout(() => dismiss(id), durationMs)
      );
    },
    [dismiss, updateItems]
  );

  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const t of map.values()) window.clearTimeout(t);
      map.clear();
    };
  }, []);

  const ok = useCallback((text: string) => push(text, 'ok'), [push]);
  const err = useCallback((text: string) => push(text, 'err'), [push]);
  const info = useCallback((text: string) => push(text, 'info'), [push]);

  return (
    <ToastContext.Provider value={{ push, ok, err, info }}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-3 bottom-[max(88px,calc(76px+env(safe-area-inset-bottom)))] z-[80] flex flex-col items-center gap-2 md:inset-x-auto md:bottom-12 md:right-5 md:w-[376px] md:items-stretch"
        aria-live="polite"
      >
        {items.map((item) => (
          <ToastCard key={item.id} item={item} onDismiss={() => dismiss(item.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: () => void }) {
  const styles =
    item.kind === 'ok'
      ? {
          shell: 'border-ok-400/28 bg-[#0e1b16]/94 text-ok-300',
          iconWrap: 'bg-ok-400/15 text-ok-300',
          bar: 'bg-ok-400/70',
        }
      : item.kind === 'err'
        ? {
            shell: 'border-err-400/35 bg-[#211315]/94 text-err-300',
            iconWrap: 'bg-err-400/15 text-err-300',
            bar: 'bg-err-400/75',
          }
        : {
            shell: 'border-[#a1a39a]/24 bg-[#181b1c]/94 text-ink-100',
            iconWrap: 'bg-[#a1a39a]/15 text-ink-200',
            bar: 'bg-[#a1a39a]/65',
          };
  const Icon = item.kind === 'ok' ? CheckCircle2 : item.kind === 'err' ? AlertCircle : Info;
  return (
    <div
      role={item.kind === 'err' ? 'alert' : 'status'}
      className={`pointer-events-auto animate-toast-in relative flex w-full max-w-[390px] items-center gap-3 overflow-hidden rounded-[18px] border px-3.5 py-2.5 text-[12.5px] leading-snug shadow-[0_18px_46px_rgba(0,0,0,0.62),inset_0_1px_0_rgba(255,255,255,0.16)] backdrop-blur-2xl ${styles.shell}`}
    >
      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${styles.iconWrap}`}>
        <Icon className="h-3.5 w-3.5" />
      </span>
      <span className="min-w-0 flex-1 break-words font-medium">{item.text}</span>
      <button
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full opacity-60 transition hover:bg-white/10 hover:opacity-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
      <span
        aria-hidden="true"
        className={`animate-toast-progress absolute bottom-0 left-0 right-0 h-[1.5px] ${styles.bar}`}
        style={{ animationDuration: `${item.durationMs}ms` }}
      />
    </div>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return { push: () => {}, ok: () => {}, err: () => {}, info: () => {} };
  }
  return ctx;
}
