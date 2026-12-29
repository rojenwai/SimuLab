'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { RenderHint } from '@simulab/engine';
import type { Frame } from '@/sim/protocol';
import { drawFrame, identityCamera, markerFor, pickEntity, type Camera } from '@/sim/renderers';

/**
 * The canvas. Redraws on every frame the worker publishes, plus on zoom/pan.
 * Rendering is decoupled from the simulation rate entirely: the worker may be
 * running at 5 ticks/s or 500, and this just paints whatever the latest frame is.
 */
export function Viewport({
  frame,
  hint,
  onPick,
  selected,
}: {
  frame: Frame | null;
  hint: RenderHint | null;
  onPick: (entity: number) => void;
  selected: number | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [cam, setCam] = useState<Camera>(identityCamera);
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

  // Match the backing store to the CSS size, accounting for HiDPI.
  const resize = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = wrap.clientWidth * dpr;
    canvas.height = wrap.clientHeight * dpr;
    canvas.style.width = `${wrap.clientWidth}px`;
    canvas.style.height = `${wrap.clientHeight}px`;
  }, []);

  useEffect(() => {
    resize();
    const ro = new ResizeObserver(resize);
    if (wrapRef.current) ro.observe(wrapRef.current);
    return () => ro.disconnect();
  }, [resize]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !frame || !hint) return;
    drawFrame(canvas, frame, hint, cam);

    // Highlight the inspected entity. Where the ring goes is the renderer's
    // business; a timeline has no spatial marker and returns null.
    if (selected !== null && selected >= 0) {
      const mark = markerFor(canvas, frame, hint, cam, selected);
      const ctx = canvas.getContext('2d');
      if (ctx && mark && mark.r > 0) {
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(mark.x, mark.y, mark.r, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }, [frame, hint, cam, selected]);

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    setCam((c) => ({ ...c, zoom: Math.min(40, Math.max(0.25, c.zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12))) }));
  };

  const onDown = (e: React.MouseEvent) => {
    if (e.button === 0 && !e.shiftKey) {
      const canvas = canvasRef.current;
      if (canvas && frame && hint) {
        const id = pickEntity(canvas, frame, hint, cam, e.clientX, e.clientY);
        if (id >= 0) onPick(id);
      }
      return;
    }
    drag.current = { x: e.clientX, y: e.clientY, panX: cam.panX, panY: cam.panY };
  };

  const onMove = (e: React.MouseEvent) => {
    if (!drag.current) return;
    const d = drag.current;
    setCam((c) => ({ ...c, panX: d.panX + (e.clientX - d.x), panY: d.panY + (e.clientY - d.y) }));
  };

  const stop = () => {
    drag.current = null;
  };

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden bg-[#080b12]">
      <canvas
        ref={canvasRef}
        onWheel={onWheel}
        onMouseDown={onDown}
        onMouseMove={onMove}
        onMouseUp={stop}
        onMouseLeave={stop}
        onContextMenu={(e) => e.preventDefault()}
        className="block cursor-crosshair"
      />
      <div className="pointer-events-none absolute bottom-2 left-2 hidden gap-3 rounded bg-black/50 px-2 py-1 font-mono text-[10px] text-slate-400 lg:flex">
        <span>zoom {cam.zoom.toFixed(2)}×</span>
        <span>click: inspect</span>
        <span>shift+drag / middle-drag: pan</span>
        <span>wheel: zoom</span>
      </div>
      {cam.zoom !== 1 || cam.panX !== 0 || cam.panY !== 0 ? (
        <button
          onClick={() => setCam(identityCamera())}
          className="absolute right-2 top-2 rounded border border-edge bg-panel px-2 py-1 text-[11px] text-slate-300 hover:bg-[#1a2233]"
        >
          Reset view
        </button>
      ) : null}
    </div>
  );
}
