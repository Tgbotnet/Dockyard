import { useId } from 'react';

interface Sample {
  t: number;
  v: number;
}

export default function Sparkline({
  data,
  color = '#a78bfa',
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
    <div className="rounded-[10px] border border-ink-800 bg-ink-850 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[14px] font-semibold leading-5 text-ink-100">{label}</div>
          {sub && <div className="mt-0.5 truncate text-[11px] text-ink-500">{sub}</div>}
        </div>
        <div className="shrink-0 text-right">
          <div className="font-mono text-[13px] font-medium leading-5 text-ink-100">{value}</div>
          <div className="mt-0.5 flex items-center justify-end gap-1.5 text-[10px] text-ink-500">
            <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} />
            Sum
          </div>
        </div>
      </div>

      <div className="mt-3 flex gap-2">
        <div
          className="flex w-11 shrink-0 flex-col justify-between text-right text-[10px] leading-none text-ink-500"
          style={{ height }}
        >
          <span className="truncate">{format(peak || 0)}</span>
          <span>{format(0)}</span>
        </div>
        <div className="relative flex-1" style={{ height }}>
          {[0, 0.5, 1].map((f) => (
            <div
              key={f}
              className="absolute inset-x-0 border-t border-dashed border-ink-800"
              style={{ top: `${f * 100}%` }}
            />
          ))}
          <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
            <defs>
              <linearGradient id={`g-${gid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity="0.28" />
                <stop offset="100%" stopColor={color} stopOpacity="0" />
              </linearGradient>
            </defs>
            {points && (
              <>
                <polygon points={`0,${height} ${points} ${width},${height}`} fill={`url(#g-${gid})`} />
                <polyline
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
            <span
              className="pointer-events-none absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
              style={{ left: '100%', top: lastY, background: color }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
