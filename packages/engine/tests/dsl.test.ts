/**
 * The authoring DSL.
 *
 * The load-bearing property is that a compiled simulation is *data*: it
 * survives JSON.stringify/parse and runs identically. That is what lets the
 * gallery store and replay a stranger's simulation without ever evaluating
 * their source.
 */

import { describe, expect, it } from 'vitest';
import { applySetup, checkSource, compileSource, instantiateCustom, World, DslError } from '@simulab/engine';

const LIFE = `
schema({ alive: u8({ doubleBuffered: true }) })
grid(8, 8, { wrap: true })
seed(1)
rule('step', [
  let_('n', count(neighbors(moore(1, true)), eq(other('alive'), lit(1)))),
  setSelf('alive', iff(
    or(and(eq(self('alive'), lit(1)), or(eq(local('n'), lit(2)), eq(local('n'), lit(3)))),
       and(eq(self('alive'), lit(0)), eq(local('n'), lit(3)))),
    lit(1), lit(0))),
])
seedCells('alive', [[1, 0], [2, 1], [0, 2], [1, 2], [2, 2]])
renderGrid('alive', ['#000', '#fff'])
`;

describe('compileSource', () => {
  it('produces a serializable spec', () => {
    const spec = compileSource(LIFE);
    expect(spec.program.topology).toEqual({ kind: 'grid', width: 8, height: 8, wrap: true });
    expect(spec.program.capacity).toBe(64);
    expect(spec.program.meta.fillEntities).toBe(true);
    expect(spec.program.rules).toHaveLength(1);
    expect(spec.setup).toEqual([{ op: 'setCells', comp: 'alive', cells: [[1, 0], [2, 1], [0, 2], [1, 2], [2, 2]], value: 1 }]);
    expect(spec.render).toEqual({ kind: 'grid', width: 8, height: 8, colorBy: 'alive', palette: ['#000', '#fff'] });
  });

  it('round-trips through JSON and runs identically', () => {
    const spec = compileSource(LIFE);
    const revived = JSON.parse(JSON.stringify(spec));

    const a = instantiateCustom(spec);
    const b = instantiateCustom(revived);
    a.run(12);
    b.run(12);
    expect(b.hash()).toBe(a.hash());
  });

  it('runs a glider, so the DSL really drives the same engine', () => {
    const world = instantiateCustom(compileSource(LIFE));
    world.run(4);
    const alive = world.store.comp('alive').r;
    const cells: [number, number][] = [];
    for (let e = 0; e < 64; e++) if (alive[e]) cells.push([e % 8, Math.floor(e / 8)]);
    // The glider has translated by (1,1).
    expect(cells.sort((p, q) => p[1] - q[1] || p[0] - q[0])).toEqual([[2, 1], [3, 2], [1, 3], [2, 3], [3, 3]].sort((p, q) => p[1] - q[1] || p[0] - q[0]));
  });

  it('captures metadata', () => {
    const spec = compileSource(`describe('X', 'Y')\n${LIFE}`);
    expect(spec.name).toBe('X');
    expect(spec.description).toBe('Y');
  });

  it('infers a render hint when none is given', () => {
    const spec = compileSource(LIFE.replace(/renderGrid.*/, ''));
    expect(spec.render.kind).toBe('grid');
  });
});

describe('DSL errors are actionable', () => {
  const fails = (src: string, needle: string) => {
    expect(() => compileSource(src)).toThrow(DslError);
    try {
      compileSource(src);
    } catch (e) {
      expect((e as Error).message).toContain(needle);
    }
  };

  it('reports a syntax error', () => fails('grid(8, 8', 'Syntax error'));
  it('requires a topology', () => fails(`schema({ a: u8() })\nrule('r', [setSelf('a', lit(1))])`, 'No topology'));
  it('requires components', () => fails(`grid(4,4)\nrule('r', [])`, 'No components'));
  it('requires rules', () => fails(`schema({ a: u8() })\ngrid(4,4)`, 'No rules'));
  it('rejects duplicate rule ids', () =>
    fails(
      `schema({ a: u8() })\ngrid(4,4)\nrule('r', [setSelf('a', lit(1))])\nrule('r', [setSelf('a', lit(2))])`,
      'Duplicate rule id',
    ));
  it('requires capacity for space()', () =>
    fails(
      `schema({ x: f64(), y: f64() })\nspace(100, 100, { cellSize: 10 })\nrule('r', [setSelf('x', lit(1))])`,
      'capacity(n)',
    ));
  it('rejects an absurd grid', () => fails('grid(9000, 9000)', 'too large'));
  it('rejects renderGrid without a grid', () =>
    fails(
      `schema({ x: f64(), y: f64() })\nspace(10,10)\ncapacity(5)\nrule('r', [setSelf('x', lit(1))])\nrenderGrid('x', ['#000'])`,
      'requires a grid',
    ));
  it('surfaces a thrown runtime error from the script', () => fails(`throw new Error('boom')`, 'boom'));
});

