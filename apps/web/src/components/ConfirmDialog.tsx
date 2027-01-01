import { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useSheetDrag } from '../hooks/useSheetDrag';

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  onConfirm,
  onCancel,
  busy = false,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  const { grabberProps, sheetStyle } = useSheetDrag(onCancel);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;
  return (
    <div
      className="animate-backdrop-in fixed inset-0 z-[70] flex items-end justify-center bg-black/62 p-0 backdrop-blur-md sm:items-center sm:p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        style={sheetStyle}
        onClick={(e) => e.stopPropagation()}
        className="animate-sheet-up sm:animate-pop-in ios-sheet w-full rounded-t-[28px] border-b-0 px-5 pt-2.5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:max-w-[430px] sm:rounded-[22px] sm:border-b sm:p-6"
      >
        <div
          {...grabberProps}
          className="mb-3 flex cursor-grab justify-center py-1 active:cursor-grabbing sm:hidden"
        >
          <span className="ios-grabber" />
        </div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3.5">
            {danger && (
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] border border-err-400/28 bg-err-950/80 text-err-300 shadow-[inset_0_1px_0_rgba(255,200,200,0.14)]">
                <AlertTriangle className="h-4 w-4" />
              </span>
            )}
            <div>
              <h2
                id="confirm-title"
                className="font-display text-[17px] font-semibold tracking-[-0.02em] text-white"
              >
                {title}
              </h2>
              {description && (
                <p className="mt-1.5 text-[13px] leading-relaxed text-ink-400">{description}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-500 transition hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="ios-control h-11 rounded-[12px] px-4 text-[13px] font-medium text-ink-200 sm:h-9 sm:rounded-[10px] sm:text-[12.5px]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`h-11 rounded-[12px] px-4 text-[13px] font-semibold transition disabled:opacity-50 sm:h-9 sm:rounded-[10px] sm:text-[12.5px] ${
              danger
                ? 'bg-gradient-to-b from-err-300 to-err-400 text-ink-950 shadow-[inset_0_1px_0_rgba(255,255,255,0.45),0_6px_22px_rgba(248,113,113,0.28)] hover:brightness-105'
                : 'btn-primary btn-sheen text-ink-950'
            }`}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function PromptDialog({
  open,
  title,
  description,
  label,
  placeholder,
  defaultValue = '',
  confirmLabel = 'Create',
  onConfirm,
  onCancel,
  busy = false,
}: {
  open: boolean;
  title: string;
  description?: string;
  label?: string;
  placeholder?: string;
  defaultValue?: string;
  confirmLabel?: string;
  onConfirm: (value: string) => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  const [value, setValue] = useState(defaultValue);
  const { grabberProps, sheetStyle } = useSheetDrag(onCancel);

  useEffect(() => {
    if (open) setValue(defaultValue);
  }, [open, defaultValue]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;
  return (
    <div
      className="animate-backdrop-in fixed inset-0 z-[70] flex items-end justify-center bg-black/62 p-0 backdrop-blur-md sm:items-center sm:p-4"
      onClick={onCancel}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="prompt-title"
        style={sheetStyle}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onConfirm(value.trim());
        }}
        className="animate-sheet-up sm:animate-pop-in ios-sheet w-full rounded-t-[28px] border-b-0 px-5 pt-2.5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:max-w-[430px] sm:rounded-[22px] sm:border-b sm:p-6"
      >
        <div
          {...grabberProps}
          className="mb-3 flex cursor-grab justify-center py-1 active:cursor-grabbing sm:hidden"
        >
          <span className="ios-grabber" />
        </div>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2
              id="prompt-title"
              className="font-display text-[17px] font-semibold tracking-[-0.02em] text-white"
            >
              {title}
            </h2>
            {description && <p className="mt-1 text-[13px] leading-relaxed text-ink-400">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-500 transition hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-4">
          {label && (
            <label className="mb-1.5 block text-[12px] font-medium text-ink-300">{label}</label>
          )}
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={placeholder}
            className="ios-input h-11 w-full rounded-[12px] px-3.5 text-[13.5px] sm:h-10 sm:rounded-[11px] sm:text-[13px]"
          />
        </div>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="ios-control h-11 rounded-[12px] px-4 text-[13px] font-medium text-ink-200 sm:h-9 sm:rounded-[10px] sm:text-[12.5px]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !value.trim()}
            className="btn-primary btn-sheen h-11 rounded-[12px] px-4 text-[13px] font-semibold text-ink-950 disabled:opacity-45 sm:h-9 sm:rounded-[10px] sm:text-[12.5px]"
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
