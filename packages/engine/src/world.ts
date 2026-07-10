/**
 * The World owns state and runs rules.
 *
 * Two schedulers live behind one `step()`:
 *
 *  - tick   : fixed dt; every rule sweeps every live entity, in priority order.
 *             Used by cellular automata and agent models.
 *  - event  : pop the next (time, seq) event and run its handlers. The clock
 *             jumps to the event's time. Used by graph search and scheduling.
 *
 * Forcing one model to emulate the other was rejected: 100k cells as 100k
 * discrete events per tick is pathological, and a graph search on a fixed
 * timestep wastes most ticks doing nothing.
 */

import { Compiler, type Ctx, type NumFn, type VoidFn } from './ir/compile.js';
import { EventQueue, type SimEvent } from './events.js';
import { Hasher } from './hash.js';
import { Rng } from './rng.js';
import { ComponentStore, type StoreSnapshot } from './store.js';
import {
  GraphTopology,
  GridTopology,
  NullTopology,
  SpatialHashTopology,
  type Topology,
} from './topology.js';
import type { Rule, RuleProgram } from './ir/types.js';

export interface CompiledRule {
  rule: Rule;
  when: NumFn | null;
  body: VoidFn;
  fires: number;
  /** Wall-clock microseconds spent in this rule; drives the rule profiler. */
  micros: number;
}

export interface Metrics {
  spawns: number;
  destroys: number;
  eventsEmitted: number;
  eventsProcessed: number;
  ruleFires: number;
  /** Entities alive at the end of the last step. */
  entities: number;
}

export interface StepResult {
  tick: number;
  time: number;
  done: boolean;
}

export interface WorldSnapshot {
  tick: number;
  time: number;
  done: boolean;
  store: StoreSnapshot;
  globals: Record<string, number>;
  arrays: Record<string, Float64Array>;
  rng: Uint32Array;
  events: { heap: SimEvent[]; counter: number };
  metrics: Metrics;
}

function buildTopology(spec: RuleProgram['topology']): Topology {
  switch (spec.kind) {
    case 'grid':
      return new GridTopology(spec.width, spec.height, spec.wrap ?? true);
    case 'spatialhash':
      return new SpatialHashTopology(spec.width, spec.height, spec.cellSize, spec.posX, spec.posY);
    case 'graph':
      return new GraphTopology(spec.nodeCount, spec.edges, spec.directed);
    case 'none':
      return new NullTopology();
  }
}

export class World {
  readonly program: RuleProgram;
  readonly store: ComponentStore;
  readonly topology: Topology;
  readonly rng: Rng;
  readonly events = new EventQueue();

  globals: Record<string, number> = {};
  arrays: Record<string, Float64Array> = {};

  tick = 0;
  time = 0;
  readonly dt: number;
  done = false;

  readonly gridWidth: number;
  readonly gridHeight: number;

  metrics: Metrics = {
    spawns: 0,
    destroys: 0,
    eventsEmitted: 0,
    eventsProcessed: 0,
    ruleFires: 0,
    entities: 0,
  };

  private readonly ctx: Ctx;
  private readonly rules: CompiledRule[] = [];
  private readonly tickRules: CompiledRule[] = [];
  private readonly eventRules = new Map<string, CompiledRule[]>();
  private readonly initRules: CompiledRule[] = [];

  constructor(program: RuleProgram) {
    this.program = program;
    this.dt = program.meta.dt ?? 1;
    this.rng = new Rng(program.meta.seed);

    const isGrid = program.topology.kind === 'grid';
    this.gridWidth = isGrid ? (program.topology as { width: number }).width : 0;
    this.gridHeight = isGrid ? (program.topology as { height: number }).height : 0;

    this.store = new ComponentStore(program.schema, program.capacity, {
      fill: program.meta.fillEntities ?? isGrid,
    });

    this.topology = buildTopology(program.topology);
    this.topology.bind(this.store);

    this.globals = { ...(program.globals ?? {}) };
    for (const [name, spec] of Object.entries(program.arrays ?? {})) {
      const a = new Float64Array(spec.size);
      if (spec.init) a.fill(spec.init);
      this.arrays[name] = a;
    }

    this.ctx = { self: -1, other: -1, locals: { '@w': 0 }, world: this };

    const compiler = new Compiler(this);
    // Total order: priority, then id. Never rely on declaration order.
    const sorted = [...program.rules].sort(
      (a, b) => (a.priority ?? 0) - (b.priority ?? 0) || a.id.localeCompare(b.id),
    );

    for (const rule of sorted) {
      const compiled: CompiledRule = {
        rule,
        when: rule.when ? compiler.compileExpr(rule.when) : null,
        body: compiler.compileBody(rule.do),
        fires: 0,
        micros: 0,
      };
      this.rules.push(compiled);

      switch (rule.trigger.k) {
        case 'init':
          this.initRules.push(compiled);
          break;
        case 'tick':
        case 'timer':
          this.tickRules.push(compiled);
          break;
        case 'event': {
          const list = this.eventRules.get(rule.trigger.name) ?? [];
          list.push(compiled);
          this.eventRules.set(rule.trigger.name, list);
          break;
        }
      }
    }
  }

  get compiledRules(): readonly CompiledRule[] {
    return this.rules;
  }

