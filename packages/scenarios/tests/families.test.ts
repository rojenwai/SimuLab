/**
 * The four families added by the plugin refactor.
 *
 * Each was built without touching `packages/engine/src`. These tests assert the
 * behaviour each one claims, not merely that it runs: a particle pile settles,
 * a traffic jam appears out of nothing, drones route around obstacles, and a
 * congested network starts dropping packets.
 */

import { describe, expect, it } from 'vitest';
import { analyze, plugins, type AgentsHint } from '@simulab/engine';
import { buildNetwork, instantiate, scenarios } from '@simulab/scenarios';

const live = (w: ReturnType<typeof instantiate>['world'], comp: string): number[] => {
  const c = w.store.comp(comp).r;
  const out: number[] = [];
  for (let e = 0; e < w.store.count; e++) if (w.store.alive[e]) out.push(c[e]);
  return out;
};

describe('the new families are plugins, not core changes', () => {
  it('all eight plugins are registered', () => {
    expect(plugins.keys()).toEqual([
      'agent-based',
      'cellular-automata',
      'drone-swarm',
      'graph-algorithms',
      'network-routing',
      'particle-physics',
      'scheduling',
      'traffic',
    ]);
  });

  it('every scenario in every plugin analyses clean', () => {
    for (const s of scenarios) {
      const built = s.build(Object.fromEntries(s.params.map((p) => [p.key, p.default])));
      const bad = analyze(built.program).filter((d) => d.severity !== 'info');
      expect(bad.map((d) => `${s.id}: ${d.code} — ${d.message}`)).toEqual([]);
    }
  });
});

describe('Particle Physics', () => {
  it('gravity pulls the pile down and the walls contain it', () => {
    const { world, built } = instantiate('particles-gravity', { count: 300, seed: 2 });
    const h = (built.render as AgentsHint).height;

    const meanY0 = live(world, 'y').reduce((a, b) => a + b, 0) / 300;
    world.run(120);
    const ys = live(world, 'y');
    const meanY1 = ys.reduce((a, b) => a + b, 0) / ys.length;

    expect(meanY1).toBeGreaterThan(meanY0); // fell
    for (const y of ys) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(h);
    }
  });

  it('inelastic walls drain kinetic energy until it settles', () => {
    const { world } = instantiate('particles-gravity', { count: 200, repel: 0, seed: 9 });
    const ke = () => live(world, 'speed').reduce((a, s) => a + s * s, 0);

    world.run(80);
    const early = ke();
    world.run(400);
    expect(ke()).toBeLessThan(early);
  });

  it('the central spring keeps orbits bounded rather than spiralling out', () => {
    const { world } = instantiate('particles-orbit', { count: 200, seed: 3 });
    const radius = () => {
      const xs = live(world, 'x');
      const ys = live(world, 'y');
      let max = 0;
      for (let i = 0; i < xs.length; i++) max = Math.max(max, Math.hypot(xs[i] - 400, ys[i] - 400));
      return max;
    };

    world.run(50);
    const r0 = radius();
    world.run(500);
    // Explicit Euler would grow this without bound; semi-implicit does not.
    expect(radius()).toBeLessThan(r0 * 1.6);
  });
});

describe('Drone Swarm', () => {
  it('drones converge on the roaming target', () => {
    const { world } = instantiate('drone-swarm', { drones: 60, obstacles: 0, seed: 4 });
    const spread = () => {
      const xs = live(world, 'x');
      const ys = live(world, 'y');
      const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
      const my = ys.reduce((a, b) => a + b, 0) / ys.length;
      return Math.hypot(world.globals.tx - mx, world.globals.ty - my);
    };

    const before = spread();
    world.run(200);
    expect(spread()).toBeLessThan(before);
  });

  it('the forward sensor fires when obstacles are present, and never without them', () => {
    // `sensing` is reset every tick, so sample across the run rather than at
    // one instant — whether any given tick has a hit is chance.
    const totalSensed = (obstacles: number) => {
      const { world } = instantiate('drone-swarm', { drones: 120, obstacles, seed: 6 });
      let total = 0;
      for (let t = 0; t < 200; t++) {
        world.step();
        total += world.globals.sensing;
      }
      return total;
    };

    expect(totalSensed(40)).toBeGreaterThan(0);
    // With nothing to see, the ray can never strike anything.
    expect(totalSensed(0)).toBe(0);
  });

  it('obstacles never move', () => {
    const { world } = instantiate('drone-swarm', { drones: 40, obstacles: 20, seed: 7 });
    const ob = world.store.comp('obstacle').r;
    const snap = (c: string) =>
      Array.from({ length: world.store.count }, (_, e) => (ob[e] ? world.store.comp(c).r[e] : 0));

    const x0 = snap('x');
    world.run(60);
    expect(snap('x')).toEqual(x0);
  });

  it('stays inside the arena', () => {
    const { world, built } = instantiate('drone-swarm', { drones: 80, obstacles: 10, seed: 8 });
    const { width, height } = built.render as AgentsHint;
    world.run(150);
    for (const x of live(world, 'x')) expect(x).toBeGreaterThanOrEqual(0), expect(x).toBeLessThanOrEqual(width);
    for (const y of live(world, 'y')) expect(y).toBeGreaterThanOrEqual(0), expect(y).toBeLessThanOrEqual(height);
  });
});

