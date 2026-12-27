import { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';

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
      className="animate-fade-in fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onClick={(e) => e.stopPropagation()}
        className="animate-pop-in w-full max-w-[420px] rounded-[14px] border border-ink-700 bg-ink-850 p-5 shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {danger && (
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-err-400/25 bg-err-950 text-err-300">
                <AlertTriangle className="h-4 w-4" />
              </span>
            )}
            <div>
              <h2 id="confirm-title" className="text-[15px] font-semibold text-ink-100">
                {title}
              </h2>
              {description && <p className="mt-1 text-[13px] leading-relaxed text-ink-400">{description}</p>}
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="rounded-[8px] p-1 text-ink-500 transition hover:bg-ink-800 hover:text-ink-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 rounded-[10px] border border-ink-700 bg-ink-800 px-3.5 text-[12.5px] font-medium text-ink-200 transition hover:bg-ink-750"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`h-9 rounded-[10px] px-3.5 text-[12.5px] font-semibold text-white transition disabled:opacity-50 ${
              danger
                ? 'bg-err-400 hover:bg-err-300 text-ink-950'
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
      className="animate-fade-in fixed inset-0 z-[70] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onCancel}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="prompt-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onConfirm(value.trim());
        }}
        className="animate-pop-in w-full max-w-[420px] rounded-[14px] border border-ink-700 bg-ink-850 p-5 shadow-[0_24px_60px_rgba(0,0,0,0.65)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="prompt-title" className="text-[15px] font-semibold text-ink-100">
              {title}
            </h2>
            {description && <p className="mt-1 text-[13px] text-ink-400">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="rounded-[8px] p-1 text-ink-500 transition hover:bg-ink-800 hover:text-ink-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-4">
          {label && <label className="mb-1.5 block text-[12px] font-medium text-ink-400">{label}</label>}
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={placeholder}
            className="h-10 w-full rounded-[10px] border border-ink-700 bg-ink-800 px-3 text-[13px] text-ink-100 placeholder-ink-500 focus:border-brand-400"
          />
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 rounded-[10px] border border-ink-700 bg-ink-800 px-3.5 text-[12.5px] font-medium text-ink-200 transition hover:bg-ink-750"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !value.trim()}
            className="btn-primary btn-sheen h-9 rounded-[10px] px-3.5 text-[12.5px] font-semibold text-ink-950 disabled:opacity-45"
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
