/**
 * IR -> closure compiler.
 *
 * Rules are compiled once into nested closures that capture their Component
 * objects directly, so the per-entity cost is arithmetic and property loads,
 * not AST dispatch. Tree-walking the IR per entity per tick would not survive
 * the 100k-entity target.
 *
 * Component banks swap every commit, so closures capture the *Component*
 * (stable) and index `comp.r` / `comp.w` (swapped), never a raw array.
 */

import type { Component } from '../store';
import type { NeighborQuery, RayHit, Vec2 } from '../topology';
import type { Action, Expr, LValue, NeighborQueryIR, SetExpr } from './types';
import type { World } from '../world';

export interface Ctx {
  self: number;
  other: number;
  locals: Record<string, number>;
  world: World;
}

export type NumFn = (c: Ctx) => number;
export type VoidFn = (c: Ctx) => void;

const TRUE = 1;
const FALSE = 0;

function toQuery(q: NeighborQueryIR): NeighborQuery {
  return q as NeighborQuery;
}

export class Compiler {
  constructor(private readonly world: World) {}

  private comp(name: string): Component {
    return this.world.store.comp(name);
  }

  // ---------------------------------------------------------------- expressions

  compileExpr(e: Expr): NumFn {
    switch (e.k) {
      case 'lit': {
        const v = typeof e.v === 'boolean' ? (e.v ? TRUE : FALSE) : e.v;
        return () => v;
      }

      case 'ref':
        return this.compileRef(e.scope, e.name);

      case 'at': {
        const c = this.comp(e.name);
        const idx = this.compileExpr(e.e);
        const cap = this.world.store.capacity;
        return (ctx) => {
          const i = idx(ctx) | 0;
          return i >= 0 && i < cap ? c.r[i] : 0;
        };
      }

      case 'arr': {
        const name = e.name;
        const idx = this.compileExpr(e.idx);
        const world = this.world;
        return (ctx) => {
          const a = world.arrays[name];
          const i = idx(ctx) | 0;
          return i >= 0 && i < a.length ? a[i] : 0;
        };
      }

      case 'unop': {
        const a = this.compileExpr(e.a);
        return e.op === 'neg' ? (c) => -a(c) : (c) => (a(c) ? FALSE : TRUE);
      }

      case 'binop':
        return this.compileBinop(e.op, this.compileExpr(e.a), this.compileExpr(e.b));

      case 'call':
        return this.compileCall(e.fn, e.args.map((a) => this.compileExpr(a)));

      case 'cond': {
        const c = this.compileExpr(e.c);
        const t = this.compileExpr(e.t);
        const f = this.compileExpr(e.e);
        return (ctx) => (c(ctx) ? t(ctx) : f(ctx));
      }

      case 'reduce':
        return this.compileReduce(e);

      case 'dist':
        return this.compileDist(e);

      case 'nearest':
        return this.compileNearest(e);

      case 'raycast':
        return this.compileRaycast(e);
    }
  }

  // ------------------------------------------------------------ spatial queries

  private compileDist(e: Extract<Expr, { k: 'dist' }>): NumFn {
    const topo = this.world.topology;
    const a = this.compileExpr(e.a);
    const b = this.compileExpr(e.b);
    const pa: Vec2 = { x: 0, y: 0 };
    const pb: Vec2 = { x: 0, y: 0 };

    return (c) => {
      if (!topo.position(a(c) | 0, pa) || !topo.position(b(c) | 0, pb)) return -1;
      return Math.hypot(pa.x - pb.x, pa.y - pb.y);
    };
  }

  private compileNearest(e: Extract<Expr, { k: 'nearest' }>): NumFn {
    const topo = this.world.topology;
    const radius = this.compileExpr(e.r);
    const pred = e.pred ? this.compileExpr(e.pred) : null;
    const scratch: number[] = [];
    const self: Vec2 = { x: 0, y: 0 };
    const at: Vec2 = { x: 0, y: 0 };

    return (c) => {
      if (!topo.position(c.self, self)) return -1;
      const n = topo.withinRadiusAt(self.x, self.y, radius(c), scratch, c.self);

      const savedOther = c.other;
      let best = -1;
      let bestD = Infinity;
      for (let i = 0; i < n; i++) {
        const o = scratch[i];
        c.other = o;
        if (pred && !pred(c)) continue;
        if (!topo.position(o, at)) continue;
        const d = Math.hypot(at.x - self.x, at.y - self.y);
        // Strict `<` keeps the lowest id on exact ties; scratch is ascending.
        if (d < bestD) {
          bestD = d;
          best = o;
        }
      }
      c.other = savedOther;
      return best;
    };
  }