describe('sandbox', () => {
  const compiles = (body: string) =>
    compileSource(`${body}\nschema({ a: u8() })\ngrid(4,4)\nrule('r', [setSelf('a', lit(1))])`);

  it('blanks out network and storage globals', () => {
    for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts', 'indexedDB', 'localStorage']) {
      const spec = compiles(`if (typeof ${name} !== 'undefined') throw new Error('${name} reachable')`);
      expect(spec.program.capacity).toBe(16);
    }
  });

  it('blanks out Function, so `new Function` is not a trivial escape', () => {
    expect(() => compiles(`if (typeof Function !== 'undefined') throw new Error('Function reachable')`)).not.toThrow();
  });

  it('rebinds `self` to the component accessor, not the worker global', () => {
    const spec = compiles(`if (typeof self !== 'function') throw new Error('self is not the DSL accessor')`);
    expect(spec.program.rules).toHaveLength(1);
  });

  it('rejects oversized source', () => {
    expect(() => compileSource('//' + 'x'.repeat(70_000))).toThrow(/too large/);
  });

  it('still exposes Math for author-time arithmetic', () => {
    const spec = compiles(`const n = Math.floor(4.9)`);
    expect(spec.program.capacity).toBe(16);
  });
});

describe('checkSource', () => {
  it('returns diagnostics for a valid program', () => {
    const r = checkSource(LIFE);
    expect(r.error).toBeNull();
    expect(r.spec).not.toBeNull();
    expect(r.diagnostics.filter((d) => d.severity !== 'info')).toEqual([]);
  });

  it('returns an error instead of throwing', () => {
    const r = checkSource('grid(8, 8');
    expect(r.spec).toBeNull();
    expect(r.error).toContain('Syntax error');
  });

  it('surfaces a non-terminating rule before it ever runs', () => {
    const r = checkSource(`
      schema({ a: u8() })
      graph(3, [{ u: 0, v: 1 }])
      scheduler('event')
      onEvent('loop', 'ping', [emit('ping', { self: selfId })])
      seedEmit('ping', 0, 0)
    `);
    expect(r.error).toBeNull();
    expect(r.diagnostics.map((d) => d.code)).toContain('zero-delay-cycle');
  });

  it('catches a guard reading a body-bound local', () => {
    const r = checkSource(`
      schema({ a: u8() })
      grid(4, 4)
      rule('r', [let_('k', lit(1)), setSelf('a', lit(1))], { when: gt(local('k'), lit(0)) })
    `);
    expect(r.diagnostics.map((d) => d.code)).toContain('guard-reads-local');
  });
});

describe('setup ops', () => {
  const world = () =>
    new World({
      schema: { v: { kind: 'i32' }, w: { kind: 'f64' } },
      capacity: 10,
      topology: { kind: 'none' },
      meta: { seed: 42, scheduler: 'tick', dt: 1, fillEntities: false },
      rules: [],
    });

  it('spawn draws component values in declaration order, reproducibly', () => {
    const a = world();
    const b = world();
    const ops = [{ op: 'spawn' as const, n: 5, init: { v: { r: 'int' as const, lo: 0, hi: 100 }, w: { r: 'uniform' as const, lo: 0, hi: 1 } } }];
    applySetup(a, ops);
    applySetup(b, ops);

    expect(a.store.liveCount()).toBe(5);
    expect(a.hash()).toBe(b.hash());
  });

  it('randomFill draws for every entity, so density does not shift the RNG stream', () => {
    const mk = (density: number) => {
      const w = new World({
        schema: { s: { kind: 'u8' } },
        capacity: 20,
        topology: { kind: 'none' },
        meta: { seed: 5, scheduler: 'tick', fillEntities: true },
        rules: [],
      });
      applySetup(w, [{ op: 'randomFill', comp: 's', density }]);
      return w.rng.nextU32();
    };
    // Both densities consumed exactly 20 draws, so the next value agrees.
    expect(mk(0.2)).toBe(mk(0.9));
  });

  it('randomInt stays inside [lo, hi)', () => {
    const w = new World({
      schema: { s: { kind: 'u8' } },
      capacity: 200,
      topology: { kind: 'none' },
      meta: { seed: 3, scheduler: 'tick', fillEntities: true },
      rules: [],
    });
    applySetup(w, [{ op: 'randomInt', comp: 's', lo: 2, hi: 6 }]);
    const s = w.store.comp('s').r;
    for (let e = 0; e < 200; e++) {
      expect(s[e]).toBeGreaterThanOrEqual(2);
      expect(s[e]).toBeLessThan(6);
    }
  });

  it('setCells needs a grid', () => {
    expect(() => applySetup(world(), [{ op: 'setCells', comp: 'v', cells: [[0, 0]] }])).toThrow(/grid topology/);
  });

  it('seeds double-buffered components in both banks', () => {
    const w = new World({
      schema: { s: { kind: 'u8', doubleBuffered: true } },
      capacity: 4,
      topology: { kind: 'none' },
      meta: { seed: 1, scheduler: 'tick', fillEntities: true },
      rules: [],
    });
    applySetup(w, [{ op: 'setEntity', comp: 's', entity: 2, value: 7 }]);
    const c = w.store.comp('s');
    // A seeded value is initial state, not a pending update: committing must
    // not throw it away.
    expect(c.r[2]).toBe(7);
    w.store.beginTick();
    w.store.commit();
    expect(c.r[2]).toBe(7);
  });
});
