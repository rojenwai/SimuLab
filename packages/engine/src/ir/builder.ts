/**
 * Fluent constructors for the rule IR.
 *
 * These build IR *data*; they never execute simulation logic. A visual node
 * builder can emit the same structures, and the IR round-trips to JSON, so the
 * code editor and the node graph edit one artifact.
 */

import type {
  Action,
  BinOp,
  CallFn,
  Expr,
  LValue,
  NeighborQueryIR,
  ReduceOp,
  Rule,
  SetExpr,
  Trigger,
} from './types';

// ------------------------------------------------------------------ expressions

export const lit = (v: number | boolean): Expr => ({ k: 'lit', v });

export const self = (name: string): Expr => ({ k: 'ref', scope: 'self', name });
export const other = (name: string): Expr => ({ k: 'ref', scope: 'other', name });
export const glob = (name: string): Expr => ({ k: 'ref', scope: 'global', name });
export const local = (name: string): Expr => ({ k: 'ref', scope: 'local', name });

/** Read a component from an arbitrary entity. */
export const at = (e: Expr, name: string): Expr => ({ k: 'at', e, name });
/** Read a global array slot. */
export const arr = (name: string, idx: Expr): Expr => ({ k: 'arr', name, idx });

export const selfId = self('@id');
export const otherId = other('@id');
/** 1 while the entity is still alive this tick; 0 once destroyed. */
export const otherAlive = other('@alive');
export const tickNow = glob('@tick');
export const timeNow = glob('@time');
/** Edge weight, bound inside `forEach(edges())` and `reduce(edges())`. */
export const edgeW = local('@w');

const bin = (op: BinOp, a: Expr, b: Expr): Expr => ({ k: 'binop', op, a, b });

export const add = (a: Expr, b: Expr): Expr => bin('add', a, b);
export const sub = (a: Expr, b: Expr): Expr => bin('sub', a, b);
export const mul = (a: Expr, b: Expr): Expr => bin('mul', a, b);
export const div = (a: Expr, b: Expr): Expr => bin('div', a, b);
export const mod = (a: Expr, b: Expr): Expr => bin('mod', a, b);
export const pow = (a: Expr, b: Expr): Expr => bin('pow', a, b);
export const eq = (a: Expr, b: Expr): Expr => bin('eq', a, b);
export const neq = (a: Expr, b: Expr): Expr => bin('neq', a, b);
export const lt = (a: Expr, b: Expr): Expr => bin('lt', a, b);
export const lte = (a: Expr, b: Expr): Expr => bin('lte', a, b);
export const gt = (a: Expr, b: Expr): Expr => bin('gt', a, b);
export const gte = (a: Expr, b: Expr): Expr => bin('gte', a, b);

export const and = (...xs: Expr[]): Expr => xs.reduce((a, b) => bin('and', a, b));
export const or = (...xs: Expr[]): Expr => xs.reduce((a, b) => bin('or', a, b));
export const not = (a: Expr): Expr => ({ k: 'unop', op: 'not', a });
export const neg = (a: Expr): Expr => ({ k: 'unop', op: 'neg', a });

export const call = (fn: CallFn, ...args: Expr[]): Expr => ({ k: 'call', fn, args });
export const sqrt = (a: Expr): Expr => call('sqrt', a);
export const abs = (a: Expr): Expr => call('abs', a);
export const floor = (a: Expr): Expr => call('floor', a);
export const hypot = (a: Expr, b: Expr): Expr => call('hypot', a, b);
export const min = (...a: Expr[]): Expr => call('min', ...a);
export const max = (...a: Expr[]): Expr => call('max', ...a);
export const clamp = (v: Expr, lo: Expr, hi: Expr): Expr => call('clamp', v, lo, hi);
/** Seeded; never Math.random. */
export const random = (): Expr => call('random');

export const iff = (c: Expr, t: Expr, e: Expr): Expr => ({ k: 'cond', c, t, e });
export const between = (v: Expr, lo: number, hi: number): Expr => and(gte(v, lit(lo)), lte(v, lit(hi)));

// ------------------------------------------------------------------------- sets

export const neighbors = (query: NeighborQueryIR, of?: Expr): SetExpr => ({ k: 'neighbors', query, of });
export const edges = (of?: Expr): SetExpr => ({ k: 'edges', of });

export const moore = (r = 1, wrap = true): NeighborQueryIR => ({ kind: 'moore', r, wrap });
export const vonNeumann = (r = 1, wrap = true): NeighborQueryIR => ({ kind: 'vonneumann', r, wrap });
export const within = (r: number): NeighborQueryIR => ({ kind: 'radius', r });
export const adjacent = (): NeighborQueryIR => ({ kind: 'adjacency' });
export const everyone = (): NeighborQueryIR => ({ kind: 'all' });

const reduce = (op: ReduceOp, over: SetExpr, pred?: Expr, select?: Expr): Expr => ({
  k: 'reduce',
  op,
  over,
  pred,
  select,
});