  private compileRaycast(e: Extract<Expr, { k: 'raycast' }>): NumFn {
    const topo = this.world.topology;
    const dx = this.compileExpr(e.dx);
    const dy = this.compileExpr(e.dy);
    const maxDist = this.compileExpr(e.maxDist);
    const blocked = this.compileExpr(e.blocked);
    const wantEntity = e.ret === 'entity';

    const origin: Vec2 = { x: 0, y: 0 };
    const hit: RayHit = { entity: -1, dist: 0 };

    return (c) => {
      if (!topo.position(c.self, origin)) return wantEntity ? -1 : 0;
      const max = maxDist(c);

      // `blocked` reads `other`, so bind it per candidate and restore after.
      const savedOther = c.other;
      const test = (entity: number): boolean => {
        c.other = entity;
        return blocked(c) !== 0;
      };

      topo.raycast(origin.x, origin.y, dx(c), dy(c), max, test, hit);
      c.other = savedOther;

      return wantEntity ? hit.entity : hit.dist;
    };
  }

  private compileRef(scope: string, name: string): NumFn {
    const world = this.world;

    if (scope === 'global') {
      switch (name) {
        case '@tick':
          return () => world.tick;
        case '@time':
          return () => world.time;
        case '@count':
          return () => world.store.liveCount();
        default:
          return () => world.globals[name] ?? 0;
      }
    }

    if (scope === 'local') {
      return (c) => c.locals[name] ?? 0;
    }

    // Specialised per scope rather than routed through a `pick` closure: this
    // is the innermost read in every rule, and one extra call per access is
    // roughly a doubling of neighbourhood-scan cost.
    const isSelf = scope === 'self';

    switch (name) {
      case '@id':
        return isSelf ? (c) => c.self : (c) => c.other;
      // Lets a rule skip entities destroyed earlier in this same tick, e.g. so
      // one predator cannot eat the same prey twice.
      case '@alive': {
        const alive = world.store.alive;
        return isSelf
          ? (c) => (c.self >= 0 ? alive[c.self] : 0)
          : (c) => (c.other >= 0 ? alive[c.other] : 0);
      }
      case '@x': {
        const w = world.gridWidth;
        return isSelf ? (c) => c.self % w : (c) => c.other % w;
      }
      case '@y': {
        const w = world.gridWidth;
        return isSelf ? (c) => (c.self / w) | 0 : (c) => (c.other / w) | 0;
      }
      default: {
        const comp = this.comp(name);
        return isSelf ? (c) => comp.r[c.self] : (c) => comp.r[c.other];
      }
    }
  }

  private compileBinop(op: string, a: NumFn, b: NumFn): NumFn {
    switch (op) {
      case 'add': return (c) => a(c) + b(c);
      case 'sub': return (c) => a(c) - b(c);
      case 'mul': return (c) => a(c) * b(c);
      case 'div': return (c) => { const d = b(c); return d === 0 ? 0 : a(c) / d; };
      case 'mod': return (c) => { const d = b(c); return d === 0 ? 0 : ((a(c) % d) + d) % d; };
      case 'pow': return (c) => Math.pow(a(c), b(c));
      case 'eq':  return (c) => (a(c) === b(c) ? TRUE : FALSE);
      case 'neq': return (c) => (a(c) !== b(c) ? TRUE : FALSE);
      case 'lt':  return (c) => (a(c) < b(c) ? TRUE : FALSE);
      case 'lte': return (c) => (a(c) <= b(c) ? TRUE : FALSE);
      case 'gt':  return (c) => (a(c) > b(c) ? TRUE : FALSE);
      case 'gte': return (c) => (a(c) >= b(c) ? TRUE : FALSE);
      // Short-circuit, so `and(alive, expensive())` skips the right side.
      case 'and': return (c) => (a(c) ? (b(c) ? TRUE : FALSE) : FALSE);
      case 'or':  return (c) => (a(c) ? TRUE : b(c) ? TRUE : FALSE);
      default: throw new Error(`Unknown binop: ${op}`);
    }
  }

