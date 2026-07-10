/**
 * Time travel correctness.
 *
 * The contract: seeking to tick K must land on byte-identical state to the one
 * observed at tick K on the forward pass. This is only possible because replay
 * is deterministic -- the snapshot carries the RNG state, the event heap and
 * the entity free lists, not just component banks.
 *
 * Stochastic scenarios (forest fire) and scenarios with births and deaths
 * (predator-prey) are the interesting cases: they exercise the RNG stream and
 * the id recycling that a naive snapshot would miss.
 */

import { describe, expect, it } from 'vitest';
import { TimeMachine } from '@simulab/engine';
import { instantiate } from '@simulab/scenarios';

describe('TimeMachine', () => {
  it('seeks back to any tick of a stochastic run, exactly', () => {
    const { world } = instantiate('forest-fire', { width: 32, height: 32, seed: 21 });
    const tm = new TimeMachine(world, { interval: 25 });

    tm.capture();
    const hashes: number[] = [world.hash()];
    for (let t = 1; t <= 200; t++) {
      world.step();
      tm.maybeCapture();
      hashes.push(world.hash());
    }

    // Seek all over the timeline, including ticks between keyframes.
    for (const target of [200, 7, 137, 0, 99, 100, 101, 42]) {
      tm.seek(target);
      expect(world.tick, `tick after seek(${target})`).toBe(target);
      expect(world.hash(), `hash after seek(${target})`).toBe(hashes[target]);
    }
  });

  it('replays births and deaths identically (free lists and RNG restored)', () => {
    const { world } = instantiate('predator-prey', {
      prey: 120,
      predators: 25,
      capacity: 1500,
      width: 300,
      height: 300,
      seed: 6,
    });
    const tm = new TimeMachine(world, { interval: 20 });

    tm.capture();
    const hashes: number[] = [world.hash()];
    const pops: number[] = [world.store.liveCount()];
    for (let t = 1; t <= 120; t++) {
      world.step();
      tm.maybeCapture();
      hashes.push(world.hash());
      pops.push(world.store.liveCount());
    }

    for (const target of [120, 3, 61, 20, 21, 99]) {
      tm.seek(target);
      expect(world.hash(), `hash after seek(${target})`).toBe(hashes[target]);
      expect(world.store.liveCount(), `population after seek(${target})`).toBe(pops[target]);
    }
  });

  it('stepBack rewinds exactly one tick, repeatedly', () => {
    const { world } = instantiate('game-of-life', { width: 24, height: 24, seed: 4 });
    const tm = new TimeMachine(world, { interval: 10 });

    tm.capture();
    const hashes: number[] = [world.hash()];
    for (let t = 1; t <= 30; t++) {
      world.step();
      tm.maybeCapture();
      hashes.push(world.hash());
    }

    for (let t = 29; t >= 20; t--) {
      tm.stepBack();
      expect(world.tick).toBe(t);
      expect(world.hash()).toBe(hashes[t]);
    }
  });

  it('re-simulating forward from a seek reproduces the original future', () => {
    const { world } = instantiate('forest-fire', { width: 24, height: 24, seed: 33 });
    const tm = new TimeMachine(world, { interval: 50 });

    tm.capture();
    for (let t = 0; t < 90; t++) {
      world.step();
      tm.maybeCapture();
    }
    const future = world.hash();

    tm.seek(30);
    while (world.tick < 90) world.step();
    expect(world.hash()).toBe(future);
  });

  it('thins keyframes to stay under its memory budget', () => {
    const { world } = instantiate('game-of-life', { width: 64, height: 64, seed: 1 });
    // A 64x64 grid with two u8 banks is ~8KB per snapshot; force eviction.
    const tm = new TimeMachine(world, { interval: 1, budgetBytes: 120_000 });

    tm.capture();
    for (let t = 0; t < 200; t++) {
      world.step();
      tm.maybeCapture();
    }

    expect(tm.retainedBytes).toBeLessThanOrEqual(tm.budgetBytes);
    expect(tm.frames).toBeLessThan(201);
    // Tick 0 is never evicted, so the whole timeline stays reachable.
    expect(tm.checkpoints[0]).toBe(0);
  });

  it('still seeks correctly after thinning', () => {
    const { world } = instantiate('forest-fire', { width: 24, height: 24, seed: 8 });
    const tm = new TimeMachine(world, { interval: 1, budgetBytes: 40_000 });

    tm.capture();
    const hashes: number[] = [world.hash()];
    for (let t = 1; t <= 120; t++) {
      world.step();
      tm.maybeCapture();
      hashes.push(world.hash());
    }

    for (const target of [5, 60, 119]) {
      tm.seek(target);
      expect(world.hash(), `hash after seek(${target})`).toBe(hashes[target]);
    }
  });

  it('seeks within an event-driven run', () => {
    const { world } = instantiate('dijkstra', { width: 14, height: 14, seed: 2, density: 0.15 });
    const tm = new TimeMachine(world, { interval: 10 });

    tm.capture();
    const hashes: number[] = [world.hash()];
    for (let t = 1; t <= 60 && !world.done; t++) {
      world.step();
      tm.maybeCapture();
      hashes.push(world.hash());
    }

    const target = Math.min(37, hashes.length - 1);
    tm.seek(target);
    expect(world.hash()).toBe(hashes[target]);
  });
});
