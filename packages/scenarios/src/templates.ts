/**
 * Starting points for the in-app editor.
 *
 * The first six mirror a built-in scenario exactly. `templates.test.ts` proves
 * it by running both and comparing state hashes, so a template can never
 * silently drift from the TypeScript scenario it claims to reproduce.
 *
 * The last two exist only as templates: they are systems the engine was never
 * told about, which is the point of the whole exercise.
 */

export interface Template {
  id: string;
  name: string;
  /** The built-in this reproduces, if any, plus the params it was built with. */
  mirrors?: { scenarioId: string; params: Record<string, number> };
  blurb: string;
  source: string;
}

const GAME_OF_LIFE = `describe('Game of Life', 'B3/S23 — the canonical automaton.')

schema({ alive: u8({ doubleBuffered: true }) })
grid(64, 64, { wrap: true })
seed(1)

// Neighbours that are alive. Bound once per cell, then reused.
const n = local('n')

rule('step', [
  let_('n', count(neighbors(moore(1, true)), eq(other('alive'), lit(1)))),
  setSelf('alive', iff(
    or(
      and(eq(self('alive'), lit(1)), or(eq(n, lit(2)), eq(n, lit(3)))),
      and(eq(self('alive'), lit(0)), eq(n, lit(3))),
    ),
    lit(1),
    lit(0),
  )),
])

seedRandom('alive', 0.3)
renderGrid('alive', ['#0b0f19', '#7dd3fc'])
`;

const HIGHLIFE = `describe('HighLife', 'B36/S23 — one extra birth rule, and replicators appear.')

schema({ alive: u8({ doubleBuffered: true }) })
grid(64, 64, { wrap: true })
seed(1)

const n = local('n')

rule('step', [
  let_('n', count(neighbors(moore(1, true)), eq(other('alive'), lit(1)))),
  setSelf('alive', iff(
    or(
      and(eq(self('alive'), lit(1)), or(eq(n, lit(2)), eq(n, lit(3)))),
      // The only difference from Life: birth on 3 OR 6.
      and(eq(self('alive'), lit(0)), or(eq(n, lit(3)), eq(n, lit(6)))),
    ),
    lit(1),
    lit(0),
  )),
])

seedRandom('alive', 0.3)
renderGrid('alive', ['#0b0f19', '#c4b5fd'])
`;

const BRIANS_BRAIN = `describe("Brian's Brain", 'Off, firing, refractory. Waves that cannot back-propagate.')

schema({ state: u8({ doubleBuffered: true }) })
grid(64, 64, { wrap: true })
seed(1)

// 0 = off, 1 = firing, 2 = dying. Firing always decays; only an off cell
// with exactly two firing neighbours ignites.
rule('step', [
  setSelf('state', iff(
    eq(self('state'), lit(1)),
    lit(2),
    iff(
      eq(self('state'), lit(2)),
      lit(0),
      iff(eq(count(neighbors(moore(1, true)), eq(other('state'), lit(1))), lit(2)), lit(1), lit(0)),
    ),
  )),
])

seedRandom('state', 0.08)
renderGrid('state', ['#0b0f19', '#f8fafc', '#3b82f6'])
`;

const FOREST_FIRE = `describe('Forest Fire', 'Trees grow, burn, and the forest self-organises toward criticality.')

schema({ state: u8({ doubleBuffered: true }) })
grid(64, 64, { wrap: true })
globals({ p: 0.02, f: 0.0002 })
seed(1)

// 0 = empty, 1 = tree, 2 = burning.
rule('burn-out', [setSelf('state', lit(0))], {
  when: eq(self('state'), lit(2)),
  priority: 0,
})

rule('ignite', [setSelf('state', lit(2))], {
  // \`or\` short-circuits, so lightning is only rolled when no neighbour burns.
  when: and(
    eq(self('state'), lit(1)),
    or(
      gt(count(neighbors(vonNeumann(1, true)), eq(other('state'), lit(2))), lit(0)),
      lt(random(), glob('f')),
    ),
  ),
  priority: 1,
})

rule('grow', [setSelf('state', lit(1))], {
  when: and(eq(self('state'), lit(0)), lt(random(), glob('p'))),
  priority: 2,
})

seedRandom('state', 0.5)
renderGrid('state', ['#1c1917', '#22c55e', '#ef4444'])
`;

