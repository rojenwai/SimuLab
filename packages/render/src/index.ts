/**
 * Renderer registry.
 *
 * `drawFrame` used to be a `switch (hint.kind)`, which meant a plugin could not
 * ship its own visualisation without editing the app. Now it is a lookup, and
 * the four built-in renderers register themselves exactly as a plugin does.
 *
 * Importing this module installs a sink into the engine's plugin system, so any
 * plugin's `renderers` are picked up whether it loaded before or after this
 * module. In the worker nobody imports this, no sink is installed, and a
 * plugin's renderers are quietly ignored -- which is why one plugin module can
 * be imported on both sides.
 */

import { Registry, setRendererSink, type RenderHint } from '@simulab/engine';
import { agentsRenderer } from './agents';
import { gridRenderer } from './grid';
import { graphRenderer } from './graph';
import { timelineRenderer } from './timeline';
import { type Camera, type Marker, type RenderFrame, type Renderer } from './types';

export const renderers = new Registry<Renderer>('renderer');

export function registerRenderer(r: Renderer, opts: { override?: boolean } = {}): void {
  renderers.register(r.kind, r, opts);
}

// A plugin declares `renderers: [myRenderer]`; the engine hands them here.
setRendererSink((list) => {
  for (const r of list) registerRenderer(r as Renderer);
});

registerRenderer(gridRenderer);
registerRenderer(agentsRenderer);
registerRenderer(graphRenderer);
registerRenderer(timelineRenderer);
// `gantt` is the pre-plugin name; gallery specs still carry it.
renderers.register('gantt', timelineRenderer);

function lookup(hint: RenderHint): Renderer | undefined {
  return renderers.tryGet(hint.kind);
}

/** Components the worker must ship for this hint. Unknown kinds ask for nothing. */
export function requiredComponents(hint: RenderHint): string[] {
  const r = lookup(hint);
  return r ? r.components(hint) : [];
}

export function drawFrame(canvas: HTMLCanvasElement, frame: RenderFrame, hint: RenderHint, cam: Camera): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#080b12';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const r = lookup(hint);
  if (!r) {
    ctx.fillStyle = '#f43f5e';
    ctx.font = '13px ui-monospace, monospace';
    ctx.fillText(`No renderer registered for "${hint.kind}".`, 16, 28);
    ctx.fillStyle = '#64748b';
    ctx.fillText(`Registered: ${renderers.keys().join(', ')}`, 16, 48);
    return;
  }
  r.draw(ctx, frame, hint, cam);
}

export function pickEntity(
  canvas: HTMLCanvasElement,
  frame: RenderFrame,
  hint: RenderHint,
  cam: Camera,
  clientX: number,
  clientY: number,
): number {
  const r = lookup(hint);
  return r?.pick ? r.pick(canvas, frame, hint, cam, clientX, clientY) : -1;
}

export function markerFor(
  canvas: HTMLCanvasElement,
  frame: RenderFrame,
  hint: RenderHint,
  cam: Camera,
  entity: number,
): Marker | null {
  const r = lookup(hint);
  return r?.marker ? r.marker(canvas, frame, hint, cam, entity) : null;
}

export { agentsRenderer, graphRenderer, gridRenderer, timelineRenderer };
export { identityCamera, fit, toCanvas, hexToRgb } from './types';
export type { Camera, Marker, NumericArray, RenderFrame, Renderer } from './types';
