/**
 * The contract between a simulation and the canvas.
 *
 * A renderer sees a `RenderFrame` -- a flat snapshot of component arrays -- and
 * its own hint. It never sees the World, the rules, or the topology. That is
 * what lets the engine run in a worker while the renderer runs on the main
 * thread, and what lets one renderer serve many simulations.
 */

import type { RenderHint } from '@simulab/engine';

/** Component banks are always numeric typed arrays, and index like arrays. */
export type NumericArray = Uint8Array | Int32Array | Float32Array | Float64Array;

export interface RenderFrame {
  tick: number;
  /** Entity ids in [0, count) may be alive. */
  count: number;
  alive: Uint8Array;
  /** Component name -> values indexed by entity id. Only what the hint asked for. */
  data: Record<string, NumericArray>;
  globals: Record<string, number>;
}

export interface Camera {
  zoom: number;
  panX: number;
  panY: number;
}

export const identityCamera = (): Camera => ({ zoom: 1, panX: 0, panY: 0 });

export interface Marker {
  x: number;
  y: number;
  r: number;
}

export interface Renderer<H extends RenderHint = RenderHint> {
  /** The `render.kind` this renderer claims. */
  kind: string;
  /** Which components the worker must ship. Everything else stays home. */
  components(hint: H): string[];
  draw(ctx: CanvasRenderingContext2D, frame: RenderFrame, hint: H, cam: Camera): void;
  /** Entity under the cursor, or -1. */
  pick?(canvas: HTMLCanvasElement, frame: RenderFrame, hint: H, cam: Camera, clientX: number, clientY: number): number;
  /** Where to draw the selection ring, in screen space. */
  marker?(canvas: HTMLCanvasElement, frame: RenderFrame, hint: H, cam: Camera, entity: number): Marker | null;
}

/** World units -> screen, honouring the letterboxed fit plus user zoom/pan. */
export function fit(
  canvas: HTMLCanvasElement,
  worldW: number,
  worldH: number,
  cam: Camera,
): { scale: number; ox: number; oy: number } {
  const base = Math.min(canvas.width / worldW, canvas.height / worldH);
  const scale = base * cam.zoom;
  return {
    scale,
    ox: (canvas.width - worldW * scale) / 2 + cam.panX,
    oy: (canvas.height - worldH * scale) / 2 + cam.panY,
  };
}

/** Canvas pixel coordinates for a mouse event. */
export function toCanvas(canvas: HTMLCanvasElement, clientX: number, clientY: number): { px: number; py: number } {
  const rect = canvas.getBoundingClientRect();
  return {
    px: (clientX - rect.left) * (canvas.width / rect.width),
    py: (clientY - rect.top) * (canvas.height / rect.height),
  };
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
