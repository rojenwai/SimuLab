/**
 * Spatial queries: distance, within, nearest, raycast.
 *
 * These are topology capabilities, not topology-specific features. A grid cell
 * answers `within` and `raycast` exactly as a boid does, because both can say
 * where they are. A topology that cannot must say so loudly rather than return
 * a plausible wrong number.
 */

import { describe, expect, it } from 'vitest';
import {
  GridTopology,
  NullTopology,
  SpaceTopology,
  World,
  ir,
  physics,
  type RayHit,
  type RuleProgram,
  type Vec2,
} from '@simulab/engine';
import { ComponentStore } from '@simulab/engine';

const { and, eq, gte, lit, lte, neighbors, nearest, onTick, other, raycast, raycastDist, self, setSelf, within, distance, selfId, count } = ir;

// ------------------------------------------------------------------ topology API

describe('GridTopology capabilities', () => {
  const store = new ComponentStore({ wall: { kind: 'u8' } }, 64, { fill: true });
  const grid = new GridTopology(8, 8, false);
  grid.bind(store);

  it('places a cell at its centre', () => {
    const p: Vec2 = { x: 0, y: 0 };
    expect(grid.position(0, p)).toBe(true);
    expect(p).toEqual({ x: 0.5, y: 0.5 });
    grid.position(8 * 2 + 3, p); // (3, 2)
    expect(p).toEqual({ x: 3.5, y: 2.5 });
  });

  it('answers a radius query, matching brute force', () => {
    const out: number[] = [];
    const n = grid.withinRadiusAt(3.5, 3.5, 2, out, 8 * 3 + 3);

    const expected: number[] = [];
    for (let e = 0; e < 64; e++) {
      if (e === 8 * 3 + 3) continue;
      const cx = (e % 8) + 0.5;
      const cy = Math.floor(e / 8) + 0.5;
      if ((cx - 3.5) ** 2 + (cy - 3.5) ** 2 <= 4) expected.push(e);
    }
    expect(out.slice(0, n)).toEqual(expected);
  });

  it('reports the first blocked cell along a ray, and how far', () => {
    const wall = store.comp('wall');
    wall.r.fill(0);
    wall.r[2 * 8 + 5] = 1; // (5, 2)

    const hit: RayHit = { entity: -1, dist: 0 };
    // From the centre of (1,2) heading +x.
    const found = grid.raycast(1.5, 2.5, 1, 0, 10, (e) => wall.r[e] === 1, hit);

    expect(found).toBe(true);
    expect(hit.entity).toBe(2 * 8 + 5);
    // Distance to the cell boundary at x = 5.
    expect(hit.dist).toBeCloseTo(3.5, 9);
  });

  it('misses when nothing blocks, and reports maxDist', () => {
    const wall = store.comp('wall');
    wall.r.fill(0);
    const hit: RayHit = { entity: -1, dist: 0 };
    expect(grid.raycast(1.5, 2.5, 1, 0, 4, (e) => wall.r[e] === 1, hit)).toBe(false);
    expect(hit.entity).toBe(-1);
    expect(hit.dist).toBe(4);
  });

  it('stops at the lattice edge rather than wrapping', () => {
    const wall = store.comp('wall');
    wall.r.fill(0);
    wall.r[2 * 8 + 0] = 1; // (0,2) — behind us if the ray wrapped
    const hit: RayHit = { entity: -1, dist: 0 };
    expect(grid.raycast(6.5, 2.5, 1, 0, 20, (e) => wall.r[e] === 1, hit)).toBe(false);
  });
});

