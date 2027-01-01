import { useEffect, useRef } from 'react';

interface DotRipple {
  x: number;
  y: number;
  birth: number;
  duration: number;
  speed: number;
  strength: number;
}

/**
 * Persistent living monochrome dot-wave canvas (. . .) + ambient moonlight
 * rendered behind EVERY page in Dockyard.
 *
 * - Dots continuously flow in a calm multi-harmonic ocean swell.
 * - Pointer move/drag creates a subtle liquid wake through nearby dots.
 * - Every touch/click sends a physical travelling ripple wave through the dots
 *   themselves (displacing, swelling, and illuminating crest dots).
 */
export default function GlobalBackdrop() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const spotRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas || typeof window === 'undefined') return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const reducedMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const coarseMq = window.matchMedia('(pointer: coarse)');
    const spotEl = spotRef.current;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let spacing = 24;
    let raf = 0;
    let paused = document.hidden;

    const ripples: DotRipple[] = [];
    const pointer = {
      x: -9999,
      y: -9999,
      tx: -9999,
      ty: -9999,
      active: false,
      energy: 0,
    };

    const syncSize = (force = false) => {
      const rect = container.getBoundingClientRect();
      const nextWidth = Math.max(1, Math.round(rect.width || window.innerWidth));
      const nextHeight = Math.max(1, Math.round(rect.height || window.innerHeight));
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
      const pixelW = Math.max(1, Math.round(nextWidth * nextDpr));
      const pixelH = Math.max(1, Math.round(nextHeight * nextDpr));

      if (
        force ||
        nextWidth !== width ||
        nextHeight !== height ||
        nextDpr !== dpr ||
        canvas.width !== pixelW ||
        canvas.height !== pixelH
      ) {
        width = nextWidth;
        height = nextHeight;
        dpr = nextDpr;
        spacing = width < 640 ? 22 : 24;
        if (canvas.width !== pixelW) canvas.width = pixelW;
        if (canvas.height !== pixelH) canvas.height = pixelH;
      }
      // Always reapply the DPR transform so a backgrounded GPU backing-store
      // reset never leaves dots shrunk into the top-left 1/dpr quadrant.
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const resize = () => syncSize(true);

    const drawStatic = () => {
      syncSize(false);
      ctx.clearRect(0, 0, width, height);
      const cx = width * 0.5;
      const cy = height * 0.42;
      const invRx = 1 / Math.max(1, width * 0.56);
      const invRy = 1 / Math.max(1, height * 0.58);
      const cols = Math.ceil(width / spacing) + 1;
      const rows = Math.ceil(height / spacing) + 1;
      const offX = (width - (cols - 1) * spacing) * 0.5;
      const offY = (height - (rows - 1) * spacing) * 0.5;

      for (let r = 0; r < rows; r++) {
        const gy = offY + r * spacing;
        const dyN = (gy - cy) * invRy;
        const dyN2 = dyN * dyN;
        for (let c = 0; c < cols; c++) {
          const gx = offX + c * spacing;
          const dxN = (gx - cx) * invRx;
          const dist2 = dxN * dxN + dyN2;
          const vig = dist2 < 0.25 ? 1 : Math.max(0.22, 1 - (dist2 - 0.25) * 0.72);
          ctx.fillStyle = `rgba(161,163,154,${(0.18 * vig).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(gx, gy, 1.05, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    const frame = (now: number) => {
      raf = 0;
      if (paused) return;

      syncSize(false);
      const t = now * 0.001;

      // Smooth pointer inertia & gentle wake decay
      if (pointer.active) {
        pointer.x += (pointer.tx - pointer.x) * 0.09;
        pointer.y += (pointer.ty - pointer.y) * 0.09;
        pointer.energy = Math.min(1, pointer.energy + 0.045);
      } else {
        pointer.energy *= 0.96;
      }

      // Prune finished ripples
      for (let i = ripples.length - 1; i >= 0; i--) {
        if (now - ripples[i]!.birth >= ripples[i]!.duration) {
          ripples.splice(i, 1);
        }
      }

      ctx.clearRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.42;
      const invRx = 1 / Math.max(1, width * 0.58);
      const invRy = 1 / Math.max(1, height * 0.6);

      const cols = Math.ceil(width / spacing) + 2;
      const rows = Math.ceil(height / spacing) + 2;
      const offX = (width - (cols - 1) * spacing) * 0.5;
      const offY = (height - (rows - 1) * spacing) * 0.5;

      const pointerActive = pointer.energy > 0.02;
      const rippleCount = ripples.length;

      // Precompute ripple fronts once per frame
      const fronts = rippleCount
        ? ripples.map((rp) => {
            const ageMs = now - rp.birth;
            const age = ageMs * 0.001;
            const progress = ageMs / rp.duration;
            // Smooth ease-out fade so wave dissolves organically
            const env = Math.sin(Math.min(1, progress) * Math.PI * 0.5);
            const fade = Math.pow(1 - progress, 1.55) * (0.4 + 0.6 * env) * rp.strength;
            return {
              x: rp.x,
              y: rp.y,
              radius: age * rp.speed,
              fade,
            };
          })
        : null;

      // Batch crisp dots by small alpha buckets? No — individual arcs on a
      // ~1800-dot grid take <1ms in Chromium/Safari and let every dot smoothly
      // vary in radius, position, and luminance for silky 60fps liquid motion.
      const kWave = (Math.PI * 2) / 68; // calm, clearly readable wave ring spacing
      const invPacket = 1 / (2 * 62 * 62); // focused wave packet so crest reads sharply
      const twoPi = Math.PI * 2;

      for (let r = 0; r < rows; r++) {
        const gy = offY + r * spacing;
        const dyN = (gy - cy) * invRy;
        const dyN2 = dyN * dyN;

        for (let c = 0; c < cols; c++) {
          const gx = offX + c * spacing;
          const dxN = (gx - cx) * invRx;
          const dist2 = dxN * dxN + dyN2;
          const vig = dist2 < 0.25 ? 1 : Math.max(0.2, 1 - (dist2 - 0.25) * 0.72);

          // 1. Calm, slow ocean swell drifting gently across the entire site
          const swellA = Math.sin(gx * 0.0085 + gy * 0.0052 - t * 0.44);
          const swellB = Math.cos(gx * 0.0058 - gy * 0.0088 + t * 0.31);
          const flow = swellA * 0.62 + swellB * 0.38; // [-1, 1]

          let dx = swellB * 0.72;
          let dy = flow * 1.15;
          let radius = 0.98 + flow * 0.14;
          let alpha = (0.145 + flow * 0.036) * vig;
          let crestMix = Math.max(0, flow * 0.35);

          // 2. Whisper-soft liquid cursor/drag wake
          if (pointerActive) {
            const pdx = gx - pointer.x;
            const pdy = gy - pointer.y;
            const pd2 = pdx * pdx + pdy * pdy;
            if (pd2 < 19600) {
              // 140px radius
              const pd = Math.sqrt(pd2);
              const w = 1 - pd / 140;
              const smooth = w * w * pointer.energy;
              const invD = pd > 0.001 ? 1 / pd : 0;
              const push = smooth * 2.0 * Math.sin(w * Math.PI);
              dx += pdx * invD * push;
              dy += pdy * invD * push - smooth * 0.7;
              radius += smooth * 0.36;
              alpha += smooth * 0.16;
              crestMix = Math.min(1, crestMix + smooth * 0.95);
            }
          }

          // 3. Gentle travelling water-drop wave ripples through the dots
          if (fronts) {
            for (let i = 0; i < fronts.length; i++) {
              const f = fronts[i]!;
              const rdx = gx - f.x;
              const rdy = gy - f.y;
              const rd2 = rdx * rdx + rdy * rdy;
              const deltaMax = f.radius + 190;
              if (rd2 > deltaMax * deltaMax) continue;

              const rd = Math.sqrt(rd2);
              const offset = rd - f.radius;
              if (offset > 160 || offset < -210) continue;

              const spread = offset < 0 ? invPacket * 0.7 : invPacket * 1.15;
              const packet = Math.exp(-offset * offset * spread) * f.fade;
              if (packet < 0.012) continue;

              const phase = offset * kWave;
              const crest = Math.cos(phase); // [-1, 1]
              const lift = Math.max(0, crest * 0.65 + 0.35);
              const invRd = rd > 0.001 ? 1 / rd : 0;

              // Calm speed, unmistakable crisp ripple crest through the dots
              const push = crest * packet * 5.2;
              dx += rdx * invRd * push;
              dy += rdy * invRd * push - lift * packet * 1.65;
              radius += lift * packet * 1.38;
              alpha += lift * packet * 0.58;
              crestMix = Math.min(1, crestMix + lift * packet * 1.15);
            }
          }

          if (alpha > 0.9) alpha = 0.9;
          else if (alpha < 0.03) continue;

          if (radius < 0.55) radius = 0.55;
          else if (radius > 2.95) radius = 2.95;

          // Blend Wada #69 Warm Gray (161,163,154) -> luminous Warm Gray (212,214,207) on crests
          const rr = Math.round(161 + (212 - 161) * crestMix);
          const gg = Math.round(163 + (214 - 163) * crestMix);
          const bb = Math.round(154 + (207 - 154) * crestMix);
          ctx.fillStyle = `rgba(${rr},${gg},${bb},${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(gx + dx, gy + dy, radius, 0, twoPi);
          ctx.fill();
        }
      }

      raf = window.requestAnimationFrame(frame);
    };

    const start = () => {
      if (reducedMq.matches) {
        drawStatic();
        return;
      }
      if (!raf && !paused) raf = window.requestAnimationFrame(frame);
    };

    const onResize = () => {
      resize();
      if (reducedMq.matches) drawStatic();
    };

    const onVisibility = () => {
      paused = document.hidden;
      if (paused && raf) {
        window.cancelAnimationFrame(raf);
        raf = 0;
      } else if (!paused) {
        resize();
        start();
      }
    };

    const onPageShow = () => {
      paused = document.hidden;
      resize();
      start();
    };

    const onMove = (e: PointerEvent) => {
      pointer.tx = e.clientX;
      pointer.ty = e.clientY;
      if (!pointer.active) {
        pointer.x = e.clientX;
        pointer.y = e.clientY;
        pointer.active = true;
      }
      if (spotEl && !coarseMq.matches) {
        spotEl.style.setProperty('--mx', `${e.clientX}px`);
        spotEl.style.setProperty('--my', `${e.clientY}px`);
      }
    };

    const onLeave = () => {
      pointer.active = false;
    };

    const onDown = (e: PointerEvent) => {
      if (reducedMq.matches) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;

      pointer.tx = e.clientX;
      pointer.ty = e.clientY;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      pointer.active = true;
      pointer.energy = 1;

      const target = e.target as HTMLElement | null;
      const interactive = Boolean(
        target?.closest('button, a, [role="button"], input, select, textarea, .react-flow__node')
      );

      ripples.push({
        x: e.clientX,
        y: e.clientY,
        birth: performance.now(),
        duration: interactive ? 2050 : 2400,
        speed: interactive ? 250 : 275,
        strength: interactive ? 0.96 : 1.15,
      });
      if (ripples.length > 6) ripples.shift();

      if (!raf && !paused) raf = window.requestAnimationFrame(frame);
    };

    const onReducedChange = () => {
      if (reducedMq.matches) {
        if (raf) {
          window.cancelAnimationFrame(raf);
          raf = 0;
        }
        ripples.length = 0;
        drawStatic();
      } else {
        start();
      }
    };

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    ro?.observe(container);
    const vv = window.visualViewport;

    resize();
    start();

    window.addEventListener('resize', onResize, { passive: true });
    vv?.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    document.addEventListener('pointerleave', onLeave, { passive: true });
    reducedMq.addEventListener('change', onReducedChange);

    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
      vv?.removeEventListener('resize', onResize);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      document.removeEventListener('pointerleave', onLeave);
      reducedMq.removeEventListener('change', onReducedChange);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden bg-ink-900"
      aria-hidden="true"
    >
      {/* Living monochrome dot-wave canvas across the entire website */}
      <canvas ref={canvasRef} className="block h-full w-full" />
      {/* Subtle drifting monochrome moonlight glow */}
      <div className="nebula" />
      {/* Soft desktop cursor halo complementing the dot wake */}
      <div ref={spotRef} className="cursor-dot-glow hidden md:block" />
    </div>
  );
}