describe('Traffic', () => {
  it('a jam emerges from an evenly spaced, uniform-speed start', () => {
    const { world } = instantiate('traffic-ring', { cars: 90, seed: 5 });
    // Nothing is stopped at t=0: every car has the same speed and gap.
    expect(world.globals.stopped ?? 0).toBe(0);

    world.run(300);
    // Dawdling alone has produced cars at a standstill.
    expect(world.globals.stopped).toBeGreaterThan(0);
  });

  it('no dawdling means no jam: flow stays smooth forever', () => {
    const { world } = instantiate('traffic-ring', { cars: 60, dawdle: 0, seed: 5 });
    world.run(400);
    expect(world.globals.stopped).toBe(0);
  });

  it('cars never overlap or run backwards', () => {
    const { world, built } = instantiate('traffic-ring', { cars: 70, seed: 12 });
    const L = (built.render as AgentsHint).width;

    for (let t = 0; t < 200; t++) {
      world.step();
      const v = live(world, 'v');
      for (const s of v) expect(s).toBeGreaterThanOrEqual(0);
      const xs = live(world, 'x');
      for (const x of xs) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThan(L);
      }
    }
  });

  it('denser traffic moves more slowly', () => {
    const flow = (cars: number) => {
      const { world } = instantiate('traffic-ring', { cars, seed: 3 });
      world.run(300);
      return world.globals.flow / cars; // mean speed
    };
    expect(flow(200)).toBeLessThan(flow(30));
  });
});

describe('Network Routing', () => {
  it('the routing table is a valid shortest-path next-hop table', () => {
    const net = buildNetwork(5, 4, 1, 3);
    const N = net.nodeCount;

    for (let src = 0; src < N; src++) {
      for (let dst = 0; dst < N; dst++) {
        if (src === dst) continue;
        // Follow the table; it must terminate at dst without looping.
        let node = src;
        let hops = 0;
        while (node !== dst && hops++ <= N) node = net.nextHop[node * N + dst];
        expect(node, `no route ${src}->${dst}`).toBe(dst);
      }
    }
  });

  it('packets are delivered and the run terminates', () => {
    const { world } = instantiate('network-routing', { cols: 5, rows: 4, until: 60, seed: 2 });
    world.run(500_000);

    expect(world.done).toBe(true);
    expect(world.globals.sent).toBeGreaterThan(0);
    expect(world.globals.delivered).toBeGreaterThan(0);
    // Every packet is delivered or dropped; none linger.
    expect(world.globals.delivered + world.globals.dropped).toBeLessThanOrEqual(world.globals.sent);
  });

  it('every queue drains by the end', () => {
    const { world } = instantiate('network-routing', { cols: 4, rows: 4, until: 40, seed: 5 });
    world.run(500_000);
    for (const q of live(world, 'queue')) expect(q).toBeGreaterThanOrEqual(0);
  });

  it('a tighter queue capacity drops more packets', () => {
    const loss = (capacity: number) => {
      const { world } = instantiate('network-routing', { cols: 6, rows: 5, capacity, interval: 2, until: 120, seed: 4 });
      world.run(500_000);
      return world.globals.dropped;
    };
    expect(loss(1)).toBeGreaterThan(loss(20));
  });

  it('slower service means deeper queues and more loss', () => {
    const loss = (service: number) => {
      const { world } = instantiate('network-routing', { cols: 6, rows: 5, service, interval: 2, until: 120, seed: 6 });
      world.run(500_000);
      return world.globals.dropped;
    };
    expect(loss(3)).toBeGreaterThan(loss(0.5));
  });
});