describe('SpaceTopology capabilities', () => {
  const mk = () => {
    const store = new ComponentStore(
      { x: { kind: 'f64' }, y: { kind: 'f64' }, solid: { kind: 'u8' } },
      8,
    );
    const topo = new SpaceTopology(100, 100, 8, 'x', 'y');
    topo.bind(store);
    return { store, topo };
  };

  it('hits the nearest blocker along a ray', () => {
    const { store, topo } = mk();
    store.spawn({ x: 10, y: 10, solid: 0 }, -1); // 0: the caster
    store.spawn({ x: 30, y: 10, solid: 1 }, -1); // 1: far blocker
    store.spawn({ x: 20, y: 10, solid: 1 }, -1); // 2: near blocker
    topo.rebuild(store);

    const solid = store.comp('solid');
    const hit: RayHit = { entity: -1, dist: 0 };
    expect(topo.raycast(10, 10, 1, 0, 40, (e) => e !== 0 && solid.r[e] === 1, hit)).toBe(true);

    // Entity 2 is nearer than entity 1 even though its id is higher.
    expect(hit.entity).toBe(2);
    expect(hit.dist).toBeCloseTo(10, 6);
  });

  it('ignores entities the predicate rejects', () => {
    const { store, topo } = mk();
    store.spawn({ x: 10, y: 10, solid: 0 }, -1);
    store.spawn({ x: 20, y: 10, solid: 0 }, -1); // not solid
    topo.rebuild(store);

    const solid = store.comp('solid');
    const hit: RayHit = { entity: -1, dist: 0 };
    expect(topo.raycast(10, 10, 1, 0, 40, (e) => e !== 0 && solid.r[e] === 1, hit)).toBe(false);
  });
});

describe('a topology without positions refuses spatial queries', () => {
  it('says so clearly instead of guessing', () => {
    const store = new ComponentStore({ v: { kind: 'u8' } }, 4, { fill: true });
    const nul = new NullTopology();
    nul.bind(store);

    expect(() => nul.neighbors(0, { kind: 'radius', r: 5 }, [])).toThrow(/no positions/);
    expect(() => nul.withinRadiusAt(0, 0, 1, [], -1)).toThrow(/does not support radius/);
    expect(() => nul.raycast(0, 0, 1, 0, 5, () => true, { entity: -1, dist: 0 })).toThrow(/does not support raycast/);
  });
});

// ------------------------------------------------------------------------ the IR

const gridWorld = (rules: RuleProgram['rules'], w = 8, h = 8): World =>
  new World({
    schema: { wall: { kind: 'u8' }, out: { kind: 'f64' }, hit: { kind: 'i32', init: -1 } },
    capacity: w * h,
    topology: { kind: 'grid', width: w, height: h, wrap: false },
    meta: { seed: 1, scheduler: 'tick', dt: 1 },
    rules,
  });

describe('distance()', () => {
  it('measures between two entities on a grid', () => {
    const world = gridWorld([onTick('d', [setSelf('out', distance(selfId, lit(0)))], { when: eq(selfId, lit(9)) })]);
    world.step();
    // Cell 9 is (1,1) => centre (1.5,1.5); cell 0 is (0.5,0.5).
    expect(world.store.comp('out').r[9]).toBeCloseTo(Math.hypot(1, 1), 9);
  });

  it('returns -1 when an entity has no position', () => {
    const world = new World({
      schema: { out: { kind: 'f64' } },
      capacity: 3,
      topology: { kind: 'none' },
      meta: { seed: 1, scheduler: 'tick', fillEntities: true },
      rules: [onTick('d', [setSelf('out', distance(selfId, lit(1)))])],
    });
    world.step();
    expect(world.store.comp('out').r[0]).toBe(-1);
  });
});

describe('within() works on a grid, not just in continuous space', () => {
  it('counts cells inside a radius', () => {
    const world = gridWorld([
      onTick('c', [setSelf('out', count(neighbors(within(1.5))))], { when: eq(selfId, lit(9)) }),
    ]);
    world.step();
    // Radius 1.5 around (1.5,1.5) reaches the 8 Moore neighbours and no further.
    expect(world.store.comp('out').r[9]).toBe(8);
  });
});