  private compileCall(fn: string, args: NumFn[]): NumFn {
    const world = this.world;
    switch (fn) {
      case 'sqrt':  return (c) => Math.sqrt(args[0](c));
      case 'abs':   return (c) => Math.abs(args[0](c));
      case 'floor': return (c) => Math.floor(args[0](c));
      case 'ceil':  return (c) => Math.ceil(args[0](c));
      case 'round': return (c) => Math.round(args[0](c));
      case 'sign':  return (c) => Math.sign(args[0](c));
      case 'min':   return (c) => { let m = Infinity; for (const a of args) m = Math.min(m, a(c)); return m; };
      case 'max':   return (c) => { let m = -Infinity; for (const a of args) m = Math.max(m, a(c)); return m; };
      case 'hypot': return (c) => Math.sqrt(args[0](c) ** 2 + args[1](c) ** 2);
      case 'clamp': return (c) => Math.min(Math.max(args[0](c), args[1](c)), args[2](c));
      // The only source of randomness; seeded, never Math.random.
      case 'random': return () => world.rng.nextFloat();
      default: throw new Error(`Unknown call: ${fn}`);
    }
  }

  /**
   * Aggregate over a neighbor set or edge list.
   *
   * Each compiled reduce node owns a private scratch buffer. Nested reduces sit
   * on different nodes so they never share one; a node cannot recurse into
   * itself in this IR.
   */
  private compileReduce(e: Extract<Expr, { k: 'reduce' }>): NumFn {
    const iter = this.compileSet(e.over);
    const pred = e.pred ? this.compileExpr(e.pred) : null;
    const select = e.select ? this.compileExpr(e.select) : null;
    const op = e.op;
    const scratch: number[] = [];
    const weights: number[] = [];

    // Only edge sets bind `@w`. Writing `locals['@w']` during a neighbourhood
    // scan is a property store per element on the hottest loop we have, so the
    // no-weights variants below omit it entirely.
    const hasW = e.over.k === 'edges';

    /** Bind `@w` only for edge sets. */
    const bindW = (c: Ctx, i: number): void => {
      if (hasW) c.locals['@w'] = weights[i];
    };

    switch (op) {
      case 'count': {
        // `count(neighbors(...))` with no predicate is just the neighbour count.
        if (!pred) return (c) => iter(c, scratch, weights);
        return (c) => {
          const n = iter(c, scratch, weights);
          const so = c.other;
          let cnt = 0;
          for (let i = 0; i < n; i++) {
            c.other = scratch[i];
            bindW(c, i);
            if (pred(c)) cnt++;
          }
          c.other = so;
          return cnt;
        };
      }

      case 'any':
        return (c) => {
          const n = iter(c, scratch, weights);
          const so = c.other;
          let found = FALSE;
          for (let i = 0; i < n; i++) {
            c.other = scratch[i];
            bindW(c, i);
            if (!pred || pred(c)) { found = TRUE; break; }
          }
          c.other = so;
          return found;
        };

      case 'all':
        return (c) => {
          const n = iter(c, scratch, weights);
          const so = c.other;
          let ok = TRUE;
          for (let i = 0; i < n; i++) {
            c.other = scratch[i];
            bindW(c, i);
            if (pred && !pred(c)) { ok = FALSE; break; }
          }
          c.other = so;
          return ok;
        };

      case 'sum':
        return (c) => {
          const n = iter(c, scratch, weights);
          const so = c.other;
          let acc = 0;
          for (let i = 0; i < n; i++) {
            c.other = scratch[i];
            bindW(c, i);
            if (!pred || pred(c)) acc += select ? select(c) : 1;
          }
          c.other = so;
          return acc;
        };

      case 'avg':
        return (c) => {
          const n = iter(c, scratch, weights);
          const so = c.other;
          let acc = 0;
          let cnt = 0;
          for (let i = 0; i < n; i++) {
            c.other = scratch[i];
            bindW(c, i);
            if (!pred || pred(c)) { acc += select ? select(c) : 1; cnt++; }
          }
          c.other = so;
          return cnt === 0 ? 0 : acc / cnt;
        };

      case 'min':
      case 'max': {
        const isMin = op === 'min';
        return (c) => {
          const n = iter(c, scratch, weights);
          const so = c.other;
          let acc = 0;
          let cnt = 0;
          for (let i = 0; i < n; i++) {
            c.other = scratch[i];
            bindW(c, i);
            if (pred && !pred(c)) continue;
            const v = select ? select(c) : 0;
            acc = cnt === 0 ? v : isMin ? Math.min(acc, v) : Math.max(acc, v);
            cnt++;
          }
          c.other = so;
          return cnt === 0 ? 0 : acc;
        };
      }

      case 'argmin':
      case 'argmax': {
        const isMin = op === 'argmin';
        return (c) => {
          const n = iter(c, scratch, weights);
          const so = c.other;
          let best = isMin ? Infinity : -Infinity;
          let bestId = -1;
          for (let i = 0; i < n; i++) {
            c.other = scratch[i];
            bindW(c, i);
            if (pred && !pred(c)) continue;
            const v = select ? select(c) : 0;
            // Strict comparison keeps the lowest entity id on ties, because
            // every topology yields neighbours in ascending order.
            if (isMin ? v < best : v > best) { best = v; bestId = c.other; }
          }
          c.other = so;
          return bestId;
        };
      }
    }
  }

