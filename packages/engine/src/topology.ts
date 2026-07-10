/**
 * The unifying abstraction.
 *
 * Grid neighbourhoods, continuous-space radius queries, and graph adjacency are
 * all answers to "who are my neighbours?". Every topology implements the same
 * interface, so `count(neighbors(moore(1)), alive)` is one code path for a Life
 * cell, a boid, and a graph node. Rules never learn which they're on.
 *
 * Beyond neighbourhoods, a topology *may* declare spatial capabilities:
 *
 *   position()       where an entity is, if anywhere
 *   withinRadiusAt() everything near a point  -> powers `within` and `nearest`
 *   raycast()        first thing along a ray  -> powers sensors
 *
 * A topology that cannot answer one of these throws, and the rule compiler
 * surfaces that as a clear error rather than a wrong number. Grids answer all
 * three (cells have centres); graphs answer only `position`, and only when the
 * nodes carry coordinates.
 *
 * Neighbour order is fixed and reproducible in every implementation; rule
 * results must never depend on hash-map or Set enumeration order.
 */

import { Registry } from './registry';
import type { ComponentStore } from './store';

export type NeighborQuery =
  | { kind: 'moore'; r?: number; wrap?: boolean }
  | { kind: 'vonneumann'; r?: number; wrap?: boolean }
  | { kind: 'radius'; r: number }
  | { kind: 'adjacency' }
  | { kind: 'all' };

/** Reusable output slot, so hot queries never allocate. */
export type Vec2 = { x: number; y: number };

export interface RayHit {
  /** Entity or cell struck, or -1. */
  entity: number;
  /** Distance travelled to the hit, or `maxDist` when nothing was hit. */
  dist: number;
}

export interface Topology {
  bind(store: ComponentStore): void;
  /** Called once per tick, before rules, for topologies that move. */
  rebuild(store: ComponentStore): void;

  /** Fill `out` with neighbour ids in deterministic order; return the count. */
  neighbors(e: number, q: NeighborQuery, out: number[]): number;

  /** Weighted out-edges. Graphs implement these; grids and agents do not. */
  edgeCount(e: number): number;
  edgeTarget(e: number, i: number): number;
  edgeWeight(e: number, i: number): number;

  /** Grid extent, or 0. Powers the reserved `@x` / `@y` refs. */
  readonly gridWidth: number;
  readonly gridHeight: number;

  /** Where is this entity? False when the topology has no notion of place. */
  position(e: number, out: Vec2): boolean;

  /** Entities within `r` of a point, ascending id, excluding `exclude`. */
  withinRadiusAt(x: number, y: number, r: number, out: number[], exclude: number): number;

  /** First entity along the ray for which `blocked` holds. */
  raycast(
    ox: number,
    oy: number,
    dx: number,
    dy: number,
    maxDist: number,
    blocked: (entity: number) => boolean,
    hit: RayHit,
  ): boolean;
}

/** How a topology is constructed from its serialized spec. */
export interface TopologyFactory {
  kind: string;
  create(spec: TopoSpecLike): Topology;
  /** Grids and graphs come pre-populated with one entity per cell/node. */
  fillsEntities?: boolean;
  /** Capacity implied by the spec, when the topology fixes it. */
  capacityOf?(spec: TopoSpecLike): number | undefined;
}

/** Structural view of a topology spec; the concrete shape belongs to its factory. */
export interface TopoSpecLike {
  kind: string;
  [key: string]: unknown;
}

export const topologies = new Registry<TopologyFactory>('topology');

const num = (v: unknown, fallback = 0): number => (typeof v === 'number' ? v : fallback);
const str = (v: unknown, fallback: string): string => (typeof v === 'string' ? v : fallback);

/** Shared handling of `all`, absent edges, and unsupported capabilities. */
export abstract class TopologyBase implements Topology {
  protected store!: ComponentStore;

  readonly gridWidth: number = 0;
  readonly gridHeight: number = 0;

