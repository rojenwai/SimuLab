/**
 * Particle physics.
 *
 * Built entirely from the movement primitives: `clearForces`, `gravity`,
 * `drag`, `springTo`, `applyForce`, `integrate`, `bounceBounds`. The engine
 * gained nothing to make this work.
 *
 * Pairwise repulsion is a `sum` reduce over a radius query, so the spatial hash
 * does the culling. Distances are squared or taken with `hypot`; no trig, so
 * the whole thing replays bit-exactly.
 */

import { ir, physics, type World } from '@simulab/engine';
import type { Scenario } from './types';

const { add, addSelf, div, distToOther, glob, hypot, lit, mul, neighbors, onTick, other, self, setSelf, sub, sum, within } = ir;

const BODY = { x: 'x', y: 'y', vx: 'vx', vy: 'vy', ax: 'ax', ay: 'ay' };

/** Inverse-square-ish repulsion, softened so a coincident pair does not explode. */
function repulsion(radius: number): ir.Action[] {
  const dx = sub(self('x'), other('x'));
  const dy = sub(self('y'), other('y'));
  // 1 / (d^2 + eps), times the unit vector away from the neighbour.
  const soft = add(mul(distToOther(), distToOther()), lit(1));
  return [
    addSelf('ax', mul(glob('repel'), sum(neighbors(within(radius)), div(dx, soft)))),
    addSelf('ay', mul(glob('repel'), sum(neighbors(within(radius)), div(dy, soft)))),
  ];
}

export const particleGravity: Scenario = {
  id: 'particles-gravity',
  name: 'Particles: Gravity & Bounce',
  family: 'particles',
  description:
    'Gravity, drag and inelastic walls. Energy drains until the pile settles — every force is a movement primitive.',
  params: [
    { key: 'count', label: 'Particles', min: 10, max: 8000, step: 10, default: 900 },
    { key: 'width', label: 'Width', min: 100, max: 2000, step: 10, default: 800 },
    { key: 'height', label: 'Height', min: 100, max: 2000, step: 10, default: 600 },
    { key: 'g', label: 'Gravity', min: 0, max: 2, step: 0.01, default: 0.25 },
    { key: 'drag', label: 'Drag', min: 0, max: 0.2, step: 0.001, default: 0.004 },
    { key: 'restitution', label: 'Restitution', min: 0, max: 1, step: 0.01, default: 0.55 },
    { key: 'repel', label: 'Repulsion', min: 0, max: 400, step: 1, default: 90 },
    { key: 'radius', label: 'Interaction radius', min: 2, max: 60, step: 1, default: 16 },
    { key: 'seed', label: 'Seed', min: 1, max: 1e6, step: 1, default: 1 },
  ],
  build: (p) => ({
    program: {
      schema: {
        // In-place: the physics primitives read position back after writing it.
        x: { kind: 'f64' },
        y: { kind: 'f64' },
        vx: { kind: 'f64' },
        vy: { kind: 'f64' },
        ax: { kind: 'f64' },
        ay: { kind: 'f64' },
        speed: { kind: 'f64' },
      },
      capacity: p.count,
      topology: { kind: 'space', width: p.width, height: p.height, cellSize: p.radius, posX: 'x', posY: 'y' },
      globals: { repel: p.repel },
      meta: { seed: p.seed, scheduler: 'tick', dt: 1 },
      rules: [
        onTick('clear', physics.clearForces(BODY), { priority: 0 }),
        onTick('gravity', [...physics.gravity(p.g, BODY), ...physics.drag(p.drag, BODY)], { priority: 1 }),
        onTick('repel', repulsion(p.radius), { priority: 2 }),
        onTick('integrate', physics.integrate(1, BODY), { priority: 3 }),
        onTick('walls', physics.bounceBounds(p.width, p.height, p.restitution, BODY), { priority: 4 }),
        // Exposed purely so the renderer can colour by speed.
        onTick('speed', [setSelf('speed', hypot(self('vx'), self('vy')))], { priority: 5 }),
      ],
    },
    setup: (w: World) => {
      for (let i = 0; i < p.count; i++) {
        w.store.spawn(
          {
            x: w.rng.nextRange(p.width * 0.15, p.width * 0.85),
            y: w.rng.nextRange(0, p.height * 0.5),
            vx: w.rng.nextRange(-1, 1),
            vy: 0,
          },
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
      velX: 'vx',
      velY: 'vy',
      radius: 2,
    },
  }),
};

export const particleOrbit: Scenario = {
  id: 'particles-orbit',
  name: 'Particles: Central Spring',
  family: 'particles',
  description:
    'A Hooke spring toward the centre with almost no drag. Semi-implicit Euler keeps the orbits stable where explicit Euler would spiral out.',
  params: [
    { key: 'count', label: 'Particles', min: 10, max: 5000, step: 10, default: 700 },
    { key: 'width', label: 'Width', min: 200, max: 2000, step: 10, default: 800 },
    { key: 'height', label: 'Height', min: 200, max: 2000, step: 10, default: 800 },
    { key: 'stiffness', label: 'Stiffness', min: 0.0001, max: 0.02, step: 0.0001, default: 0.004 },
    { key: 'drag', label: 'Drag', min: 0, max: 0.02, step: 0.0005, default: 0.0005 },
    { key: 'seed', label: 'Seed', min: 1, max: 1e6, step: 1, default: 4 },
  ],
  build: (p) => {
    const cx = p.width / 2;
    const cy = p.height / 2;
    return {
      program: {
        schema: {
          // In-place: the physics primitives read position back after writing it.
          x: { kind: 'f64' },
          y: { kind: 'f64' },
          vx: { kind: 'f64' },
          vy: { kind: 'f64' },
          ax: { kind: 'f64' },
          ay: { kind: 'f64' },
        },
        capacity: p.count,
        topology: { kind: 'space', width: p.width, height: p.height, cellSize: 64, posX: 'x', posY: 'y' },
        meta: { seed: p.seed, scheduler: 'tick', dt: 1 },
        rules: [
          onTick('clear', physics.clearForces(BODY), { priority: 0 }),
          onTick(
            'spring',
            [...physics.springTo(lit(cx), lit(cy), p.stiffness, BODY), ...physics.drag(p.drag, BODY)],
            { priority: 1 },
          ),
          onTick('integrate', physics.integrate(1, BODY), { priority: 2 }),
        ],
      },
      setup: (w: World) => {
        for (let i = 0; i < p.count; i++) {
          // Rejection-sample a disc, then give a tangential kick. Trig here is
          // fine: setup runs once and never during replay.
          let dx = 0;
          let dy = 0;
          do {
            dx = w.rng.nextRange(-1, 1);
            dy = w.rng.nextRange(-1, 1);
          } while (dx * dx + dy * dy > 1 || dx * dx + dy * dy < 0.04);

          const r = Math.min(p.width, p.height) * 0.42;
          const speed = Math.sqrt(p.stiffness) * r * Math.hypot(dx, dy);
          w.store.spawn(
            { x: cx + dx * r, y: cy + dy * r, vx: -dy * speed, vy: dx * speed },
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
        velX: 'vx',
        velY: 'vy',
        radius: 1.6,
      },
    };
  },
};

export const particleScenarios = [particleGravity, particleOrbit];
