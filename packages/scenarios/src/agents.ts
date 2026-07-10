/**
 * Agent-based models in continuous 2D space.
 *
 * Same IR, same rule executor as the cellular automata: only the topology
 * changes, from a lattice to a spatial hash answering radius queries.
 *
 * Everything is authored with squared distances and vector normalisation --
 * no sin/cos/atan2. Those transcendentals are not guaranteed bit-identical
 * across JS engines, and determinism underpins time travel.
 */

import { ir, type Action, type Expr, type World } from '@simulab/engine';
import type { Scenario } from './types.js';

const {
  add, addSelf, and, argmin, at, avg, count, destroy, div, eq, glob, gt, gte, hypot, iff,
  let_, lit, local, lte, mod, mul, neighbors, neg, onTick, other, otherAlive, otherId, random,
  self, selfId, setSelf, sub, when_, within,
} = ir;

/** Distance from `self` to the currently-bound `other`. */
const distToOther = hypot(sub(other('x'), self('x')), sub(other('y'), self('y')));

/**
 * Move one step along (dx, dy), normalised, wrapping at the world edges.
 * dx/dy are bound to locals first: they may contain `random()`, and re-walking
 * the expression tree would draw fresh numbers each time it appears.
 */
function stepAlong(dx: Expr, dy: Expr, speed: Expr, width: number, height: number): Action[] {
  return [
    let_('dx', dx),
    let_('dy', dy),
    let_('d', hypot(local('dx'), local('dy'))),
    let_('ux', iff(gt(local('d'), lit(0)), div(local('dx'), local('d')), lit(0))),
    let_('uy', iff(gt(local('d'), lit(0)), div(local('dy'), local('d')), lit(0))),
    setSelf('x', mod(add(self('x'), mul(local('ux'), speed)), lit(width))),
    setSelf('y', mod(add(self('y'), mul(local('uy'), speed)), lit(height))),
  ];
}

const jitterX = sub(random(), lit(0.5));
const jitterY = sub(random(), lit(0.5));

