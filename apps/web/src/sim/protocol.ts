/**
 * Main thread <-> worker protocol.
 *
 * The worker owns the World and the TimeMachine. The main thread never touches
 * engine state directly; it sends commands and receives frames. That keeps a
 * 20ms tick from ever stalling the render loop.
 *
 * Frames carry copies of only the component arrays a renderer needs, chosen by
 * the scenario's render hint. A 100k-cell u8 grid is 100KB per frame, which
 * structured-clone moves comfortably at 60fps.
 */

import type { CustomSpec, Diagnostic, Metrics } from '@simulab/engine';
import type { RenderHint } from '@simulab/scenarios';

export type Command =
  | { t: 'load'; scenarioId: string; params: Record<string, number> }
  /** Run a simulation authored in the DSL. `spec` is pure data. */
  | { t: 'loadCustom'; spec: CustomSpec }
  /** Compile + analyse source without running it. Only ever your own source. */
  | { t: 'compile'; source: string }
  | { t: 'play' }
  | { t: 'pause' }
  | { t: 'step'; n?: number }
  | { t: 'stepBack' }
  | { t: 'seek'; tick: number }
  | { t: 'reset' }
  /** Simulation ticks per second. 0 means "as fast as the frame budget allows". */
  | { t: 'speed'; ticksPerSecond: number }
  | { t: 'inspect'; entity: number };

export interface RuleStat {
  id: string;
  fires: number;
}

/** Component banks are always numeric typed arrays, and index like arrays. */
export type NumericArray = Uint8Array | Int32Array | Float32Array | Float64Array;

export interface Frame {
  t: 'frame';
  tick: number;
  time: number;
  done: boolean;
  playing: boolean;
  /** Component name -> values for live entities, indexed by entity id. */
  data: Record<string, NumericArray>;
  alive: Uint8Array;
  count: number;
  globals: Record<string, number>;
  metrics: Metrics;
  ruleStats: RuleStat[];
  /** Measured simulation throughput, not render fps. */
  ticksPerSecond: number;
  msPerTick: number;
  checkpoints: number[];
  maxTick: number;
}

export interface Loaded {
  t: 'loaded';
  scenarioId: string;
  name: string;
  description: string;
  custom: boolean;
  render: RenderHint;
  diagnostics: Diagnostic[];
  componentNames: string[];
  ruleIds: string[];
  capacity: number;
  scheduler: 'tick' | 'event';
}

/** Result of compiling authoring source. `spec` is null when `error` is set. */
export interface Compiled {
  t: 'compiled';
  spec: CustomSpec | null;
  diagnostics: Diagnostic[];
  error: string | null;
}

export interface Inspection {
  t: 'inspection';
  entity: number;
  alive: boolean;
  components: Record<string, number>;
  neighbors: number[];
}

export interface Failure {
  t: 'error';
  message: string;
}

export type Response = Frame | Loaded | Compiled | Inspection | Failure;
