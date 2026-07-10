/**
 * Continuous-space renderer: boids, particles, drones, vehicles.
 *
 * Batched by colour, so thousands of agents cost a handful of fills rather than
 * one per entity. Optional heading ticks and obstacle rendering let one
 * renderer serve four simulation families.
 */

import type { AgentsHint } from '@simulab/engine';
import { fit, toCanvas, type Marker, type Renderer } from './types';

export const agentsRenderer: Renderer<AgentsHint> = {
  kind: 'agents',

  components: (hint) =>
    [hint.posX, hint.posY, hint.colorBy, hint.velX, hint.velY, hint.blockedBy].filter(
      (c): c is string => typeof c === 'string',
    ),

  draw(ctx, frame, hint, cam) {
    const xs = frame.data[hint.posX];
    const ys = frame.data[hint.posY];
    if (!xs || !ys) return;

    const kinds = hint.colorBy ? frame.data[hint.colorBy] : undefined;
    const blocked = hint.blockedBy ? frame.data[hint.blockedBy] : undefined;
    const vxs = hint.velX ? frame.data[hint.velX] : undefined;
    const vys = hint.velY ? frame.data[hint.velY] : undefined;

    const palette = hint.palette ?? ['#7dd3fc'];
    const { scale, ox, oy } = fit(ctx.canvas, hint.width, hint.height, cam);
    const r = Math.max(1, (hint.radius ?? 2) * Math.sqrt(cam.zoom));

    ctx.strokeStyle = '#1e2636';
    ctx.lineWidth = 1;
    ctx.strokeRect(ox, oy, hint.width * scale, hint.height * scale);

    // Obstacles first, so agents draw on top of them.
    if (blocked) {
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      for (let e = 0; e < frame.count; e++) {
        if (!frame.alive[e] || !blocked[e]) continue;
        const x = ox + xs[e] * scale;
        const y = oy + ys[e] * scale;
        ctx.moveTo(x + r * 2, y);
        ctx.arc(x, y, r * 2, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    // One path per colour: thousands of arcs, a handful of fills.
    for (let c = 0; c < palette.length; c++) {
      ctx.fillStyle = palette[c];
      ctx.beginPath();
      for (let e = 0; e < frame.count; e++) {
        if (!frame.alive[e]) continue;
        if (blocked && blocked[e]) continue;
        if (kinds && kinds[e] !== c) continue;
        const x = ox + xs[e] * scale;
        const y = oy + ys[e] * scale;
        ctx.moveTo(x + r, y);
        ctx.arc(x, y, r, 0, Math.PI * 2);
      }
      ctx.fill();
      if (!kinds) break;
    }

    // Heading ticks: cheap, and they make a flock legible.
    if (vxs && vys && frame.count <= 4000) {
      ctx.strokeStyle = 'rgba(226,232,240,0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let e = 0; e < frame.count; e++) {
        if (!frame.alive[e] || (blocked && blocked[e])) continue;
        const sp = Math.hypot(vxs[e], vys[e]);
        if (sp === 0) continue;
        const x = ox + xs[e] * scale;
        const y = oy + ys[e] * scale;
        ctx.moveTo(x, y);
        ctx.lineTo(x + (vxs[e] / sp) * r * 3, y + (vys[e] / sp) * r * 3);
      }
      ctx.stroke();
    }
  },

  pick(canvas, frame, hint, cam, clientX, clientY) {
    const xs = frame.data[hint.posX];
    const ys = frame.data[hint.posY];
    if (!xs || !ys) return -1;

    const { px, py } = toCanvas(canvas, clientX, clientY);
    const { scale, ox, oy } = fit(canvas, hint.width, hint.height, cam);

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
    // Ignore clicks that land nowhere near an agent.
    return bestD < 400 ? best : -1;
  },

  marker(canvas, frame, hint, cam, entity): Marker | null {
    const xs = frame.data[hint.posX];
    const ys = frame.data[hint.posY];
    if (!xs || !ys || entity < 0 || entity >= frame.count) return null;
    const { scale, ox, oy } = fit(canvas, hint.width, hint.height, cam);
    return { x: ox + xs[entity] * scale, y: oy + ys[entity] * scale, r: 8 };
  },
};