  /** Scratch, so a radius query per entity per tick allocates nothing. */
  private readonly scratchPos: Vec2 = { x: 0, y: 0 };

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
    if (q.kind === 'radius') {
      const p = this.scratchPos;
      if (!this.position(e, p)) throw new Error(`${this.constructor.name} has no positions; 'within' is unavailable`);
      return this.withinRadiusAt(p.x, p.y, q.r, out, e);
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

  position(_e: number, _out: Vec2): boolean {
    return false;
  }

  withinRadiusAt(_x: number, _y: number, _r: number, _out: number[], _exclude: number): number {
    throw new Error(`${this.constructor.name} does not support radius queries`);
  }

  raycast(
    _ox: number,
    _oy: number,
    _dx: number,
    _dy: number,
    _maxDist: number,
    _blocked: (e: number) => boolean,
    _hit: RayHit,
  ): boolean {
    throw new Error(`${this.constructor.name} does not support raycast`);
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
 * by construction. A cell's position is its centre.
 */
export class GridTopology extends TopologyBase {
  override readonly gridWidth: number;
  override readonly gridHeight: number;

  constructor(
    readonly width: number,
    readonly height: number,
    readonly wrap = true,
  ) {
    super();
    this.gridWidth = width;
    this.gridHeight = height;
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

  /** Cell centres, so distances between adjacent cells are exactly 1. */
  override position(e: number, out: Vec2): boolean {
    if (e < 0 || e >= this.width * this.height) return false;
    out.x = (e % this.width) + 0.5;
    out.y = ((e / this.width) | 0) + 0.5;
    return true;
  }

  override withinRadiusAt(x: number, y: number, r: number, out: number[], exclude: number): number {
    const w = this.width;
    const h = this.height;
    const r2 = r * r;
    let n = 0;

    const x0 = Math.floor(x - r);
    const x1 = Math.floor(x + r);
    const y0 = Math.floor(y - r);
    const y1 = Math.floor(y + r);

    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        let cx = gx;
        let cy = gy;
        if (this.wrap) {
          cx = ((cx % w) + w) % w;
          cy = ((cy % h) + h) % h;
        } else if (cx < 0 || cx >= w || cy < 0 || cy >= h) {
          continue;
        }
        const id = cy * w + cx;
        if (id === exclude) continue;
        // Measure to the *unwrapped* centre so a wrapped cell is not counted
        // at its far-side distance.
        const ddx = gx + 0.5 - x;
        const ddy = gy + 0.5 - y;
        if (ddx * ddx + ddy * ddy <= r2) out[n++] = id;
      }
    }

    out.length = n;
    out.sort((a, b) => a - b);
    return n;
  }

  /**
   * Amanatides & Woo voxel traversal. Pure arithmetic, so it replays exactly.
   * Never wraps: a ray leaving the lattice simply stops.
   */
  override raycast(
    ox: number,
    oy: number,
    dx: number,
    dy: number,
    maxDist: number,
    blocked: (e: number) => boolean,
    hit: RayHit,
  ): boolean {
    hit.entity = -1;
    hit.dist = maxDist;

    const len = Math.hypot(dx, dy);
    if (len === 0) return false;
    const nx = dx / len;
    const ny = dy / len;

    let cx = Math.floor(ox);
    let cy = Math.floor(oy);
    const stepX = nx > 0 ? 1 : -1;
    const stepY = ny > 0 ? 1 : -1;

    const invX = nx !== 0 ? Math.abs(1 / nx) : Infinity;
    const invY = ny !== 0 ? Math.abs(1 / ny) : Infinity;

    let tMaxX = nx !== 0 ? ((nx > 0 ? cx + 1 - ox : ox - cx) * invX) : Infinity;
    let tMaxY = ny !== 0 ? ((ny > 0 ? cy + 1 - oy : oy - cy) * invY) : Infinity;

    let t = 0;
    // Bound the walk: a ray cannot cross more cells than its length in cells.
    const limit = Math.ceil(maxDist) * 2 + 2;
    for (let i = 0; i < limit; i++) {
      if (cx >= 0 && cx < this.width && cy >= 0 && cy < this.height) {
        const id = cy * this.width + cx;
        if (t > 0 && blocked(id)) {
          hit.entity = id;
          hit.dist = t;
          return true;
        }
      } else if (t > 0) {
        return false; // left the lattice
      }

      if (tMaxX < tMaxY) {
        t = tMaxX;
        tMaxX += invX;
        cx += stepX;
      } else {
        t = tMaxY;
        tMaxY += invY;
        cy += stepY;
      }
      if (t > maxDist) return false;
    }
    return false;
  }
}

/**
 * Uniform bucket grid over continuous 2D space, rebuilt each tick.
 * Binning walks entities in ascending id order and the returned neighbour list
 * is sorted, so radius queries are reproducible run to run.
 */
export class SpaceTopology extends TopologyBase {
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
  private cacheEntity = new Int32Array(SpaceTopology.SLOTS).fill(-1);
  private cacheRadius = new Float64Array(SpaceTopology.SLOTS);
  private cacheCount = new Int32Array(SpaceTopology.SLOTS);
  private cacheList: number[][] = Array.from({ length: SpaceTopology.SLOTS }, () => []);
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
    this.cacheable = store.comp(this.posX).doubleBuffered && store.comp(this.posY).doubleBuffered;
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

  override position(e: number, out: Vec2): boolean {
    if (e < 0 || e >= this.store.capacity) return false;
    out.x = this.store.comp(this.posX).r[e];
    out.y = this.store.comp(this.posY).r[e];
    return true;
  }

  protected query(e: number, q: NeighborQuery, _out: number[]): number {
    throw new Error(`SpaceTopology cannot answer '${q.kind}'; use within(r) or all()`);
  }

  override neighbors(e: number, q: NeighborQuery, out: number[]): number {
    // Memoised radius queries need the entity id, so intercept before the base
    // class turns the query into a bare point.
    if (q.kind === 'radius' && this.cacheable) {
      for (let s = 0; s < SpaceTopology.SLOTS; s++) {
        if (this.cacheEntity[s] === e && this.cacheRadius[s] === q.r) {
          const list = this.cacheList[s];
          const n = this.cacheCount[s];
          for (let i = 0; i < n; i++) out[i] = list[i];
          out.length = n;
          return n;
        }
      }
      const n = super.neighbors(e, q, out);
      const s = this.cacheSlot;
      this.cacheSlot = (s + 1) % SpaceTopology.SLOTS;
      const list = this.cacheList[s];
      for (let i = 0; i < n; i++) list[i] = out[i];
      this.cacheEntity[s] = e;
      this.cacheRadius[s] = q.r;
      this.cacheCount[s] = n;
      return n;
    }
    return super.neighbors(e, q, out);
  }

  override withinRadiusAt(x: number, y: number, r: number, out: number[], exclude: number): number {
    const xs = this.store.comp(this.posX).r;
    const ys = this.store.comp(this.posY).r;
    const r2 = r * r;

    const span = Math.ceil(r / this.cellSize);
    const cx = Math.floor(x / this.cellSize);
    const cy = Math.floor(y / this.cellSize);

    let n = 0;
    for (let gy = cy - span; gy <= cy + span; gy++) {
      if (gy < 0 || gy >= this.rows) continue;
      for (let gx = cx - span; gx <= cx + span; gx++) {
        if (gx < 0 || gx >= this.cols) continue;
        for (let o = this.head[gy * this.cols + gx]; o !== -1; o = this.next[o]) {
          if (o === exclude) continue;
          const dx = xs[o] - x;
          const dy = ys[o] - y;
          if (dx * dx + dy * dy <= r2) out[n++] = o;
        }
      }
    }
    // Bucket chains are LIFO; sort so argmin/argmax tie-breaks are stable.
    out.length = n;
    out.sort((a, b) => a - b);
    return n;
  }

  /**
   * March the ray in fixed steps and probe a small disc at each sample. Step
   * and probe are derived from `cellSize`, so the result depends only on the
   * spec -- not on floating-point luck.
   */
  override raycast(
    ox: number,
    oy: number,
    dx: number,
    dy: number,
    maxDist: number,
    blocked: (e: number) => boolean,
    hit: RayHit,
  ): boolean {
    hit.entity = -1;
    hit.dist = maxDist;

    const len = Math.hypot(dx, dy);
    if (len === 0) return false;
    const nx = dx / len;
    const ny = dy / len;

    const step = this.cellSize / 4;
    const probe = step;
    const scratch: number[] = [];
    const xs = this.store.comp(this.posX).r;
    const ys = this.store.comp(this.posY).r;

    for (let t = step; t <= maxDist; t += step) {
      const px = ox + nx * t;
      const py = oy + ny * t;
      const n = this.withinRadiusAt(px, py, probe, scratch, -1);

      // Ascending ids from withinRadiusAt; pick the closest to the origin so
      // two candidates in one probe resolve deterministically by geometry.
      let best = -1;
      let bestD = Infinity;
      for (let i = 0; i < n; i++) {
        const o = scratch[i];
        if (!blocked(o)) continue;
        const d = Math.hypot(xs[o] - ox, ys[o] - oy);
        if (d < bestD) {
          bestD = d;
          best = o;
        }
      }
      if (best !== -1) {
        hit.entity = best;
        hit.dist = bestD;
        return true;
      }
    }
    return false;
  }
}

/** Kept for source compatibility with the pre-plugin engine. */
export { SpaceTopology as SpatialHashTopology };

export interface GraphEdge {
  u: number;
  v: number;
  w?: number;
}

/**
 * Compressed sparse row adjacency. Cache-local, immutable order, and
 * `edges(e)` is a slice. Serves BFS / Dijkstra / A* and packet routing.
 */
export class GraphTopology extends TopologyBase {
  readonly rowStart: Int32Array;
  readonly colIdx: Int32Array;
  readonly weight: Float64Array;

  /** Set when nodes carry coordinates, which A* and the renderer both want. */
  private hasCoords = false;

  constructor(
    nodeCount: number,
    edges: GraphEdge[],
    directed = false,
    readonly posX = 'px',
    readonly posY = 'py',
  ) {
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

  override bind(store: ComponentStore): void {
    super.bind(store);
    this.hasCoords = store.has(this.posX) && store.has(this.posY);
  }

  protected query(e: number, q: NeighborQuery, out: number[]): number {
    if (q.kind !== 'adjacency') throw new Error(`GraphTopology cannot answer '${q.kind}'`);
    let n = 0;
    for (let i = this.rowStart[e]; i < this.rowStart[e + 1]; i++) out[n++] = this.colIdx[i];
    return n;
  }

  override position(e: number, out: Vec2): boolean {
    if (!this.hasCoords) return false;
    out.x = this.store.comp(this.posX).r[e];
    out.y = this.store.comp(this.posY).r[e];
    return true;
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

// ---------------------------------------------------------------- built-ins
//
// Registered exactly the way a plugin registers its own. The core imports no
// simulation; it only knows these four kinds because they asked to exist.

topologies
  .register('grid', {
    kind: 'grid',
    fillsEntities: true,
    capacityOf: (s) => num(s.width) * num(s.height),
    create: (s) => new GridTopology(num(s.width), num(s.height), s.wrap !== false),
  })
  .register('space', {
    kind: 'space',
    create: (s) =>
      new SpaceTopology(num(s.width), num(s.height), num(s.cellSize, 32), str(s.posX, 'x'), str(s.posY, 'y')),
  })
  .register('graph', {
    kind: 'graph',
    fillsEntities: true,
    capacityOf: (s) => num(s.nodeCount),
    create: (s) =>
      new GraphTopology(
        num(s.nodeCount),
        (s.edges as GraphEdge[]) ?? [],
        s.directed === true,
        str(s.posX, 'px'),
        str(s.posY, 'py'),
      ),
  })
  .register('none', {
    kind: 'none',
    create: () => new NullTopology(),
  });

/**
 * The pre-plugin engine called this kind `spatialhash`. Serialized simulations
 * in the gallery still say so, and they must keep loading.
 */
topologies.register('spatialhash', { ...topologies.get('space'), kind: 'spatialhash' });