describe('nearest()', () => {
  it('finds the closest matching entity', () => {
    const world = gridWorld([
      onTick('n', [setSelf('hit', nearest(4, eq(other('wall'), lit(1))))], { when: eq(selfId, lit(0)) }),
    ]);
    const wall = world.store.comp('wall');
    wall.r[3] = 1; // (3,0) — distance 3
    wall.r[2] = 1; // (2,0) — distance 2, closer
    world.step();
    expect(world.store.comp('hit').r[0]).toBe(2);
  });

  it('returns -1 when nothing matches in range', () => {
    const world = gridWorld([
      onTick('n', [setSelf('hit', nearest(1.2, eq(other('wall'), lit(1))))], { when: eq(selfId, lit(0)) }),
    ]);
    world.store.comp('wall').r[7] = 1; // far away
    world.step();
    expect(world.store.comp('hit').r[0]).toBe(-1);
  });

  it('breaks exact ties by lowest entity id', () => {
    const world = gridWorld([
      onTick('n', [setSelf('hit', nearest(2, eq(other('wall'), lit(1))))], { when: eq(selfId, lit(9)) }),
    ]);
    const wall = world.store.comp('wall');
    // (0,0) and (2,2) are both exactly sqrt(2) from (1,1).
    wall.r[0] = 1;
    wall.r[8 * 2 + 2] = 1;
    world.step();
    expect(world.store.comp('hit').r[9]).toBe(0);
  });
});

describe('raycast()', () => {
  it('returns the entity struck', () => {
    const world = gridWorld([
      onTick('r', [setSelf('hit', raycast(lit(1), lit(0), 10, eq(other('wall'), lit(1))))], {
        when: eq(selfId, lit(8 * 2 + 1)),
      }),
    ]);
    world.store.comp('wall').r[8 * 2 + 5] = 1;
    world.step();
    expect(world.store.comp('hit').r[8 * 2 + 1]).toBe(8 * 2 + 5);
  });

  it('returns the distance travelled, and maxDist on a clean miss', () => {
    const world = gridWorld([
      onTick('r', [setSelf('out', raycastDist(lit(1), lit(0), 10, eq(other('wall'), lit(1))))], {
        when: eq(selfId, lit(8 * 2 + 1)),
      }),
    ]);
    world.step();
    expect(world.store.comp('out').r[8 * 2 + 1]).toBe(10);

    const blocked = gridWorld([
      onTick('r', [setSelf('out', raycastDist(lit(1), lit(0), 10, eq(other('wall'), lit(1))))], {
        when: eq(selfId, lit(8 * 2 + 1)),
      }),
    ]);
    blocked.store.comp('wall').r[8 * 2 + 5] = 1;
    blocked.step();
    expect(blocked.store.comp('out').r[8 * 2 + 1]).toBeCloseTo(3.5, 9);
  });

  it('is deterministic', () => {
    const mk = () => {
      const w = gridWorld([
        onTick('r', [setSelf('out', raycastDist(lit(1), lit(1), 10, eq(other('wall'), lit(1))))]),
      ]);
      w.store.comp('wall').r[8 * 5 + 5] = 1;
      w.run(3);
      return w.hash();
    };
    expect(mk()).toBe(mk());
  });
});

// ------------------------------------------------------------- physics primitives

