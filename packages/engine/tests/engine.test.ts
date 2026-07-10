/**
 * Core engine invariants: RNG determinism, topology conformance, state
 * hashing, and the discrete-event heap's tie-breaking.
 */

import { describe, expect, it } from 'vitest';
import {
  EventQueue,
  GraphTopology,
  GridTopology,
  Rng,
  SpatialHashTopology,
  World,
  ComponentStore,
  type RuleProgram,
} from '@simulab/engine';

describe('Rng (xoshiro128** / SplitMix32)', () => {
  it('replays identically from the same seed', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    for (let i = 0; i < 1000; i++) expect(a.nextU32()).toBe(b.nextU32());
  });

  it('diverges from different seeds', () => {
    const a = new Rng(1);
    const b = new Rng(2);
    const sa = Array.from({ length: 32 }, () => a.nextU32());
    const sb = Array.from({ length: 32 }, () => b.nextU32());
    expect(sa).not.toEqual(sb);
  });

  it('save/load restores the exact stream position', () => {
    const r = new Rng(7);
    for (let i = 0; i < 50; i++) r.nextU32();
    const saved = r.saveState();
    const expected = Array.from({ length: 20 }, () => r.nextU32());

    r.loadState(saved);
    expect(Array.from({ length: 20 }, () => r.nextU32())).toEqual(expected);
  });

  it('emits 32-bit unsigned values in [0, 2^32)', () => {
    const r = new Rng(9);
    for (let i = 0; i < 5000; i++) {
      const v = r.nextU32();
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(2 ** 32);
    }
  });

  it('nextFloat is in [0,1) and roughly uniform', () => {
    const r = new Rng(11);
    const buckets = new Array(10).fill(0);
    const n = 100_000;
    for (let i = 0; i < n; i++) {
      const v = r.nextFloat();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      buckets[Math.floor(v * 10)]++;
    }
    // Each decile should hold ~10%; allow generous slack.
    for (const b of buckets) expect(Math.abs(b / n - 0.1)).toBeLessThan(0.01);
  });

  it('forked substreams are independent and reproducible', () => {
    const mk = () => new Rng(5).fork(3);
    expect(Array.from({ length: 10 }, () => mk().nextU32())).toEqual(new Array(10).fill(mk().nextU32()));

    const base = new Rng(5);
    const s1 = base.fork(1);
    const s2 = base.fork(2);
    expect(s1.nextU32()).not.toBe(s2.nextU32());
  });
});

describe('GridTopology', () => {
  const store = new ComponentStore({ v: { kind: 'u8' } }, 25, { fill: true });

  it('returns 8 Moore neighbours everywhere on a torus', () => {
    const t = new GridTopology(5, 5, true);
    t.bind(store);
    const out: number[] = [];
    for (let e = 0; e < 25; e++) expect(t.neighbors(e, { kind: 'moore', r: 1 }, out)).toBe(8);
  });

  it('clips at the border when wrap is off', () => {
    const t = new GridTopology(5, 5, false);
    t.bind(store);
    const out: number[] = [];
    expect(t.neighbors(0, { kind: 'moore', r: 1, wrap: false }, out)).toBe(3); // corner
    expect(t.neighbors(2, { kind: 'moore', r: 1, wrap: false }, out)).toBe(5); // edge
    expect(t.neighbors(12, { kind: 'moore', r: 1, wrap: false }, out)).toBe(8); // centre
  });

  it('von Neumann r=1 gives the 4 orthogonal cells', () => {
    const t = new GridTopology(5, 5, true);
    t.bind(store);
    const out: number[] = [];
    const n = t.neighbors(12, { kind: 'vonneumann', r: 1 }, out);
    expect(n).toBe(4);
    expect(out.slice(0, 4).sort((a, b) => a - b)).toEqual([7, 11, 13, 17]);
  });

  it('is symmetric: a is a neighbour of b iff b is a neighbour of a', () => {
    const t = new GridTopology(6, 6, true);
    t.bind(store);
    const nb = (e: number) => {
      const out: number[] = [];
      const n = t.neighbors(e, { kind: 'moore', r: 1 }, out);
      return new Set(out.slice(0, n));
    };
    for (let a = 0; a < 36; a++) for (const b of nb(a)) expect(nb(b).has(a)).toBe(true);
  });

  it('produces the same order every call', () => {
    const t = new GridTopology(7, 7, true);
    t.bind(store);
    const o1: number[] = [];
    const o2: number[] = [];
    const n1 = t.neighbors(24, { kind: 'moore', r: 2 }, o1);
    const n2 = t.neighbors(24, { kind: 'moore', r: 2 }, o2);
    expect(o1.slice(0, n1)).toEqual(o2.slice(0, n2));
  });
});