  emit(name: string, self: number, time: number, locals: Record<string, number> | null = null): void {
    this.events.push(name, self, time, locals);
  }

  /** Run `init`-triggered rules. Call once after the scenario seeds state. */
  runInit(): void {
    for (const cr of this.initRules) this.runRule(cr);
  }

  step(): StepResult {
    if (this.done) return { tick: this.tick, time: this.time, done: true };
    return this.program.meta.scheduler === 'event' ? this.stepEvent() : this.stepTick();
  }

  private stepTick(): StepResult {
    this.store.beginTick();
    this.topology.rebuild(this.store);

    for (const cr of this.tickRules) {
      const t = cr.rule.trigger;
      if (t.k === 'timer' && (this.tick - (t.phase ?? 0)) % t.every !== 0) continue;
      this.runRule(cr);
      if (this.done) break;
    }

    this.store.commit();
    this.tick++;
    this.time += this.dt;
    this.metrics.entities = this.store.liveCount();
    return { tick: this.tick, time: this.time, done: this.done };
  }

  private stepEvent(): StepResult {
    const ev = this.events.pop();
    if (!ev) {
      this.done = true;
      return { tick: this.tick, time: this.time, done: true };
    }

    // The clock jumps to the event, rather than advancing by a fixed dt.
    this.time = ev.time;
    this.metrics.eventsProcessed++;

    const handlers = this.eventRules.get(ev.name);
    if (handlers) {
      this.store.beginTick();
      for (const cr of handlers) {
        this.ctx.self = ev.self;
        this.ctx.other = -1;
        this.ctx.locals = ev.locals ? { ...ev.locals, '@w': 0 } : { '@w': 0 };
        if (!cr.when || cr.when(this.ctx)) {
          cr.body(this.ctx);
          cr.fires++;
          this.metrics.ruleFires++;
        }
        if (this.done) break;
      }
      this.store.commit();
    }

    this.tick++;
    this.metrics.entities = this.store.liveCount();
    if (this.events.size === 0) this.done = true;
    return { tick: this.tick, time: this.time, done: this.done };
  }

  private runRule(cr: CompiledRule): void {
    const ctx = this.ctx;

    if (cr.rule.scope === 'global') {
      ctx.self = -1;
      ctx.other = -1;
      ctx.locals = { '@w': 0 };
      if (!cr.when || cr.when(ctx)) {
        cr.body(ctx);
        cr.fires++;
        this.metrics.ruleFires++;
      }
      return;
    }

    const { alive, bornAt, count } = this.store;
    const tick = this.tick;
    const when = cr.when;
    const body = cr.body;

    // Accumulate locally: two property-chain writes per entity per rule is a
    // measurable tax on a 100k-cell sweep.
    let fires = 0;
    for (let e = 0; e < count; e++) {
      // An entity spawned this tick does not act until the next one.
      if (alive[e] !== 1 || bornAt[e] >= tick) continue;
      ctx.self = e;
      ctx.other = -1;
      if (when && !when(ctx)) continue;
      body(ctx);
      fires++;
      if (this.done) break;
    }
    cr.fires += fires;
    this.metrics.ruleFires += fires;
  }

  run(maxSteps: number): StepResult {
    let r: StepResult = { tick: this.tick, time: this.time, done: this.done };
    for (let i = 0; i < maxSteps && !this.done; i++) r = this.step();
    return r;
  }

  /**
   * Order-independent digest of everything that affects future evolution.
   * Two runs with the same seed must produce the same hash at every tick.
   */
  hash(): number {
    const h = new Hasher();
    h.u32(this.tick);
    h.float(this.time);
    h.u32(this.done ? 1 : 0);

    const names = [...this.store.comps.keys()].sort();
    for (const name of names) {
      const c = this.store.comp(name);
      const isFloat = c.kind === 'f32' || c.kind === 'f64';
      for (let e = 0; e < this.store.count; e++) {
        if (!this.store.alive[e]) continue;
        h.u32(e);
        h.value(c.r[e], isFloat);
      }
    }

    for (const k of Object.keys(this.globals).sort()) h.float(this.globals[k]);
    for (const k of Object.keys(this.arrays).sort()) {
      const a = this.arrays[k];
      for (let i = 0; i < a.length; i++) h.float(a[i]);
    }

    const rs = this.rng.saveState();
    for (let i = 0; i < rs.length; i++) h.u32(rs[i]);

    return h.digest();
  }

  snapshot(): WorldSnapshot {
    const arrays: Record<string, Float64Array> = {};
    for (const k in this.arrays) arrays[k] = this.arrays[k].slice();
    return {
      tick: this.tick,
      time: this.time,
      done: this.done,
      store: this.store.snapshot(),
      globals: { ...this.globals },
      arrays,
      rng: this.rng.saveState(),
      events: this.events.snapshot(),
      metrics: { ...this.metrics },
    };
  }

  restore(s: WorldSnapshot): void {
    this.tick = s.tick;
    this.time = s.time;
    this.done = s.done;
    this.store.restore(s.store);
    this.globals = { ...s.globals };
    for (const k in s.arrays) this.arrays[k].set(s.arrays[k]);
    this.rng.loadState(s.rng);
    this.events.restore(s.events);
    this.metrics = { ...s.metrics };
  }
}
