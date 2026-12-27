import { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastKind = 'ok' | 'err' | 'info';

interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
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
  const nextId = useRef(1);
  const timers = useRef<Map<number, number>>(new Map());

  const dismiss = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t) {
      window.clearTimeout(t);
      timers.current.delete(id);
    }
    setItems((prev) => prev.filter((x) => x.id !== id));
  }, []);

  const push = useCallback(
    (text: string, kind: ToastKind = 'info') => {
      const id = nextId.current++;
      setItems((prev) => [...prev.slice(-3), { id, kind, text }]);
      const t = window.setTimeout(() => dismiss(id), kind === 'err' ? 5200 : 3200);
      timers.current.set(id, t);
    },
    [dismiss]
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
        className="pointer-events-none fixed bottom-24 right-4 z-[80] flex max-w-[380px] flex-col gap-2 md:bottom-5 md:right-5"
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
      ? 'border-ok-900 bg-[#0e1f18]/95 text-ok-300'
      : item.kind === 'err'
        ? 'border-err-400/35 bg-[#241114]/95 text-err-300'
        : 'border-ink-700 bg-ink-850/95 text-ink-100';
  const Icon =
    item.kind === 'ok' ? CheckCircle2 : item.kind === 'err' ? AlertCircle : Info;
  return (
    <div
      role={item.kind === 'err' ? 'alert' : 'status'}
      className={`pointer-events-auto animate-toast-in flex items-start gap-2.5 rounded-[12px] border px-3.5 py-2.5 text-[12.5px] leading-snug shadow-[0_14px_34px_rgba(0,0,0,0.55)] backdrop-blur-xl ${styles}`}
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="flex-1 break-words">{item.text}</span>
      <button
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="rounded p-0.5 opacity-60 transition hover:opacity-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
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
