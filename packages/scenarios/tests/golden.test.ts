/**
 * The regression lock.
 *
 * These hashes were captured from the engine *before* the plugin refactor and
 * must never change. A state hash covers every live component value, the
 * globals, the arrays, the clock and the RNG position -- so a single bit of
 * behavioural drift in any simulation fails here.
 *
 * If you legitimately change a simulation's rules, update its hash in the same
 * commit and say why. If you are refactoring the engine, this file must not be
 * touched at all. That is the whole point.
 */

import { describe, expect, it } from 'vitest';
import { compileSource, instantiateCustom } from '@simulab/engine';
import { instantiate, scenarios, templates } from '@simulab/scenarios';

const TICKS = 40;

/** Captured on the pre-refactor engine. Do not edit during a refactor. */
const GOLDEN: Record<string, number> = {
  'game-of-life': 430928953,
  highlife: 2430900068,
  'brians-brain': 3996876456,
  'rule-30': 1246783890,
  'rule-90': 478838991,
  'rule-110': 744933906,
  'forest-fire': 958286673,
  'sir-grid': 2320284587,
  boids: 855555768,
  'predator-prey': 3773093547,
  /**
   * Changed deliberately, 2026-07: `buildGridGraph` skipped the terrain RNG
   * draw for unweighted graphs, so BFS got a different maze from Dijkstra at
   * the same seed -- and seed 7 walled BFS's source in, leaving it to visit
   * exactly one node. The draw is now unconditional. Dijkstra and A* are
   * unaffected (they always drew), and all three now share one maze per seed.
   * Was 3419007877.
   */
  bfs: 1325863393,
  dijkstra: 1434035212,
  astar: 4065007824,
  'round-robin': 3907041008,
  edf: 4267646639,
  priority: 1775029353,
  'template:blank': 3103163540,
  'template:cyclic': 49374842,
  'template:game-of-life': 3103163540,
  'template:highlife': 2655005412,
  'template:brians-brain': 3077352288,
  'template:forest-fire': 770122853,
  'template:sir-grid': 2835848087,
  'template:rule-110': 3306202290,
};

/** Scenarios that existed when the lock was captured. New families are added below. */
const LOCKED = Object.keys(GOLDEN).filter((k) => !k.startsWith('template:'));

describe(`every pre-refactor scenario is bit-identical after ${TICKS} ticks`, () => {
  for (const id of LOCKED) {
    it(`${id}`, () => {
      const { world } = instantiate(id, {});
      world.run(TICKS);
      expect(world.hash(), `${id} drifted`).toBe(GOLDEN[id]);
    });
  }
});

describe(`every editor template is bit-identical after ${TICKS} ticks`, () => {
  for (const t of templates) {
    it(`${t.id}`, () => {
      const world = instantiateCustom(compileSource(t.source));
      world.run(TICKS);
      expect(world.hash(), `template ${t.id} drifted`).toBe(GOLDEN[`template:${t.id}`]);
    });
  }
});

it('the lock still covers every pre-refactor scenario', () => {
  // Guards against a locked scenario being renamed or deleted rather than fixed.
  const ids = new Set(scenarios.map((s) => s.id));
  for (const id of LOCKED) expect(ids.has(id), `${id} disappeared from the registry`).toBe(true);
  for (const t of templates) expect(GOLDEN[`template:${t.id}`], `template ${t.id} is unlocked`).toBeDefined();
});

/** Families added by the plugin refactor. They only need to be reproducible. */
describe('every scenario, old or new, is deterministic', () => {
  for (const s of scenarios) {
    it(`${s.id} replays identically from the same seed`, () => {
      const a = instantiate(s.id, {}).world;
      const b = instantiate(s.id, {}).world;
      a.run(TICKS);
      b.run(TICKS);
      expect(b.hash()).toBe(a.hash());
    });
  }
});
