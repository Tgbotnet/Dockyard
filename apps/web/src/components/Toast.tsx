import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastKind = 'success' | 'error' | 'info';

export interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
  /** ms until auto-dismiss; 0 keeps it until dismissed. */
  ttl: number;
}

interface ToastCtx {
  push: (text: string, kind?: ToastKind, ttl?: number) => void;
  success: (text: string) => void;
  error: (text: string) => void;
  dismiss: (id: number) => void;
}

const Ctx = createContext<ToastCtx | null>(null);

export function useToast(): ToastCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}

const STYLES: Record<ToastKind, { icon: React.ReactNode; ring: string; text: string }> = {
  success: { icon: <CheckCircle2 size={15} />, ring: 'border-ok-400/35', text: 'text-ok-300' },
  error: { icon: <AlertTriangle size={15} />, ring: 'border-err-400/40', text: 'text-err-300' },
  info: { icon: <Info size={15} />, ring: 'border-ink-600', text: 'text-brand-300' },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t) {
      clearTimeout(t);
      timers.current.delete(id);
    }
    setToasts((list) => list.filter((x) => x.id !== id));
  }, []);

  const push = useCallback(
    (text: string, kind: ToastKind = 'info', ttl = 4000) => {
      const id = ++seq.current;
      setToasts((list) => [...list.slice(-3), { id, kind, text, ttl }]);
      if (ttl > 0) {
        timers.current.set(
          id,
          setTimeout(() => dismiss(id), ttl)
        );
      }
    },
    [dismiss]
  );

  useEffect(() => {
    return () => {
      for (const t of timers.current.values()) clearTimeout(t);
      timers.current.clear();
    };
  }, []);

  const value = useMemo<ToastCtx>(
    () => ({
      push,
      dismiss,
      success: (text: string) => push(text, 'success'),
      error: (text: string) => push(text, 'error', 6000),
    }),
    [push, dismiss]
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 left-1/2 z-[60] flex w-full max-w-[440px] -translate-x-1/2 flex-col items-center gap-2 px-3 sm:bottom-6"
      >
        {toasts.map((t) => {
          const s = STYLES[t.kind];
          return (
            <div
              key={t.id}
              className={`animate-toast-in pointer-events-auto flex w-full items-start gap-2.5 rounded-xl border ${s.ring} bg-ink-800/95 px-3.5 py-2.5 text-[12.5px] leading-[1.45] text-ink-100 shadow-[0_16px_44px_rgba(5,3,12,0.6)] backdrop-blur-md`}
            >
              <span className={`mt-[1px] shrink-0 ${s.text}`}>{s.icon}</span>
              <span className="min-w-0 flex-1 break-words">{t.text}</span>
              <button
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss notification"
                className="-mr-1 shrink-0 rounded-md p-0.5 text-ink-500 transition-colors duration-150 hover:bg-ink-750 hover:text-ink-100"
              >
                <X size={13} />
              </button>
            </div>
          );
        })}
      </div>
    </Ctx.Provider>
  );
}
