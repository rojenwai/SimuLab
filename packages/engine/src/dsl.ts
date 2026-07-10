/**
 * The authoring DSL: user source -> a fully serializable simulation.
 *
 * The script is *declarative*. It calls builder functions that accumulate
 * state; the result is `CustomSpec`, which is plain JSON. That is the whole
 * point: a shared simulation travels as data, so loading someone else's
 * creation never executes their code -- only your own drafts are ever compiled.
 *
 * SANDBOXING, honestly stated
 * ---------------------------
 * The source runs through `new Function` with most dangerous globals shadowed
 * to `undefined`, inside a Web Worker with no DOM. That is a *footgun guard*,
 * not a security boundary: `eval` cannot be shadowed at all in strict mode,
 * and a determined script reaches the real global via `({}).constructor
 * .constructor`. It is sufficient for a local-first tool where you only ever
 * compile source you wrote yourself -- shared simulations travel as IR data
 * and are never eval'd. A true boundary needs QuickJS-in-WASM or a sandboxed
 * iframe, and is noted as future work.
 *
 * Non-termination is not preventable here either -- `while(true)` in a script
 * hangs the worker. The main thread runs a watchdog and restarts it.
 */

import { analyze, type Diagnostic } from './analysis';
import * as irb from './ir/builder';
import type { Rule, RuleProgram, TopoSpec } from './ir/types';
import type { RenderHint } from './render-hint';
import type { CompSpec, Schema } from './store';
import { applySetup, type InitValue, type SetupOp } from './setup';
import { World } from './world';

export interface CustomSpec {
  name: string;
  description: string;
  program: RuleProgram;
  setup: SetupOp[];
  render: RenderHint;
}

export class DslError extends Error {
  constructor(
    message: string,
    readonly line?: number,
  ) {
    super(message);
    this.name = 'DslError';
  }
}

/** Guard rails against a typo allocating 400GB. */
const MAX_CAPACITY = 4_000_000;
const MAX_RULES = 200;
const MAX_SOURCE = 64 * 1024;

/**
 * Names blanked out inside the script. Any of these that the DSL also defines
 * (notably `self`, which is both a worker global and our component accessor)
 * resolve to the DSL binding instead.
 *
 * `eval` and `arguments` are absent on purpose: strict mode forbids them as
 * parameter names, so they cannot be shadowed this way. Another reminder that
 * this is a footgun guard, not a sandbox.
 */
const BLOCKED = [
  'self', 'globalThis', 'window', 'document', 'top', 'parent', 'frames',
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts',
  'postMessage', 'onmessage', 'addEventListener', 'removeEventListener',
  'indexedDB', 'caches', 'localStorage', 'sessionStorage', 'navigator', 'location',
  'Worker', 'SharedWorker', 'ServiceWorker', 'BroadcastChannel',
  'Function', 'require', 'process', 'module', 'exports', '__dirname', '__filename',
  'setTimeout', 'setInterval', 'queueMicrotask', 'Notification', 'crypto',
];

class Builder {
  name = 'Untitled Simulation';
  description = '';
  schema: Schema = {};
  capacity = 0;
  topology: TopoSpec | null = null;
  /** Kept alongside the spec: `TopoSpec` is open, so its fields are `unknown`. */
  gridSize: { w: number; h: number } | null = null;
  spaceSize: { w: number; h: number; posX: string; posY: string } | null = null;
  globals: Record<string, number> = {};
  arrays: Record<string, { size: number; init?: number }> = {};
  rules: Rule[] = [];
  setup: SetupOp[] = [];
  render: RenderHint | null = null;
  seed = 1;
  dt = 1;
  scheduler: 'tick' | 'event' = 'tick';
  fillEntities = false;
}

function comp(kind: CompSpec['kind']) {
  return (opts: Partial<Omit<CompSpec, 'kind'>> = {}): CompSpec => ({ kind, ...opts });
}

