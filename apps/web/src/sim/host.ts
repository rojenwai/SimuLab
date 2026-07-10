/**
 * The simulation host: everything the worker does, minus the worker.
 *
 * Kept free of worker globals so the command protocol can be driven directly
 * from a test. `engine.worker.ts` is a thin adapter over this.
 *
 * Runs a fixed-timestep accumulator: the sim advances at its own rate,
 * independent of how fast frames are published. Catch-up work per slice is
 * capped, which is what stops the classic death spiral where each slice
 * schedules more work than the next can absorb.
 */

import {
  TimeMachine,
  analyze,
  checkSource,
  instantiateCustom,
  type CustomSpec,
  type RenderHint,
  type RuleProgram,
  type World,
} from '@simulab/engine';
import { getScenario, instantiate } from '@simulab/scenarios';
import type { Command, Compiled, Frame, Inspection, Loaded, NumericArray, Response } from './protocol';

export type Emit = (r: Response, transfer?: Transferable[]) => void;

/** What is currently loaded, so `reset` can rebuild it. */
type Source =
  | { kind: 'builtin'; id: string; params: Record<string, number> }
  | { kind: 'custom'; spec: CustomSpec };

/** Components a renderer actually reads. Sending the rest would waste bandwidth. */
function renderComponents(hint: RenderHint): string[] {
  switch (hint.kind) {
    case 'grid':
      return [hint.colorBy];
    case 'agents':
      return [hint.posX, hint.posY, ...(hint.colorBy ? [hint.colorBy] : [])];
    case 'graph':
      return [hint.posX, hint.posY, hint.colorBy, 'prev', 'blocked'];
    case 'gantt':
      return [hint.stateComp, 'arrival', 'burst', 'remaining', 'deadline', 'prio', 'start', 'finish'];
  }
}

export class SimHost {
  private world: World | null = null;
  private machine: TimeMachine | null = null;
  private render: RenderHint | null = null;
  private source: Source | null = null;

  private playing = false;
  private targetTps = 30;
  private maxTick = 0;

