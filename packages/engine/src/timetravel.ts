/**
 * Time travel by keyframes + deterministic re-simulation.
 *
 * Because replay is bit-exact for a given seed, we store a full snapshot every
 * K ticks and re-run forward from the nearest earlier keyframe to reach any
 * tick in between.
 *
 * Reverse-delta journaling was rejected: in a cellular automaton every cell
 * changes every tick, so the deltas are as large as full snapshots with more
 * bookkeeping. Snapshotting every frame was rejected on memory.
 *
 * When the cache exceeds its budget we thin it logarithmically -- evicting
 * middle keyframes so spacing grows with age. Recent history stays dense,
 * distant history gets sparse, and re-sim cost degrades gracefully instead of
 * the process running out of memory.
 */

import type { World, WorldSnapshot } from './world.js';

export interface TimeMachineOptions {
  /** Ticks between keyframes. */
  interval?: number;
  /** Soft cap on retained snapshot bytes. */
  budgetBytes?: number;
}

function snapshotBytes(s: WorldSnapshot): number {
  let n = 0;
  for (const banks of Object.values(s.store.banks)) {
    for (const b of banks) n += b.byteLength;
  }
  n += s.store.alive.byteLength + s.store.bornAt.byteLength;
  for (const a of Object.values(s.arrays)) n += a.byteLength;
  n += s.events.heap.length * 32;
  return n;
}

export class TimeMachine {
  private readonly keyframes: WorldSnapshot[] = [];
  private bytes = 0;

  readonly interval: number;
  readonly budgetBytes: number;

  constructor(
    private readonly world: World,
    opts: TimeMachineOptions = {},
  ) {
    this.interval = opts.interval ?? 100;
    this.budgetBytes = opts.budgetBytes ?? 128 * 1024 * 1024;
  }

  get frames(): number {
    return this.keyframes.length;
  }

  get retainedBytes(): number {
    return this.bytes;
  }

  /** Snapshot ticks known to the machine, oldest first. */
  get checkpoints(): number[] {
    return this.keyframes.map((k) => k.tick);
  }

  /** Call once before the first step so tick 0 is always reachable. */
  capture(): void {
    this.push(this.world.snapshot());
  }

  /** Call after each step; snapshots on the interval boundary. */
  maybeCapture(): void {
    if (this.world.tick % this.interval === 0) this.push(this.world.snapshot());
  }

  private push(s: WorldSnapshot): void {
    if (this.keyframes.length && this.keyframes[this.keyframes.length - 1].tick === s.tick) return;
    this.keyframes.push(s);
    this.bytes += snapshotBytes(s);
    while (this.bytes > this.budgetBytes && this.keyframes.length > 2) this.thin();
  }

  /** Drop the keyframe whose removal loses the least resolution, oldest-biased. */
  private thin(): void {
    let victim = 1;
    let bestScore = Infinity;
    // Never evict the first (tick 0) or the last two (the live working set).
    for (let i = 1; i < this.keyframes.length - 2; i++) {
      const gap = this.keyframes[i + 1].tick - this.keyframes[i - 1].tick;
      const age = this.world.tick - this.keyframes[i].tick;
      const score = gap / Math.max(1, age);
      if (score < bestScore) {
        bestScore = score;
        victim = i;
      }
    }
    this.bytes -= snapshotBytes(this.keyframes[victim]);
    this.keyframes.splice(victim, 1);
  }

  /** Restore the newest keyframe at or before `tick`, then re-simulate forward. */
  seek(tick: number): void {
    let k: WorldSnapshot | null = null;
    for (const f of this.keyframes) {
      if (f.tick <= tick) k = f;
      else break;
    }
    if (!k) throw new Error(`No keyframe at or before tick ${tick}`);

    this.world.restore(k);
    while (this.world.tick < tick && !this.world.done) this.world.step();
  }

  stepBack(): void {
    if (this.world.tick > 0) this.seek(this.world.tick - 1);
  }

  clear(): void {
    this.keyframes.length = 0;
    this.bytes = 0;
  }
}