describe('SpatialHashTopology', () => {
  /** The property that matters: the hash returns exactly the brute-force set. */
  it('matches a brute-force radius query, for many radii and layouts', () => {
    const rng = new Rng(123);
    const N = 400;
    const W = 500;
    const H = 500;

    for (const [cellSize, radius] of [[50, 20], [50, 60], [25, 90], [100, 10]] as const) {
      const store = new ComponentStore({ x: { kind: 'f64' }, y: { kind: 'f64' } }, N);
      for (let i = 0; i < N; i++) {
        store.spawn({ x: rng.nextFloat() * W, y: rng.nextFloat() * H }, -1);
      }

      const t = new SpatialHashTopology(W, H, cellSize, 'x', 'y');
      t.bind(store);
      t.rebuild(store);

      const xs = store.comp('x').r;
      const ys = store.comp('y').r;
      const out: number[] = [];

      for (let e = 0; e < N; e++) {
        const n = t.neighbors(e, { kind: 'radius', r: radius }, out);
        const got = out.slice(0, n).sort((a, b) => a - b);

        const expected: number[] = [];
        for (let o = 0; o < N; o++) {
          if (o === e) continue;
          const dx = xs[o] - xs[e];
          const dy = ys[o] - ys[e];
          if (dx * dx + dy * dy <= radius * radius) expected.push(o);
        }
        expect(got, `entity ${e}, cell ${cellSize}, r ${radius}`).toEqual(expected);
      }
    }
  });

  it('returns neighbours in ascending id order, so argmin ties are stable', () => {
    const store = new ComponentStore({ x: { kind: 'f64' }, y: { kind: 'f64' } }, 50);
    const rng = new Rng(8);
    for (let i = 0; i < 50; i++) store.spawn({ x: rng.nextFloat() * 100, y: rng.nextFloat() * 100 }, -1);

    const t = new SpatialHashTopology(100, 100, 25, 'x', 'y');
    t.bind(store);
    t.rebuild(store);

    const out: number[] = [];
    const n = t.neighbors(0, { kind: 'radius', r: 80 }, out);
    const got = out.slice(0, n);
    expect(got).toEqual([...got].sort((a, b) => a - b));
  });

  it('memoised queries (double-buffered positions) match unmemoised ones', () => {
    const rng = new Rng(55);
    const N = 300;

    // Same data, same queries; only `doubleBuffered` differs, which is the
    // flag that switches the per-(entity, radius) memo on.
    const mk = (doubleBuffered: boolean) => {
      const store = new ComponentStore(
        { x: { kind: 'f64', doubleBuffered }, y: { kind: 'f64', doubleBuffered } },
        N,
      );
      const r2 = new Rng(55);
      for (let i = 0; i < N; i++) store.spawn({ x: r2.nextFloat() * 400, y: r2.nextFloat() * 400 }, -1);
      const t = new SpatialHashTopology(400, 400, 40, 'x', 'y');
      t.bind(store);
      t.rebuild(store);
      return t;
    };

    const cached = mk(true);
    const plain = mk(false);
    void rng;

    const a: number[] = [];
    const b: number[] = [];
    for (let e = 0; e < N; e++) {
      // Repeat each radius, interleaved, the way a flocking rule does.
      for (const r of [40, 15, 15, 40, 40, 40]) {
        const na = cached.neighbors(e, { kind: 'radius', r }, a);
        const nb = plain.neighbors(e, { kind: 'radius', r }, b);
        expect(a.slice(0, na), `entity ${e}, r ${r}`).toEqual(b.slice(0, nb));
      }
    }
  });

  it('invalidates the memo on rebuild, so movement is observed', () => {
    const store = new ComponentStore({ x: { kind: 'f64', doubleBuffered: true }, y: { kind: 'f64', doubleBuffered: true } }, 3);
    store.spawn({ x: 0, y: 0 }, -1);
    store.spawn({ x: 5, y: 0 }, -1);
    store.spawn({ x: 90, y: 90 }, -1);

    const t = new SpatialHashTopology(100, 100, 20, 'x', 'y');
    t.bind(store);
    t.rebuild(store);

    const out: number[] = [];
    expect(t.neighbors(0, { kind: 'radius', r: 10 }, out)).toBe(1); // entity 1 nearby

    // Move entity 1 far away, commit the write bank, rebuild.
    store.beginTick();
    store.comp('x').w[1] = 95;
    store.comp('y').w[1] = 95;
    store.commit();
    t.rebuild(store);

    expect(t.neighbors(0, { kind: 'radius', r: 10 }, out)).toBe(0);
  });

  it('ignores destroyed entities after a rebuild', () => {
    const store = new ComponentStore({ x: { kind: 'f64' }, y: { kind: 'f64' } }, 10);
    for (let i = 0; i < 10; i++) store.spawn({ x: i, y: 0 }, -1);
    store.destroy(3);

    const t = new SpatialHashTopology(20, 20, 5, 'x', 'y');
    t.bind(store);
    t.rebuild(store);

    const out: number[] = [];
    const n = t.neighbors(0, { kind: 'radius', r: 100 }, out);
    expect(out.slice(0, n)).not.toContain(3);
  });
});

