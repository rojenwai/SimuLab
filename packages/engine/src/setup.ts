/**
 * Declarative world seeding.
 *
 * A custom simulation has to serialize completely -- so the gallery can store
 * and replay it without ever executing a stranger's JavaScript. That rules out
 * a `setup(world)` callback, so initial state is described as a list of ops
 * instead.
 *
 * Every op that draws randomness pulls from `world.rng`, in a fixed order, so
 * seeding stays reproducible and time travel can replay through it.
 */

import type { World } from './world.js';

/** A per-entity initial value: a constant, or a draw from the world RNG. */
export type InitValue =
  | number
  | { r: 'uniform'; lo: number; hi: number }
  | { r: 'int'; lo: number; hi: number }
  | { r: 'choice'; values: number[] };

export type SetupOp =
  /** Roll every entity in [from, to): `on` with probability `density`, else `off`. */
  | { op: 'randomFill'; comp: string; density: number; on?: number; off?: number; from?: number; to?: number }
  /** Assign every entity in [from, to) a uniform integer in [lo, hi). */
  | { op: 'randomInt'; comp: string; lo: number; hi: number; from?: number; to?: number }
  /** Set specific grid coordinates. */
  | { op: 'setCells'; comp: string; cells: [number, number][]; value?: number }
  /** Set one component on one entity id. */
  | { op: 'setEntity'; comp: string; entity: number; value: number }
  /** Create `n` entities. Component keys are drawn in declaration order. */
  | { op: 'spawn'; n: number; init: Record<string, InitValue> }
  /** Seed the event queue, e.g. the source node of a graph search. */
  | { op: 'emit'; event: string; entity: number; time?: number };

function draw(world: World, v: InitValue): number {
  if (typeof v === 'number') return v;
  switch (v.r) {
    case 'uniform':
      return world.rng.nextRange(v.lo, v.hi);
    case 'int':
      return v.lo + world.rng.nextInt(Math.max(1, v.hi - v.lo));
    case 'choice':
      return v.values[world.rng.nextInt(v.values.length)];
  }
}

/** Write to both banks: a freshly seeded value is not a pending update. */
function writeBoth(world: World, comp: string, entity: number, value: number): void {
  const c = world.store.comp(comp);
  c.r[entity] = value;
  if (c.doubleBuffered) c.w[entity] = value;
}

export function applySetup(world: World, ops: SetupOp[]): void {
  for (const op of ops) {
    switch (op.op) {
      case 'randomFill': {
        const on = op.on ?? 1;
        const off = op.off ?? 0;
        const from = op.from ?? 0;
        const to = op.to ?? world.store.count;
        // Draw for every entity in range, even those that land on `off`, so
        // the RNG stream does not depend on the density value.
        for (let e = from; e < to; e++) {
          writeBoth(world, op.comp, e, world.rng.nextFloat() < op.density ? on : off);
        }
        break;
      }

      case 'randomInt': {
        const from = op.from ?? 0;
        const to = op.to ?? world.store.count;
        const span = Math.max(1, op.hi - op.lo);
        for (let e = from; e < to; e++) {
          writeBoth(world, op.comp, e, op.lo + world.rng.nextInt(span));
        }
        break;
      }

      case 'setCells': {
        const w = world.gridWidth;
        if (w === 0) throw new Error('setCells requires a grid topology');
        for (const [x, y] of op.cells) writeBoth(world, op.comp, y * w + x, op.value ?? 1);
        break;
      }

      case 'setEntity':
        writeBoth(world, op.comp, op.entity, op.value);
        break;

      case 'spawn': {
        const keys = Object.keys(op.init);
        for (let i = 0; i < op.n; i++) {
          const init: Record<string, number> = {};
          for (const k of keys) init[k] = draw(world, op.init[k]);
          world.store.spawn(init, -1);
        }
        break;
      }

      case 'emit':
        world.emit(op.event, op.entity, op.time ?? 0);
        break;
    }
  }
}
