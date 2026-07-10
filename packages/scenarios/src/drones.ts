/**
 * Drone swarm.
 *
 * The family that motivated the spatial query API:
 *
 *   raycast()  a forward-looking obstacle sensor, along the drone's heading
 *   nearest()  the closest peer, for collision avoidance
 *   seek/flee  steering, from the movement primitives
 *
 * Obstacles are ordinary entities with `obstacle = 1`. The ray's `blocked`
 * predicate sees each candidate as `other`, so "what can I see?" is a rule, not
 * an engine feature.
 */

import { ir, physics, type World } from '@simulab/engine';
import type { Scenario } from './types';

const {
  addGlobal, at, eq, glob, gt, gte, let_, lit, local, lt, nearest, neg, onTick,
  or, other, raycast, self, setGlobal, when_,
} = ir;

const BODY = { x: 'x', y: 'y', vx: 'vx', vy: 'vy', ax: 'ax', ay: 'ay' };

const isDrone = eq(self('obstacle'), lit(0));

export const droneSwarm: Scenario = {
  id: 'drone-swarm',
  name: 'Drone Swarm',
  family: 'drones',
  description:
    'Drones chase a roaming target, sense obstacles with a forward raycast, and keep apart using nearest-neighbour avoidance. Nothing coordinates them.',
  params: [
    { key: 'drones', label: 'Drones', min: 5, max: 2000, step: 5, default: 220 },
    { key: 'obstacles', label: 'Obstacles', min: 0, max: 200, step: 1, default: 26 },
    { key: 'width', label: 'Width', min: 200, max: 2000, step: 10, default: 900 },
    { key: 'height', label: 'Height', min: 200, max: 2000, step: 10, default: 700 },
    { key: 'lookahead', label: 'Sensor range', min: 5, max: 200, step: 1, default: 55 },
    { key: 'sepR', label: 'Separation radius', min: 2, max: 80, step: 1, default: 18 },
    { key: 'seekW', label: 'Seek strength', min: 0, max: 2, step: 0.01, default: 0.12 },
    { key: 'avoidW', label: 'Avoidance strength', min: 0, max: 8, step: 0.05, default: 2.2 },
    { key: 'sepW', label: 'Separation strength', min: 0, max: 8, step: 0.05, default: 1.1 },
    { key: 'maxSpeed', label: 'Max speed', min: 0.5, max: 12, step: 0.1, default: 3.2 },
    { key: 'seed', label: 'Seed', min: 1, max: 1e6, step: 1, default: 11 },
  ],
  build: (p) => {
    const capacity = p.drones + p.obstacles;

    /** The nearest thing the sensor can see straight ahead, or -1. */
    const sensorHit = raycast(self('vx'), self('vy'), p.lookahead, eq(other('obstacle'), lit(1)));
    /** The closest other drone, ignoring obstacles. */
    const closestPeer = nearest(p.sepR, eq(other('obstacle'), lit(0)));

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
          obstacle: { kind: 'u8' },
        },
        capacity,
        topology: { kind: 'space', width: p.width, height: p.height, cellSize: p.lookahead, posX: 'x', posY: 'y' },
        globals: {
          tx: p.width * 0.2,
          ty: p.height * 0.3,
          tvx: 2.3,
          tvy: 1.7,
          // Observability: how many drones currently see something.
          sensing: 0,
        },
        meta: { seed: p.seed, scheduler: 'tick', dt: 1, fillEntities: false },
        rules: [
          // The target roams and bounces. A global rule: it is not an entity.
          onTick(
            'target',
            [
              addGlobal('tx', glob('tvx')),
              addGlobal('ty', glob('tvy')),
              when_(or(lt(glob('tx'), lit(0)), gt(glob('tx'), lit(p.width))), [
                setGlobal('tvx', neg(glob('tvx'))),
              ]),
              when_(or(lt(glob('ty'), lit(0)), gt(glob('ty'), lit(p.height))), [
                setGlobal('tvy', neg(glob('tvy'))),
              ]),
              setGlobal('sensing', lit(0)),
            ],
            { scope: 'global', priority: 0 },
          ),

          onTick('clear', physics.clearForces(BODY), { when: isDrone, priority: 1 }),

          onTick('seek', physics.seek(glob('tx'), glob('ty'), p.seekW, BODY), { when: isDrone, priority: 2 }),

          // Forward sensor. Steer directly away from whatever it strikes.
          onTick(
            'avoid',
            [
              let_('h', sensorHit),
              when_(gte(local('h'), lit(0)), [
                ...physics.flee(at(local('h'), 'x'), at(local('h'), 'y'), p.avoidW, BODY),
                addGlobal('sensing', lit(1)),
              ]),
            ],
            { when: isDrone, priority: 3 },
          ),

          onTick(
            'separate',
            [
              let_('m', closestPeer),
              when_(gte(local('m'), lit(0)), [
                ...physics.flee(at(local('m'), 'x'), at(local('m'), 'y'), p.sepW, BODY),
              ]),
            ],
            { when: isDrone, priority: 4 },
          ),

          onTick(
            'fly',
            [
              ...physics.integrate(1, BODY),
              ...physics.clampSpeed(0.6, p.maxSpeed, BODY),
              ...physics.bounceBounds(p.width, p.height, 1, BODY),
            ],
            { when: isDrone, priority: 5 },
          ),
        ],
      },
      setup: (w: World) => {
        for (let i = 0; i < p.drones; i++) {
          w.store.spawn(
            {
              x: w.rng.nextRange(0, p.width * 0.3),
              y: w.rng.nextRange(0, p.height),
              vx: w.rng.nextRange(-1, 1),
              vy: w.rng.nextRange(-1, 1),
              obstacle: 0,
            },
            -1,
          );
        }
        for (let i = 0; i < p.obstacles; i++) {
          w.store.spawn(
            {
              // Keep the pillars out of the launch strip.
              x: w.rng.nextRange(p.width * 0.35, p.width * 0.95),
              y: w.rng.nextRange(0, p.height),
              vx: 0,
              vy: 0,
              obstacle: 1,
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
        blockedBy: 'obstacle',
        palette: ['#38bdf8'],
        radius: 2.4,
      },
    };
  },
};

export const droneScenarios = [droneSwarm];
