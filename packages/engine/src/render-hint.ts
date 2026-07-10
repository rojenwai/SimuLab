/**
 * How a front end should draw a world.
 *
 * This lives in the engine (rather than a renderer package) because a custom
 * simulation authored in the DSL must serialize its render hint alongside its
 * rules. The engine itself never reads these -- it only carries them.
 *
 * `kind` is an open string: a plugin may ship its own renderer and hint. The
 * four below are the ones the built-in renderers claim.
 */

export interface RenderHintBase {
  kind: string;
  [key: string]: unknown;
}

export interface GridHint extends RenderHintBase {
  kind: 'grid';
  width: number;
  height: number;
  colorBy: string;
  palette: string[];
}

export interface AgentsHint extends RenderHintBase {
  kind: 'agents';
  width: number;
  height: number;
  posX: string;
  posY: string;
  colorBy?: string;
  palette?: string[];
  radius?: number;
  /** Draw a heading tick from these velocity components. */
  velX?: string;
  velY?: string;
  /** Entities whose `blockedBy` component is non-zero draw as obstacles. */
  blockedBy?: string;
}

export interface GraphHint extends RenderHintBase {
  kind: 'graph';
  posX: string;
  posY: string;
  colorBy: string;
  palette: string[];
  /** Optional per-node load, drawn as ring thickness. */
  loadBy?: string;
}

export interface TimelineHint extends RenderHintBase {
  /** `gantt` is the pre-plugin name; both resolve to the timeline renderer. */
  kind: 'timeline' | 'gantt';
  running: string;
  stateComp: string;
}

/**
 * Deliberately the open base, not a union of the four. A union containing an
 * open member cannot be narrowed by `kind`, and a closed union would mean a
 * plugin's renderer needed a line in the core. Renderers look themselves up in
 * the registry by `kind` and cast to the hint they own.
 */
export type RenderHint = RenderHintBase;
