/**
 * Integration tests for the simulation host: the exact command protocol the
 * UI speaks, driven without a browser.
 *
 * A green Next.js build proves nothing about whether the simulation runs, so
 * these drive load -> step -> inspect -> seek -> reset and assert on the
 * frames that come back.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { SimHost } from '../src/sim/host';
import type { Frame, Inspection, Loaded, Response } from '../src/sim/protocol';

function harness() {
  const messages: Response[] = [];
  // Transfer lists would detach our buffers; the test reads them afterwards.
  const host = new SimHost((r) => messages.push(r));
  const last = <T extends Response['t']>(t: T) =>
    [...messages].reverse().find((m) => m.t === t) as Extract<Response, { t: T }> | undefined;
  return { host, messages, last };
}

describe('SimHost protocol', () => {
  let h: ReturnType<typeof harness>;
  beforeEach(() => {
    h = harness();
  });

  it('load publishes a Loaded descriptor and an initial frame', () => {
    h.host.handle({ t: 'load', scenarioId: 'game-of-life', params: { width: 32, height: 32, density: 0.3, seed: 1 } });

    const loaded = h.last('loaded') as Loaded;
    expect(loaded.scenarioId).toBe('game-of-life');
    expect(loaded.scheduler).toBe('tick');
    expect(loaded.render.kind).toBe('grid');
    expect(loaded.componentNames).toContain('alive');
    expect(loaded.ruleIds).toEqual(['step']);

    const frame = h.last('frame') as Frame;
    expect(frame.tick).toBe(0);
    expect(frame.count).toBe(32 * 32);
    expect(frame.data.alive.length).toBe(32 * 32);
    // The seeded fill must have produced a non-trivial board.
    const live = [...frame.data.alive].filter(Boolean).length;
    expect(live).toBeGreaterThan(100);
    expect(live).toBeLessThan(900);
  });

  it('step advances the tick and mutates the board', () => {
    h.host.handle({ t: 'load', scenarioId: 'game-of-life', params: { width: 32, height: 32, density: 0.3, seed: 1 } });
    const before = [...(h.last('frame') as Frame).data.alive];

    h.host.handle({ t: 'step', n: 5 });
    const after = h.last('frame') as Frame;

    expect(after.tick).toBe(5);
    expect([...after.data.alive]).not.toEqual(before);
    expect(after.metrics.ruleFires).toBeGreaterThan(0);
  });

  it('seek returns to an earlier tick with identical state', () => {
    h.host.handle({ t: 'load', scenarioId: 'forest-fire', params: { width: 24, height: 24, seed: 5 } });
    h.host.handle({ t: 'step', n: 10 });
    const at10 = [...(h.last('frame') as Frame).data.state];

    h.host.handle({ t: 'step', n: 40 });
    expect((h.last('frame') as Frame).tick).toBe(50);

    h.host.handle({ t: 'seek', tick: 10 });
    const back = h.last('frame') as Frame;
    expect(back.tick).toBe(10);
    expect([...back.data.state]).toEqual(at10);
  });

  it('stepBack rewinds exactly one tick', () => {
    h.host.handle({ t: 'load', scenarioId: 'game-of-life', params: { width: 16, height: 16, density: 0.4, seed: 2 } });
    h.host.handle({ t: 'step', n: 7 });
    h.host.handle({ t: 'stepBack' });
    expect((h.last('frame') as Frame).tick).toBe(6);
  });

  it('reset returns to tick 0 and reproduces the original board', () => {
    h.host.handle({ t: 'load', scenarioId: 'game-of-life', params: { width: 16, height: 16, density: 0.4, seed: 3 } });
    const initial = [...(h.last('frame') as Frame).data.alive];

    h.host.handle({ t: 'step', n: 20 });
    h.host.handle({ t: 'reset' });

    const frame = h.last('frame') as Frame;
    expect(frame.tick).toBe(0);
    expect([...frame.data.alive]).toEqual(initial);
  });

  it('inspect reports components and grid neighbours', () => {
    h.host.handle({ t: 'load', scenarioId: 'game-of-life', params: { width: 16, height: 16, density: 0.4, seed: 1 } });
    h.host.handle({ t: 'inspect', entity: 5 * 16 + 5 });

    const ins = h.last('inspection') as Inspection;
    expect(ins.entity).toBe(85);
    expect(ins.alive).toBe(true);
    expect(ins.components).toHaveProperty('alive');
    expect(ins.neighbors).toHaveLength(8);
  });

  it('runs an event-driven scenario to completion and reports halted', () => {
    h.host.handle({ t: 'load', scenarioId: 'dijkstra', params: { width: 12, height: 12, seed: 2, density: 0.15 } });
    expect((h.last('loaded') as Loaded).scheduler).toBe('event');

    h.host.handle({ t: 'step', n: 100_000 });
    const frame = h.last('frame') as Frame;
    expect(frame.done).toBe(true);
    expect(frame.metrics.eventsProcessed).toBeGreaterThan(0);
  });

  it('only ships the components the renderer needs', () => {
    h.host.handle({ t: 'load', scenarioId: 'boids', params: { count: 50, width: 200, height: 200, seed: 1 } });
    const frame = h.last('frame') as Frame;
    // Boids render from position only; the steering accumulators stay home.
    expect(Object.keys(frame.data).sort()).toEqual(['x', 'y']);
    expect(frame.count).toBe(50);
  });

  it('reports the shipped programs as clean', () => {
    // Every scenario should pass its own static analysis; a finding here means
    // either the scenario or the analyser is wrong.
    for (const id of ['bfs', 'dijkstra', 'astar', 'game-of-life', 'boids', 'round-robin']) {
      const local = harness();
      local.host.handle({ t: 'load', scenarioId: id, params: {} });
      const loaded = local.last('loaded') as Loaded;
      const bad = loaded.diagnostics.filter((d) => d.severity !== 'info');
      expect(bad, `${id}: ${bad.map((d) => d.code).join(', ')}`).toEqual([]);
    }
  });

  it('reports an error for an unknown scenario instead of throwing', () => {
    h.host.handle({ t: 'load', scenarioId: 'does-not-exist', params: {} });
    const err = h.last('error');
    expect(err?.message).toContain('Unknown scenario');
  });

  it('play advances at the requested tick rate', () => {
    let clock = 0;
    const messages: Response[] = [];
    const host = new SimHost((r) => messages.push(r), () => clock);
    const frame = () => [...messages].reverse().find((m) => m.t === 'frame') as Frame;

    host.handle({ t: 'load', scenarioId: 'game-of-life', params: { width: 16, height: 16, density: 0.3, seed: 1 } });
    host.handle({ t: 'speed', ticksPerSecond: 10 });
    host.handle({ t: 'play' });
    expect(host.isPlaying).toBe(true);

    // Five 100ms slices at 10 ticks/s => 5 ticks.
    for (let i = 0; i < 5; i++) {
      clock += 100;
      host.tickLoop();
    }
    expect(frame().tick).toBe(5);
    expect(frame().playing).toBe(true);
  });

  it('clamps a single long stall to one slice of work', () => {
    let clock = 0;
    const messages: Response[] = [];
    const host = new SimHost((r) => messages.push(r), () => clock);

    host.handle({ t: 'load', scenarioId: 'game-of-life', params: { width: 16, height: 16, density: 0.3, seed: 1 } });
    host.handle({ t: 'speed', ticksPerSecond: 10 });
    host.handle({ t: 'play' });

    // A 500ms gap (backgrounded tab, GC pause) must not replay 5 ticks at once:
    // dt is clamped to 100ms, so the sim falls behind instead of spiralling.
    clock += 500;
    host.tickLoop();

    const frame = [...messages].reverse().find((m) => m.t === 'frame') as Frame;
    expect(frame.tick).toBe(1);
  });

  it('caps catch-up so a long stall cannot spiral', () => {
    let clock = 0;
    const messages: Response[] = [];
    const host = new SimHost((r) => messages.push(r), () => clock);

    host.handle({ t: 'load', scenarioId: 'game-of-life', params: { width: 16, height: 16, density: 0.3, seed: 1 } });
    host.handle({ t: 'speed', ticksPerSecond: 1000 });
    host.handle({ t: 'play' });

    // A 10-second stall would ask for 10,000 ticks; dt is clamped to 100ms.
    clock += 10_000;
    host.tickLoop();

    const frame = [...messages].reverse().find((m) => m.t === 'frame') as Frame;
    expect(frame.tick).toBeLessThanOrEqual(240);
    expect(frame.tick).toBeGreaterThan(0);
  });
});
