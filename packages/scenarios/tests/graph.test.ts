/**
 * Graph correctness against independent reference implementations.
 *
 * The engine's Dijkstra is expressed entirely as IR over the event heap. The
 * reference here is a plain, boring TypeScript Dijkstra. If the abstraction
 * leaks, these disagree.
 */

import { describe, expect, it } from 'vitest';
import { instantiate, buildGridGraph, type GridGraph } from '@simulab/scenarios';

/** Textbook Dijkstra with an O(V^2) scan. Deliberately shares nothing with the engine. */
function referenceDijkstra(g: GridGraph, src: number): Float64Array {
  const adj: { to: number; w: number }[][] = Array.from({ length: g.nodeCount }, () => []);
  for (const e of g.edges) {
    adj[e.u].push({ to: e.v, w: e.w });
    adj[e.v].push({ to: e.u, w: e.w });
  }

  const dist = new Float64Array(g.nodeCount).fill(Infinity);
  const done = new Uint8Array(g.nodeCount);
  dist[src] = 0;

  for (;;) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < g.nodeCount; i++) {
      if (!done[i] && dist[i] < best) {
        best = dist[i];
        u = i;
      }
    }
    if (u === -1) break;
    done[u] = 1;
    for (const { to, w } of adj[u]) {
      if (dist[u] + w < dist[to]) dist[to] = dist[u] + w;
    }
  }
  return dist;
}

/** Textbook BFS over an unweighted adjacency list. */
function referenceBfs(g: GridGraph, src: number): Float64Array {
  const adj: number[][] = Array.from({ length: g.nodeCount }, () => []);
  for (const e of g.edges) {
    adj[e.u].push(e.v);
    adj[e.v].push(e.u);
  }
  const dist = new Float64Array(g.nodeCount).fill(Infinity);
  dist[src] = 0;
  const q = [src];
  for (let i = 0; i < q.length; i++) {
    const u = q[i];
    for (const v of adj[u]) {
      if (dist[v] === Infinity) {
        dist[v] = dist[u] + 1;
        q.push(v);
      }
    }
  }
  return dist;
}

const runToCompletion = (world: { step: () => void; done: boolean }, cap = 2_000_000) => {
  let n = 0;
  while (!world.done && n++ < cap) world.step();
  expect(n).toBeLessThan(cap);
};

describe('Dijkstra on the event heap', () => {
  // Several graph shapes and seeds, so we are not fitting one lucky layout.
  for (const [w, h, seed, density] of [
    [12, 12, 1, 0.2],
    [20, 15, 42, 0.3],
    [8, 30, 7, 0.1],
    [16, 16, 99, 0.0],
  ] as const) {
    it(`matches the reference on a ${w}x${h} graph (seed ${seed}, density ${density})`, () => {
      const { world, built } = instantiate('dijkstra', { width: w, height: h, seed, density });
      runToCompletion(world);

      const g = buildGridGraph(w, h, seed, density, true);
      const expected = referenceDijkstra(g, g.source);
      const dist = world.store.comp('dist').r;

      for (let i = 0; i < g.nodeCount; i++) {
        expect(dist[i], `node ${i}`).toBeCloseTo(expected[i], 9);
      }
      expect(built.program.meta.scheduler).toBe('event');
    });
  }

  it('leaves unreachable nodes at infinity', () => {
    const { world } = instantiate('dijkstra', { width: 20, height: 20, seed: 3, density: 0.4 });
    runToCompletion(world);

    const g = buildGridGraph(20, 20, 3, 0.4, true);
    const expected = referenceDijkstra(g, g.source);
    const dist = world.store.comp('dist').r;

    const unreachable = [...expected].filter((d) => d === Infinity).length;
    expect(unreachable).toBeGreaterThan(0);
    for (let i = 0; i < g.nodeCount; i++) {
      if (expected[i] === Infinity) expect(dist[i]).toBe(Infinity);
    }
  });

  it('reconstructs a predecessor chain back to the source', () => {
    const { world } = instantiate('dijkstra', { width: 12, height: 12, seed: 5, density: 0.15 });
    runToCompletion(world);

    const g = buildGridGraph(12, 12, 5, 0.15, true);
    const dist = world.store.comp('dist').r;
    const prev = world.store.comp('prev').r;
    if (dist[g.goal] === Infinity) return;

    let node = g.goal;
    let hops = 0;
    while (node !== g.source && hops++ < g.nodeCount) node = prev[node];
    expect(node).toBe(g.source);
  });
});

describe('BFS via unit-delay events', () => {
  for (const [w, h, seed] of [
    [12, 12, 1],
    [17, 9, 21],
  ] as const) {
    it(`matches reference BFS layers on ${w}x${h} (seed ${seed})`, () => {
      const { world } = instantiate('bfs', { width: w, height: h, seed, density: 0.2 });
      runToCompletion(world);

      const g = buildGridGraph(w, h, seed, 0.2, false);
      const expected = referenceBfs(g, g.source);
      const dist = world.store.comp('dist').r;

      for (let i = 0; i < g.nodeCount; i++) {
        if (expected[i] === Infinity) expect(world.store.comp('visited').r[i]).toBe(0);
        else expect(dist[i], `node ${i}`).toBe(expected[i]);
      }
    });
  }
});

describe('A*', () => {
  for (const [w, h, seed, density] of [
    [20, 20, 11, 0.2],
    [30, 12, 4, 0.25],
    [16, 16, 77, 0.1],
  ] as const) {
    it(`finds the same optimal cost as Dijkstra on ${w}x${h} (seed ${seed})`, () => {
      const g = buildGridGraph(w, h, seed, density, true);
      const expected = referenceDijkstra(g, g.source);
      if (expected[g.goal] === Infinity) return; // goal walled off; nothing to compare

      const { world } = instantiate('astar', { width: w, height: h, seed, density });
      runToCompletion(world);

      // An admissible heuristic must not change the cost of the optimal path.
      expect(world.store.comp('dist').r[g.goal]).toBeCloseTo(expected[g.goal], 9);
    });
  }

  it('settles strictly fewer nodes than Dijkstra (that is the whole point)', () => {
    const opts = { width: 40, height: 40, seed: 2, density: 0.1 };

    const a = instantiate('astar', opts);
    runToCompletion(a.world);
    const d = instantiate('dijkstra', opts);
    runToCompletion(d.world);

    const settled = (w: typeof a.world) => {
      const s = w.store.comp('settled').r;
      let n = 0;
      for (let i = 0; i < w.store.count; i++) n += s[i];
      return n;
    };

    expect(settled(a.world)).toBeLessThan(settled(d.world));
  });
});