const SIR = `describe('Disease Spread (SIR)', 'Susceptible, infected, recovered — on a lattice.')

schema({ state: u8({ doubleBuffered: true }) })
grid(64, 64, { wrap: true })
globals({ beta: 0.22, gamma: 0.08 })
seed(1)

rule('recover', [setSelf('state', lit(2))], {
  when: and(eq(self('state'), lit(1)), lt(random(), glob('gamma'))),
  priority: 0,
})

// The guard runs before the body, so the neighbour count is bound in the body.
rule('infect', [
  let_('k', count(neighbors(moore(1, true)), eq(other('state'), lit(1)))),
  when_(
    and(
      gt(local('k'), lit(0)),
      // 1 - (1-beta)^k : at least one of k independent exposures lands.
      lt(random(), sub(lit(1), pow(sub(lit(1), glob('beta')), local('k')))),
    ),
    [setSelf('state', lit(1))],
  ),
], { when: eq(self('state'), lit(0)), priority: 1 })

seedCells('state', [[32, 32]], 1)
renderGrid('state', ['#334155', '#ef4444', '#22c55e'])
`;

const RULE_110 = `describe('Rule 110', 'A Turing-complete elementary automaton, drawn as a space-time diagram.')

schema({ alive: u8({ doubleBuffered: true }) })
grid(64, 64, { wrap: true })
seed(1)

const W = 64
const x = self('@x')
const y = self('@y')

// Read the cell (dx, -1) relative to this one, wrapping horizontally.
const above = (dx) => at(add(mod(add(x, lit(dx + W)), lit(W)), mul(sub(y, lit(1)), lit(W))), 'alive')

// pattern = 4*left + 2*centre + right, indexing the rule's bit table.
const pattern = add(add(mul(above(-1), lit(4)), mul(above(0), lit(2))), above(1))

const RULE = 110
let output = lit((RULE >> 0) & 1)
for (let p = 1; p < 8; p++) {
  output = iff(eq(local('p'), lit(p)), lit((RULE >> p) & 1), output)
}

// On tick t, only the cells of row t+1 are computed.
rule('step', [let_('p', pattern), setSelf('alive', output)], {
  when: eq(self('@y'), add(tickNow, lit(1))),
})

seedCells('alive', [[32, 0]], 1)
renderGrid('alive', ['#0b0f19', '#fbbf24'])
`;

/**
 * Not a built-in. Cyclic cellular automata: a cell advances to state (s+1)%N
 * whenever a neighbour already holds that next state. Noise organises itself
 * into rotating spirals within a couple of hundred ticks.
 */
const CYCLIC = `describe('Cyclic CA', 'Each cell advances when a neighbour already holds the next state. Spirals emerge from noise.')

schema({ state: u8({ doubleBuffered: true }) })
grid(96, 96, { wrap: true })
globals({ states: 12 })
seed(7)

// The next state in the cycle, wrapping at \`states\`.
const next = mod(add(self('state'), lit(1)), glob('states'))

rule('advance', [setSelf('state', next)], {
  // Advance iff some neighbour is already one step ahead of me.
  when: anyOf(neighbors(moore(1, true)), eq(other('state'), next)),
})

seedRandomInt('state', 0, 12)
renderGrid('state', [
  '#0b0f19', '#1e3a8a', '#1d4ed8', '#3b82f6', '#60a5fa', '#93c5fd',
  '#a78bfa', '#c084fc', '#e879f9', '#f472b6', '#fb7185', '#fda4af',
])
`;

