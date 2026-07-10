/**
 * Movement and physics primitives.
 *
 * These are *macros*, not new IR: each returns `Action[]` assembled from the
 * existing nodes. Nothing here needs a line in the compiler, which is exactly
 * the point -- a plugin can build its own primitives the same way.
 *
 * Locals are prefixed `@` so they never collide with a user's `let` bindings
 * and the analyser treats them as engine-bound.
 *
 * All of it is authored with squared distances, `hypot` and normalisation --
 * never `sin`/`cos`/`atan2`. Those transcendentals are not guaranteed
 * bit-identical across JS engines, and determinism underpins time travel.
 *
 * POSITION COMPONENTS MUST BE IN-PLACE, NOT DOUBLE-BUFFERED.
 * ---------------------------------------------------------
 * These primitives read a component back after writing it within one rule:
 * `bounceBounds` clamps the position `integrate` just produced. A
 * double-buffered component reads the *previous* bank, so the wall check would
 * test last tick's position and bodies would tunnel straight through.
 *
 * That is safe because every rule that reads a *neighbour's* position runs at a
 * lower priority than the one that moves anybody -- forces are accumulated
 * first, movement happens last. Boids double-buffers instead, and hand-rolls
 * its integrator precisely because it steers from a frozen snapshot of the
 * flock.
 */

import {
  add,
  addSelf,
  and,
  div,
  gt,
  hypot,
  iff,
  let_,
  lit,
  local,
  lt,
  mod,
  mul,
  neg,
  self,
  setSelf,
  sub,
  when_,
  type Action,
  type Expr,
} from './ir/builder';

/** Component names for a movable body. Defaults match the usual convention. */
export interface Body {
  x?: string;
  y?: string;
  vx?: string;
  vy?: string;
  /** Per-tick force accumulator. */
  ax?: string;
  ay?: string;
}

interface ResolvedBody {
  x: string;
  y: string;
  vx: string;
  vy: string;
  ax: string;
  ay: string;
}

const body = (b: Body = {}): ResolvedBody => ({
  x: b.x ?? 'x',
  y: b.y ?? 'y',
  vx: b.vx ?? 'vx',
  vy: b.vy ?? 'vy',
  ax: b.ax ?? 'ax',
  ay: b.ay ?? 'ay',
});

const n = (v: Expr | number): Expr => (typeof v === 'number' ? lit(v) : v);

/** Zero the force accumulator. Run at the top of every tick. */
export function clearForces(b: Body = {}): Action[] {
  const p = body(b);
  return [setSelf(p.ax, lit(0)), setSelf(p.ay, lit(0))];
}

/** Add a force. With `mass`, this is `a += F/m`. */
export function applyForce(fx: Expr | number, fy: Expr | number, b: Body = {}, mass?: Expr | number): Action[] {
  const p = body(b);
  const m = mass === undefined ? null : n(mass);
  return [
    addSelf(p.ax, m ? div(n(fx), m) : n(fx)),
    addSelf(p.ay, m ? div(n(fy), m) : n(fy)),
  ];
}

/** Uniform downward acceleration. Mass-independent, as gravity is. */
export function gravity(g: Expr | number, b: Body = {}): Action[] {
  const p = body(b);
  return [addSelf(p.ay, n(g))];
}

/** Velocity-proportional damping: `a -= k*v`. */
export function drag(k: Expr | number, b: Body = {}): Action[] {
  const p = body(b);
  return [
    addSelf(p.ax, neg(mul(n(k), self(p.vx)))),
    addSelf(p.ay, neg(mul(n(k), self(p.vy)))),
  ];
}

/** Hooke's law toward a point: `F = -k * (pos - target)`. */
export function springTo(
  tx: Expr | number,
  ty: Expr | number,
  stiffness: Expr | number,
  b: Body = {},
): Action[] {
  const p = body(b);
  return applyForce(
    mul(n(stiffness), sub(n(tx), self(p.x))),
    mul(n(stiffness), sub(n(ty), self(p.y))),
    b,
  );
}