  /** Returns a filler that populates `out` (and `weights` for edges). */
  private compileSet(s: SetExpr): (c: Ctx, out: number[], weights: number[]) => number {
    // The topology is fixed for the life of the world; hoist it out of the call.
    const topo = this.world.topology;

    if (s.k === 'neighbors') {
      const q = toQuery(s.query);
      const of = s.of ? this.compileExpr(s.of) : null;
      if (!of) return (c, out) => topo.neighbors(c.self, q, out);
      return (c, out) => topo.neighbors(of(c) | 0, q, out);
    }

    const of = s.of ? this.compileExpr(s.of) : null;
    return (c, out, weights) => {
      const e = of ? of(c) | 0 : c.self;
      const n = topo.edgeCount(e);
      out.length = n;
      weights.length = n;
      for (let i = 0; i < n; i++) {
        out[i] = topo.edgeTarget(e, i);
        weights[i] = topo.edgeWeight(e, i);
      }
      return n;
    };
  }

  // ------------------------------------------------------------------- actions

  compileBody(actions: Action[]): VoidFn {
    const fns = actions.map((a) => this.compileAction(a));
    if (fns.length === 1) return fns[0];
    return (c) => {
      for (let i = 0; i < fns.length; i++) fns[i](c);
    };
  }

  private compileAction(a: Action): VoidFn {
    const world = this.world;

    switch (a.k) {
      case 'set': {
        const value = this.compileExpr(a.value);
        return this.compileWrite(a.target, (c) => value(c), false);
      }

      case 'add': {
        const delta = this.compileExpr(a.delta);
        return this.compileWrite(a.target, (c) => delta(c), true);
      }

      case 'let': {
        const value = this.compileExpr(a.value);
        const name = a.name;
        return (c) => { c.locals[name] = value(c); };
      }

      case 'spawn': {
        const keys = Object.keys(a.components);
        const vals = keys.map((k) => this.compileExpr(a.components[k]));
        return (c) => {
          const init: Record<string, number> = {};
          for (let i = 0; i < keys.length; i++) init[keys[i]] = vals[i](c);
          const id = world.store.spawn(init, world.tick);
          c.locals['@spawned'] = id;
          if (id >= 0) {
            world.metrics.spawns++;
            if (world.bus.has('spawn')) world.bus.emit('spawn', { entity: id, tick: world.tick });
          }
        };
      }

      case 'destroy': {
        const e = this.compileExpr(a.e);
        return (c) => {
          const id = e(c) | 0;
          if (id >= 0 && world.store.alive[id]) {
            world.store.destroy(id);
            world.metrics.destroys++;
            if (world.bus.has('destroy')) world.bus.emit('destroy', { entity: id, tick: world.tick });
          }
        };
      }

      case 'emit': {
        const name = a.event;
        const at = a.at ? this.compileExpr(a.at) : null;
        const target = a.self ? this.compileExpr(a.self) : null;
        const pk = a.payload ? Object.keys(a.payload) : [];
        const pv = pk.map((k) => this.compileExpr((a.payload as Record<string, Expr>)[k]));
        return (c) => {
          let locals: Record<string, number> | null = null;
          if (pk.length) {
            locals = {};
            for (let i = 0; i < pk.length; i++) locals[pk[i]] = pv[i](c);
          }
          const when = at ? at(c) : world.time;
          world.events.push(name, target ? target(c) | 0 : c.self, when, locals);
          world.metrics.eventsEmitted++;
          if (world.bus.has('emit')) world.bus.emit('emit', { event: name, at: when, tick: world.tick });
        };
      }

      case 'if': {
        const cond = this.compileExpr(a.c);
        const then = this.compileBody(a.then);
        const els = a.else ? this.compileBody(a.else) : null;
        return (c) => {
          if (cond(c)) then(c);
          else if (els) els(c);
        };
      }

      case 'forEach': {
        const iter = this.compileSet(a.over);
        const body = this.compileBody(a.body);
        // Neighbour sets never populate `weights`, so only edge sets bind `@w`.
        const hasW = a.over.k === 'edges';
        return (c) => {
          // Fresh buffers each call: the body may spawn, destroy, emit, or run
          // a nested query, any of which would clobber a shared scratch array.
          const out: number[] = [];
          const weights: number[] = [];
          const n = iter(c, out, weights);
          const savedOther = c.other;
          const savedW = c.locals['@w'];
          for (let i = 0; i < n; i++) {
            c.other = out[i];
            if (hasW) c.locals['@w'] = weights[i];
            body(c);
          }
          c.other = savedOther;
          c.locals['@w'] = savedW;
        };
      }

      case 'halt':
        return () => {
          world.done = true;
          if (world.bus.has('halt')) world.bus.emit('halt', { tick: world.tick, reason: 'rule' });
        };
    }
  }

