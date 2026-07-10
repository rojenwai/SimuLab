/**
 * Agent models: determinism, invariants the rules must never violate, and
 * behavioural sanity (does the ecology actually behave like an ecology?).
 */

import { describe, expect, it } from 'vitest';
import { instantiate } from '@simulab/scenarios';

const speeds = (world: ReturnType<typeof instantiate>['world']) => {
  const vx = world.store.comp('vx').r;
  const vy = world.store.comp('vy').r;
  const out: number[] = [];
  for (let e = 0; e < world.store.count; e++) {
    if (world.store.alive[e]) out.push(Math.hypot(vx[e], vy[e]));
  }
  return out;
};

describe('Boids', () => {
  const opts = { count: 200, width: 400, height: 400, seed: 5 };

  it('replays identically from the same seed', () => {
    const a = instantiate('boids', opts);
    const b = instantiate('boids', opts);
    a.world.run(60);
    b.world.run(60);
    expect(a.world.hash()).toBe(b.world.hash());
  });

  it('clamps speed into [minSpeed, maxSpeed] every tick', () => {
    const { world, built } = instantiate('boids', opts);
    const maxSpeed = built.program.globals!.maxSpeed;
    const minSpeed = built.program.globals!.minSpeed;

    for (let t = 0; t < 40; t++) {
      world.step();
      for (const s of speeds(world)) {
        expect(s).toBeLessThanOrEqual(maxSpeed + 1e-9);
        expect(s).toBeGreaterThanOrEqual(minSpeed - 1e-9);
      }
    }
  });

  it('keeps every boid inside the toroidal world', () => {
    const { world } = instantiate('boids', opts);
    world.run(50);
    const x = world.store.comp('x').r;
    const y = world.store.comp('y').r;
    for (let e = 0; e < world.store.count; e++) {
      expect(x[e]).toBeGreaterThanOrEqual(0);
      expect(x[e]).toBeLessThan(400);
      expect(y[e]).toBeGreaterThanOrEqual(0);
      expect(y[e]).toBeLessThan(400);
    }
  });

  it('flocks: neighbours align, so heading variance falls below the random baseline', () => {
    const { world } = instantiate('boids', { ...opts, count: 300, coh: 0.02, ali: 0.35 });

    const headingSpread = () => {
      const vx = world.store.comp('vx').r;
      const vy = world.store.comp('vy').r;
      let sx = 0;
      let sy = 0;
      let n = 0;
      for (let e = 0; e < world.store.count; e++) {
        const s = Math.hypot(vx[e], vy[e]) || 1;
        sx += vx[e] / s;
        sy += vy[e] / s;
        n++;
      }
      // Length of the mean unit-heading: 0 = random, 1 = perfectly aligned.
      return Math.hypot(sx / n, sy / n);
    };

    const before = headingSpread();
    world.run(250);
    const after = headingSpread();
    expect(after).toBeGreaterThan(before);
  });
});

describe('Predator and prey', () => {
  it('replays identically from the same seed', () => {
    const opts = { prey: 150, predators: 30, width: 300, height: 300, seed: 9 };
    const a = instantiate('predator-prey', opts);
    const b = instantiate('predator-prey', opts);
    a.world.run(100);
    b.world.run(100);
    expect(a.world.hash()).toBe(b.world.hash());
  });

  it('never destroys the same agent twice', () => {
    const { world } = instantiate('predator-prey', { prey: 200, predators: 60, width: 250, height: 250, seed: 2 });
    const initial = world.store.liveCount();
    world.run(120);

    // destroys only counts entities that were alive when removed, and spawns
    // only counts successful ones, so the population must reconcile exactly.
    expect(world.store.liveCount()).toBe(initial + world.metrics.spawns - world.metrics.destroys);
  });

  it('predators starve without prey', () => {
    const { world } = instantiate('predator-prey', { prey: 0, predators: 40, width: 300, height: 300, seed: 3 });
    world.run(150);
    expect(world.store.liveCount()).toBe(0);
  });

  it('prey multiply without predators', () => {
    const { world } = instantiate('predator-prey', { prey: 40, predators: 0, capacity: 2000, width: 300, height: 300, seed: 3 });
    const before = world.store.liveCount();
    world.run(250);
    expect(world.store.liveCount()).toBeGreaterThan(before);
  });

  it('respects the capacity ceiling', () => {
    const capacity = 300;
    const { world } = instantiate('predator-prey', { prey: 120, predators: 0, capacity, width: 200, height: 200, seed: 1 });
    world.run(400);
    expect(world.store.liveCount()).toBeLessThanOrEqual(capacity);
  });

  it('keeps agents inside the world after wrapping', () => {
    const { world } = instantiate('predator-prey', { prey: 80, predators: 20, width: 200, height: 200, seed: 4 });
    world.run(80);
    const x = world.store.comp('x').r;
    const y = world.store.comp('y').r;
    for (let e = 0; e < world.store.count; e++) {
      if (!world.store.alive[e]) continue;
      expect(x[e]).toBeGreaterThanOrEqual(0);
      expect(x[e]).toBeLessThan(200);
      expect(y[e]).toBeGreaterThanOrEqual(0);
      expect(y[e]).toBeLessThan(200);
    }
  });
});