  private tickSamples: number[] = [];
  private lastPublish = 0;
  private accumulator = 0;
  private lastLoop = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly emit: Emit,
    private readonly now: () => number = () => performance.now(),
  ) {}

  get isPlaying(): boolean {
    return this.playing;
  }

  /** Throws for an unknown id, so `load` reports it rather than half-loading. */
  static assertScenario(id: string): void {
    getScenario(id);
  }

  handle(cmd: Command): void {
    try {
      switch (cmd.t) {
        case 'load':
          this.playing = false;
          this.load({ kind: 'builtin', id: cmd.scenarioId, params: cmd.params });
          break;

        case 'loadCustom':
          this.playing = false;
          this.load({ kind: 'custom', spec: cmd.spec });
          break;

        case 'compile': {
          // Compiles and analyses; does not run. The main thread watchdogs this
          // call, because a `while(true)` in the source hangs this worker.
          const { spec, diagnostics, error } = checkSource(cmd.source);
          this.emit({ t: 'compiled', spec, diagnostics, error } satisfies Compiled);
          break;
        }

        case 'play':
          if (this.world && !this.world.done) {
            this.playing = true;
            this.accumulator = 0;
            this.lastLoop = this.now();
          }
          break;

        case 'pause':
          this.playing = false;
          this.publish();
          break;

        case 'step':
          this.playing = false;
          this.advance(cmd.n ?? 1);
          this.publish();
          break;

        case 'stepBack':
          this.playing = false;
          this.machine?.stepBack();
          this.publish();
          break;

        case 'seek':
          this.playing = false;
          this.machine?.seek(Math.max(0, Math.min(cmd.tick, this.maxTick)));
          this.publish();
          break;

        case 'reset':
          this.playing = false;
          if (this.source) this.load(this.source);
          break;

        case 'speed':
          this.targetTps = cmd.ticksPerSecond;
          this.accumulator = 0;
          break;

        case 'inspect':
          this.inspect(cmd.entity);
          break;
      }
    } catch (err) {
      this.emit({ t: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  }

  /** Built-ins and custom simulations differ only in how the World is produced. */
  private load(source: Source): void {
    let world: World;
    let render: RenderHint;
    let program: RuleProgram;
    let name: string;
    let description: string;

    if (source.kind === 'builtin') {
      const inst = instantiate(source.id, source.params);
      world = inst.world;
      render = inst.built.render;
      program = inst.built.program;
      name = inst.scenario.name;
      description = inst.scenario.description;
    } else {
      world = instantiateCustom(source.spec);
      render = source.spec.render;
      program = source.spec.program;
      name = source.spec.name;
      description = source.spec.description;
    }

    this.world = world;
    this.render = render;
    this.source = source;
    this.machine = new TimeMachine(world, { interval: 50 });
    this.machine.capture();
    this.maxTick = 0;
    this.tickSamples = [];

    this.emit({
      t: 'loaded',
      scenarioId: source.kind === 'builtin' ? source.id : 'custom',
      name,
      description,
      custom: source.kind === 'custom',
      render,
      diagnostics: analyze(program),
      componentNames: [...world.store.comps.keys()],
      ruleIds: world.compiledRules.map((r) => r.rule.id),
      capacity: world.store.capacity,
      scheduler: program.meta.scheduler,
    } satisfies Loaded);

    this.publish();
  }

  private copyFor(w: World, hint: RenderHint): Record<string, NumericArray> {
    const out: Record<string, NumericArray> = {};
    for (const name of renderComponents(hint)) {
      if (!w.store.has(name)) continue;
      // slice() detaches from the live bank so the worker can keep mutating it.
      out[name] = w.store.comp(name).r.slice(0, w.store.count);
    }
    return out;
  }

  publish(): void {
    const { world, render, machine } = this;
    if (!world || !render || !machine) return;

    const avg = this.tickSamples.length
      ? this.tickSamples.reduce((a, b) => a + b, 0) / this.tickSamples.length
      : 0;

    const frame: Frame = {
      t: 'frame',
      tick: world.tick,
      time: world.time,
      done: world.done,
      playing: this.playing,
      data: this.copyFor(world, render),
      alive: world.store.alive.slice(0, world.store.count),
      count: world.store.count,
      globals: { ...world.globals },
      metrics: { ...world.metrics },
      ruleStats: world.compiledRules.map((r) => ({ id: r.rule.id, fires: r.fires })),
      ticksPerSecond: avg > 0 ? 1000 / avg : 0,
      msPerTick: avg,
      checkpoints: machine.checkpoints,
      maxTick: this.maxTick,
    };

    // The per-frame slices are throwaway copies, so hand the buffers over
    // instead of letting structured clone copy them a second time.
    const transfer: Transferable[] = [frame.alive.buffer as ArrayBuffer];
    for (const v of Object.values(frame.data)) transfer.push(v.buffer as ArrayBuffer);

    this.emit(frame, transfer);
    this.lastPublish = this.now();
  }

  private advance(n: number): void {
    const { world, machine } = this;
    if (!world || !machine || world.done) return;

    const t0 = this.now();
    let done = 0;
    for (let i = 0; i < n && !world.done; i++) {
      world.step();
      machine.maybeCapture();
      done++;
    }
    const elapsed = this.now() - t0;

    this.tickSamples.push(elapsed / Math.max(1, done));
    if (this.tickSamples.length > 30) this.tickSamples.shift();

    this.maxTick = Math.max(this.maxTick, world.tick);
  }

  private inspect(entity: number): void {
    const world = this.world;
    if (!world) return;

    const components: Record<string, number> = {};
    for (const [name, comp] of world.store.comps) components[name] = comp.r[entity];

    // Only ask for neighbours where the topology can answer cheaply.
    let neighbors: number[] = [];
    const kind = world.program.topology.kind;
    const q =
      kind === 'grid'
        ? ({ kind: 'moore', r: 1 } as const)
        : kind === 'graph'
          ? ({ kind: 'adjacency' } as const)
          : null;
    if (q) {
      const buf: number[] = [];
      const n = world.topology.neighbors(entity, q, buf);
      neighbors = buf.slice(0, n);
    }

    this.emit({
      t: 'inspection',
      entity,
      alive: world.store.alive[entity] === 1,
      components,
      neighbors,
    } satisfies Inspection);
  }

  /** One slice of the play loop. Exposed so tests can drive it deterministically. */
  tickLoop(): void {
    const now = this.now();
    const dt = Math.min(now - this.lastLoop, 100); // never chase more than 100ms
    this.lastLoop = now;

    const world = this.world;
    if (this.playing && world && !world.done) {
      if (this.targetTps === 0) {
        // Unthrottled: fill an 8ms budget, leaving room to publish.
        const deadline = now + 8;
        let guard = 0;
        while (this.now() < deadline && !world.done && guard++ < 100_000) this.advance(1);
      } else {
        this.accumulator += (dt / 1000) * this.targetTps;
        // Cap catch-up so one slow tick cannot spiral.
        const budget = Math.min(Math.floor(this.accumulator), 240);
        if (budget > 0) {
          this.advance(budget);
          this.accumulator -= budget;
        }
      }
      if (world.done) this.playing = false;
    }

    // Publish at most ~60Hz; the renderer cannot use more.
    if (this.now() - this.lastPublish > 16) this.publish();
  }

  startLoop(): void {
    this.lastLoop = this.now();
    const loop = () => {
      this.tickLoop();
      this.timer = setTimeout(loop, 0);
    };
    loop();
  }

  stopLoop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
