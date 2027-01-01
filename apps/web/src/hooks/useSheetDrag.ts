import { useCallback, useRef, useState } from 'react';

/**
 * Lightweight iOS bottom-sheet drag-to-dismiss gesture for sheet grabbers.
 * Springs back smoothly if released early; dismisses on pull > threshold or fast flick.
 */
export function useSheetDrag(onClose: () => void, threshold = 96) {
  const [offsetY, setOffsetY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startY = useRef(0);
  const lastY = useRef(0);
  const lastT = useRef(0);
  const velocity = useRef(0);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    startY.current = e.clientY;
    lastY.current = e.clientY;
    lastT.current = performance.now();
    velocity.current = 0;
    setDragging(true);
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }, []);

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!dragging) return;
      const now = performance.now();
      const dt = Math.max(1, now - lastT.current);
      velocity.current = (e.clientY - lastY.current) / dt;
      lastY.current = e.clientY;
      lastT.current = now;
      const delta = e.clientY - startY.current;
      // Rubber-band resistance when pulling upward past 0
      setOffsetY(delta < 0 ? delta * 0.16 : delta);
    },
    [dragging]
  );

  const finish = useCallback(() => {
    if (!dragging) return;
    setDragging(false);
    const shouldClose = offsetY > threshold || velocity.current > 0.65;
    setOffsetY(0);
    if (shouldClose) onClose();
  }, [dragging, offsetY, threshold, onClose]);

  const sheetStyle: React.CSSProperties | undefined =
    offsetY !== 0 || dragging
      ? {
          transform: `translate3d(0, ${offsetY}px, 0)`,
          transition: dragging ? 'none' : 'transform 340ms cubic-bezier(0.32, 0.72, 0, 1)',
        }
      : undefined;

  const grabberProps = {
    onPointerDown,
    onPointerMove,
    onPointerUp: finish,
    onPointerCancel: finish,
    style: { touchAction: 'none' as const },
  };

  return { grabberProps, sheetStyle, dragging };
}
