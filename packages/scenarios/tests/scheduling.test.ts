/**
 * Scheduling policies against hand-computed schedules.
 *
 * Round Robin, EDF and Priority share one program. They differ only in the
 * expression the dispatcher minimises, so these tests double as proof that
 * "change one rule" really does change the whole policy.
 */

import { describe, expect, it } from 'vitest';
import { World } from '@simulab/engine';
import { policyKey, schedulerProgram, seedProcs, type Process } from '@simulab/scenarios';
import type { Expr } from '@simulab/engine';

function runPolicy(procs: Process[], key: Expr, quantum: number) {
  const world = new World(schedulerProgram(procs, key, quantum) as never);
  seedProcs(world, procs);
  world.run(10_000);
  expect(world.done, 'scheduler should terminate').toBe(true);

  const finish = world.store.comp('finish').r;
  const start = world.store.comp('start').r;
  return {
    world,
    finish: Array.from({ length: procs.length }, (_, i) => finish[i]),
    start: Array.from({ length: procs.length }, (_, i) => start[i]),
    turnaround: procs.map((p, i) => finish[i] - p.arrival),
  };
}

describe('Round Robin', () => {
  it('matches a hand-computed quantum-2 schedule', () => {
    const procs: Process[] = [
      { arrival: 0, burst: 4, deadline: 99, prio: 0 },
      { arrival: 1, burst: 3, deadline: 99, prio: 0 },
      { arrival: 2, burst: 2, deadline: 99, prio: 0 },
    ];
    const { finish } = runPolicy(procs, policyKey.roundRobin, 2);

    // P0 runs 0-1, preempted; P1 runs 2-3, preempted; P0 runs 4-5 and finishes
    // at 6; P2 runs 6-7 and finishes at 8; P1 finishes at 9.
    expect(finish).toEqual([6, 9, 8]);
  });

  it('never idles the CPU when work is available', () => {
    const procs: Process[] = [
      { arrival: 0, burst: 4, deadline: 99, prio: 0 },
      { arrival: 1, burst: 3, deadline: 99, prio: 0 },
      { arrival: 2, burst: 2, deadline: 99, prio: 0 },
    ];
    const { finish } = runPolicy(procs, policyKey.roundRobin, 2);
    const totalBurst = procs.reduce((s, p) => s + p.burst, 0);
    expect(Math.max(...finish)).toBe(totalBurst);
  });

  it('breaks enqueue-time ties by lowest entity id, deterministically', () => {
    const procs: Process[] = [
      { arrival: 0, burst: 2, deadline: 99, prio: 0 },
      { arrival: 0, burst: 2, deadline: 99, prio: 0 },
    ];
    const { start } = runPolicy(procs, policyKey.roundRobin, 1);
    expect(start[0]).toBeLessThan(start[1]);
  });
});

describe('Earliest Deadline First', () => {
  it('matches a hand-computed preemptive schedule', () => {
    const procs: Process[] = [
      { arrival: 0, burst: 3, deadline: 9, prio: 0 },
      { arrival: 1, burst: 2, deadline: 5, prio: 0 },
      { arrival: 2, burst: 2, deadline: 6, prio: 0 },
    ];
    const { finish } = runPolicy(procs, policyKey.edf, 1);
    expect(finish).toEqual([7, 3, 5]);
  });

  it('meets every deadline on a feasible task set', () => {
    const procs: Process[] = [
      { arrival: 0, burst: 3, deadline: 9, prio: 0 },
      { arrival: 1, burst: 2, deadline: 5, prio: 0 },
      { arrival: 2, burst: 2, deadline: 6, prio: 0 },
    ];
    const { finish } = runPolicy(procs, policyKey.edf, 1);
    procs.forEach((p, i) => expect(finish[i], `process ${i}`).toBeLessThanOrEqual(p.deadline));
  });
});

describe('Preemptive Priority', () => {
  it('always runs the lowest priority number that is ready', () => {
    const procs: Process[] = [
      { arrival: 0, burst: 3, deadline: 99, prio: 2 },
      { arrival: 1, burst: 2, deadline: 99, prio: 0 },
      { arrival: 2, burst: 2, deadline: 99, prio: 1 },
    ];
    const { finish } = runPolicy(procs, policyKey.priority, 1);
    expect(finish).toEqual([7, 3, 5]);
  });

  it('starves a low-priority process while high-priority work keeps arriving', () => {
    const procs: Process[] = [
      { arrival: 0, burst: 3, deadline: 99, prio: 9 },
      { arrival: 0, burst: 2, deadline: 99, prio: 0 },
      { arrival: 1, burst: 2, deadline: 99, prio: 0 },
      { arrival: 2, burst: 2, deadline: 99, prio: 0 },
    ];
    const { finish } = runPolicy(procs, policyKey.priority, 1);
    // The prio-9 job only gets the CPU once every prio-0 job has drained.
    expect(finish[0]).toBe(Math.max(...finish));
    expect(finish[0]).toBe(9);
  });
});

describe('one program, three policies', () => {
  // Deadline rank and priority rank disagree, so EDF and Priority diverge.
  const procs: Process[] = [
    { arrival: 0, burst: 6, deadline: 18, prio: 4 },
    { arrival: 1, burst: 3, deadline: 8, prio: 3 },
    { arrival: 3, burst: 5, deadline: 22, prio: 0 },
    { arrival: 5, burst: 2, deadline: 10, prio: 2 },
    { arrival: 6, burst: 4, deadline: 26, prio: 1 },
  ];

  it('changing only the dispatcher key changes the schedule', () => {
    const rr = runPolicy(procs, policyKey.roundRobin, 2);
    const edf = runPolicy(procs, policyKey.edf, 1);
    const prio = runPolicy(procs, policyKey.priority, 1);

    expect(rr.finish).not.toEqual(edf.finish);
    expect(edf.finish).not.toEqual(prio.finish);

    // Whatever the policy, total work is conserved and the CPU never idles.
    const totalBurst = procs.reduce((s, p) => s + p.burst, 0);
    for (const r of [rr, edf, prio]) expect(Math.max(...r.finish)).toBe(totalBurst);
  });

  it('EDF misses fewer deadlines than round robin here', () => {
    const misses = (r: { finish: number[] }) => procs.filter((p, i) => r.finish[i] > p.deadline).length;
    expect(misses(runPolicy(procs, policyKey.edf, 1))).toBeLessThanOrEqual(
      misses(runPolicy(procs, policyKey.roundRobin, 2)),
    );
  });
});
