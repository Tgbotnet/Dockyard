import { useId, useState } from 'react';

function buildSmoothPath(points: ReadonlyArray<readonly [number, number]>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`;
  if (points.length === 2) {
    return `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)} L${points[1][0].toFixed(1)},${points[1][1].toFixed(1)}`;
  }
  let d = `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const cp1x = p1[0] + (p2[0] - p0[0]) / 6;
    const cp1y = p1[1] + (p2[1] - p0[1]) / 6;
    const cp2x = p2[0] - (p3[0] - p1[0]) / 6;
    const cp2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

export default function Sparkline({
  values,
  color = '#9cb29e',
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
  const padY = 8;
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

  const line = buildSmoothPath(points);
  const area = `${line} L${w},${h} L0,${h} Z`;
  const activeIdx = hoverIdx !== null && hoverIdx < data.length ? hoverIdx : data.length - 1;
  const activePt = points[activeIdx];
  const displayVal =
    hoverIdx !== null && formatPoint ? formatPoint(data[hoverIdx], hoverIdx) : valueText;

  return (
    <div
      className="spotlight-card group rounded-[16px] border border-white/[0.095] bg-ink-850/82 p-4 backdrop-blur-xl"
      onPointerMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        e.currentTarget.style.setProperty('--sx', `${e.clientX - rect.left}px`);
        e.currentTarget.style.setProperty('--sy', `${e.clientY - rect.top}px`);
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: color, boxShadow: `0 0 8px ${color}` }}
            />
            {label}
          </div>
          <div className="mt-2 font-display text-[24px] font-semibold leading-none tracking-[-0.03em] text-white tabular-nums transition-colors">
            {displayVal}
          </div>
        </div>
        {subText && (
          <div className="mt-0.5 rounded-full border border-white/[0.07] bg-white/[0.035] px-2 py-0.5 text-right font-mono text-[10px] text-ink-400 tabular-nums">
            {hoverIdx !== null ? `#${hoverIdx + 1}` : subText}
          </div>
        )}
      </div>

      <div
        className="relative mt-4 cursor-crosshair select-none"
        style={{ height }}
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
          setHoverIdx(Math.round(ratio * (data.length - 1)));
        }}
        onTouchMove={(e) => {
          const touch = e.touches[0];
          if (!touch) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.min(1, Math.max(0, (touch.clientX - rect.left) / rect.width));
          setHoverIdx(Math.round(ratio * (data.length - 1)));
        }}
        onTouchEnd={() => setHoverIdx(null)}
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
              stroke="rgba(156,178,158,0.14)"
              strokeDasharray="2 4"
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
              stroke="rgba(156,178,158,0.38)"
              strokeDasharray="2 3"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          )}
          <path d={area} fill={`url(#grad-${gid})`} className="spark-area-in" />
          <path
            d={line}
            fill="none"
            stroke={color}
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            className="spark-line-in"
          />
        </svg>
        <span
          className="spark-dot pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-[3px] ring-ink-900/90 transition-[left,top] duration-75"
          style={{
            left: `${(activePt[0] / w) * 100}%`,
            top: `${(activePt[1] / h) * 100}%`,
            backgroundColor: color,
            boxShadow: `0 0 12px ${color}`,
          }}
        />
      </div>

      {typeof limitPercent === 'number' && Number.isFinite(limitPercent) && (
        <div className="mt-3.5">
          <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
            <div
              className="h-full rounded-full transition-all duration-500 ease-out"
              style={{
                width: `${Math.min(100, Math.max(1.5, limitPercent))}%`,
                backgroundColor: limitPercent > 85 ? '#f87171' : limitPercent > 65 ? '#fbbf24' : color,
                boxShadow:
                  limitPercent > 85
                    ? '0 0 10px rgba(248,113,113,0.45)'
                    : limitPercent > 65
                      ? '0 0 10px rgba(251,191,36,0.35)'
                      : `0 0 8px ${color}40`,
              }}
            />
          </div>
          <div className="mt-1.5 flex justify-between font-mono text-[10px] text-ink-500 tabular-nums">
            <span>{limitPercent.toFixed(1)}% of limit</span>
            <span>100%</span>
          </div>
        </div>
      )}
    </div>
  );
}
