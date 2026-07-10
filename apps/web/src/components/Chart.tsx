'use client';

import { useEffect, useRef } from 'react';

export interface Series {
  label: string;
  color: string;
  values: number[];
}

/**
 * A compact multi-series sparkline. Drawn on canvas rather than SVG because
 * these update every frame and a few hundred DOM nodes per chart would cost
 * more than the simulation tick.
 */
export function Chart({ series, height = 84 }: { series: Series[]; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = height;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, w, h);

    const n = Math.max(...series.map((s) => s.values.length), 1);
    let max = 0;
    for (const s of series) for (const v of s.values) if (v > max) max = v;
    if (max <= 0) max = 1;

    // Horizontal guides at 0, 50, 100% of the observed maximum.
    ctx.strokeStyle = '#1a2233';
    ctx.lineWidth = 1;
    for (const f of [0, 0.5, 1]) {
      const y = h - 4 - f * (h - 12);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    for (const s of series) {
      if (s.values.length < 2) continue;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i < s.values.length; i++) {
        const x = (i / (n - 1 || 1)) * w;
        const y = h - 4 - (s.values[i] / max) * (h - 12);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    ctx.fillStyle = '#64748b';
    ctx.font = '10px ui-monospace, monospace';
    ctx.fillText(max.toFixed(max < 10 ? 2 : 0), 2, 10);
  }, [series, height]);

  return (
    <div>
      <canvas ref={ref} style={{ width: '100%', height }} />
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
        {series.map((s) => (
          <span key={s.label} className="flex items-center gap-1 text-[10px] text-slate-400">
            <span className="inline-block h-[2px] w-3" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}