/** Steer toward a point at `strength`, independent of how far away it is. */
export function seek(tx: Expr | number, ty: Expr | number, strength: Expr | number, b: Body = {}): Action[] {
  const p = body(b);
  return [
    let_('@sx', sub(n(tx), self(p.x))),
    let_('@sy', sub(n(ty), self(p.y))),
    let_('@sd', hypot(local('@sx'), local('@sy'))),
    when_(gt(local('@sd'), lit(0)), [
      addSelf(p.ax, mul(n(strength), div(local('@sx'), local('@sd')))),
      addSelf(p.ay, mul(n(strength), div(local('@sy'), local('@sd')))),
    ]),
  ];
}

/** Steer directly away from a point. */
export function flee(tx: Expr | number, ty: Expr | number, strength: Expr | number, b: Body = {}): Action[] {
  return seek(tx, ty, neg(n(strength)), b);
}

/**
 * Integrate one step: `v += a*dt`, then `pos += v*dt`.
 * Semi-implicit Euler -- the new velocity moves the position, which is stable
 * for the spring and gravity forces above in a way that explicit Euler is not.
 */
export function integrate(dt: Expr | number = 1, b: Body = {}): Action[] {
  const p = body(b);
  const d = n(dt);
  return [
    // Bind the new velocity before writing anything. Reading `self(vx)` back
    // after an `addSelf` would double-count for an in-place component and
    // read the stale bank for a double-buffered one.
    let_('@ivx', add(self(p.vx), mul(self(p.ax), d))),
    let_('@ivy', add(self(p.vy), mul(self(p.ay), d))),
    setSelf(p.vx, local('@ivx')),
    setSelf(p.vy, local('@ivy')),
    addSelf(p.x, mul(local('@ivx'), d)),
    addSelf(p.y, mul(local('@ivy'), d)),
  ];
}

/** Clamp speed into [min, max]. Guards the zero-velocity divide. */
export function clampSpeed(min: Expr | number, max: Expr | number, b: Body = {}): Action[] {
  const p = body(b);
  return [
    let_('@sp', hypot(self(p.vx), self(p.vy))),
    let_(
      '@f',
      iff(
        gt(local('@sp'), n(max)),
        div(n(max), local('@sp')),
        iff(and(gt(local('@sp'), lit(0)), lt(local('@sp'), n(min))), div(n(min), local('@sp')), lit(1)),
      ),
    ),
    setSelf(p.vx, mul(self(p.vx), local('@f'))),
    setSelf(p.vy, mul(self(p.vy), local('@f'))),
  ];
}

/** Toroidal world: leaving one edge re-enters the opposite one. */
export function wrapBounds(width: number, height: number, b: Body = {}): Action[] {
  const p = body(b);
  return [
    setSelf(p.x, mod(self(p.x), lit(width))),
    setSelf(p.y, mod(self(p.y), lit(height))),
  ];
}

/** Reflect off the walls, losing `restitution` of the normal velocity. */
export function bounceBounds(width: number, height: number, restitution: Expr | number = 1, b: Body = {}): Action[] {
  const p = body(b);
  const r = n(restitution);
  return [
    when_(lt(self(p.x), lit(0)), [setSelf(p.x, lit(0)), setSelf(p.vx, mul(neg(self(p.vx)), r))]),
    when_(gt(self(p.x), lit(width)), [setSelf(p.x, lit(width)), setSelf(p.vx, mul(neg(self(p.vx)), r))]),
    when_(lt(self(p.y), lit(0)), [setSelf(p.y, lit(0)), setSelf(p.vy, mul(neg(self(p.vy)), r))]),
    when_(gt(self(p.y), lit(height)), [setSelf(p.y, lit(height)), setSelf(p.vy, mul(neg(self(p.vy)), r))]),
  ];
}

/** Move one step along a direction, normalised. Direction may contain `random()`. */
export function moveAlong(dx: Expr, dy: Expr, speed: Expr | number, b: Body = {}): Action[] {
  const p = body(b);
  return [
    // Bind first: re-walking an expression containing `random()` would draw
    // fresh numbers at every occurrence.
    let_('@mx', dx),
    let_('@my', dy),
    let_('@md', hypot(local('@mx'), local('@my'))),
    when_(gt(local('@md'), lit(0)), [
      addSelf(p.x, mul(div(local('@mx'), local('@md')), n(speed))),
      addSelf(p.y, mul(div(local('@my'), local('@md')), n(speed))),
    ]),
  ];
}