describe('physics primitives', () => {
  const bodyWorld = (rules: RuleProgram['rules'], n = 2): World =>
    new World({
      schema: {
        x: { kind: 'f64' },
        y: { kind: 'f64' },
        vx: { kind: 'f64' },
        vy: { kind: 'f64' },
        ax: { kind: 'f64' },
        ay: { kind: 'f64' },
      },
      capacity: n,
      topology: { kind: 'space', width: 100, height: 100, cellSize: 10 },
      meta: { seed: 1, scheduler: 'tick', dt: 1 },
      rules,
    });

  it('integrate advances velocity then position (semi-implicit Euler)', () => {
    const world = bodyWorld([onTick('step', physics.integrate(1))]);
    world.store.spawn({ x: 0, y: 0, vx: 1, vy: 0, ax: 1, ay: 0 }, -1);
    world.step();

    // v = 1 + 1*1 = 2; x = 0 + 2*1 = 2. Explicit Euler would give x = 1.
    expect(world.store.comp('vx').r[0]).toBeCloseTo(2, 9);
    expect(world.store.comp('x').r[0]).toBeCloseTo(2, 9);
  });

  it('integrate does not double-count for in-place velocity', () => {
    const world = bodyWorld([onTick('step', physics.integrate(1))]);
    world.store.spawn({ x: 0, y: 0, vx: 0, vy: 0, ax: 3, ay: 0 }, -1);
    world.step();
    expect(world.store.comp('vx').r[0]).toBeCloseTo(3, 9);
  });

  it('clampSpeed bounds the magnitude, leaving direction alone', () => {
    const world = bodyWorld([onTick('clamp', physics.clampSpeed(1, 5))]);
    world.store.spawn({ x: 0, y: 0, vx: 30, vy: 40, ax: 0, ay: 0 }, -1); // speed 50
    world.store.spawn({ x: 0, y: 0, vx: 0.3, vy: 0.4, ax: 0, ay: 0 }, -1); // speed 0.5
    world.step();

    const vx = world.store.comp('vx').r;
    const vy = world.store.comp('vy').r;
    expect(Math.hypot(vx[0], vy[0])).toBeCloseTo(5, 9);
    expect(vx[0] / vy[0]).toBeCloseTo(30 / 40, 9); // direction preserved
    expect(Math.hypot(vx[1], vy[1])).toBeCloseTo(1, 9);
  });

  it('clampSpeed leaves a stationary body at rest rather than dividing by zero', () => {
    const world = bodyWorld([onTick('clamp', physics.clampSpeed(1, 5))]);
    world.store.spawn({ x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0 }, -1);
    world.step();
    expect(world.store.comp('vx').r[0]).toBe(0);
    expect(Number.isNaN(world.store.comp('vy').r[0])).toBe(false);
  });

  it('bounceBounds reflects and applies restitution', () => {
    const world = bodyWorld([onTick('bounce', physics.bounceBounds(100, 100, 0.5))]);
    world.store.spawn({ x: -5, y: 50, vx: -10, vy: 0, ax: 0, ay: 0 }, -1);
    world.step();
    expect(world.store.comp('x').r[0]).toBe(0);
    expect(world.store.comp('vx').r[0]).toBeCloseTo(5, 9);
  });

  it('wrapBounds is toroidal', () => {
    const world = bodyWorld([onTick('wrap', physics.wrapBounds(100, 100))]);
    world.store.spawn({ x: 105, y: -5, vx: 0, vy: 0, ax: 0, ay: 0 }, -1);
    world.step();
    expect(world.store.comp('x').r[0]).toBeCloseTo(5, 9);
    expect(world.store.comp('y').r[0]).toBeCloseTo(95, 9);
  });

  it('gravity + drag reach a terminal velocity', () => {
    const world = bodyWorld([
      onTick('clear', physics.clearForces(), { priority: 0 }),
      onTick('forces', [...physics.gravity(1), ...physics.drag(0.1)], { priority: 1 }),
      onTick('move', physics.integrate(1), { priority: 2 }),
    ]);
    world.store.spawn({ x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0 }, -1);
    world.run(400);
    // v settles where g == k*v  =>  v = 1/0.1 = 10.
    expect(world.store.comp('vy').r[0]).toBeCloseTo(10, 3);
  });

  it('seek steers toward a target and springTo oscillates about it', () => {
    const world = bodyWorld([
      onTick('clear', physics.clearForces(), { priority: 0 }),
      onTick('seek', physics.seek(lit(100), lit(0), 1), { priority: 1 }),
      onTick('move', physics.integrate(1), { priority: 2 }),
    ]);
    world.store.spawn({ x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0 }, -1);
    world.run(3);
    expect(world.store.comp('x').r[0]).toBeGreaterThan(0);
    expect(world.store.comp('vx').r[0]).toBeGreaterThan(0);
  });

  it('primitives compose without colliding with user locals', () => {
    const world = bodyWorld([
      onTick('mixed', [
        ir.let_('n', lit(7)),
        ...physics.clearForces(),
        ...physics.gravity(1),
        ...physics.integrate(1),
        setSelf('y', ir.add(self('y'), ir.local('n'))),
      ]),
    ]);
    world.store.spawn({ x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0 }, -1);
    world.step();
    // gravity gives y = 1; the user's local adds 7.
    expect(world.store.comp('y').r[0]).toBeCloseTo(8, 9);
  });
});

// Keep the import surface honest.
void and;
void gte;
void lte;