/** The functions a script may call. Everything else is `undefined`. */
function dslApi(b: Builder): Record<string, unknown> {
  const requireGrid = (fn: string) => {
    if (!b.gridSize) throw new DslError(`${fn}() requires a grid() topology`);
    return b.gridSize;
  };

  return {
    // ---- metadata
    describe: (name: string, description = '') => {
      b.name = String(name);
      b.description = String(description);
    },

    // ---- component schema
    schema: (s: Schema) => {
      b.schema = { ...b.schema, ...s };
    },
    u8: comp('u8'),
    i32: comp('i32'),
    f32: comp('f32'),
    f64: comp('f64'),

    // ---- topology (also fixes the entity population)
    grid: (width: number, height: number, opts: { wrap?: boolean } = {}) => {
      if (width * height > MAX_CAPACITY) throw new DslError(`grid too large: ${width}x${height}`);
      b.topology = { kind: 'grid', width, height, wrap: opts.wrap ?? true };
      b.gridSize = { w: width, h: height };
      b.capacity = width * height;
      b.fillEntities = true; // one entity per cell
    },
    space: (
      width: number,
      height: number,
      opts: { cellSize?: number; posX?: string; posY?: string } = {},
    ) => {
      const posX = opts.posX ?? 'x';
      const posY = opts.posY ?? 'y';
      b.topology = { kind: 'space', width, height, cellSize: opts.cellSize ?? 32, posX, posY };
      b.spaceSize = { w: width, h: height, posX, posY };
      b.fillEntities = false;
    },
    graph: (nodeCount: number, edges: { u: number; v: number; w?: number }[], opts: { directed?: boolean } = {}) => {
      if (nodeCount > MAX_CAPACITY) throw new DslError(`graph too large: ${nodeCount} nodes`);
      b.topology = { kind: 'graph', nodeCount, edges, directed: opts.directed ?? false };
      b.capacity = nodeCount;
      b.fillEntities = true;
    },
    /** No neighbourhood; only `everyone()` queries. Used by schedulers. */
    globalOnly: () => {
      b.topology = { kind: 'none' };
      b.fillEntities = false;
    },

    capacity: (n: number) => {
      if (n > MAX_CAPACITY) throw new DslError(`capacity too large: ${n}`);
      b.capacity = n;
    },

    // ---- state
    globals: (g: Record<string, number>) => {
      b.globals = { ...b.globals, ...g };
    },
    arrays: (a: Record<string, { size: number; init?: number }>) => {
      b.arrays = { ...b.arrays, ...a };
    },

    // ---- meta
    seed: (n: number) => {
      b.seed = n >>> 0;
    },
    dt: (n: number) => {
      b.dt = n;
    },
    scheduler: (s: 'tick' | 'event') => {
      if (s !== 'tick' && s !== 'event') throw new DslError(`scheduler must be 'tick' or 'event'`);
      b.scheduler = s;
    },

    // ---- rules
    rule: (id: string, actions: unknown[], opts: object = {}) =>
      b.rules.push(irb.onTick(id, actions as never, opts as never)),
    onEvent: (id: string, event: string, actions: unknown[], opts: object = {}) =>
      b.rules.push(irb.onEvent(id, event, actions as never, opts as never)),
    onInit: (id: string, actions: unknown[], opts: object = {}) =>
      b.rules.push(irb.onInit(id, actions as never, opts as never)),
    onTimer: (id: string, every: number, actions: unknown[], opts: object = {}) =>
      b.rules.push(irb.onTimer(id, every, actions as never, opts as never)),

    // ---- initial state (declarative, so it serializes)
    seedRandom: (
      compName: string,
      density: number,
      opts: { on?: number; off?: number; from?: number; to?: number } = {},
    ) => b.setup.push({ op: 'randomFill', comp: compName, density, ...opts }),
    seedRandomInt: (compName: string, lo: number, hi: number, opts: { from?: number; to?: number } = {}) =>
      b.setup.push({ op: 'randomInt', comp: compName, lo, hi, ...opts }),
    seedCells: (compName: string, cells: [number, number][], value = 1) =>
      b.setup.push({ op: 'setCells', comp: compName, cells, value }),
    seedEntity: (compName: string, entity: number, value: number) =>
      b.setup.push({ op: 'setEntity', comp: compName, entity, value }),
    seedSpawn: (n: number, init: Record<string, InitValue>) => b.setup.push({ op: 'spawn', n, init }),
    seedEmit: (event: string, entity: number, time = 0) => b.setup.push({ op: 'emit', event, entity, time }),

    uniform: (lo: number, hi: number): InitValue => ({ r: 'uniform', lo, hi }),
    randInt: (lo: number, hi: number): InitValue => ({ r: 'int', lo, hi }),
    choice: (...values: number[]): InitValue => ({ r: 'choice', values }),

    // ---- rendering
    renderGrid: (colorBy: string, palette: string[]) => {
      const g = requireGrid('renderGrid');
      b.render = { kind: 'grid', width: g.w, height: g.h, colorBy, palette };
    },
    renderAgents: (opts: { colorBy?: string; palette?: string[]; radius?: number } = {}) => {
      if (!b.spaceSize) throw new DslError('renderAgents() requires a space() topology');
      const s = b.spaceSize;
      b.render = { kind: 'agents', width: s.w, height: s.h, posX: s.posX, posY: s.posY, ...opts };
    },
    renderGraph: (opts: { posX?: string; posY?: string; colorBy: string; palette: string[] }) => {
      b.render = { kind: 'graph', posX: opts.posX ?? 'px', posY: opts.posY ?? 'py', colorBy: opts.colorBy, palette: opts.palette };
    },
    /** Timeline / Gantt: which entity held the resource on each past tick. */
    renderTimeline: (opts: { running?: string; stateComp?: string } = {}) => {
      b.render = { kind: 'timeline', running: opts.running ?? 'cur', stateComp: opts.stateComp ?? 'state' };
    },

    // Math is safe and useful for computing constants at author time.
    Math,
  };
}

