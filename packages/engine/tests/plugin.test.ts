/**
 * The extension seam.
 *
 * The headline claim of the refactor is that a new simulation family needs
 * zero edits to the core. The `ring` topology below is defined entirely in
 * this test file, registered like any plugin, and then driven by an ordinary
 * rule -- the compiler, scheduler and store have never heard of it.
 */

import { describe, expect, it, vi } from 'vitest';
import {
  Analytics,
  EventBus,
  Registry,
  TopologyBase,
  World,
  ir,
  registerPlugin,
  setRendererSink,
  topologies,
  type NeighborQuery,
  type RuleProgram,
  type Topology,
  type TopologyFactory,
} from '@simulab/engine';

const { count, eq, lit, moore, neighbors, onTick, other, self, setSelf, sum } = ir;

// ---------------------------------------------------------------- a new topology
//
// Nothing about this lives in packages/engine/src.

class RingTopology extends TopologyBase {
  constructor(readonly n: number) {
    super();
  }
  protected query(e: number, q: NeighborQuery, out: number[]): number {
    if (q.kind !== 'adjacency') throw new Error(`RingTopology cannot answer '${q.kind}'`);
    out[0] = (e - 1 + this.n) % this.n;
    out[1] = (e + 1) % this.n;
    out.length = 2;
    out.sort((a, b) => a - b);
    return 2;
  }
}

const ringFactory: TopologyFactory = {
  kind: 'ring',
  fillsEntities: true,
  capacityOf: (s) => s.n as number,
  create: (s) => new RingTopology(s.n as number),
};

registerPlugin({
  id: 'test-ring',
  name: 'Ring',
  topologies: [ringFactory],
});

describe('a plugin topology needs no core changes', () => {
  it('registers itself and the World builds it', () => {
    expect(topologies.has('ring')).toBe(true);
    expect(topologies.keys()).toEqual(expect.arrayContaining(['grid', 'space', 'graph', 'none', 'ring']));
  });

  it('runs a rule over it, using the same compiler as every other topology', () => {
    const N = 6;
    const program: RuleProgram = {
      schema: { v: { kind: 'i32', doubleBuffered: true } },
      capacity: N,
      topology: { kind: 'ring', n: N },
      meta: { seed: 1, scheduler: 'tick', dt: 1 },
      rules: [onTick('sum-neighbours', [setSelf('v', sum(neighbors({ kind: 'adjacency' }), other('v')))])],
    };

    const world = new World(program);
    const v = world.store.comp('v');
    for (let i = 0; i < N; i++) {
      v.r[i] = i;
      v.w[i] = i;
    }

    world.step();
    // Each cell becomes (left + right) on a ring of 0..5.
    expect(Array.from(v.r.slice(0, N))).toEqual([6, 2, 4, 6, 8, 4]);
  });

  it('fillsEntities is honoured, so the ring is populated', () => {
    const world = new World({
      schema: { v: { kind: 'u8' } },
      capacity: 4,
      topology: { kind: 'ring', n: 4 },
      meta: { seed: 1, scheduler: 'tick' },
      rules: [onTick('noop', [setSelf('v', lit(1))])],
    });
    expect(world.store.liveCount()).toBe(4);
  });
});

describe('Registry', () => {
  it('refuses a silent double registration', () => {
    const r = new Registry<number>('thing');
    r.register('a', 1);
    expect(() => r.register('a', 2)).toThrow(/already registered/);
    expect(r.get('a')).toBe(1);
  });

  it('allows a deliberate override', () => {
    const r = new Registry<number>('thing');
    r.register('a', 1);
    r.register('a', 2, { override: true });
    expect(r.get('a')).toBe(2);
  });

  it('names what it knows when asked for something it does not', () => {
    const r = new Registry<number>('topology');
    r.register('grid', 1);
    r.register('graph', 2);
    expect(() => r.get('hyperbolic')).toThrow(/unknown kind "hyperbolic".*graph, grid/s);
  });

  it('keeps registration order in values(), sorted order in keys()', () => {
    const r = new Registry<string>('x');
    r.register('z', 'first').register('a', 'second');
    expect(r.values()).toEqual(['first', 'second']);
    expect(r.keys()).toEqual(['a', 'z']);
  });
});

describe('renderer sink', () => {
  it('flushes renderers registered before the sink existed', () => {
    const sink = vi.fn();
    registerPlugin({ id: 'test-early', name: 'Early', renderers: [{ kind: 'early' }] });
    setRendererSink(sink);
    expect(sink).toHaveBeenCalledWith([{ kind: 'early' }]);
  });

  it('delivers renderers registered after the sink exists', () => {
    const sink = vi.fn();
    setRendererSink(sink);
    registerPlugin({ id: 'test-late', name: 'Late', renderers: [{ kind: 'late' }] });
    expect(sink).toHaveBeenCalledWith([{ kind: 'late' }]);
  });
});

