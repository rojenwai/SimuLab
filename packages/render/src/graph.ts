/**
 * Node-and-edge renderer: search frontiers, routing tables, packet queues.
 *
 * The node layout comes from the simulation's own coordinate components, so a
 * lattice graph draws as a lattice and a routing topology draws where its
 * plugin says. Optional `loadBy` thickens a ring around congested nodes.
 */

import type { GraphHint } from '@simulab/engine';
import { fit, toCanvas, type Marker, type RenderFrame, type Renderer } from './types';

/** Graph extents come from the data, not the hint. */
function extent(frame: RenderFrame, hint: GraphHint): { w: number; h: number } {
  const xs = frame.data[hint.posX];
  const ys = frame.data[hint.posY];
  let w = 1;
  let h = 1;
  if (xs && ys) {
    for (let e = 0; e < frame.count; e++) {
      if (xs[e] + 1 > w) w = xs[e] + 1;
      if (ys[e] + 1 > h) h = ys[e] + 1;
    }
  }
  return { w, h };
}

export const graphRenderer: Renderer<GraphHint> = {
  kind: 'graph',

  components: (hint) =>
    [hint.posX, hint.posY, hint.colorBy, hint.loadBy, 'prev', 'blocked'].filter(
      (c): c is string => typeof c === 'string',
    ),

  draw(ctx, frame, hint, cam) {
    const xs = frame.data[hint.posX];
    const ys = frame.data[hint.posY];
    if (!xs || !ys) return;

    const state = frame.data[hint.colorBy];
    const load = hint.loadBy ? frame.data[hint.loadBy] : undefined;
    const prev = frame.data['prev'];
    const blocked = frame.data['blocked'];

    const { w, h } = extent(frame, hint);
    const { scale, ox, oy } = fit(ctx.canvas, w, h, cam);
    const cell = Math.max(2, scale * 0.8);

    for (let e = 0; e < frame.count; e++) {
      const x = ox + xs[e] * scale;
      const y = oy + ys[e] * scale;
      if (blocked && blocked[e]) ctx.fillStyle = '#0b0f19';
      else if (state && state[e]) ctx.fillStyle = hint.palette[Math.min(state[e], hint.palette.length - 1)];
      else ctx.fillStyle = hint.palette[0];
      ctx.fillRect(x - cell / 2, y - cell / 2, cell, cell);
    }

    // Congestion ring: thickness tracks queue depth.
    if (load) {
      let peak = 1;
      for (let e = 0; e < frame.count; e++) if (load[e] > peak) peak = load[e];
      ctx.strokeStyle = '#f43f5e';
      for (let e = 0; e < frame.count; e++) {
        if (!load[e]) continue;
        ctx.lineWidth = Math.max(1, (load[e] / peak) * cell * 0.5);
        ctx.beginPath();
        ctx.arc(ox + xs[e] * scale, oy + ys[e] * scale, cell * 0.7, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Predecessor chain from the goal: the shortest path the algorithm found.
    const goal = frame.globals['goal'];
    if (prev && goal !== undefined && prev[goal] >= 0) {
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = Math.max(1.5, scale * 0.25);
      ctx.beginPath();
      let node = goal;
      let hops = 0;
      ctx.moveTo(ox + xs[node] * scale, oy + ys[node] * scale);
      while (prev[node] >= 0 && hops++ < frame.count) {
        node = prev[node];
        ctx.lineTo(ox + xs[node] * scale, oy + ys[node] * scale);
      }
      ctx.stroke();
    }

    for (const [node, color] of [
      [frame.globals['src'], '#22c55e'],
      [frame.globals['goal'], '#ef4444'],
    ] as const) {
      if (node === undefined) continue;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(ox + xs[node] * scale, oy + ys[node] * scale, Math.max(3, cell * 0.7), 0, Math.PI * 2);
      ctx.fill();
    }
  },

  pick(canvas, frame, hint, cam, clientX, clientY) {
    const xs = frame.data[hint.posX];
    const ys = frame.data[hint.posY];
    if (!xs || !ys) return -1;

    const { px, py } = toCanvas(canvas, clientX, clientY);
    const { w, h } = extent(frame, hint);
    const { scale, ox, oy } = fit(canvas, w, h, cam);

    let best = -1;
    let bestD = Infinity;
    for (let e = 0; e < frame.count; e++) {
      if (!frame.alive[e]) continue;
      const dx = ox + xs[e] * scale - px;
      const dy = oy + ys[e] * scale - py;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = e;
      }
    }
    return bestD < 400 ? best : -1;
  },

  marker(canvas, frame, hint, cam, entity): Marker | null {
    const xs = frame.data[hint.posX];
    const ys = frame.data[hint.posY];
    if (!xs || !ys || entity < 0 || entity >= frame.count) return null;
    const { w, h } = extent(frame, hint);
    const { scale, ox, oy } = fit(canvas, w, h, cam);
    return { x: ox + xs[entity] * scale, y: oy + ys[entity] * scale, r: 8 };
  },
};