export const boids: Scenario = {
  id: 'boids',
  name: 'Boids (Flocking)',
  family: 'agents',
  description:
    'Reynolds’ three rules -- separation, alignment, cohesion -- and flocking emerges. No boid knows what a flock is.',
  params: [
    { key: 'count', label: 'Boids', min: 10, max: 20000, step: 10, default: 800 },
    { key: 'width', label: 'Width', min: 100, max: 4000, step: 10, default: 1000 },
    { key: 'height', label: 'Height', min: 100, max: 4000, step: 10, default: 1000 },
    { key: 'perception', label: 'Perception radius', min: 5, max: 200, step: 1, default: 40 },
    { key: 'separationR', label: 'Separation radius', min: 2, max: 100, step: 1, default: 14 },
    { key: 'sep', label: 'Separation weight', min: 0, max: 2, step: 0.01, default: 0.35 },
    { key: 'ali', label: 'Alignment weight', min: 0, max: 2, step: 0.01, default: 0.10 },
    { key: 'coh', label: 'Cohesion weight', min: 0, max: 0.2, step: 0.001, default: 0.008 },
    { key: 'maxSpeed', label: 'Max speed', min: 0.5, max: 20, step: 0.1, default: 3.5 },
    { key: 'minSpeed', label: 'Min speed', min: 0, max: 10, step: 0.1, default: 1.5 },
    { key: 'seed', label: 'Seed', min: 1, max: 1e6, step: 1, default: 1 },
  ],
  build: (p) => ({
    program: {
      schema: {
        // Positions and velocities are double-buffered so every boid steers
        // from the same snapshot of the flock.
        x: { kind: 'f64', doubleBuffered: true },
        y: { kind: 'f64', doubleBuffered: true },
        vx: { kind: 'f64', doubleBuffered: true },
        vy: { kind: 'f64', doubleBuffered: true },
        // Per-tick steering accumulator; in-place scratch, reset each tick.
        ax: { kind: 'f64' },
        ay: { kind: 'f64' },
      },
      capacity: p.count,
      topology: { kind: 'spatialhash', width: p.width, height: p.height, cellSize: p.perception, posX: 'x', posY: 'y' },
      globals: {
        sep: p.sep, ali: p.ali, coh: p.coh,
        maxSpeed: p.maxSpeed, minSpeed: p.minSpeed,
      },
      meta: { seed: p.seed, scheduler: 'tick', dt: 1 },
      rules: [
        onTick('reset-acc', [setSelf('ax', lit(0)), setSelf('ay', lit(0))], { priority: 0 }),

        onTick(
          'flock',
          [
            let_('n', count(neighbors(within(p.perception)))),
            when_(gt(local('n'), lit(0)), [
              // Separation: push away from close neighbours.
              addSelf('ax', mul(glob('sep'), ir.sum(neighbors(within(p.separationR)), sub(self('x'), other('x'))))),
              addSelf('ay', mul(glob('sep'), ir.sum(neighbors(within(p.separationR)), sub(self('y'), other('y'))))),
              // Alignment: steer toward the average heading.
              addSelf('ax', mul(glob('ali'), sub(avg(neighbors(within(p.perception)), other('vx')), self('vx')))),
              addSelf('ay', mul(glob('ali'), sub(avg(neighbors(within(p.perception)), other('vy')), self('vy')))),
              // Cohesion: steer toward the centre of mass.
              addSelf('ax', mul(glob('coh'), sub(avg(neighbors(within(p.perception)), other('x')), self('x')))),
              addSelf('ay', mul(glob('coh'), sub(avg(neighbors(within(p.perception)), other('y')), self('y')))),
            ]),
          ],
          { priority: 1 },
        ),

        onTick(
          'integrate',
          [
            let_('nvx', add(self('vx'), self('ax'))),
            let_('nvy', add(self('vy'), self('ay'))),
            let_('sp', hypot(local('nvx'), local('nvy'))),
            // Clamp into [minSpeed, maxSpeed] so the flock neither freezes nor
            // runs away. Guard sp > 0 to avoid dividing by zero.
            let_(
              'f',
              iff(
                gt(local('sp'), glob('maxSpeed')),
                div(glob('maxSpeed'), local('sp')),
                iff(
                  and(gt(local('sp'), lit(0)), ir.lt(local('sp'), glob('minSpeed'))),
                  div(glob('minSpeed'), local('sp')),
                  lit(1),
                ),
              ),
            ),
            setSelf('vx', mul(local('nvx'), local('f'))),
            setSelf('vy', mul(local('nvy'), local('f'))),
            setSelf('x', mod(add(self('x'), mul(local('nvx'), local('f'))), lit(p.width))),
            setSelf('y', mod(add(self('y'), mul(local('nvy'), local('f'))), lit(p.height))),
          ],
          { priority: 2 },
        ),
      ],
    },
    setup: (w: World) => {
      for (let i = 0; i < p.count; i++) {
        const a = w.rng.nextFloat() * Math.PI * 2;
        w.store.spawn(
          {
            x: w.rng.nextFloat() * p.width,
            y: w.rng.nextFloat() * p.height,
            // Trig is fine here: setup runs once and never during replay.
            vx: Math.cos(a) * p.maxSpeed,
            vy: Math.sin(a) * p.maxSpeed,
          },
          -1,
        );
      }
    },
    render: { kind: 'agents', width: p.width, height: p.height, posX: 'x', posY: 'y', radius: 2 },
  }),
};