describe('GraphTopology (CSR)', () => {
  it('mirrors undirected edges and preserves weights', () => {
    const t = new GraphTopology(3, [
      { u: 0, v: 1, w: 2.5 },
      { u: 1, v: 2, w: 4 },
    ]);
    expect(t.edgeCount(0)).toBe(1);
    expect(t.edgeCount(1)).toBe(2);
    expect(t.edgeTarget(0, 0)).toBe(1);
    expect(t.edgeWeight(0, 0)).toBe(2.5);

    const back = Array.from({ length: t.edgeCount(1) }, (_, i) => [t.edgeTarget(1, i), t.edgeWeight(1, i)]);
    expect(back).toContainEqual([0, 2.5]);
    expect(back).toContainEqual([2, 4]);
  });

  it('keeps directed edges one-way', () => {
    const t = new GraphTopology(2, [{ u: 0, v: 1, w: 1 }], true);
    expect(t.edgeCount(0)).toBe(1);
    expect(t.edgeCount(1)).toBe(0);
  });

  it("answers 'all' by delegating to the shared base", () => {
    const store = new ComponentStore({ v: { kind: 'u8' } }, 4, { fill: true });
    const t = new GraphTopology(4, [{ u: 0, v: 1 }]);
    t.bind(store);
    const out: number[] = [];
    expect(t.neighbors(1, { kind: 'all' }, out)).toBe(3);
    expect(out.slice(0, 3)).toEqual([0, 2, 3]);
  });
});

