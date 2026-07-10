/**
 * The canonical rule intermediate representation.
 *
 * Everything targets this: the fluent authoring DSL lowers to it, the visual
 * node builder edits it, the executor compiles it, and the static analysis
 * passes read it. It is plain JSON, so a whole simulation serializes for free.
 *
 * Rules are *data*, not executed host code. That is what makes sandboxing and
 * static analysis (loop detection, deadlock detection, profiling) tractable.
 */

export type BinOp =
  | 'add' | 'sub' | 'mul' | 'div' | 'mod' | 'pow'
  | 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte'
  | 'and' | 'or';

export type UnOp = 'neg' | 'not';

export type CallFn =
  | 'sqrt' | 'abs' | 'floor' | 'ceil' | 'round'
  | 'min' | 'max' | 'clamp' | 'hypot' | 'sign'
  | 'random';

export type Scope = 'self' | 'other' | 'global' | 'local';

/** Iterating over a neighbor set, or the out-edges of an entity. */
export type SetExpr =
  | { k: 'neighbors'; query: NeighborQueryIR; of?: Expr }
  | { k: 'edges'; of?: Expr };

export interface NeighborQueryIR {
  kind: 'moore' | 'vonneumann' | 'radius' | 'adjacency' | 'all';
  r?: number;
  wrap?: boolean;
}

export type ReduceOp = 'count' | 'sum' | 'avg' | 'min' | 'max' | 'any' | 'all' | 'argmin' | 'argmax';

export type Expr =
  | { k: 'lit'; v: number | boolean }
  /**
   * Reserved names resolved at compile time:
   *   self/other: '@id', '@x', '@y' (grid coords)
   *   global:     '@tick', '@time', '@count'
   */
  | { k: 'ref'; scope: Scope; name: string }
  /** Read a component off an arbitrary entity. */
  | { k: 'at'; e: Expr; name: string }
  /** Read a global array slot. */
  | { k: 'arr'; name: string; idx: Expr }
  | { k: 'unop'; op: UnOp; a: Expr }
  | { k: 'binop'; op: BinOp; a: Expr; b: Expr }
  | { k: 'call'; fn: CallFn; args: Expr[] }
  | { k: 'cond'; c: Expr; t: Expr; e: Expr }
  /**
   * Aggregate over a set. `other` is bound to each element; for `edges`,
   * the local `@w` holds the edge weight.
   * argmin/argmax return an entity id, or -1 when the set is empty.
   */
  | { k: 'reduce'; op: ReduceOp; over: SetExpr; pred?: Expr; select?: Expr }
  // ---- spatial queries. Any topology that can answer `position` supports
  // `dist`; `within`/`nearest` need `withinRadiusAt`; `raycast` needs a ray.
  /** Euclidean distance between two entities. -1 when either has no position. */
  | { k: 'dist'; a: Expr; b: Expr }
  /** Nearest entity to `self` within `r` that satisfies `pred`, or -1. */
  | { k: 'nearest'; r: Expr; pred?: Expr }
  /**
   * Cast a ray from `self` along (dx, dy). `blocked` is evaluated with `other`
   * bound to each candidate. Returns the entity struck, or the distance to it
   * (`maxDist` when nothing was struck).
   */
  | { k: 'raycast'; dx: Expr; dy: Expr; maxDist: Expr; blocked: Expr; ret: 'entity' | 'dist' };

export type LValue =
  | { scope: 'self' | 'other' | 'global' | 'local'; name: string }
  /** Write a component on an arbitrary entity. */
  | { scope: 'at'; name: string; e: Expr }
  /** Write a global array slot. */
  | { scope: 'array'; name: string; idx: Expr };

export type Action =
  | { k: 'set'; target: LValue; value: Expr }
  | { k: 'add'; target: LValue; delta: Expr }
  /** Bind a local for the rest of the rule body. */
  | { k: 'let'; name: string; value: Expr }
  | { k: 'spawn'; components: Record<string, Expr> }
  | { k: 'destroy'; e: Expr }
  /** Schedule an event. `at` defaults to now; `self` defaults to the current entity. */
  | { k: 'emit'; event: string; at?: Expr; self?: Expr; payload?: Record<string, Expr> }
  | { k: 'if'; c: Expr; then: Action[]; else?: Action[] }
  | { k: 'forEach'; over: SetExpr; body: Action[] }
  /** Terminate the run (goal reached, fixpoint, etc). */
  | { k: 'halt' };

export type Trigger =
  /** Once, at reset. */
  | { k: 'init' }
  /** Every tick. */
  | { k: 'tick' }
  /** Every `every` ticks, offset by `phase`. */
  | { k: 'timer'; every: number; phase?: number }
  /** When a matching event is popped from the queue. */
  | { k: 'event'; name: string };

export interface Rule {
  id: string;
  trigger: Trigger;
  /** Guard. Absent means always. */
  when?: Expr;
  do: Action[];
  /** Ascending. Ties broken by id, so ordering is total and deterministic. */
  priority?: number;
  /**
   * 'entity' runs the body once per live entity (self bound).
   * 'global' runs it once with self = -1.
   */
  scope?: 'entity' | 'global';
}

/**
 * Open by design. A topology spec is whatever its registered factory
 * understands; the core only requires a `kind` to look the factory up. A union
 * here would mean every new topology needed a line in the core.
 */
export interface TopoSpec {
  kind: string;
  [key: string]: unknown;
}

/** Shapes of the built-in topologies, for authoring convenience. */
export interface GridSpec extends TopoSpec {
  kind: 'grid';
  width: number;
  height: number;
  wrap?: boolean;
}
export interface SpaceSpec extends TopoSpec {
  kind: 'space' | 'spatialhash';
  width: number;
  height: number;
  cellSize: number;
  posX?: string;
  posY?: string;
}
export interface GraphSpec extends TopoSpec {
  kind: 'graph';
  nodeCount: number;
  edges: { u: number; v: number; w?: number }[];
  directed?: boolean;
}
export interface NoneSpec extends TopoSpec {
  kind: 'none';
}

export interface RuleProgram {
  schema: import('../store').Schema;
  capacity: number;
  topology: TopoSpec;
  globals?: Record<string, number>;
  arrays?: Record<string, { size: number; init?: number }>;
  rules: Rule[];
  meta: {
    seed: number;
    scheduler: 'tick' | 'event';
    dt?: number;
    /** Grids pre-populate one entity per cell. */
    fillEntities?: boolean;
  };
}
