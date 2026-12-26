import { useId } from 'react';

interface Sample {
  t: number;
  v: number;
}

export default function Sparkline({
  data,
  color = '#a970ff',
  height = 84,
  format = (v: number) => `${Math.round(v)}`,
  label,
  value,
  sub,
}: {
  data: Sample[];
  color?: string;
  height?: number;
  format?: (v: number) => string;
  label: string;
  value: string;
  sub?: string;
}) {
  const gid = useId().replace(/:/g, '');
  const width = 320;
  const padY = 3;
  const maxVal = Math.max(1, ...data.map((d) => d.v), 1e-9) * 1.15;
  const points = data.length
    ? data
        .map((d, i) => {
          const x = (i / Math.max(1, data.length - 1)) * width;
          const y = height - padY - (d.v / maxVal) * (height - padY * 2);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ')
    : '';
  const last = data[data.length - 1];
  const lastY = last !== undefined ? height - padY - (last.v / maxVal) * (height - padY * 2) : height - padY;
  const peak = data.length ? Math.max(...data.map((d) => d.v)) : 0;

  return (
    <div className="group/stat relative overflow-hidden rounded-[14px] border border-ink-700 bg-ink-850 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-ink-600 hover:shadow-[0_14px_34px_rgba(5,3,12,0.4)]">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-ink-500">
            {label}
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="font-display text-[26px] font-semibold leading-[1.1] tracking-[-0.02em] tabular-nums text-ink-100">
              {value}
            </span>
          </div>
          {sub && <div className="mt-0.5 truncate text-[11px] text-ink-500">{sub}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5 pt-1 text-[10px] text-ink-500">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
          Sum
        </div>
      </div>

      <div className="mt-3 flex gap-2">
        <div
          className="flex w-11 shrink-0 flex-col justify-between text-right font-mono text-[10px] leading-none text-ink-500"
          style={{ height }}
        >
          <span className="truncate">{format(peak || 0)}</span>
          <span>{format(0)}</span>
        </div>
        <div className="relative flex-1" style={{ height }}>
          {[0, 0.5, 1].map((f) => (
            <div
              key={f}
              className="absolute inset-x-0 border-t border-dashed border-ink-700/70"
              style={{ top: `${f * 100}%` }}
            />
          ))}
          <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
            <defs>
              <linearGradient id={`g-${gid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity="0.22" />
                <stop offset="100%" stopColor={color} stopOpacity="0" />
              </linearGradient>
            </defs>
            {points && (
              <>
                <polygon
                  className="spark-area-in"
                  points={`0,${height} ${points} ${width},${height}`}
                  fill={`url(#g-${gid})`}
                />
                <polyline
                  className="spark-line-in"
                  points={points}
                  fill="none"
                  stroke={color}
                  strokeWidth="1.75"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              </>
            )}
          </svg>
          {last && (
            <>
              <span
                className="pointer-events-none absolute inset-y-0 border-l border-dashed border-white/25"
                style={{ left: '100%' }}
              />
              <span
                className="spark-dot pointer-events-none absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-ink-850"
                style={{ left: '100%', top: lastY, background: color }}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
