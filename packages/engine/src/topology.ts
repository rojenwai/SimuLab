/**
 * The unifying abstraction.
 *
 * Grid neighborhoods, continuous-space radius queries, and graph adjacency are
 * all answers to "who are my neighbors?". Every topology implements the same
 * interface, so `reduce(count, neighbors(self), alive)` is one code path for a
 * Life cell, a boid, and a graph node. Rules never learn which they're on.
 *
 * Neighbor order is fixed and reproducible in every implementation; rule
 * results must never depend on hash-map or Set enumeration order.
 */

import type { ComponentStore } from './store.js';

export type NeighborQuery =
  | { kind: 'moore'; r?: number; wrap?: boolean }
  | { kind: 'vonneumann'; r?: number; wrap?: boolean }
  | { kind: 'radius'; r: number }
  | { kind: 'adjacency' }
  | { kind: 'all' };

export interface Topology {
  /** Fill `out` with neighbor ids in deterministic order; return the count. */
  neighbors(e: number, q: NeighborQuery, out: number[]): number;

  /** Weighted out-edges. Graphs implement these; grids and agents do not. */
  edgeCount(e: number): number;
  edgeTarget(e: number, i: number): number;
  edgeWeight(e: number, i: number): number;

  /** Called once per tick, before rules, for topologies that move. */
  rebuild(store: ComponentStore): void;

  bind(store: ComponentStore): void;
}

/** Shared handling of `all` (every live entity but self) and absent edges. */
abstract class TopologyBase implements Topology {
  protected store!: ComponentStore;

  bind(store: ComponentStore): void {
    this.store = store;
  }

  neighbors(e: number, q: NeighborQuery, out: number[]): number {
    if (q.kind === 'all') {
      let n = 0;
      const { alive, count } = this.store;
      for (let i = 0; i < count; i++) {
        if (i !== e && alive[i]) out[n++] = i;
      }
      return n;
    }
    return this.query(e, q, out);
  }

  protected abstract query(e: number, q: NeighborQuery, out: number[]): number;

  edgeCount(_e: number): number {
    return 0;
  }
  edgeTarget(_e: number, _i: number): number {
    return -1;
  }
  edgeWeight(_e: number, _i: number): number {
    return 0;
  }
  rebuild(_store: ComponentStore): void {
    /* static by default */
  }
}

/** Entities live in global scope only; used by scheduling models. */
export class NullTopology extends TopologyBase {
  protected query(_e: number, q: NeighborQuery, _out: number[]): number {
    throw new Error(`NullTopology supports only 'all' queries, got '${q.kind}'`);
  }
}

/**
 * Row-major grid. Entity id === cell index, so no per-cell allocation.
 * Offsets are enumerated in a fixed order, making queries deterministic
 * by construction.
 */
export class GridTopology extends TopologyBase {
  constructor(
    readonly width: number,
    readonly height: number,
    readonly wrap = true,
  ) {
    super();
  }

  protected query(e: number, q: NeighborQuery, out: number[]): number {
    const r = ('r' in q && q.r) || 1;
    const wrap = ('wrap' in q && q.wrap !== undefined ? q.wrap : this.wrap) as boolean;
    const w = this.width;
    const h = this.height;
    const cx = e % w;
    const cy = (e / w) | 0;
    const vn = q.kind === 'vonneumann';

    // Fast paths for the two neighbourhoods every cellular automaton uses.
    // Same row-major order as the general loop below, computed with branches
    // instead of two modulos per neighbour.
    if (r === 1 && wrap) {
      const xl = cx > 0 ? cx - 1 : w - 1;
      const xr = cx < w - 1 ? cx + 1 : 0;
      const yu = (cy > 0 ? cy - 1 : h - 1) * w;
      const yc = cy * w;
      const yd = (cy < h - 1 ? cy + 1 : 0) * w;

      if (q.kind === 'moore') {
        out[0] = yu + xl; out[1] = yu + cx; out[2] = yu + xr;
        out[3] = yc + xl; /* self */        out[4] = yc + xr;
        out[5] = yd + xl; out[6] = yd + cx; out[7] = yd + xr;
        return 8;
      }
      if (vn) {
        out[0] = yu + cx;
        out[1] = yc + xl;
        out[2] = yc + xr;
        out[3] = yd + cx;
        return 4;
      }
    }

    let n = 0;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx === 0 && dy === 0) continue;
        if (vn && Math.abs(dx) + Math.abs(dy) > r) continue;

