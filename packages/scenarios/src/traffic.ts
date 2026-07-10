/**
 * Traffic on a ring road (Nagel–Schreckenberg).
 *
 * Four rules -- accelerate, brake, dawdle, move -- and traffic jams appear with
 * no accident, no bottleneck and no signal. The randomisation step is the whole
 * mechanism: without it the flow is stable forever; with it, a single driver
 * tapping the brakes seeds a jam that propagates *backwards* through the queue.
 *
 * Note the topology: `none`. Cars have positions, but the model never asks
 * "who is near me in space" -- it asks "who is ahead of me on the ring", which
 * is an `all` reduce with a modular gap. The same `argmin` that dispatches a
 * CPU scheduler finds the car in front.
 */

import { ir, type World } from '@simulab/engine';
import type { Scenario } from './types';

const {
  add, addGlobal, argmin, at, div, everyone, floor, gt, gte, let_, lit, local, lt, max, min,
  mod, mul, neighbors, onTick, other, random, self, setGlobal, setSelf, sub, when_,
} = ir;

export const ringRoad: Scenario = {
  id: 'traffic-ring',
  name: 'Traffic: Ring Road',
  family: 'traffic',
  description:
    'Nagel–Schreckenberg. Cars accelerate, brake for the car ahead, and occasionally dawdle. Phantom jams emerge and travel backwards.',
  params: [
    { key: 'cars', label: 'Cars', min: 5, max: 400, step: 1, default: 90 },
    { key: 'road', label: 'Road length', min: 100, max: 3000, step: 10, default: 900 },
    { key: 'vmax', label: 'Max speed', min: 1, max: 20, step: 0.5, default: 9 },
    { key: 'accel', label: 'Acceleration', min: 0.1, max: 4, step: 0.1, default: 0.8 },
    { key: 'safety', label: 'Safety gap', min: 1, max: 30, step: 0.5, default: 7 },
    { key: 'dawdle', label: 'Dawdle probability', min: 0, max: 0.6, step: 0.01, default: 0.22 },
    { key: 'seed', label: 'Seed', min: 1, max: 1e6, step: 1, default: 5 },
  ],
  build: (p) => {
    const L = p.road;

    /** Signed gap to `other`, wrapped forward around the ring. Always in (0, L]. */
    const gapToOther = mod(sub(other('x'), self('x')), lit(L));
    /** The car directly ahead: the smallest strictly-positive forward gap. */
    const leader = argmin(neighbors(everyone()), gapToOther, gt(gapToOther, lit(0)));

    return {
      program: {
        schema: {
          x: { kind: 'f64', doubleBuffered: true },
          y: { kind: 'f64' },
          v: { kind: 'f64', doubleBuffered: true },
          // Speed band, purely so the renderer can colour a jam.
          band: { kind: 'u8' },
        },
        capacity: p.cars,
        // No spatial topology: "ahead on the ring" is not "near in the plane".
        topology: { kind: 'none' },
        globals: { flow: 0, stopped: 0 },
        meta: { seed: p.seed, scheduler: 'tick', dt: 1, fillEntities: false },
        rules: [
          onTick('reset-stats', [setGlobal('stopped', lit(0)), setGlobal('flow', lit(0))], {
            scope: 'global',
            priority: 0,
          }),

          onTick(
            'drive',
            [
              // 1. Accelerate toward the limit.
              let_('nv', min(add(self('v'), lit(p.accel)), lit(p.vmax))),

              // 2. Brake for the car ahead. With no leader in range, keep going.
              let_('lead', leader),
              when_(gte(local('lead'), lit(0)), [
                let_('gap', mod(sub(at(local('lead'), 'x'), self('x')), lit(L))),
                let_('nv', max(lit(0), min(local('nv'), sub(local('gap'), lit(p.safety))))),
              ]),

              // 3. Dawdle. This single line is what creates jams.
              when_(lt(random(), lit(p.dawdle)), [
                let_('nv', max(lit(0), sub(local('nv'), lit(p.accel)))),
              ]),

              // 4. Move.
              setSelf('v', local('nv')),
              setSelf('x', mod(add(self('x'), local('nv')), lit(L))),

              setSelf('band', floor(mul(div(local('nv'), lit(p.vmax)), lit(4.999)))),
              addGlobal('flow', local('nv')),
              when_(lt(local('nv'), lit(0.5)), [addGlobal('stopped', lit(1))]),
            ],
            { priority: 1 },
          ),
        ],
      },
      setup: (w: World) => {
        // Evenly spaced, all at the same speed. Any jam is emergent, not seeded.
        const spacing = L / p.cars;
        for (let i = 0; i < p.cars; i++) {
          // y sits mid-lane so the road is drawn as a band, not along the edge.
          w.store.spawn({ x: i * spacing, y: 30, v: p.vmax * 0.5, band: 2 }, -1);
        }
      },
      render: {
        kind: 'agents',
        width: L,
        height: 60,
        posX: 'x',
        posY: 'y',
        colorBy: 'band',
        // Stopped (red) through free-flowing (green).
        palette: ['#ef4444', '#f97316', '#facc15', '#a3e635', '#22c55e'],
        radius: 3,
      },
    };
  },
};

export const trafficScenarios = [ringRoad];