// -------------------------------------------------------------- spatial queries
//
// Topology-agnostic: a grid cell and a boid answer these the same way, because
// both can say where they are.

/** Euclidean distance between two entities. -1 when either is unpositioned. */
export const distance = (a: Expr, b: Expr): Expr => ({ k: 'dist', a, b });
/** Distance from `self` to the currently bound `other`. */
export const distToOther = (): Expr => distance(self('@id'), other('@id'));
/** Nearest entity within `r` matching `pred`, or -1. */
export const nearest = (r: Expr | number, pred?: Expr): Expr => ({
  k: 'nearest',
  r: typeof r === 'number' ? lit(r) : r,
  pred,
});
/** Entity struck by a ray from `self`, or -1. `blocked` sees each candidate as `other`. */
export const raycast = (dx: Expr, dy: Expr, maxDist: Expr | number, blocked: Expr): Expr => ({
  k: 'raycast',
  dx,
  dy,
  maxDist: typeof maxDist === 'number' ? lit(maxDist) : maxDist,
  blocked,
  ret: 'entity',
});
/** Distance to the first blocker along a ray, or `maxDist` when clear. */
export const raycastDist = (dx: Expr, dy: Expr, maxDist: Expr | number, blocked: Expr): Expr => ({
  k: 'raycast',
  dx,
  dy,
  maxDist: typeof maxDist === 'number' ? lit(maxDist) : maxDist,
  blocked,
  ret: 'dist',
});

export const count = (over: SetExpr, pred?: Expr): Expr => reduce('count', over, pred);
export const sum = (over: SetExpr, select: Expr, pred?: Expr): Expr => reduce('sum', over, pred, select);
export const avg = (over: SetExpr, select: Expr, pred?: Expr): Expr => reduce('avg', over, pred, select);
export const anyOf = (over: SetExpr, pred: Expr): Expr => reduce('any', over, pred);
/** Entity id of the minimum, or -1 when nothing matches. Ties -> lowest id. */
export const argmin = (over: SetExpr, select: Expr, pred?: Expr): Expr => reduce('argmin', over, pred, select);
export const argmax = (over: SetExpr, select: Expr, pred?: Expr): Expr => reduce('argmax', over, pred, select);

// ---------------------------------------------------------------------- actions

export const setSelf = (name: string, value: Expr): Action => ({ k: 'set', target: { scope: 'self', name }, value });
export const setOther = (name: string, value: Expr): Action => ({ k: 'set', target: { scope: 'other', name }, value });
export const setGlobal = (name: string, value: Expr): Action => ({ k: 'set', target: { scope: 'global', name }, value });
export const setAt = (e: Expr, name: string, value: Expr): Action => ({ k: 'set', target: { scope: 'at', name, e }, value });
export const setArr = (name: string, idx: Expr, value: Expr): Action => ({ k: 'set', target: { scope: 'array', name, idx }, value });

export const addSelf = (name: string, delta: Expr): Action => ({ k: 'add', target: { scope: 'self', name }, delta });
export const addGlobal = (name: string, delta: Expr): Action => ({ k: 'add', target: { scope: 'global', name }, delta });
export const addAt = (e: Expr, name: string, delta: Expr): Action => ({ k: 'add', target: { scope: 'at', name, e }, delta });

export const let_ = (name: string, value: Expr): Action => ({ k: 'let', name, value });
export const spawn = (components: Record<string, Expr>): Action => ({ k: 'spawn', components });
export const destroy = (e: Expr): Action => ({ k: 'destroy', e });
export const halt = (): Action => ({ k: 'halt' });

export const emit = (
  event: string,
  opts: { at?: Expr; self?: Expr; payload?: Record<string, Expr> } = {},
): Action => ({ k: 'emit', event, ...opts });

export const when_ = (c: Expr, then: Action[], els?: Action[]): Action => ({ k: 'if', c, then, else: els });
export const forEach = (over: SetExpr, body: Action[]): Action => ({ k: 'forEach', over, body });

// ------------------------------------------------------------------------ rules

export const onTick = (id: string, body: Action[], opts: Partial<Rule> = {}): Rule => ({
  id,
  trigger: { k: 'tick' },
  do: body,
  ...opts,
});

export const onInit = (id: string, body: Action[], opts: Partial<Rule> = {}): Rule => ({
  id,
  trigger: { k: 'init' },
  do: body,
  ...opts,
});

export const onEvent = (id: string, event: string, body: Action[], opts: Partial<Rule> = {}): Rule => ({
  id,
  trigger: { k: 'event', name: event },
  do: body,
  ...opts,
});

export const onTimer = (id: string, every: number, body: Action[], opts: Partial<Rule> = {}): Rule => ({
  id,
  trigger: { k: 'timer', every },
  do: body,
  ...opts,
});

export type { Action, Expr, LValue, Rule, SetExpr, Trigger };
