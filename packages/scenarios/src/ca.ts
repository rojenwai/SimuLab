/**
 * Cellular automata.
 *
 * Every rule here is pure IR: the engine has no idea what "Game of Life" is.
 * `alive` is double-buffered, so each cell reads the previous generation no
 * matter what order the entities are swept in.
 */

import { ir, type RuleProgram, type World } from '@simulab/engine';
import type { Scenario } from './types.js';

const {
  add, and, at, count, eq, glob, gt, iff, let_, lit, local, lt, mod, moore, mul,
  neighbors, onTick, or, other, pow, random, self, setSelf, sub, tickNow, vonNeumann, when_,
} = ir;

/** Live Moore-neighbours, computed once per cell per tick. */
const liveNeighbours = count(neighbors(moore(1, true)), eq(other('alive'), lit(1)));

/**
 * A Life-like automaton in birth/survival notation.
 * Life is B3/S23; HighLife is B36/S23.
 */
function lifeLike(birth: number[], survive: number[], width: number, height: number): RuleProgram {
  const n = local('n');
  const isBirth = birth.map((b) => eq(n, lit(b))).reduce((a, b) => or(a, b));
  const isSurvive = survive.map((s) => eq(n, lit(s))).reduce((a, b) => or(a, b));

  return {
    schema: { alive: { kind: 'u8', doubleBuffered: true } },
    capacity: width * height,
    topology: { kind: 'grid', width, height, wrap: true },
    meta: { seed: 1, scheduler: 'tick', dt: 1 },
    rules: [
      onTick('step', [
        let_('n', liveNeighbours),
        setSelf(
          'alive',
          iff(
            or(and(eq(self('alive'), lit(1)), isSurvive), and(eq(self('alive'), lit(0)), isBirth)),
            lit(1),
            lit(0),
          ),
        ),
      ]),
    ],
  };
}

/** Sprinkle live cells with the world's seeded RNG so setup stays reproducible. */
function randomFill(world: World, comp: string, density: number, values: number[] = [0, 1]): void {
  const c = world.store.comp(comp);
  for (let e = 0; e < world.store.count; e++) {
    const v = world.rng.nextFloat() < density ? values[1] : values[0];
    c.r[e] = v;
    if (c.doubleBuffered) c.w[e] = v;
  }
}

function setCells(world: World, comp: string, cells: [number, number][], value = 1): void {
  const c = world.store.comp(comp);
  const w = world.gridWidth;
  for (const [x, y] of cells) {
    c.r[y * w + x] = value;
    if (c.doubleBuffered) c.w[y * w + x] = value;
  }
}

export const gameOfLife: Scenario = {
  id: 'game-of-life',
  name: "Conway's Game of Life",
  family: 'ca',
  description:
    'B3/S23. The canonical automaton: a handful of local rules producing gliders, oscillators and universal computation.',
  params: [
    { key: 'width', label: 'Width', min: 16, max: 512, step: 1, default: 128 },
    { key: 'height', label: 'Height', min: 16, max: 512, step: 1, default: 128 },
    { key: 'density', label: 'Initial density', min: 0, max: 1, step: 0.01, default: 0.25 },
    { key: 'seed', label: 'Seed', min: 1, max: 1e6, step: 1, default: 1 },
  ],
  build: (p) => {
    const program = lifeLike([3], [2, 3], p.width, p.height);
    program.meta.seed = p.seed;
    return {
      program,
      setup: (w) => randomFill(w, 'alive', p.density),
      render: { kind: 'grid', width: p.width, height: p.height, colorBy: 'alive', palette: ['#0b0f19', '#7dd3fc'] },
    };
  },
};

export const highLife: Scenario = {
  id: 'highlife',
  name: 'HighLife',
  family: 'ca',
  description: 'B36/S23. One extra birth condition over Life, and self-replicating patterns appear.',
  params: gameOfLife.params,
  build: (p) => {
    const program = lifeLike([3, 6], [2, 3], p.width, p.height);
    program.meta.seed = p.seed;
    return {
      program,
      setup: (w) => randomFill(w, 'alive', p.density),
      render: { kind: 'grid', width: p.width, height: p.height, colorBy: 'alive', palette: ['#0b0f19', '#c4b5fd'] },
    };
  },
};