export const predatorPrey: Scenario = {
  id: 'predator-prey',
  name: 'Predator and Prey',
  family: 'agents',
  description:
    'Prey graze and flee; predators hunt, eat and starve. Populations oscillate out of phase, Lotka–Volterra style.',
  params: [
    { key: 'prey', label: 'Initial prey', min: 10, max: 5000, step: 10, default: 400 },
    { key: 'predators', label: 'Initial predators', min: 1, max: 1000, step: 1, default: 60 },
    { key: 'capacity', label: 'Max agents', min: 100, max: 20000, step: 100, default: 4000 },
    { key: 'width', label: 'Width', min: 100, max: 2000, step: 10, default: 600 },
    { key: 'height', label: 'Height', min: 100, max: 2000, step: 10, default: 600 },
    { key: 'senseR', label: 'Sense radius', min: 5, max: 200, step: 1, default: 40 },
    { key: 'eatR', label: 'Eat radius', min: 1, max: 30, step: 0.5, default: 6 },
    { key: 'preySpeed', label: 'Prey speed', min: 0.1, max: 10, step: 0.1, default: 2.0 },
    { key: 'predSpeed', label: 'Predator speed', min: 0.1, max: 10, step: 0.1, default: 2.6 },
    { key: 'graze', label: 'Prey energy gain', min: 0, max: 5, step: 0.05, default: 0.9 },
    { key: 'metabolism', label: 'Metabolic cost', min: 0, max: 5, step: 0.05, default: 0.6 },
    { key: 'eatGain', label: 'Energy per kill', min: 1, max: 100, step: 1, default: 22 },
    { key: 'reproThresh', label: 'Reproduction threshold', min: 5, max: 200, step: 1, default: 42 },
    { key: 'seed', label: 'Seed', min: 1, max: 1e6, step: 1, default: 1 },
  ],
  build: (p) => {
    const isPrey = eq(self('kind'), lit(0));
    const isPred = eq(self('kind'), lit(1));

    /** Nearest live entity of `kind` within `senseR`, or -1. */
    const nearest = (kind: number, radius: number) =>
      argmin(
        neighbors(within(radius)),
        distToOther,
        and(eq(other('kind'), lit(kind)), eq(otherAlive, lit(1))),
      );

    const towardTarget = (sign: 1 | -1) => {
      const dx = sub(at(local('t'), 'x'), self('x'));
      const dy = sub(at(local('t'), 'y'), self('y'));
      return sign === 1 ? ([dx, dy] as const) : ([neg(dx), neg(dy)] as const);
    };

    return {
      program: {
        schema: {
          x: { kind: 'f64', doubleBuffered: true },
          y: { kind: 'f64', doubleBuffered: true },
          kind: { kind: 'u8' },
          energy: { kind: 'f64' },
        },
        capacity: p.capacity,
        topology: { kind: 'spatialhash', width: p.width, height: p.height, cellSize: p.senseR, posX: 'x', posY: 'y' },
        globals: {
          graze: p.graze, metabolism: p.metabolism,
          eatGain: p.eatGain, reproThresh: p.reproThresh,
        },
        meta: { seed: p.seed, scheduler: 'tick', dt: 1, fillEntities: false },
        rules: [
          // Prey run from the nearest predator, otherwise wander.
          onTick(
            'prey-move',
            [
              let_('t', nearest(1, p.senseR)),
              when_(
                gte(local('t'), lit(0)),
                stepAlong(towardTarget(-1)[0], towardTarget(-1)[1], lit(p.preySpeed), p.width, p.height),
                stepAlong(jitterX, jitterY, lit(p.preySpeed), p.width, p.height),
              ),
            ],
            { when: isPrey, priority: 0 },
          ),

          // Predators chase the nearest prey, otherwise wander.
          onTick(
            'pred-move',
            [
              let_('t', nearest(0, p.senseR)),
              when_(
                gte(local('t'), lit(0)),
                stepAlong(towardTarget(1)[0], towardTarget(1)[1], lit(p.predSpeed), p.width, p.height),
                stepAlong(jitterX, jitterY, lit(p.predSpeed), p.width, p.height),
              ),
            ],
            { when: isPred, priority: 1 },
          ),

          // `otherAlive` in `nearest` stops two predators eating the same prey.
          onTick(
            'eat',
            [
              let_('t', nearest(0, p.eatR)),
              when_(gte(local('t'), lit(0)), [destroy(local('t')), addSelf('energy', glob('eatGain'))]),
            ],
            { when: isPred, priority: 2 },
          ),

          onTick('graze', [addSelf('energy', glob('graze'))], { when: isPrey, priority: 3 }),
          onTick('metabolism', [addSelf('energy', neg(glob('metabolism')))], { priority: 4 }),
          onTick('starve', [destroy(selfId)], { when: lte(self('energy'), lit(0)), priority: 5 }),

          onTick(
            'reproduce',
            [
              // Halve first: `setSelf` would otherwise change what the child reads.
              let_('half', div(self('energy'), lit(2))),
              ir.spawn({
                x: mod(add(self('x'), sub(random(), lit(0.5))), lit(p.width)),
                y: mod(add(self('y'), sub(random(), lit(0.5))), lit(p.height)),
                kind: self('kind'),
                energy: local('half'),
              }),
              // Spawn returns -1 at capacity; only pay the cost if a child exists.
              when_(gte(local('@spawned'), lit(0)), [setSelf('energy', local('half'))]),
            ],
            { when: gte(self('energy'), glob('reproThresh')), priority: 6 },
          ),
        ],
      },
      setup: (w: World) => {
        for (let i = 0; i < p.prey; i++) {
          w.store.spawn(
            { x: w.rng.nextFloat() * p.width, y: w.rng.nextFloat() * p.height, kind: 0, energy: 10 + w.rng.nextFloat() * 10 },
            -1,
          );
        }
        for (let i = 0; i < p.predators; i++) {
          w.store.spawn(
            { x: w.rng.nextFloat() * p.width, y: w.rng.nextFloat() * p.height, kind: 1, energy: 20 + w.rng.nextFloat() * 10 },
            -1,
          );
        }
      },
      render: {
        kind: 'agents',
        width: p.width,
        height: p.height,
        posX: 'x',
        posY: 'y',
        colorBy: 'kind',
        palette: ['#4ade80', '#f43f5e'],
        radius: 3,
      },
    };
  },
};

export const agentScenarios = [boids, predatorPrey];