describe('EventQueue', () => {
  it('pops in time order', () => {
    const q = new EventQueue();
    for (const t of [5, 1, 4, 1, 3]) q.push('e', 0, t);
    const times = [];
    while (q.size) times.push((q.pop() as { time: number }).time);
    expect(times).toEqual([1, 1, 3, 4, 5]);
  });

  it('breaks ties FIFO by insertion sequence', () => {
    const q = new EventQueue();
    q.push('a', 1, 10);
    q.push('b', 2, 10);
    q.push('c', 3, 10);
    expect([q.pop()?.name, q.pop()?.name, q.pop()?.name]).toEqual(['a', 'b', 'c']);
  });

  it('survives a snapshot/restore round trip', () => {
    const q = new EventQueue();
    for (const t of [3, 1, 2]) q.push('x', t, t);
    const snap = q.snapshot();
    const drained = [q.pop()?.time, q.pop()?.time, q.pop()?.time];

    q.restore(snap);
    expect([q.pop()?.time, q.pop()?.time, q.pop()?.time]).toEqual(drained);
  });
});

describe('ComponentStore', () => {
  it('double buffering hides writes until commit', () => {
    const s = new ComponentStore({ a: { kind: 'i32', doubleBuffered: true } }, 4, { fill: true });
    const c = s.comp('a');
    c.r.fill(1);

    s.beginTick();
    c.w[0] = 99;
    expect(c.r[0]).toBe(1); // reads still see the old generation
    s.commit();
    expect(c.r[0]).toBe(99);
  });

  it('non-buffered components write in place', () => {
    const s = new ComponentStore({ a: { kind: 'i32' } }, 4, { fill: true });
    const c = s.comp('a');
    s.beginTick();
    c.w[0] = 7;
    expect(c.r[0]).toBe(7);
  });

  it('beginTick carries values forward so partial writes do not drop state', () => {
    const s = new ComponentStore({ a: { kind: 'i32', doubleBuffered: true } }, 4, { fill: true });
    const c = s.comp('a');
    c.r.fill(5);
    s.beginTick();
    c.w[1] = 9; // only entity 1 written
    s.commit();
    expect(Array.from(c.r)).toEqual([5, 9, 5, 5]);
  });

  it('destroy takes effect immediately but recycles ids only at commit', () => {
    const s = new ComponentStore({ a: { kind: 'i32' } }, 4);
    const e0 = s.spawn({ a: 1 }, -1);
    s.spawn({ a: 2 }, -1);

    s.destroy(e0);
    expect(s.alive[e0]).toBe(0); // gone right away: cannot be eaten twice
    const e2 = s.spawn({ a: 3 }, -1); // does not alias e0 mid-tick
    expect(e2).not.toBe(e0);

    s.commit();
    const e3 = s.spawn({ a: 4 }, -1);
    expect(e3).toBe(e0); // recycled after commit
  });

  it('entities spawned this tick do not act until the next one', () => {
    const s = new ComponentStore({ a: { kind: 'i32' } }, 4);
    const e = s.spawn({ a: 1 }, 5);
    expect(s.isActive(e, 5)).toBe(false);
    expect(s.isActive(e, 6)).toBe(true);
  });
});

describe('World state hash', () => {
  const prog = (seed: number): RuleProgram => ({
    schema: { v: { kind: 'f64' } },
    capacity: 4,
    topology: { kind: 'none' },
    meta: { seed, scheduler: 'tick', dt: 1, fillEntities: true },
    rules: [],
  });

  it('is stable for identical state', () => {
    expect(new World(prog(1)).hash()).toBe(new World(prog(1)).hash());
  });

  it('changes when a component changes', () => {
    const w = new World(prog(1));
    const before = w.hash();
    w.store.comp('v').r[2] = 1;
    expect(w.hash()).not.toBe(before);
  });

  it('ignores float noise below the 1e-6 quantum', () => {
    const a = new World(prog(1));
    const b = new World(prog(1));
    a.store.comp('v').r[0] = 1.0;
    b.store.comp('v').r[0] = 1.0 + 1e-12;
    expect(a.hash()).toBe(b.hash());
  });

  it('is not fooled by a difference above the quantum', () => {
    const a = new World(prog(1));
    const b = new World(prog(1));
    a.store.comp('v').r[0] = 1.0;
    b.store.comp('v').r[0] = 1.0 + 1e-4;
    expect(a.hash()).not.toBe(b.hash());
  });
});
