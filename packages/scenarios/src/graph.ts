/**
 * Graph search on the discrete-event scheduler.
 *
 * The event heap is keyed by (time, sequence), so emitting `settle` at
 * `time = tentative distance` makes the scheduler *be* Dijkstra's priority
 * queue. There is no separate priority-queue implementation anywhere in the
 * engine -- the same heap that orders packet arrivals orders relaxations.
 *
 * BFS is the same idea with unit delays: `at = now + 1` pops layer by layer,
 * and the sequence counter gives FIFO order inside a layer.
 */

import { Rng, ir, type World } from '@simulab/engine';
import type { Scenario } from './types';

const {
  add, and, edgeW, edges, emit, eq, forEach, glob, halt, hypot, let_, lit, local, lt,
  neq, onEvent, other, otherId, selfId, self, setOther, setSelf, sub, timeNow, when_,
} = ir;

export interface GridGraph {
  width: number;
  height: number;
  nodeCount: number;
  edges: { u: number; v: number; w: number }[];
  blocked: Uint8Array;
  source: number;
  goal: number;
}

/**
 * A 4-connected lattice with random obstacles and terrain costs.
 * Built from a local Rng so `build()` stays a pure function of its params.
 */
export function buildGridGraph(width: number, height: number, seed: number, density: number, weighted: boolean): GridGraph {
  const rng = new Rng(seed);
  const n = width * height;
  const blocked = new Uint8Array(n);
  const terrain = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    blocked[i] = rng.nextFloat() < density ? 1 : 0;
    // Always draw, even when the terrain is unused. Otherwise the RNG stream
    // diverges and an unweighted graph gets a different maze from a weighted
    // one at the same seed -- which once walled BFS's source in entirely, and
    // means the three graph searches cannot be compared on the same map.
    const t = rng.nextFloat();
    terrain[i] = weighted ? Math.floor(t * 4) : 0;
  }

  const source = 0;
  const goal = n - 1;
  blocked[source] = 0;
  blocked[goal] = 0;

  const edgeList: { u: number; v: number; w: number }[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const u = y * width + x;
      if (blocked[u]) continue;
      // Right and down only; GraphTopology mirrors each edge for undirected graphs.
      if (x + 1 < width) {
        const v = u + 1;
        if (!blocked[v]) edgeList.push({ u, v, w: 1 + terrain[v] });
      }
      if (y + 1 < height) {
        const v = u + width;
        if (!blocked[v]) edgeList.push({ u, v, w: 1 + terrain[v] });
      }
    }
  }

  return { width, height, nodeCount: n, edges: edgeList, blocked, source, goal };
}

const graphParams = [
  { key: 'width', label: 'Grid width', min: 4, max: 200, step: 1, default: 40 },
  { key: 'height', label: 'Grid height', min: 4, max: 200, step: 1, default: 40 },
  { key: 'density', label: 'Obstacle density', min: 0, max: 0.45, step: 0.01, default: 0.22 },
  { key: 'seed', label: 'Seed', min: 1, max: 1e6, step: 1, default: 7 },
];

/** Nodes carry their lattice coordinates so A* has a heuristic and the UI has a layout. */
function seedNodes(w: World, g: GridGraph): void {
  const px = w.store.comp('px');
  const py = w.store.comp('py');
  const blocked = w.store.comp('blocked');
  for (let i = 0; i < g.nodeCount; i++) {
    px.r[i] = i % g.width;
    py.r[i] = Math.floor(i / g.width);
    blocked.r[i] = g.blocked[i];
  }
}

export const bfs: Scenario = {
  id: 'bfs',
  name: 'Breadth-First Search',
  family: 'graph',
  description:
    'Unit-delay events. Every edge schedules its target one time-step later, so the heap pops the frontier layer by layer.',
  params: graphParams,
  build: (p) => {
    const g = buildGridGraph(p.width, p.height, p.seed, p.density, false);
    return {
      program: {
        schema: {
          visited: { kind: 'u8' },
          dist: { kind: 'f64', init: Infinity },
          prev: { kind: 'i32', init: -1 },
          px: { kind: 'f64' },
          py: { kind: 'f64' },
          blocked: { kind: 'u8' },
        },
        capacity: g.nodeCount,
        topology: { kind: 'graph', nodeCount: g.nodeCount, edges: g.edges, directed: false },
        globals: { src: g.source, goal: g.goal },
        meta: { seed: p.seed, scheduler: 'event', fillEntities: true },
        rules: [
          onEvent(
            'bfs-visit',
            'visit',
            [
              setSelf('visited', lit(1)),
              setSelf('dist', timeNow),
              forEach(edges(), [
                // First discoverer wins the tree edge; the source keeps prev = -1.
                when_(
                  and(eq(other('visited'), lit(0)), eq(other('prev'), lit(-1)), neq(otherId, glob('src'))),
                  [setOther('prev', selfId)],
                ),
                when_(eq(other('visited'), lit(0)), [
                  emit('visit', { self: otherId, at: add(timeNow, lit(1)) }),
                ]),
              ]),
            ],
            // Stale queue entries for an already-visited node are dropped here.
            { when: eq(self('visited'), lit(0)) },
          ),
        ],
      },
      setup: (w) => {
        seedNodes(w, g);
        w.emit('visit', g.source, 0);
      },
      render: { kind: 'graph', posX: 'px', posY: 'py', colorBy: 'visited', palette: ['#1e293b', '#38bdf8'] },
    };
  },
};

