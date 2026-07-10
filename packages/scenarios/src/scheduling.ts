/**
 * CPU scheduling: tick-based, with no topology at all.
 *
 * The point of this family is that Round Robin, EDF and preemptive Priority
 * are the *same program*. They differ in exactly one expression -- the key the
 * dispatcher minimises over the ready queue -- and in the time quantum. That
 * is what "what happens if I change one rule?" looks like when rules are data.
 *
 * `everyone()` works here because the topology abstraction treats "all live
 * entities" as just another neighbourhood.
 */

import { ir, type Expr, type World } from '@simulab/engine';
import type { Scenario } from './types.js';

const {
  add, addAt, addGlobal, and, argmin, at, count, eq, everyone, glob, gte, halt, let_, lit,
  local, lte, neighbors, neq, onTick, other, self, setAt, setGlobal, setSelf, tickNow, when_,
} = ir;

/** state: 0 = not yet arrived, 1 = ready, 2 = running, 3 = done. */
const READY = 1;
const RUNNING = 2;
const DONE = 3;

export interface Process {
  arrival: number;
  burst: number;
  deadline: number;
  prio: number;
}

/**
 * @param key   expression scoring each ready process; the dispatcher picks the minimum.
 * @param quantum ticks a process holds the CPU before being requeued. 1 => fully preemptive.
 */
export function schedulerProgram(procs: Process[], key: Expr, quantum: number) {
  const cur = glob('cur');
  const pick = local('pick');
  const running = local('c');

  return {
    schema: {
      arrival: { kind: 'i32' as const },
      burst: { kind: 'i32' as const },
      remaining: { kind: 'i32' as const },
      deadline: { kind: 'i32' as const },
      prio: { kind: 'i32' as const },
      state: { kind: 'u8' as const },
      enq: { kind: 'i32' as const },
      start: { kind: 'i32' as const, init: -1 },
      finish: { kind: 'i32' as const, init: -1 },
    },
    capacity: procs.length,
    topology: { kind: 'none' as const },
    globals: { cur: -1, quantum, qleft: 0 },
    meta: { seed: 1, scheduler: 'tick' as const, dt: 1, fillEntities: false },
    rules: [
      // Arrivals join the ready queue, stamped with the tick they queued on.
      onTick('admit', [setSelf('state', lit(READY)), setSelf('enq', tickNow)], {
        when: and(eq(self('state'), lit(0)), lte(self('arrival'), tickNow)),
        priority: 10,
      }),

      // The only line that differs between policies.
      onTick(
        'dispatch',
        [
          let_('pick', argmin(neighbors(everyone()), key, eq(other('state'), lit(READY)))),
          when_(gte(pick, lit(0)), [
            setAt(pick, 'state', lit(RUNNING)),
            setGlobal('cur', pick),
            setGlobal('qleft', glob('quantum')),
            when_(lte(at(pick, 'start'), lit(-1)), [setAt(pick, 'start', tickNow)]),
          ]),
        ],
        { when: eq(cur, lit(-1)), scope: 'global', priority: 20 },
      ),

      // Burn one tick of the running process, then finish it or requeue it.
      onTick(
        'run',
        [
          let_('c', cur),
          addAt(running, 'remaining', lit(-1)),
          addGlobal('qleft', lit(-1)),
          when_(
            lte(at(running, 'remaining'), lit(0)),
            [
              setAt(running, 'state', lit(DONE)),
              // The tick's work completes at its end.
              setAt(running, 'finish', add(tickNow, lit(1))),
              setGlobal('cur', lit(-1)),
            ],
            [
              when_(lte(glob('qleft'), lit(0)), [
                setAt(running, 'state', lit(READY)),
                setAt(running, 'enq', add(tickNow, lit(1))),
                setGlobal('cur', lit(-1)),
              ]),
            ],
          ),
        ],
        { when: gte(cur, lit(0)), scope: 'global', priority: 30 },
      ),

      onTick('finished', [halt()], {
        when: eq(count(neighbors(everyone()), neq(other('state'), lit(DONE))), lit(0)),
        scope: 'global',
        priority: 40,
      }),
    ],
  };
}

/** The dispatcher key for each policy. Swapping this is the whole difference. */
export const policyKey = {
  roundRobin: other('enq'),
  edf: other('deadline'),
  priority: other('prio'),
} as const;

/**
 * Deadline order and priority order are deliberately *not* the same here.
 * If they agreed, EDF and Priority would produce identical schedules and the
 * comparison would teach nothing.
 */
export const defaultProcs: Process[] = [
  { arrival: 0, burst: 6, deadline: 18, prio: 4 },
  { arrival: 1, burst: 3, deadline: 8, prio: 3 },
  { arrival: 3, burst: 5, deadline: 22, prio: 0 },
  { arrival: 5, burst: 2, deadline: 10, prio: 2 },
  { arrival: 6, burst: 4, deadline: 26, prio: 1 },
];

export function seedProcs(w: World, procs: Process[]): void {
  for (const p of procs) {
    w.store.spawn(
      { arrival: p.arrival, burst: p.burst, remaining: p.burst, deadline: p.deadline, prio: p.prio, state: 0 },
      -1,
    );
  }
}

function schedulingScenario(
  id: string,
  name: string,
  description: string,
  key: Expr,
  defaultQuantum: number,
): Scenario {
  return {
    id,
    name,
    family: 'scheduling',
    description,
    params: [{ key: 'quantum', label: 'Time quantum', min: 1, max: 16, step: 1, default: defaultQuantum }],
    build: (p) => ({
      program: schedulerProgram(defaultProcs, key, p.quantum),
      setup: (w) => seedProcs(w, defaultProcs),
      render: { kind: 'gantt', running: 'cur', stateComp: 'state' },
    }),
  };
}

export const roundRobin = schedulingScenario(
  'round-robin',
  'Round Robin',
  'Dispatch the process that has waited longest (minimum enqueue time). Fair, but ignores urgency entirely.',
  policyKey.roundRobin,
  2,
);

export const earliestDeadlineFirst = schedulingScenario(
  'edf',
  'Earliest Deadline First',
  'Dispatch the process whose deadline is nearest. Optimal for uniprocessor preemptive scheduling whenever a feasible schedule exists.',
  policyKey.edf,
  1,
);

export const priorityScheduling = schedulingScenario(
  'priority',
  'Preemptive Priority',
  'Dispatch the lowest priority number. Simple, and prone to starving low-priority work.',
  policyKey.priority,
  1,
);

export const schedulingScenarios = [roundRobin, earliestDeadlineFirst, priorityScheduling];
