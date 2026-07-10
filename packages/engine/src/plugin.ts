/**
 * The plugin contract.
 *
 * A simulation family declares, in one object, everything the platform needs:
 * the topologies it introduces, the renderer that draws it, and the scenarios
 * it ships. `registerPlugin` is the *only* thing that touches the core, and it
 * lives here rather than in `world.ts` so the core never imports a simulation.
 *
 * Renderers are the awkward part: they need a canvas, and the engine runs in a
 * worker with no DOM. So the engine does not type them -- it hands them to a
 * sink that `@simulab/render` installs on the main thread. In the worker no
 * sink is installed and the renderers are simply ignored, which is why a
 * plugin can be imported on both sides from one module.
 */

import { Registry } from './registry';
import { topologies, type TopologyFactory } from './topology';
import type { Scenario } from './scenario';

export interface SimulationPlugin {
  id: string;
  name: string;
  description?: string;
  /** New topologies this plugin makes available to everyone. */
  topologies?: TopologyFactory[];
  /** Opaque here; `@simulab/render` gives them a type and a registry. */
  renderers?: unknown[];
  scenarios?: Scenario[];
}

export const plugins = new Registry<SimulationPlugin>('plugin');

type RendererSink = (renderers: unknown[]) => void;

let sink: RendererSink | null = null;
/** Renderers registered before a sink existed. Flushed when one arrives. */
const pending: unknown[] = [];

/**
 * Called by `@simulab/render` on the main thread. Order does not matter:
 * plugins may register before or after the renderer package loads.
 */
export function setRendererSink(fn: RendererSink): void {
  sink = fn;
  if (pending.length) {
    fn(pending.splice(0, pending.length));
  }
}

export function registerPlugin(plugin: SimulationPlugin, opts: { override?: boolean } = {}): void {
  for (const factory of plugin.topologies ?? []) {
    topologies.register(factory.kind, factory, opts);
  }

  if (plugin.renderers?.length) {
    if (sink) sink(plugin.renderers);
    else pending.push(...plugin.renderers);
  }

  plugins.register(plugin.id, plugin, opts);
}

/** Every scenario from every registered plugin, in registration order. */
export function allScenarios(): Scenario[] {
  return plugins.values().flatMap((p) => p.scenarios ?? []);
}
