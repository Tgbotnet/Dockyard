import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  count?: number;
  icon?: React.ComponentType<{ className?: string }>;
  disabled?: boolean;
  ariaLabel?: string;
}

export default function IosSegmented<T extends string>({
  options,
  value,
  onChange,
  variant = 'solid',
  size = 'sm',
  fullWidth = false,
  className = '',
  ariaLabel,
}: {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (next: T) => void;
  variant?: 'solid' | 'subtle';
  size?: 'xs' | 'sm' | 'md';
  fullWidth?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const trackRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const [thumb, setThumb] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const measure = useCallback(() => {
    const track = trackRef.current;
    const btn = btnRefs.current.get(value);
    if (!track || !btn) {
      setThumb((t) => (t.ready ? { ...t, ready: false } : t));
      return;
    }
    const left = btn.offsetLeft;
    const width = btn.offsetWidth;
    setThumb((prev) =>
      Math.abs(prev.left - left) < 0.5 && Math.abs(prev.width - width) < 0.5 && prev.ready
        ? prev
        : { left, width, ready: true }
    );
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, options.length]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const onResize = () => measure();
    window.addEventListener('resize', onResize, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    ro?.observe(track);
    for (const el of btnRefs.current.values()) ro?.observe(el);
    return () => {
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, [measure, options.length]);

  const sizeCls =
    size === 'xs'
      ? 'h-7 px-2.5 text-[11px] rounded-[7px]'
      : size === 'md'
        ? 'h-9 px-3.5 text-[12.5px] rounded-[9px]'
        : 'h-8 px-3 text-[11.5px] rounded-[8px]';

  const trackRadius = size === 'xs' ? 'rounded-[10px]' : size === 'md' ? 'rounded-[12px]' : 'rounded-[11px]';
  const thumbRadius = size === 'xs' ? 'rounded-[7px]' : size === 'md' ? 'rounded-[9px]' : 'rounded-[8px]';

  return (
    <div
      ref={trackRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`ios-segmented relative inline-flex max-w-full items-center overflow-x-auto p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${trackRadius} ${
        fullWidth ? 'flex w-full' : ''
      } ${className}`}
    >
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-1 top-1 left-0 ${thumbRadius} ${
          variant === 'solid' ? 'ios-segmented-thumb' : 'ios-segmented-thumb-subtle'
        }`}
        style={{
          width: thumb.width,
          transform: `translateX(${thumb.left}px)`,
          opacity: thumb.ready ? 1 : 0,
        }}
      />
      {options.map((opt) => {
        const Icon = opt.icon;
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(el) => {
              if (el) btnRefs.current.set(opt.value, el);
              else btnRefs.current.delete(opt.value);
            }}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={opt.ariaLabel || opt.label}
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
            className={`relative z-10 inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap font-medium transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-40 ${sizeCls} ${
              fullWidth ? 'flex-1' : ''
            } ${
              active
                ? variant === 'solid'
                  ? 'font-semibold text-ink-950'
                  : 'font-semibold text-white'
                : 'text-ink-400 hover:text-ink-100'
            }`}
          >
            {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
            {opt.label && <span>{opt.label}</span>}
            {typeof opt.count === 'number' && (
              <span
                className={`font-mono text-[10px] tabular-nums ${
                  active
                    ? variant === 'solid'
                      ? 'text-ink-950/60'
                      : 'text-white/70'
                    : 'text-ink-500'
                }`}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
