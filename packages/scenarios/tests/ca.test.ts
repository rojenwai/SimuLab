/**
 * Cellular automata against independent reference implementations.
 *
 * The Life reference is a plain nested-loop implementation that reads a frozen
 * copy of the previous grid. If the engine's double buffering leaked a write
 * into a later cell's read, these would diverge within a few generations.
 */

import { describe, expect, it } from 'vitest';
import { instantiate } from '@simulab/scenarios';

/** Elementary CA, toroidal, from a single live cell. Returns each generation. */
function referenceElementary(rule: number, width: number, gens: number, seedIndex: number): Uint8Array[] {
  let row = new Uint8Array(width);
  row[seedIndex] = 1;
  const rows = [row];

  for (let g = 1; g < gens; g++) {
    const next = new Uint8Array(width);
    for (let x = 0; x < width; x++) {
      const l = row[(x - 1 + width) % width];
      const c = row[x];
      const r = row[(x + 1) % width];
      next[x] = (rule >> (4 * l + 2 * c + r)) & 1;
    }
    rows.push(next);
    row = next;
  }
  return rows;
}

/** Toroidal Life, computed from a frozen previous generation. */
function referenceLife(grid: Uint8Array, w: number, h: number, steps: number): Uint8Array {
  let cur = grid.slice();
  for (let s = 0; s < steps; s++) {
    const next = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            n += cur[((y + dy + h) % h) * w + ((x + dx + w) % w)];
          }
        }
        const alive = cur[y * w + x];
        next[y * w + x] = alive ? (n === 2 || n === 3 ? 1 : 0) : n === 3 ? 1 : 0;
      }
    }
    cur = next;
  }
  return cur;
}

describe('elementary automata', () => {
  for (const rule of [30, 90, 110]) {
    it(`Rule ${rule} reproduces the reference space-time diagram`, () => {
      const width = 64;
      const height = 40;
      const { world } = instantiate(`rule-${rule}`, { width, height, randomSeed: 0 });

      // On tick t the engine fills row t+1, so height-1 steps fill every row.
      world.run(height - 1);

      const expected = referenceElementary(rule, width, height, Math.floor(width / 2));
      const alive = world.store.comp('alive').r;

      for (let y = 0; y < height; y++) {
        const got = Array.from({ length: width }, (_, x) => alive[y * width + x]);
        expect(got, `row ${y}`).toEqual(Array.from(expected[y]));
      }
    });
  }

  it('Rule 90 draws a Sierpinski triangle (row 2^k-1 is entirely live within its cone)', () => {
    const width = 64;
    const height = 32;
    const { world } = instantiate('rule-90', { width, height, randomSeed: 0 });
    world.run(height - 1);

    const alive = world.store.comp('alive').r;
    // Row 15 of Rule 90 from a single cell has 16 live cells (popcount pattern).
    const row15 = Array.from({ length: width }, (_, x) => alive[15 * width + x]);
    expect(row15.reduce((a, b) => a + b, 0)).toBe(16);
  });
});

describe('Game of Life vs a reference implementation', () => {
  it('agrees on a random field for 25 generations', () => {
    const w = 32;
    const h = 32;
    const { world } = instantiate('game-of-life', { width: w, height: h, density: 0.3, seed: 12345 });

    // Capture the seeded initial field, then run both forward.
    const initial = (world.store.comp('alive').r as Uint8Array).slice();
    world.run(25);

    const expected = referenceLife(initial, w, h, 25);
    const got = world.store.comp('alive').r;

    for (let i = 0; i < w * h; i++) expect(got[i], `cell ${i}`).toBe(expected[i]);
  });

  it('HighLife (B36/S23) diverges from Life on the same field', () => {
    const opts = { width: 32, height: 32, density: 0.3, seed: 99 };
    const life = instantiate('game-of-life', opts);
    const high = instantiate('highlife', opts);

    life.world.run(20);
    high.world.run(20);
    expect(high.world.hash()).not.toBe(life.world.hash());
  });
});

describe("Brian's Brain", () => {
  it('never leaves a firing cell firing on the next tick', () => {
    const { world } = instantiate('brians-brain', { width: 40, height: 40, density: 0.15, seed: 3 });
    for (let t = 0; t < 12; t++) {
      const before = (world.store.comp('state').r as Uint8Array).slice();
      world.step();
      const after = world.store.comp('state').r;
      for (let i = 0; i < before.length; i++) {
        if (before[i] === 1) expect(after[i], `cell ${i} fired, must be dying`).toBe(2);
        if (before[i] === 2) expect(after[i], `cell ${i} was dying, must be off`).toBe(0);
      }
    }
  });
});

describe('stochastic automata stay deterministic', () => {
  it('forest fire replays identically from the same seed', () => {
    const opts = { width: 40, height: 40, seed: 77 };
    const a = instantiate('forest-fire', opts);
    const b = instantiate('forest-fire', opts);
    a.world.run(150);
    b.world.run(150);
    expect(a.world.hash()).toBe(b.world.hash());
  });

  it('forest fire diverges under a different seed', () => {
    const a = instantiate('forest-fire', { width: 40, height: 40, seed: 1 });
    const b = instantiate('forest-fire', { width: 40, height: 40, seed: 2 });
    a.world.run(150);
    b.world.run(150);
    expect(a.world.hash()).not.toBe(b.world.hash());
  });

  it('SIR: infections only ever leave the susceptible pool', () => {
    const { world } = instantiate('sir-grid', { width: 50, height: 50, seed: 4 });
    let prevS = Infinity;
    for (let t = 0; t < 40; t++) {
      world.step();
      const state = world.store.comp('state').r;
      let s = 0;
      for (let i = 0; i < world.store.count; i++) if (state[i] === 0) s++;
      expect(s).toBeLessThanOrEqual(prevS);
      prevS = s;
    }
    expect(prevS).toBeLessThan(50 * 50);
  });
});