export const briansBrain: Scenario = {
  id: 'brians-brain',
  name: "Brian's Brain",
  family: 'ca',
  description: 'Three states: off, firing, refractory. Produces travelling waves that cannot back-propagate.',
  params: [
    { key: 'width', label: 'Width', min: 16, max: 512, step: 1, default: 128 },
    { key: 'height', label: 'Height', min: 16, max: 512, step: 1, default: 128 },
    { key: 'density', label: 'Initial density', min: 0, max: 1, step: 0.01, default: 0.08 },
    { key: 'seed', label: 'Seed', min: 1, max: 1e6, step: 1, default: 1 },
  ],
  build: (p) => ({
    program: {
      schema: { state: { kind: 'u8', doubleBuffered: true } },
      capacity: p.width * p.height,
      topology: { kind: 'grid', width: p.width, height: p.height, wrap: true },
      meta: { seed: p.seed, scheduler: 'tick', dt: 1 },
      rules: [
        // 0 = off, 1 = firing, 2 = dying. Firing always decays; only an off
        // cell with exactly two firing neighbours ignites.
        onTick('step', [
          setSelf(
            'state',
            iff(
              eq(self('state'), lit(1)),
              lit(2),
              iff(
                eq(self('state'), lit(2)),
                lit(0),
                iff(eq(count(neighbors(moore(1, true)), eq(other('state'), lit(1))), lit(2)), lit(1), lit(0)),
              ),
            ),
          ),
        ]),
      ],
    },
    setup: (w) => randomFill(w, 'state', p.density),
    render: {
      kind: 'grid',
      width: p.width,
      height: p.height,
      colorBy: 'state',
      palette: ['#0b0f19', '#f8fafc', '#3b82f6'],
    },
  }),
};

/**
 * Elementary (1D) automata rendered as a space-time diagram: row y holds
 * generation y, computed from row y-1 on tick y-1.
 */
function elementary(ruleNumber: number, width: number, height: number, seed: number): RuleProgram {
  const W = lit(width);
  const y = self('@y');
  const x = self('@x');

  const above = (dx: number) => {
    const col = mod(add(x, lit(dx + width)), W);
    return at(add(col, mul(sub(y, lit(1)), W)), 'alive');
  };

  // pattern = 4*left + 2*centre + 1*right, indexing the rule's bit table.
  const pattern = add(add(mul(above(-1), lit(4)), mul(above(0), lit(2))), above(1));

  let output = lit((ruleNumber >> 0) & 1);
  for (let pv = 1; pv < 8; pv++) {
    output = iff(eq(local('p'), lit(pv)), lit((ruleNumber >> pv) & 1), output);
  }

  return {
    schema: { alive: { kind: 'u8', doubleBuffered: true } },
    capacity: width * height,
    topology: { kind: 'grid', width, height, wrap: true },
    meta: { seed, scheduler: 'tick', dt: 1 },
    rules: [
      onTick('step', [let_('p', pattern), setSelf('alive', output)], {
        // On tick t, only the cells of row t+1 are computed.
        when: eq(self('@y'), add(tickNow, lit(1))),
      }),
    ],
  };
}

function elementaryScenario(rule: number, blurb: string): Scenario {
  return {
    id: `rule-${rule}`,
    name: `Rule ${rule}`,
    family: 'ca',
    description: blurb,
    params: [
      { key: 'width', label: 'Width', min: 16, max: 1024, step: 1, default: 256 },
      { key: 'height', label: 'Generations', min: 16, max: 1024, step: 1, default: 256 },
      { key: 'randomSeed', label: 'Random first row', min: 0, max: 1, step: 1, default: 0 },
      { key: 'seed', label: 'Seed', min: 1, max: 1e6, step: 1, default: 1 },
    ],
    build: (p) => ({
      program: elementary(rule, p.width, p.height, p.seed),
      setup: (w) => {
        if (p.randomSeed) {
          const c = w.store.comp('alive');
          for (let x = 0; x < p.width; x++) {
            const v = w.rng.nextFloat() < 0.5 ? 1 : 0;
            c.r[x] = v;
            c.w[x] = v;
          }
        } else {
          // A single live cell: enough for Rule 110 to be Turing complete.
          setCells(w, 'alive', [[Math.floor(p.width / 2), 0]]);
        }
      },
      render: { kind: 'grid', width: p.width, height: p.height, colorBy: 'alive', palette: ['#0b0f19', '#fbbf24'] },
    }),
  };
}

export const rule30 = elementaryScenario(30, 'Chaotic. Used as a randomness source; the centre column passes most statistical tests.');
export const rule90 = elementaryScenario(90, 'XOR of the two neighbours. Draws the Sierpinski triangle from a single cell.');
export const rule110 = elementaryScenario(110, 'Proven Turing complete. Gliders on a periodic background collide to compute.');