        let x = cx + dx;
        let y = cy + dy;
        if (wrap) {
          x = ((x % w) + w) % w;
          y = ((y % h) + h) % h;
        } else if (x < 0 || x >= w || y < 0 || y >= h) {
          continue;
        }
        out[n++] = y * w + x;
      }
    }
    return n;
  }
}

/**
 * Uniform bucket grid over continuous 2D space, rebuilt each tick.
 * Binning walks entities in ascending id order and the returned neighbor list
 * is sorted, so radius queries are reproducible run to run.
 */
export class SpatialHashTopology extends TopologyBase {
  private readonly cols: number;
  private readonly rows: number;
  private readonly head: Int32Array;
  private next: Int32Array;

  /**
   * A flocking rule asks for the same neighbourhood several times per tick
   * (separation, alignment, cohesion) at only one or two distinct radii, so a
   * tiny per-(entity, radius) memo removes most of the scans.
   *
   * It is only sound while nothing moves mid-tick. That holds exactly when the
   * position components are double-buffered: rules then read a frozen bank and
   * write the other one. We detect that at bind time rather than assume it --
   * with in-place positions the memo is disabled and every query rescans.
   */
  private static readonly SLOTS = 4;
  private cacheEntity = new Int32Array(SpatialHashTopology.SLOTS).fill(-1);
  private cacheRadius = new Float64Array(SpatialHashTopology.SLOTS);
  private cacheCount = new Int32Array(SpatialHashTopology.SLOTS);
  private cacheList: number[][] = Array.from({ length: SpatialHashTopology.SLOTS }, () => []);
  private cacheSlot = 0;
  private cacheable = false;

  constructor(
    readonly width: number,
    readonly height: number,
    readonly cellSize: number,
    readonly posX = 'x',
    readonly posY = 'y',
  ) {
    super();
    this.cols = Math.max(1, Math.ceil(width / cellSize));
    this.rows = Math.max(1, Math.ceil(height / cellSize));
    this.head = new Int32Array(this.cols * this.rows);
    this.next = new Int32Array(0);
  }

  override bind(store: ComponentStore): void {
    super.bind(store);
    this.cacheable =
      store.comp(this.posX).doubleBuffered && store.comp(this.posY).doubleBuffered;
  }

  private bucket(x: number, y: number): number {
    let cx = Math.floor(x / this.cellSize);
    let cy = Math.floor(y / this.cellSize);
    cx = cx < 0 ? 0 : cx >= this.cols ? this.cols - 1 : cx;
    cy = cy < 0 ? 0 : cy >= this.rows ? this.rows - 1 : cy;
    return cy * this.cols + cx;
  }

  override rebuild(store: ComponentStore): void {
    if (this.next.length < store.capacity) this.next = new Int32Array(store.capacity);
    this.head.fill(-1);
    // Everything may have moved; the memo is only valid within one tick.
    this.cacheEntity.fill(-1);

    const xs = store.comp(this.posX).r;
    const ys = store.comp(this.posY).r;
    const { alive, count } = store;

    for (let e = 0; e < count; e++) {
      if (!alive[e]) continue;
      const b = this.bucket(xs[e], ys[e]);
      this.next[e] = this.head[b];
      this.head[b] = e;
    }
  }