/** Not a built-in either: a continuous-space random walk with clustering. */
const BLANK = `// A blank canvas. Everything below is editable.
//
// Available: schema/u8/i32/f32/f64, grid/space/graph/globalOnly, capacity,
// globals/arrays, seed/dt/scheduler, rule/onEvent/onInit/onTimer,
// seedRandom/seedCells/seedEntity/seedSpawn/seedEmit, uniform/randInt/choice,
// renderGrid/renderAgents/renderGraph/renderGantt,
// plus every IR helper: lit, self, other, glob, local, count, sum, avg, argmin,
// neighbors, moore, vonNeumann, within, adjacent, everyone, edges, iff, and, or,
// eq, lt, gt, add, sub, mul, div, mod, pow, hypot, sqrt, random, let_, when_,
// setSelf, setOther, setGlobal, addSelf, spawn, destroy, emit, forEach, halt.

describe('My Simulation', 'Describe what you are modelling.')

schema({ alive: u8({ doubleBuffered: true }) })
grid(64, 64, { wrap: true })
seed(1)

rule('step', [
  let_('n', count(neighbors(moore(1, true)), eq(other('alive'), lit(1)))),
  // Try changing these numbers and pressing Run.
  setSelf('alive', iff(
    or(
      and(eq(self('alive'), lit(1)), or(eq(local('n'), lit(2)), eq(local('n'), lit(3)))),
      and(eq(self('alive'), lit(0)), eq(local('n'), lit(3))),
    ),
    lit(1),
    lit(0),
  )),
])

seedRandom('alive', 0.3)
renderGrid('alive', ['#0b0f19', '#7dd3fc'])
`;

const gridParams = { width: 64, height: 64, seed: 1 };

export const templates: Template[] = [
  {
    id: 'blank',
    name: 'Blank canvas',
    blurb: 'A minimal Life, annotated with every function the DSL gives you.',
    source: BLANK,
  },
  {
    id: 'cyclic',
    name: 'Cyclic CA ★',
    blurb: 'Not a built-in. Noise self-organises into rotating spirals.',
    source: CYCLIC,
  },
  {
    id: 'game-of-life',
    name: "Conway's Game of Life",
    mirrors: { scenarioId: 'game-of-life', params: { ...gridParams, density: 0.3 } },
    blurb: 'The canonical automaton, as DSL source.',
    source: GAME_OF_LIFE,
  },
  {
    id: 'highlife',
    name: 'HighLife',
    mirrors: { scenarioId: 'highlife', params: { ...gridParams, density: 0.3 } },
    blurb: 'Change one birth condition and replicators appear.',
    source: HIGHLIFE,
  },
  {
    id: 'brians-brain',
    name: "Brian's Brain",
    mirrors: { scenarioId: 'brians-brain', params: { ...gridParams, density: 0.08 } },
    blurb: 'Three states, travelling waves.',
    source: BRIANS_BRAIN,
  },
  {
    id: 'forest-fire',
    name: 'Forest Fire',
    mirrors: { scenarioId: 'forest-fire', params: { ...gridParams, p: 0.02, f: 0.0002, density: 0.5 } },
    blurb: 'Stochastic rules, still perfectly reproducible.',
    source: FOREST_FIRE,
  },
  {
    id: 'sir-grid',
    name: 'Disease Spread (SIR)',
    mirrors: { scenarioId: 'sir-grid', params: { ...gridParams, beta: 0.22, gamma: 0.08 } },
    blurb: 'Compounding infection risk per infected neighbour.',
    source: SIR,
  },
  {
    id: 'rule-110',
    name: 'Rule 110',
    mirrors: { scenarioId: 'rule-110', params: { ...gridParams, randomSeed: 0 } },
    blurb: 'Turing complete, built from a lookup table in a loop.',
    source: RULE_110,
  },
];

export const templateById = new Map(templates.map((t) => [t.id, t]));