  private compileWrite(t: LValue, value: NumFn, accumulate: boolean): VoidFn {
    const world = this.world;

    switch (t.scope) {
      // `beginTick` seeds the write bank from the read bank, so `+=` on `w`
      // accumulates correctly across several `add`s in one tick. Reading `r`
      // here instead would make the second `add` clobber the first.
      case 'self':
      case 'other': {
        const comp = this.comp(t.name);
        if (t.scope === 'self') {
          return accumulate
            ? (c) => { comp.w[c.self] += value(c); }
            : (c) => { comp.w[c.self] = value(c); };
        }
        return accumulate
          ? (c) => { comp.w[c.other] += value(c); }
          : (c) => { comp.w[c.other] = value(c); };
      }

      case 'at': {
        const comp = this.comp(t.name);
        const idx = this.compileExpr(t.e);
        const cap = world.store.capacity;
        return accumulate
          ? (c) => { const i = idx(c) | 0; if (i >= 0 && i < cap) comp.w[i] += value(c); }
          : (c) => { const i = idx(c) | 0; if (i >= 0 && i < cap) comp.w[i] = value(c); };
      }

      case 'global': {
        const name = t.name;
        return accumulate
          ? (c) => { world.globals[name] = (world.globals[name] ?? 0) + value(c); }
          : (c) => { world.globals[name] = value(c); };
      }

      case 'local': {
        const name = t.name;
        return accumulate
          ? (c) => { c.locals[name] = (c.locals[name] ?? 0) + value(c); }
          : (c) => { c.locals[name] = value(c); };
      }

      case 'array': {
        const name = t.name;
        const idx = this.compileExpr(t.idx);
        return accumulate
          ? (c) => { const a = world.arrays[name]; const i = idx(c) | 0; if (i >= 0 && i < a.length) a[i] += value(c); }
          : (c) => { const a = world.arrays[name]; const i = idx(c) | 0; if (i >= 0 && i < a.length) a[i] = value(c); };
      }
    }
  }
}