export const forestFire: Scenario = {
  id: 'forest-fire',
  name: 'Forest Fire',
  family: 'ca',
  description:
    'Trees grow with probability p, ignite from burning neighbours or lightning f. Self-organises toward criticality.',
  params: [
    { key: 'width', label: 'Width', min: 16, max: 512, step: 1, default: 160 },
    { key: 'height', label: 'Height', min: 16, max: 512, step: 1, default: 160 },
    { key: 'p', label: 'Growth probability', min: 0, max: 0.2, step: 0.001, default: 0.02 },
    { key: 'f', label: 'Lightning probability', min: 0, max: 0.01, step: 0.0001, default: 0.0002 },
    { key: 'density', label: 'Initial tree density', min: 0, max: 1, step: 0.01, default: 0.5 },
    { key: 'seed', label: 'Seed', min: 1, max: 1e6, step: 1, default: 1 },
  ],
  build: (p) => ({
    program: {
      schema: { state: { kind: 'u8', doubleBuffered: true } },
      capacity: p.width * p.height,
      topology: { kind: 'grid', width: p.width, height: p.height, wrap: true },
      globals: { p: p.p, f: p.f },
      meta: { seed: p.seed, scheduler: 'tick', dt: 1 },
      rules: [
        // 0 = empty, 1 = tree, 2 = burning.
        onTick('burn-out', [setSelf('state', lit(0))], { when: eq(self('state'), lit(2)), priority: 0 }),
        onTick(
          'ignite',
          [setSelf('state', lit(2))],
          {
            // `or` short-circuits, so lightning is only rolled when no
            // neighbour is already burning. Draw count stays deterministic.
            when: and(
              eq(self('state'), lit(1)),
              or(gt(count(neighbors(vonNeumann(1, true)), eq(other('state'), lit(2))), lit(0)), lt(random(), glob('f'))),
            ),
            priority: 1,
          },
        ),
        onTick('grow', [setSelf('state', lit(1))], {
          when: and(eq(self('state'), lit(0)), lt(random(), glob('p'))),
          priority: 2,
        }),
      ],
    },
    setup: (w) => randomFill(w, 'state', p.density),
    render: {
      kind: 'grid',
      width: p.width,
      height: p.height,
      colorBy: 'state',
      palette: ['#1c1917', '#22c55e', '#ef4444'],
    },
  }),
};

export const sirGrid: Scenario = {
  id: 'sir-grid',
  name: 'Disease Spread (SIR)',
  family: 'ca',
  description:
    'Susceptible / Infected / Recovered on a lattice. Infection risk compounds per infected neighbour; recovery is memoryless.',
  params: [
    { key: 'width', label: 'Width', min: 16, max: 512, step: 1, default: 160 },
    { key: 'height', label: 'Height', min: 16, max: 512, step: 1, default: 160 },
    { key: 'beta', label: 'Transmission (beta)', min: 0, max: 1, step: 0.01, default: 0.22 },
    { key: 'gamma', label: 'Recovery (gamma)', min: 0, max: 1, step: 0.01, default: 0.08 },
    { key: 'seed', label: 'Seed', min: 1, max: 1e6, step: 1, default: 1 },
  ],
  build: (p) => ({
    program: {
      schema: { state: { kind: 'u8', doubleBuffered: true } },
      capacity: p.width * p.height,
      topology: { kind: 'grid', width: p.width, height: p.height, wrap: true },
      globals: { beta: p.beta, gamma: p.gamma },
      meta: { seed: p.seed, scheduler: 'tick', dt: 1 },
      rules: [
        // 0 = susceptible, 1 = infected, 2 = recovered.
        onTick('recover', [setSelf('state', lit(2))], {
          when: and(eq(self('state'), lit(1)), lt(random(), glob('gamma'))),
          priority: 0,
        }),
        // The guard runs before the body, so the neighbour count is bound
        // inside the body rather than in `when`.
        onTick(
          'infect',
          [
            let_('k', count(neighbors(moore(1, true)), eq(other('state'), lit(1)))),
            when_(
              and(
                gt(local('k'), lit(0)),
                // 1 - (1-beta)^k : at least one of k independent exposures lands.
                lt(random(), sub(lit(1), pow(sub(lit(1), glob('beta')), local('k')))),
              ),
              [setSelf('state', lit(1))],
            ),
          ],
          { when: eq(self('state'), lit(0)), priority: 1 },
        ),
      ],
    },
    setup: (w) => {
      const cx = Math.floor(p.width / 2);
      const cy = Math.floor(p.height / 2);
      setCells(w, 'state', [[cx, cy]], 1);
    },
    render: {
      kind: 'grid',
      width: p.width,
      height: p.height,
      colorBy: 'state',
      palette: ['#334155', '#ef4444', '#22c55e'],
    },
  }),
};

export const caScenarios = [gameOfLife, highLife, briansBrain, rule30, rule90, rule110, forestFire, sirGrid];
