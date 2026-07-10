/**
 * Timeline / Gantt renderer: who held the resource on each past tick.
 *
 * The engine does not keep this history -- a scheduler's world only knows who
 * is running *now*. The renderer accumulates it, and rebuilds when the timeline
 * rewinds, so scrubbing back does not leave a phantom future on the chart.
 */

import type { TimelineHint } from '@simulab/engine';
import type { Marker, Renderer } from './types';

const COLORS = ['#38bdf8', '#a78bfa', '#fb923c', '#4ade80', '#f472b6', '#facc15', '#22d3ee'];

let history: number[] = [];
let key = '';

export const timelineRenderer: Renderer<TimelineHint> = {
  kind: 'timeline',

  components: (hint) => [hint.stateComp, 'arrival', 'burst', 'remaining', 'deadline', 'prio', 'start', 'finish'],

  draw(ctx, frame, hint, _cam) {
    const k = `${frame.count}`;
    if (key !== k) {
      history = [];
      key = k;
    }
    // Time travel rewound us; drop the future before extending.
    if (history.length > frame.tick) history.length = frame.tick;
    while (history.length < frame.tick) history.push(frame.globals[hint.running] ?? -1);

    const W = ctx.canvas.width;
    const H = ctx.canvas.height;
    const rows = frame.count;
    const padL = 90;
    const rowH = Math.min(46, (H - 40) / Math.max(1, rows));
    const totalTicks = Math.max(20, history.length + 4);
    const colW = (W - padL - 16) / totalTicks;

    ctx.font = '12px ui-monospace, monospace';
    ctx.textBaseline = 'middle';

    const state = frame.data[hint.stateComp];
    const remaining = frame.data['remaining'];
    const burst = frame.data['burst'];

    for (let p = 0; p < rows; p++) {
      const y = 24 + p * rowH;
      const done = state && state[p] === 3;

      ctx.fillStyle = '#94a3b8';
      ctx.fillText(`P${p}${done ? ' ✓' : ''}`, 8, y + rowH / 2);

      if (burst && remaining) {
        ctx.fillStyle = '#64748b';
        ctx.fillText(`${burst[p] - remaining[p]}/${burst[p]}`, 46, y + rowH / 2);
      }

      ctx.fillStyle = '#131a28';
      ctx.fillRect(padL, y + 2, W - padL - 16, rowH - 6);

      for (let t = 0; t < history.length; t++) {
        if (history[t] !== p) continue;
        ctx.fillStyle = COLORS[p % COLORS.length];
        ctx.fillRect(padL + t * colW, y + 2, Math.max(1, colW - 1), rowH - 6);
      }
    }

    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL + history.length * colW, 20);
    ctx.lineTo(padL + history.length * colW, 24 + rows * rowH);
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.fillText(`tick ${frame.tick}`, padL, 10);
  },

  marker(): Marker | null {
    return null; // rows are not spatial
  },
};

export function resetTimelineHistory(): void {
  history = [];
  key = '';
}
