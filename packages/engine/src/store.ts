/**
 * Structure-of-Arrays component storage.
 *
 * One typed array per declared numeric component, indexed by entity id. This
 * keeps hot loops cache-local and means the backing ArrayBuffers are exactly
 * what a worker would hand to a renderer zero-copy.
 *
 * Components declared `doubleBuffered` get two banks. Reads always hit `.r`,
 * writes always hit `.w`, and `commit()` swaps them. That read/write phase
 * separation is what guarantees CA correctness: every cell sees the *previous*
 * generation, regardless of iteration order.
 *
 * Non-numeric / heterogeneous per-entity data lives in `sidecar`, explicitly
 * off the hot path.
 */

export type CompKind = 'u8' | 'i32' | 'f32' | 'f64';

export interface CompSpec {
  kind: CompKind;
  /** Read previous state, write next state. Required for synchronous updates. */
  doubleBuffered?: boolean;
  /** Value assigned on spawn when not otherwise specified. */
  init?: number;
}

export type Schema = Record<string, CompSpec>;

export type Bank = Uint8Array | Int32Array | Float32Array | Float64Array;

const CTORS = {
  u8: Uint8Array,
  i32: Int32Array,
  f32: Float32Array,
  f64: Float64Array,
} as const;

export class Component {
  readonly name: string;
  readonly kind: CompKind;
  readonly doubleBuffered: boolean;
  readonly init: number;

  /** Read bank. Rules read here. */
  r: Bank;
  /** Write bank. Rules write here. Identical to `r` when not double-buffered. */
  w: Bank;

  private a: Bank;
  private b: Bank;

  constructor(name: string, spec: CompSpec, capacity: number) {
    const C = CTORS[spec.kind];
    this.name = name;
    this.kind = spec.kind;
    this.doubleBuffered = spec.doubleBuffered ?? false;
    this.init = spec.init ?? 0;

    this.a = new C(capacity);
    this.b = this.doubleBuffered ? new C(capacity) : this.a;

    if (this.init !== 0) {
      this.a.fill(this.init);
      if (this.doubleBuffered) this.b.fill(this.init);
    }

    this.r = this.a;
    this.w = this.b;
  }

  /**
   * Seed the write bank with current state so rules that only touch some
   * entities don't drop the rest. A typed-array .set() is a memmove; cheap.
   */
  beginTick(): void {
    if (this.doubleBuffered) (this.w as Uint8Array).set(this.r as Uint8Array);
  }

  /** O(1) pointer flip. */
  commit(): void {
    if (!this.doubleBuffered) return;
    const t = this.r;
    this.r = this.w;
    this.w = t;
  }

  snapshot(): Bank[] {
    return this.doubleBuffered ? [this.r.slice(), this.w.slice()] : [this.r.slice()];
  }

  restore(banks: Bank[]): void {
    (this.r as Uint8Array).set(banks[0] as Uint8Array);
    if (this.doubleBuffered && banks[1]) (this.w as Uint8Array).set(banks[1] as Uint8Array);
  }
}

export class ComponentStore {
  readonly capacity: number;
  readonly schema: Schema;
  readonly comps: Map<string, Component> = new Map();

  /** 1 if the entity slot is occupied. */
  readonly alive: Uint8Array;
  /** Tick on which each entity was spawned; -1 for entities present at reset. */
  readonly bornAt: Int32Array;

  /** High-water mark: entity ids in [0, count) may be alive. */
  count = 0;

  /** Heterogeneous, dynamic per-entity data. Never in a hot loop. */
  readonly sidecar: Map<number, Record<string, unknown>> = new Map();

  /** Ids available for reuse right now. */
  private free: number[] = [];
  /** Ids freed during the current tick; they become reusable at commit. */
  private pendingFree: number[] = [];
  /** Maintained incrementally: `step()` reads this once per tick and per event. */
  private live = 0;

  constructor(schema: Schema, capacity: number, opts: { fill?: boolean } = {}) {
    this.capacity = capacity;
    this.schema = schema;
    this.alive = new Uint8Array(capacity);
    this.bornAt = new Int32Array(capacity);

    for (const [name, spec] of Object.entries(schema)) {
      this.comps.set(name, new Component(name, spec, capacity));
    }

    // Grids have a fixed, fully-populated entity set (one entity per cell).
    if (opts.fill) {
      this.alive.fill(1);
      this.bornAt.fill(-1);
      this.count = capacity;
      this.live = capacity;
    }
  }

  comp(name: string): Component {
    const c = this.comps.get(name);
    if (!c) throw new Error(`Unknown component: "${name}"`);
    return c;
  }

  has(name: string): boolean {
    return this.comps.has(name);
  }

  spawn(init: Record<string, number> | null, tick: number): number {
    let id: number;
    if (this.free.length > 0) {
      // Pop the lowest free id so reuse order is deterministic.
      id = this.free.shift() as number;
    } else {
      if (this.count >= this.capacity) return -1;
      id = this.count++;
    }

    this.alive[id] = 1;
    this.bornAt[id] = tick;
    this.live++;

    for (const c of this.comps.values()) {
      c.r[id] = c.init;
      if (c.doubleBuffered) c.w[id] = c.init;
    }
    if (init) {
      for (const k in init) {
        const c = this.comp(k);
        c.r[id] = init[k];
        if (c.doubleBuffered) c.w[id] = init[k];
      }
    }
    return id;
  }

  /**
   * Immediate removal. An eaten prey must not be edible again later in the
   * same tick, so we clear `alive` right away. The id itself only returns to
   * the free list at commit: reusing it mid-tick would let a newborn alias a
   * reference some other rule is still holding.
   */
  destroy(e: number): void {
    if (e < 0 || e >= this.capacity || !this.alive[e]) return;
    this.alive[e] = 0;
    this.live--;
    this.sidecar.delete(e);
    this.pendingFree.push(e);
  }

  /** An entity participates in rules only from the tick after it was born. */
  isActive(e: number, tick: number): boolean {
    return this.alive[e] === 1 && this.bornAt[e] < tick;
  }

  /** O(1). Scanning `alive` here made every discrete event O(entities). */
  liveCount(): number {
    return this.live;
  }

  beginTick(): void {
    for (const c of this.comps.values()) c.beginTick();
  }

  commit(): void {
    for (const c of this.comps.values()) c.commit();
    if (this.pendingFree.length) {
      for (const e of this.pendingFree) this.free.push(e);
      this.pendingFree.length = 0;
    }
    // Ascending, so id reuse order is deterministic across runs.
    this.free.sort((a, b) => a - b);
  }

  snapshot(): StoreSnapshot {
    const banks: Record<string, Bank[]> = {};
    for (const [name, c] of this.comps) banks[name] = c.snapshot();
    return {
      banks,
      alive: this.alive.slice(),
      bornAt: this.bornAt.slice(),
      count: this.count,
      live: this.live,
      free: this.free.slice(),
      pendingFree: this.pendingFree.slice(),
    };
  }

  restore(s: StoreSnapshot): void {
    for (const [name, c] of this.comps) c.restore(s.banks[name]);
    this.alive.set(s.alive);
    this.bornAt.set(s.bornAt);
    this.count = s.count;
    this.live = s.live;
    this.free = s.free.slice();
    this.pendingFree = s.pendingFree.slice();
  }
}

export interface StoreSnapshot {
  banks: Record<string, Bank[]>;
  alive: Uint8Array;
  bornAt: Int32Array;
  count: number;
  live: number;
  free: number[];
  pendingFree: number[];
}
