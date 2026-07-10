# SimuLab

A universal rule-based simulation sandbox. Not an algorithm visualizer — a generic engine in which
cellular automata, flocking agents, graph search, and CPU schedulers are all *the same program shape*,
expressed as data.

```bash
npm install
npm test          # 117 tests
npm run dev       # http://localhost:3000
```

## The idea

Nothing in the engine knows what "Conway's Game of Life" or "Dijkstra" is. Both are rule sets over
two abstractions:

**One topology interface.** "Who are my neighbours?" has the same answer shape for a grid cell, a
boid in continuous space, and a graph node. `GridTopology`, `SpatialHashTopology`, and
`GraphTopology` all implement it, so `count(neighbors(moore(1)), alive)` is one code path across all
three. A fourth query kind, `all`, treats "every live entity" as just another neighbourhood — which
is what lets the CPU scheduler pick from its ready queue without any special support.

**Two schedulers.** Tick-based (fixed `dt`, sweep every entity) and discrete-event (pop the next
`(time, sequence)` event). Neither emulates the other: 100k cells as 100k events per tick would be
pathological, and a graph search on a fixed timestep wastes most ticks.

The payoff falls out of the second one. **The event heap _is_ Dijkstra's priority queue.** A rule
emits `settle` at `time = tentative distance`; popping in time order settles nodes in distance
order. There is no separate priority-queue implementation anywhere in the codebase.

```ts
// packages/scenarios/src/graph.ts — Dijkstra, in full
onEvent('dijkstra-settle', 'settle', [
  setSelf('settled', lit(1)),
  forEach(edges(), [
    let_('nd', add(self('dist'), edgeW)),
    when_(lt(local('nd'), other('dist')), [
      setOther('dist', local('nd')),
      setOther('prev', selfId),
      emit('settle', { self: otherId, at: local('nd') }),   // heap key = new distance
    ]),
  ]),
], { when: eq(self('settled'), lit(0)) })                    // drop stale queue entries
```

Swap `at: local('nd')` for `at: add(local('nd'), h)` and you have A*. Swap the dispatcher's `argmin`
key from `other('enq')` to `other('deadline')` and Round Robin becomes EDF. That is what "what
happens if I change one rule?" looks like when rules are data.

## Rules are data, not code

Everything targets one JSON IR (`packages/engine/src/ir/types.ts`). A fluent builder constructs it;
the executor compiles it to closures; the static analyser reads it. Because rules never execute host
code, we can answer *"will this terminate?"* before running a tick:

| Diagnostic | Catches |
|---|---|
| `zero-delay-cycle` | An event that re-emits itself at the same timestamp — the clock never advances |
| `guard-reads-local` | A `when` guard reading a local the body binds (guards run first; it reads 0) |
| `unbound-local` | A `let` that was never bound |
| `unknown-name` / `unknown-array` | A rule touching something that does not exist |
| `write-conflict` | Two same-priority rules writing one component |

`guard-reads-local` exists because that bug was written, shipped into a scenario, and only caught by
a test. The analyser now catches the whole class.

## Determinism

Every run is bit-reproducible for a given seed: `xoshiro128**` seeded via SplitMix32 (pure 32-bit
integer ops, no BigInt), fixed iteration order, `(time, sequence)` event tie-breaking, and
`Math.random` banned engine-wide.

Time travel depends on it. Rather than journaling reverse-deltas — useless for a CA where every cell
changes every tick — the `TimeMachine` snapshots a keyframe every K ticks and **re-simulates
forward** to reach anything in between. Snapshots carry the RNG state, the event heap, and the
entity free lists, not just component banks. When the cache exceeds its budget it thins
logarithmically: recent history stays dense, distant history gets sparse.

Correctness relies on read/write phase separation. Double-buffered components are read from one bank
and written to the other, so *every cell sees the previous generation* regardless of sweep order.
That is what makes Life correct without any ordering discipline in the rules.

## Layout

```
packages/engine       headless, zero DOM deps
  store.ts            SoA typed arrays, double buffering, generational lifecycle
  topology.ts         grid / spatial hash / graph CSR / all
  events.ts           binary min-heap keyed by (time, sequence)
  ir/types.ts         the canonical rule IR
  ir/builder.ts       fluent constructors
  ir/compile.ts       IR -> closures
  world.ts            both schedulers
  timetravel.ts       keyframes + deterministic replay
  analysis.ts         static analysis over the IR
packages/scenarios    14 scenarios, all pure IR
apps/web              Next.js UI; engine runs in a Web Worker
```

## Verification

117 tests. The ones that matter are the ones that could actually fail:

- **Reference cross-checks.** Engine Dijkstra vs a plain O(V²) Dijkstra on random graphs; BFS vs a
  textbook queue; Rule 30/90/110 vs an independent elementary-CA implementation; Life vs a
  nested-loop implementation over 25 generations. A* must find the *same optimal cost* as Dijkstra
  while settling strictly fewer nodes.
- **Golden masters.** A glider translates exactly (1,1) every 4 generations, and (5,5) after 20.
- **Hand-computed schedules.** RR/EDF/Priority finish times worked out by hand, plus the invariant
  that the CPU never idles (`max(finish) == sum(burst)`).
- **Topology conformance.** The spatial hash returns *exactly* the brute-force radius set, across
  four cell-size/radius combinations.
- **Determinism & time travel.** Same seed ⇒ same state hash. `seek(k)` lands on byte-identical
  state to tick `k` on the forward pass — through births, deaths, and keyframe eviction.
- **Protocol integration.** The worker's command protocol driven end-to-end without a browser.

## Performance

Measured on the interpreter backend (Node 25, ms/tick, median of 5):

| Workload | Entities | ms/tick | Throughput |
|---|---:|---:|---|
| Game of Life | 100k | ~18 | 5.4M entity-updates/s |
| Game of Life | 1M | ~200 | 5.0M entity-updates/s |
| Boids | 10k | ~21 | — |
| Dijkstra (90k nodes) | 86.7k events | — | ~400k events/s |

Two findings worth recording. Dijkstra was originally **40× slower** because a metrics field called
`liveCount()` scanned every entity on every step — an O(n) tax per *event*. And the spatial-hash
memo (flocking asks for the same neighbourhood ~7×/tick at 2 distinct radii) was A/B'd rather than
assumed: 32.8 → 21.3 ms/tick at 10k boids. It is only enabled when position components are
double-buffered, which is exactly when the read bank is frozen for the tick — detected, not assumed.

## Not built

Scoped out of this milestone, deliberately, in favour of depth:

- **`new Function` codegen backend.** The IR compiles to closures. Generating JS source per rule
  (hoisting the entity loop *inside* the generated function) is the identified next step, worth an
  estimated 5–20× on CA. The interpreter would stay as the reference implementation for
  differential testing.
- **SharedArrayBuffer transport.** Frames are structured-cloned with transferable buffers. SAB needs
  COOP/COEP headers and a seqlock over triple buffers to avoid tearing; the current copy costs
  ~100KB/frame for a 100k grid, which is not the bottleneck yet.
- **PixiJS / WebGPU, 3D, visual node editor, Monaco, backend, auth, collaboration.** Grids render via
  a single `putImageData` blit, which beats 100k sprite draws; agents and graphs use batched Canvas2D
  paths. The IR is designed so a React Flow builder edits the same artifact the code editor does.