function validate(b: Builder): CustomSpec {
  if (!b.topology) throw new DslError('No topology. Call grid(), space(), graph() or globalOnly().');
  if (Object.keys(b.schema).length === 0) throw new DslError('No components. Call schema({ ... }).');
  if (b.rules.length === 0) throw new DslError('No rules. Call rule() at least once.');
  if (b.rules.length > MAX_RULES) throw new DslError(`Too many rules (${b.rules.length}).`);
  if (b.capacity <= 0) {
    throw new DslError('Capacity is 0. grid()/graph() set it; space()/globalOnly() need capacity(n).');
  }

  const ids = new Set<string>();
  for (const r of b.rules) {
    if (ids.has(r.id)) throw new DslError(`Duplicate rule id "${r.id}".`);
    ids.add(r.id);
  }

  // Fall back to something drawable rather than failing on a missing hint.
  let render = b.render;
  if (!render) {
    const first = Object.keys(b.schema)[0];
    if (b.gridSize) {
      render = { kind: 'grid', width: b.gridSize.w, height: b.gridSize.h, colorBy: first, palette: ['#0b0f19', '#7dd3fc'] };
    } else if (b.spaceSize) {
      render = { kind: 'agents', width: b.spaceSize.w, height: b.spaceSize.h, posX: b.spaceSize.posX, posY: b.spaceSize.posY };
    } else if (b.topology.kind === 'graph') {
      render = { kind: 'graph', posX: 'px', posY: 'py', colorBy: first, palette: ['#1e293b', '#a78bfa'] };
    } else {
      render = { kind: 'timeline', running: 'cur', stateComp: 'state' };
    }
  }

  const program: RuleProgram = {
    schema: b.schema,
    capacity: b.capacity,
    topology: b.topology,
    globals: b.globals,
    arrays: b.arrays,
    rules: b.rules,
    meta: { seed: b.seed, scheduler: b.scheduler, dt: b.dt, fillEntities: b.fillEntities },
  };

  return { name: b.name, description: b.description, program, setup: b.setup, render };
}

/** Compile authoring source into serializable simulation data. */
export function compileSource(source: string): CustomSpec {
  if (source.length > MAX_SOURCE) throw new DslError(`Source too large (${source.length} bytes).`);

  const b = new Builder();
  const api = dslApi(b);

  // Union of blocked globals, the DSL surface, and the IR builder helpers.
  // A name defined by the DSL or the IR wins over the blocked entry, which is
  // how `self('alive')` works while the worker's `self` stays unreachable.
  const bindings = new Map<string, unknown>();
  for (const name of BLOCKED) bindings.set(name, undefined);
  for (const [name, value] of Object.entries(irb)) bindings.set(name, value);
  for (const [name, value] of Object.entries(api)) bindings.set(name, value);

  const names = [...bindings.keys()];
  const values = names.map((n) => bindings.get(n));

  let fn: (...args: unknown[]) => void;
  try {
    fn = new Function(...names, `"use strict";\n${source}\n`) as never;
  } catch (err) {
    throw new DslError(`Syntax error: ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    fn(...values);
  } catch (err) {
    if (err instanceof DslError) throw err;
    throw new DslError(err instanceof Error ? err.message : String(err));
  }

  return validate(b);
}

/** Compile and statically analyse in one step, for the editor's live feedback. */
export function checkSource(source: string): { spec: CustomSpec | null; diagnostics: Diagnostic[]; error: string | null } {
  try {
    const spec = compileSource(source);
    return { spec, diagnostics: analyze(spec.program), error: null };
  } catch (err) {
    return { spec: null, diagnostics: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/** Build a runnable World from serialized simulation data. */
export function instantiateCustom(spec: CustomSpec): World {
  const world = new World(spec.program);
  applySetup(world, spec.setup);
  world.runInit();
  return world;
}
