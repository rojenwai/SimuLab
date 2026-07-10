/**
 * Canvas renderers, one per render hint.
 *
 * Grids go through ImageData: a single putImageData blits 100k cells far
 * faster than 100k sprite draws would. Agents and graphs use Canvas2D paths,
 * batched by colour so we pay one fill per palette entry rather than per
 * entity.
 *
 * Every renderer reads the same `Frame`, so the engine stays render-agnostic.
 */

import type { RenderHint } from '@simulab/scenarios';
import type { Frame } from './protocol';

export interface Camera {
  zoom: number;
  panX: number;
  panY: number;
}

export const identityCamera = (): Camera => ({ zoom: 1, panX: 0, panY: 0 });

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** World units -> screen, honouring the letterboxed fit plus user zoom/pan. */
export function worldToScreen(
  canvas: HTMLCanvasElement,
  worldW: number,
  worldH: number,
  cam: Camera,
): { scale: number; ox: number; oy: number } {
  const fit = Math.min(canvas.width / worldW, canvas.height / worldH);
  const scale = fit * cam.zoom;
  const ox = (canvas.width - worldW * scale) / 2 + cam.panX;
  const oy = (canvas.height - worldH * scale) / 2 + cam.panY;
  return { scale, ox, oy };
}

/** Reused across frames so we are not reallocating a megabyte every tick. */
let gridImage: ImageData | null = null;
let gridCanvas: HTMLCanvasElement | null = null;
let gridCtx: CanvasRenderingContext2D | null = null;
let gridKey = '';

