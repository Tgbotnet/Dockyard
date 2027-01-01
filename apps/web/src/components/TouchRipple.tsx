import { useEffect, useRef, useState } from 'react';

interface Ripple {
  id: number;
  x: number;
  y: number;
  size: number;
}

/**
 * Whisper-soft liquid light bloom on touch/click across the UI,
 * complementing the physical travelling dot-wave in GlobalBackdrop.
 */
export default function TouchRipple() {
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const nextId = useRef(1);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    const onDown = (e: PointerEvent) => {
      if (reduced.matches) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target as HTMLElement | null;
      const interactive = Boolean(
        target?.closest('button, a, [role="button"], input, select, textarea, .react-flow__node')
      );
      if (!interactive) return;
      const id = nextId.current++;
      setRipples((prev) => [...prev.slice(-4), { id, x: e.clientX, y: e.clientY, size: 112 }]);
      window.setTimeout(() => {
        setRipples((prev) => prev.filter((r) => r.id !== id));
      }, 660);
    };

    window.addEventListener('pointerdown', onDown, { passive: true });
    return () => window.removeEventListener('pointerdown', onDown);
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 z-[95] overflow-hidden" aria-hidden="true">
      {ripples.map((r) => (
        <span
          key={r.id}
          style={{
            left: r.x,
            top: r.y,
            width: r.size,
            height: r.size,
          }}
          className="absolute -translate-x-1/2 -translate-y-1/2"
        >
          <span className="wave-glow absolute inset-0 rounded-full" />
          <span className="wave-ring absolute inset-0 rounded-full border border-[#a1a39a]/45" />
        </span>
      ))}
    </div>
  );
}
