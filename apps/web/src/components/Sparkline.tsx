import { useId, useState } from 'react';

export default function Sparkline({
  values,
  color = '#f5f5f7',
  label,
  valueText,
  subText,
  height = 88,
  formatPoint,
  limitPercent,
}: {
  values: number[];
  color?: string;
  label: string;
  valueText: string;
  subText?: string;
  height?: number;
  formatPoint?: (val: number, index: number) => string;
  limitPercent?: number | null;
}) {
  const gid = useId().replace(/:/g, '');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const w = 240;
  const h = height;
  const padY = 6;
  const data = values.length === 0 ? [0, 0] : values.length === 1 ? [values[0], values[0]] : values;
  const max = Math.max(...data, 1);
  const min = Math.min(...data, 0);
  const range = max - min || 1;
  const stepX = w / (data.length - 1);

  const points = data.map((v, i) => {
    const x = i * stepX;
    const y = h - padY - ((v - min) / range) * (h - padY * 2);
    return [x, y] as const;
  });

  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const area = `${line} L${w},${h} L0,${h} Z`;
  const activeIdx = hoverIdx !== null && hoverIdx < data.length ? hoverIdx : data.length - 1;
  const activePt = points[activeIdx];
  const displayVal =
    hoverIdx !== null && formatPoint ? formatPoint(data[hoverIdx], hoverIdx) : valueText;

  return (
    <div className="stat-card group rounded-[12px] border border-ink-700 bg-ink-850 p-4 transition duration-200 hover:border-ink-600">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-[0.07em] text-ink-500">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
            {label}
          </div>
          <div className="mt-1.5 font-display text-[22px] font-semibold leading-none tracking-[-0.02em] text-ink-100 tabular-nums">
            {displayVal}
          </div>
        </div>
        {subText && (
          <div className="mt-0.5 text-right text-[11px] text-ink-500 tabular-nums">
            {hoverIdx !== null ? `sample #${hoverIdx + 1}` : subText}
          </div>
        )}
      </div>

      <div
        className="relative mt-3.5 cursor-crosshair"
        style={{ height }}
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
          setHoverIdx(Math.round(ratio * (data.length - 1)));
        }}
      >
        <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-full w-full overflow-visible">
          <defs>
            <linearGradient id={`grad-${gid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.28" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          {[0.25, 0.5, 0.75].map((f) => (
            <line
              key={f}
              x1="0"
              x2={w}
              y1={h * f}
              y2={h * f}
              stroke="#303036"
              strokeDasharray="3 4"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {hoverIdx !== null && (
            <line
              x1={activePt[0]}
              x2={activePt[0]}
              y1="0"
              y2={h}
              stroke="rgba(255,255,255,0.18)"
              strokeDasharray="2 2"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          )}
          <path d={area} fill={`url(#grad-${gid})`} className="spark-area-in" />
          <path
            d={line}
            fill="none"
            stroke={color}
            strokeWidth="1.75"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            className="spark-line-in"
          />
        </svg>
        <span
          className="spark-dot pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-ink-850"
          style={{
            left: `${(activePt[0] / w) * 100}%`,
            top: `${(activePt[1] / h) * 100}%`,
            backgroundColor: color,
            boxShadow: `0 0 10px ${color}`,
          }}
        />
      </div>

      {typeof limitPercent === 'number' && Number.isFinite(limitPercent) && (
        <div className="mt-3">
          <div className="h-1.5 overflow-hidden rounded-full bg-ink-750">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.min(100, Math.max(1, limitPercent))}%`,
                backgroundColor: limitPercent > 85 ? '#f2555a' : limitPercent > 65 ? '#f5c451' : color,
              }}
            />
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-ink-500 tabular-nums">
            <span>{limitPercent.toFixed(1)}% of limit</span>
            <span>100%</span>
          </div>
        </div>
      )}
    </div>
  );
}
