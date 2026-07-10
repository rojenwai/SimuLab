/**
 * Network routing.
 *
 * Packets are *events*, not entities. Each hop schedules the next arrival at
 * `now + service * (1 + queue)`, so a congested node is slow simply because its
 * queue is deep -- latency is emergent, not modelled.
 *
 * A packet carries its destination in the event payload. Nodes forward it by
 * reading a routing table held in a global array: `nextHop[node * N + dst]`,
 * computed once at build time by BFS. That is the whole of a distance-vector
 * network, and none of it needed engine support.
 *
 * Drops are what make it interesting: past `capacity`, a node discards rather
 * than queues, and the delivery ratio collapses well before the links do.
 */

import { Rng, ir, type World } from '@simulab/engine';
import type { Scenario } from './types';

const {
  add, addGlobal, addSelf, arr, emit, eq, floor, glob, gt, gte, let_, lit, local, lt,
  mod, mul, onEvent, random, self, selfId, timeNow, when_,
} = ir;

export interface Network {
  nodeCount: number;
  width: number;
  height: number;
  edges: { u: number; v: number; w: number }[];
  /** Row-major `nextHop[from * N + to]`; -1 when unreachable. */
  nextHop: Int32Array;
}

/**
 * A lattice with a few random long-range links, then all-pairs next hops by
 * BFS from every node. Built from a local Rng so `build()` stays pure.
 */
export function buildNetwork(cols: number, rows: number, seed: number, shortcuts: number): Network {
  const rng = new Rng(seed);
  const N = cols * rows;
  const edges: { u: number; v: number; w: number }[] = [];

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const u = y * cols + x;
      if (x + 1 < cols) edges.push({ u, v: u + 1, w: 1 });
      if (y + 1 < rows) edges.push({ u, v: u + cols, w: 1 });
    }
  }
  for (let i = 0; i < shortcuts; i++) {
    const u = rng.nextInt(N);
    const v = rng.nextInt(N);
    if (u !== v) edges.push({ u, v, w: 1 });
  }

  const adj: number[][] = Array.from({ length: N }, () => []);
  for (const e of edges) {
    adj[e.u].push(e.v);
    adj[e.v].push(e.u);
  }
  for (const list of adj) list.sort((a, b) => a - b);

  // BFS from each source; the first hop on the tree path is the next hop.
  const nextHop = new Int32Array(N * N).fill(-1);
  const prev = new Int32Array(N);
  for (let src = 0; src < N; src++) {
    prev.fill(-1);
    prev[src] = src;
    const queue = [src];
    for (let qi = 0; qi < queue.length; qi++) {
      const u = queue[qi];
      for (const v of adj[u]) {
        if (prev[v] === -1) {
          prev[v] = u;
          queue.push(v);
        }
      }
    }
    // Walk each destination back to the source; the last step is the first hop.
    for (let dst = 0; dst < N; dst++) {
      if (dst === src || prev[dst] === -1) continue;
      let node = dst;
      while (prev[node] !== src) node = prev[node];
      nextHop[src * N + dst] = node;
    }
  }

  return { nodeCount: N, width: cols, height: rows, edges, nextHop };
}