function drawGrid(ctx: CanvasRenderingContext2D, frame: Frame, hint: Extract<RenderHint, { kind: 'grid' }>, cam: Camera): void {
  const { width, height, colorBy, palette } = hint;
  const values = frame.data[colorBy];
  if (!values) return;

  const key = `${width}x${height}`;
  if (!gridImage || gridKey !== key) {
    gridImage = new ImageData(width, height);
    gridCanvas = document.createElement('canvas');
    gridCanvas.width = width;
    gridCanvas.height = height;
    gridCtx = gridCanvas.getContext('2d');
    gridKey = key;
  }
  if (!gridCanvas || !gridCtx) return;

  const rgb = palette.map(hexToRgb);
  const px = gridImage.data;
  for (let i = 0; i < width * height; i++) {
    const c = rgb[values[i]] ?? rgb[0];
    const o = i * 4;
    px[o] = c[0];
    px[o + 1] = c[1];
    px[o + 2] = c[2];
    px[o + 3] = 255;
  }

  const { scale, ox, oy } = worldToScreen(ctx.canvas, width, height, cam);

  // Blit at native resolution, then scale up with smoothing off so cells stay
  // crisp squares rather than blurred blobs.
  gridCtx.putImageData(gridImage, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(gridCanvas, ox, oy, width * scale, height * scale);
  ctx.imageSmoothingEnabled = true;
}

function drawAgents(ctx: CanvasRenderingContext2D, frame: Frame, hint: Extract<RenderHint, { kind: 'agents' }>, cam: Camera): void {
  const xs = frame.data[hint.posX];
  const ys = frame.data[hint.posY];
  if (!xs || !ys) return;

  const kinds = hint.colorBy ? frame.data[hint.colorBy] : undefined;
  const palette = hint.palette ?? ['#7dd3fc'];
  const { scale, ox, oy } = worldToScreen(ctx.canvas, hint.width, hint.height, cam);
  const r = Math.max(1, (hint.radius ?? 2) * Math.sqrt(cam.zoom));

  ctx.strokeStyle = '#1e2636';
  ctx.lineWidth = 1;
  ctx.strokeRect(ox, oy, hint.width * scale, hint.height * scale);

  // One path per colour: thousands of arcs, a handful of fills.
  for (let c = 0; c < palette.length; c++) {
    ctx.fillStyle = palette[c];
    ctx.beginPath();
    for (let e = 0; e < frame.count; e++) {
      if (!frame.alive[e]) continue;
      if (kinds && kinds[e] !== c) continue;
      const x = ox + xs[e] * scale;
      const y = oy + ys[e] * scale;
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fill();
    if (!kinds) break;
  }
}

function drawGraph(ctx: CanvasRenderingContext2D, frame: Frame, hint: Extract<RenderHint, { kind: 'graph' }>, cam: Camera): void {
  const xs = frame.data[hint.posX];
  const ys = frame.data[hint.posY];
  const state = frame.data[hint.colorBy];
  const prev = frame.data['prev'];
  const blocked = frame.data['blocked'];
  if (!xs || !ys) return;

  let maxX = 1;
  let maxY = 1;
  for (let e = 0; e < frame.count; e++) {
    if (xs[e] > maxX) maxX = xs[e];
    if (ys[e] > maxY) maxY = ys[e];
  }
  const { scale, ox, oy } = worldToScreen(ctx.canvas, maxX + 1, maxY + 1, cam);
  const cell = Math.max(2, scale * 0.8);

  for (let e = 0; e < frame.count; e++) {
    const x = ox + xs[e] * scale;
    const y = oy + ys[e] * scale;
    if (blocked && blocked[e]) ctx.fillStyle = '#0b0f19';
    else if (state && state[e]) ctx.fillStyle = hint.palette[1];
    else ctx.fillStyle = hint.palette[0];
    ctx.fillRect(x - cell / 2, y - cell / 2, cell, cell);
  }

  // Predecessor chain from the goal: the shortest path the algorithm found.
  if (prev) {
    const goal = frame.globals['goal'];
    if (goal !== undefined && prev[goal] >= 0) {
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
  }

  const src = frame.globals['src'];
  const goal = frame.globals['goal'];
  for (const [node, color] of [
    [src, '#22c55e'],
    [goal, '#ef4444'],
  ] as const) {
    if (node === undefined) continue;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(ox + xs[node] * scale, oy + ys[node] * scale, Math.max(3, cell * 0.7), 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Rolling Gantt chart: which process held the CPU on each past tick. */
const ganttHistory: number[] = [];
let ganttKey = '';

function drawGantt(ctx: CanvasRenderingContext2D, frame: Frame, hint: Extract<RenderHint, { kind: 'gantt' }>, _cam: Camera): void {
  const key = `${frame.count}`;
  if (ganttKey !== key) {
    ganttHistory.length = 0;
    ganttKey = key;
  }
  // Rebuild history when the timeline rewinds (time travel, reset).
  if (ganttHistory.length > frame.tick) ganttHistory.length = frame.tick;
  while (ganttHistory.length < frame.tick) ganttHistory.push(frame.globals['cur'] ?? -1);

  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const rows = frame.count;
  const padL = 90;
  const rowH = Math.min(46, (H - 40) / Math.max(1, rows));
  const totalTicks = Math.max(20, ganttHistory.length + 4);
  const colW = (W - padL - 16) / totalTicks;

  const colors = ['#38bdf8', '#a78bfa', '#fb923c', '#4ade80', '#f472b6', '#facc15', '#22d3ee'];

  ctx.font = '12px ui-monospace, monospace';
  ctx.textBaseline = 'middle';

  const state = frame.data[hint.stateComp];
  const remaining = frame.data['remaining'];
  const burst = frame.data['burst'];

  for (let p = 0; p < rows; p++) {
    const y = 24 + p * rowH;
    ctx.fillStyle = '#94a3b8';
    const done = state && state[p] === 3;
    const label = `P${p}${done ? ' ✓' : ''}`;
    ctx.fillText(label, 8, y + rowH / 2);

    if (burst && remaining) {
      ctx.fillStyle = '#64748b';
      ctx.fillText(`${burst[p] - remaining[p]}/${burst[p]}`, 46, y + rowH / 2);
    }

    ctx.fillStyle = '#131a28';
    ctx.fillRect(padL, y + 2, W - padL - 16, rowH - 6);

    for (let t = 0; t < ganttHistory.length; t++) {
      if (ganttHistory[t] !== p) continue;
      ctx.fillStyle = colors[p % colors.length];
      ctx.fillRect(padL + t * colW, y + 2, Math.max(1, colW - 1), rowH - 6);
    }
  }

  // Playhead
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padL + ganttHistory.length * colW, 20);
  ctx.lineTo(padL + ganttHistory.length * colW, 24 + rows * rowH);
  ctx.stroke();

  ctx.fillStyle = '#64748b';
  ctx.fillText(`tick ${frame.tick}`, padL, 10);
}

export function drawFrame(canvas: HTMLCanvasElement, frame: Frame, hint: RenderHint, cam: Camera): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#080b12';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  switch (hint.kind) {
    case 'grid':
      return drawGrid(ctx, frame, hint, cam);
    case 'agents':
      return drawAgents(ctx, frame, hint, cam);
    case 'graph':
      return drawGraph(ctx, frame, hint, cam);
    case 'gantt':
      return drawGantt(ctx, frame, hint, cam);
  }
}

/** Inverse of the grid projection, for click-to-inspect. */
export function pickEntity(
  canvas: HTMLCanvasElement,
  frame: Frame,
  hint: RenderHint,
  cam: Camera,
  clientX: number,
  clientY: number,
): number {
  const rect = canvas.getBoundingClientRect();
  const px = (clientX - rect.left) * (canvas.width / rect.width);
  const py = (clientY - rect.top) * (canvas.height / rect.height);

  if (hint.kind === 'grid') {
    const { scale, ox, oy } = worldToScreen(canvas, hint.width, hint.height, cam);
    const gx = Math.floor((px - ox) / scale);
    const gy = Math.floor((py - oy) / scale);
    if (gx < 0 || gy < 0 || gx >= hint.width || gy >= hint.height) return -1;
    return gy * hint.width + gx;
  }

  if (hint.kind === 'agents' || hint.kind === 'graph') {
    const xs = frame.data[hint.posX];
    const ys = frame.data[hint.posY];
    if (!xs || !ys) return -1;

    let worldW: number;
    let worldH: number;
    if (hint.kind === 'agents') {
      worldW = hint.width;
      worldH = hint.height;
    } else {
      worldW = 1;
      worldH = 1;
      for (let e = 0; e < frame.count; e++) {
        if (xs[e] + 1 > worldW) worldW = xs[e] + 1;
        if (ys[e] + 1 > worldH) worldH = ys[e] + 1;
      }
    }

    const { scale, ox, oy } = worldToScreen(canvas, worldW, worldH, cam);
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
    // Ignore clicks that land nowhere near an entity.
    return bestD < 400 ? best : -1;
  }

  return -1;
}