  protected query(e: number, q: NeighborQuery, out: number[]): number {
    if (q.kind !== 'radius') throw new Error(`SpatialHashTopology cannot answer '${q.kind}'`);

    if (this.cacheable) {
      for (let s = 0; s < SpatialHashTopology.SLOTS; s++) {
        if (this.cacheEntity[s] === e && this.cacheRadius[s] === q.r) {
          const list = this.cacheList[s];
          const n = this.cacheCount[s];
          for (let i = 0; i < n; i++) out[i] = list[i];
          out.length = n;
          return n;
        }
      }
    }

    const xs = this.store.comp(this.posX).r;
    const ys = this.store.comp(this.posY).r;
    const ex = xs[e];
    const ey = ys[e];
    const r = q.r;
    const r2 = r * r;

    const span = Math.ceil(r / this.cellSize);
    const cx = Math.floor(ex / this.cellSize);
    const cy = Math.floor(ey / this.cellSize);

    let n = 0;
    for (let gy = cy - span; gy <= cy + span; gy++) {
      if (gy < 0 || gy >= this.rows) continue;
      for (let gx = cx - span; gx <= cx + span; gx++) {
        if (gx < 0 || gx >= this.cols) continue;
        for (let o = this.head[gy * this.cols + gx]; o !== -1; o = this.next[o]) {
          if (o === e) continue;
          const dx = xs[o] - ex;
          const dy = ys[o] - ey;
          if (dx * dx + dy * dy <= r2) out[n++] = o;
        }
      }
    }
    // Bucket chains are LIFO; sort so argmin/argmax tie-breaks are stable.
    out.length = n;
    out.sort((a, b) => a - b);

    if (this.cacheable) {
      const s = this.cacheSlot;
      this.cacheSlot = (s + 1) % SpatialHashTopology.SLOTS;
      const list = this.cacheList[s];
      for (let i = 0; i < n; i++) list[i] = out[i];
      this.cacheEntity[s] = e;
      this.cacheRadius[s] = r;
      this.cacheCount[s] = n;
    }
    return n;
  }
}

export interface GraphEdge {
  u: number;
  v: number;
  w?: number;
}

/**
 * Compressed sparse row adjacency. Cache-local, immutable order, and
 * `edges(e)` is a slice. Serves BFS / Dijkstra / A*.
 */
export class GraphTopology extends TopologyBase {
  readonly rowStart: Int32Array;
  readonly colIdx: Int32Array;
  readonly weight: Float64Array;

  constructor(nodeCount: number, edges: GraphEdge[], directed = false) {
    super();
    const expanded: GraphEdge[] = [];
    for (const e of edges) {
      expanded.push({ u: e.u, v: e.v, w: e.w ?? 1 });
      if (!directed) expanded.push({ u: e.v, v: e.u, w: e.w ?? 1 });
    }

    const deg = new Int32Array(nodeCount);
    for (const e of expanded) deg[e.u]++;

    this.rowStart = new Int32Array(nodeCount + 1);
    for (let i = 0; i < nodeCount; i++) this.rowStart[i + 1] = this.rowStart[i] + deg[i];

    this.colIdx = new Int32Array(expanded.length);
    this.weight = new Float64Array(expanded.length);

    const cursor = this.rowStart.slice(0, nodeCount);
    // Insert in input order so adjacency order is stable and reproducible.
    for (const e of expanded) {
      const at = cursor[e.u]++;
      this.colIdx[at] = e.v;
      this.weight[at] = e.w ?? 1;
    }
  }

  protected query(e: number, q: NeighborQuery, out: number[]): number {
    if (q.kind !== 'adjacency') throw new Error(`GraphTopology cannot answer '${q.kind}'`);
    let n = 0;
    for (let i = this.rowStart[e]; i < this.rowStart[e + 1]; i++) out[n++] = this.colIdx[i];
    return n;
  }

  override edgeCount(e: number): number {
    return this.rowStart[e + 1] - this.rowStart[e];
  }
  override edgeTarget(e: number, i: number): number {
    return this.colIdx[this.rowStart[e] + i];
  }
  override edgeWeight(e: number, i: number): number {
    return this.weight[this.rowStart[e] + i];
  }
}