// -------------------------------------------------------------------- event bus

const lifeProgram = (): RuleProgram => ({
  schema: { alive: { kind: 'u8', doubleBuffered: true } },
  capacity: 64,
  topology: { kind: 'grid', width: 8, height: 8 },
  meta: { seed: 3, scheduler: 'tick', dt: 1 },
  rules: [
    onTick('step', [
      setSelf('alive', ir.iff(eq(count(neighbors(moore(1, true)), eq(other('alive'), lit(1))), lit(3)), lit(1), self('alive'))),
    ]),
  ],
});

describe('EventBus', () => {
  it('emits a tick event carrying the live entity count', () => {
    const world = new World(lifeProgram());
    const seen: number[] = [];
    world.bus.on('tick', ({ tick, entities }) => {
      seen.push(tick);
      expect(entities).toBe(64);
    });
    world.run(3);
    expect(seen).toEqual([1, 2, 3]);
  });

  it('aggregates rule fires per tick rather than per entity', () => {
    const world = new World(lifeProgram());
    const fires: number[] = [];
    world.bus.on('rule', ({ id, fires: n }) => {
      expect(id).toBe('step');
      fires.push(n);
    });
    world.run(2);
    // One event per rule per tick, each carrying all 64 entity fires.
    expect(fires).toEqual([64, 64]);
  });

  it('a listener cannot change the simulation', () => {
    const quiet = new World(lifeProgram());
    quiet.run(10);

    const observed = new World(lifeProgram());
    observed.bus.on('tick', () => void 0);
    observed.bus.on('rule', () => void 0);
    observed.run(10);

    expect(observed.hash()).toBe(quiet.hash());
  });

  it('a throwing listener does not take the run down', () => {
    const world = new World(lifeProgram());
    world.bus.on('tick', () => {
      throw new Error('observer exploded');
    });
    expect(() => world.run(3)).not.toThrow();
    expect(world.tick).toBe(3);
  });

  it('skips payload work when nobody is listening', () => {
    const bus = new EventBus();
    expect(bus.has('tick')).toBe(false);
    const off = bus.on('tick', () => void 0);
    expect(bus.has('tick')).toBe(true);
    off();
    expect(bus.has('tick')).toBe(false);
  });
});

describe('Analytics', () => {
  it('records the standard series off the bus', () => {
    const world = new World(lifeProgram());
    const a = new Analytics(world.bus);
    world.run(5);

    expect(a.values('entities')).toEqual([64, 64, 64, 64, 64]);
    expect(a.values('ruleFires')).toEqual([64, 64, 64, 64, 64]);
    expect(a.values('rule:step')).toHaveLength(5);
    expect(a.latest('entities')).toBe(64);
  });

  it('rewinds with the timeline instead of appending a second history', () => {
    const world = new World(lifeProgram());
    const a = new Analytics(world.bus);
    world.run(6);
    expect(a.values('entities')).toHaveLength(6);

    // Simulate a seek back to tick 2, then replaying forward.
    a.truncate(2);
    expect(a.get('entities')!.ticks).toEqual([1, 2]);

    a.record('entities', 64, 3);
    expect(a.get('entities')!.ticks).toEqual([1, 2, 3]);
  });

  it('overwrites rather than duplicates when the same tick is recorded twice', () => {
    const a = new Analytics(new EventBus());
    a.record('m', 1, 5);
    a.record('m', 2, 5);
    expect(a.get('m')!.ticks).toEqual([5]);
    expect(a.values('m')).toEqual([2]);
  });

  it('drops a stale future when a rewind records an earlier tick', () => {
    const a = new Analytics(new EventBus());
    for (let t = 1; t <= 5; t++) a.record('m', t, t);
    a.record('m', 99, 2);
    expect(a.get('m')!.ticks).toEqual([1, 2]);
    expect(a.values('m')).toEqual([1, 99]);
  });

  it('bounds memory with a rolling window', () => {
    const a = new Analytics(new EventBus(), { window: 3 });
    for (let t = 1; t <= 10; t++) a.record('m', t, t);
    expect(a.values('m')).toEqual([8, 9, 10]);
  });

  it('records plugin-defined metrics', () => {
    const world = new World(lifeProgram());
    const a = new Analytics(world.bus);
    world.bus.emit('metric', { name: 'throughput', value: 42, tick: 1 });
    expect(a.latest('throughput')).toBe(42);
  });
});

/** Guard the invariant the whole design rests on. */
describe('the core imports no simulation', () => {
  it('World builds only from the topology registry', async () => {
    const source = await import('node:fs').then((fs) =>
      fs.readFileSync(new URL('../src/world.ts', import.meta.url), 'utf8'),
    );
    expect(source).not.toMatch(/new GridTopology|new GraphTopology|new SpatialHashTopology|new NullTopology/);
    expect(source).toMatch(/topologies\.get\(/);
  });
});