export const packetRouting: Scenario = {
  id: 'network-routing',
  name: 'Packet Routing',
  family: 'routing',
  description:
    'Packets hop along shortest paths. Each node queues, delays and — past capacity — drops. Latency and loss emerge from the queues, not from any rule that mentions them.',
  params: [
    { key: 'cols', label: 'Grid columns', min: 3, max: 20, step: 1, default: 8 },
    { key: 'rows', label: 'Grid rows', min: 3, max: 20, step: 1, default: 6 },
    { key: 'shortcuts', label: 'Long-range links', min: 0, max: 30, step: 1, default: 6 },
    { key: 'capacity', label: 'Queue capacity', min: 1, max: 40, step: 1, default: 6 },
    { key: 'service', label: 'Service time', min: 0.1, max: 5, step: 0.1, default: 1 },
    { key: 'interval', label: 'Generation interval', min: 1, max: 40, step: 1, default: 6 },
    { key: 'until', label: 'Stop generating at', min: 20, max: 2000, step: 10, default: 300 },
    { key: 'seed', label: 'Seed', min: 1, max: 1e6, step: 1, default: 3 },
  ],
  build: (p) => {
    const net = buildNetwork(p.cols, p.rows, p.seed, p.shortcuts);
    const N = net.nodeCount;
    const dst = local('dst');

    return {
      program: {
        schema: {
          queue: { kind: 'i32' },
          delivered: { kind: 'i32' },
          dropped: { kind: 'i32' },
          px: { kind: 'f64' },
          py: { kind: 'f64' },
        },
        capacity: N,
        topology: { kind: 'graph', nodeCount: N, edges: net.edges, directed: false, posX: 'px', posY: 'py' },
        globals: {
          N,
          cap: p.capacity,
          service: p.service,
          interval: p.interval,
          until: p.until,
          sent: 0,
          delivered: 0,
          dropped: 0,
          hops: 0,
        },
        arrays: { nextHop: { size: N * N, init: -1 } },
        meta: { seed: p.seed, scheduler: 'event' },
        rules: [
          // Every node is a source. It re-arms itself until `until`.
          onEvent('routing-generate', 'generate', [
            // A destination that is never this node.
            let_('d', mod(add(add(selfId, lit(1)), floor(mul(random(), lit(N - 1)))), lit(N))),
            addGlobal('sent', lit(1)),
            emit('packet', { self: selfId, at: timeNow, payload: { dst: local('d'), hops: lit(0) } }),
            when_(lt(timeNow, glob('until')), [
              emit('generate', { self: selfId, at: add(timeNow, glob('interval')) }),
            ]),
          ]),

          onEvent('routing-packet', 'packet', [
            when_(
              eq(selfId, dst),
              [addSelf('delivered', lit(1)), addGlobal('delivered', lit(1)), addGlobal('hops', local('hops'))],
              [
                when_(
                  gte(self('queue'), glob('cap')),
                  // Tail drop. The packet simply ceases to exist.
                  [addSelf('dropped', lit(1)), addGlobal('dropped', lit(1))],
                  [
                    addSelf('queue', lit(1)),
                    let_('nh', arr('nextHop', add(mul(selfId, glob('N')), dst))),
                    when_(gte(local('nh'), lit(0)), [
                      // Service time scales with the queue already waiting.
                      emit('packet', {
                        self: local('nh'),
                        at: add(timeNow, mul(glob('service'), add(lit(1), self('queue')))),
                        payload: { dst, hops: add(local('hops'), lit(1)) },
                      }),
                    ]),
                    // Release the slot once this packet has been served.
                    emit('drain', { self: selfId, at: add(timeNow, glob('service')) }),
                  ],
                ),
              ],
            ),
          ]),

          onEvent('routing-drain', 'drain', [addSelf('queue', lit(-1))], {
            when: gt(self('queue'), lit(0)),
          }),
        ],
      },
      setup: (w: World) => {
        const px = w.store.comp('px');
        const py = w.store.comp('py');
        for (let i = 0; i < N; i++) {
          px.r[i] = i % net.width;
          py.r[i] = Math.floor(i / net.width);
        }

        const table = w.arrays['nextHop'];
        for (let i = 0; i < net.nextHop.length; i++) table[i] = net.nextHop[i];

        // Stagger the sources so the whole network does not fire in lockstep.
        for (let i = 0; i < N; i++) w.emit('generate', i, w.rng.nextInt(p.interval));
      },
      render: {
        kind: 'graph',
        posX: 'px',
        posY: 'py',
        colorBy: 'queue',
        loadBy: 'queue',
        palette: ['#1e293b', '#0ea5e9', '#38bdf8', '#facc15', '#f97316', '#ef4444'],
      },
    };
  },
};

export const routingScenarios = [packetRouting];