export const dijkstra: Scenario = {
  id: 'dijkstra',
  name: 'Dijkstra',
  family: 'graph',
  description:
    'Emit `settle` at time = tentative distance and the event heap becomes the priority queue. Terrain costs 1–4 per step.',
  params: graphParams,
  build: (p) => {
    const g = buildGridGraph(p.width, p.height, p.seed, p.density, true);
    return {
      program: {
        schema: {
          settled: { kind: 'u8' },
          dist: { kind: 'f64', init: Infinity },
          prev: { kind: 'i32', init: -1 },
          px: { kind: 'f64' },
          py: { kind: 'f64' },
          blocked: { kind: 'u8' },
        },
        capacity: g.nodeCount,
        topology: { kind: 'graph', nodeCount: g.nodeCount, edges: g.edges, directed: false },
        globals: { src: g.source, goal: g.goal },
        meta: { seed: p.seed, scheduler: 'event', fillEntities: true },
        rules: [
          onEvent(
            'dijkstra-settle',
            'settle',
            [
              setSelf('settled', lit(1)),
              forEach(edges(), [
                let_('nd', add(self('dist'), edgeW)),
                when_(lt(local('nd'), other('dist')), [
                  setOther('dist', local('nd')),
                  setOther('prev', selfId),
                  // Heap key = the new tentative distance.
                  emit('settle', { self: otherId, at: local('nd') }),
                ]),
              ]),
            ],
            { when: eq(self('settled'), lit(0)) },
          ),
        ],
      },
      setup: (w) => {
        seedNodes(w, g);
        w.store.comp('dist').r[g.source] = 0;
        w.emit('settle', g.source, 0);
      },
      render: { kind: 'graph', posX: 'px', posY: 'py', colorBy: 'settled', palette: ['#1e293b', '#a78bfa'] },
    };
  },
};

export const astar: Scenario = {
  id: 'astar',
  name: 'A* Search',
  family: 'graph',
  description:
    'Dijkstra with the heap keyed by f = g + h instead of g. Euclidean h is admissible because every step costs at least 1, so the path found is optimal — it just settles far fewer nodes.',
  params: graphParams,
  build: (p) => {
    const g = buildGridGraph(p.width, p.height, p.seed, p.density, true);
    const h = hypot(sub(other('px'), glob('gx')), sub(other('py'), glob('gy')));

    return {
      program: {
        schema: {
          settled: { kind: 'u8' },
          dist: { kind: 'f64', init: Infinity },
          prev: { kind: 'i32', init: -1 },
          px: { kind: 'f64' },
          py: { kind: 'f64' },
          blocked: { kind: 'u8' },
        },
        capacity: g.nodeCount,
        topology: { kind: 'graph', nodeCount: g.nodeCount, edges: g.edges, directed: false },
        globals: {
          src: g.source,
          goal: g.goal,
          gx: g.goal % g.width,
          gy: Math.floor(g.goal / g.width),
        },
        meta: { seed: p.seed, scheduler: 'event', fillEntities: true },
        rules: [
          onEvent(
            'astar-settle',
            'settle',
            [
              setSelf('settled', lit(1)),
              when_(
                eq(selfId, glob('goal')),
                // Settling the goal in A* means its g-value is final.
                [halt()],
                [
                  forEach(edges(), [
                    let_('nd', add(self('dist'), edgeW)),
                    when_(lt(local('nd'), other('dist')), [
                      setOther('dist', local('nd')),
                      setOther('prev', selfId),
                      // Heap key = f = g + h; `dist` still stores g.
                      emit('settle', { self: otherId, at: add(local('nd'), h) }),
                    ]),
                  ]),
                ],
              ),
            ],
            { when: eq(self('settled'), lit(0)) },
          ),
        ],
      },
      setup: (w) => {
        seedNodes(w, g);
        w.store.comp('dist').r[g.source] = 0;
        w.emit('settle', g.source, 0);
      },
      render: { kind: 'graph', posX: 'px', posY: 'py', colorBy: 'settled', palette: ['#1e293b', '#fb923c'] },
    };
  },
};

export const graphScenarios = [bfs, dijkstra, astar];
