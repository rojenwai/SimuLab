/**
 * Static analysis over the rule IR.
 *
 * This is why rules are data rather than opaque host code: read/write sets are
 * inferred by walking the IR, so we can warn about non-termination and
 * circular waits before a single tick runs.
 */

import type { Action, Expr, Rule, RuleProgram, SetExpr } from './ir/types';

export interface Diagnostic {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  ruleId?: string;
}

export interface RuleIO {
  reads: Set<string>;
  writes: Set<string>;
  emits: Set<string>;
  /** Events whose delay is not provably positive; a self-cycle here can't advance the clock. */
  zeroDelayEmits: Set<string>;
  /** Rule-scoped variables bound by `let` or written via the `local` scope. */
  localsBound: Set<string>;
  localsRead: Set<string>;
  /** event -> payload keys this rule attaches when emitting it. */
  emitPayloads: Map<string, Set<string>>;
  spawns: boolean;
  destroys: boolean;
  halts: boolean;
}

const emptyIO = (): RuleIO => ({
  reads: new Set(),
  writes: new Set(),
  emits: new Set(),
  zeroDelayEmits: new Set(),
  localsBound: new Set(),
  localsRead: new Set(),
  emitPayloads: new Map(),
  spawns: false,
  destroys: false,
  halts: false,
});

/** `@w`, `@spawned` and friends are bound by the engine, not by the rule. */
const isReserved = (name: string) => name.startsWith('@');

function walkExpr(e: Expr, io: RuleIO): void {
  switch (e.k) {
    case 'lit':
      return;
    case 'ref':
      // Locals are rule-scoped variables, not components; conflating them
      // makes every `let` look like a read of an undeclared name.
      if (e.scope === 'local') io.localsRead.add(e.name);
      else if (!isReserved(e.name)) io.reads.add(e.name);
      return;
    case 'at':
      io.reads.add(e.name);
      walkExpr(e.e, io);
      return;
    case 'arr':
      io.reads.add(`[]${e.name}`);
      walkExpr(e.idx, io);
      return;
    case 'unop':
      walkExpr(e.a, io);
      return;
    case 'binop':
      walkExpr(e.a, io);
      walkExpr(e.b, io);
      return;
    case 'call':
      e.args.forEach((a) => walkExpr(a, io));
      return;
    case 'cond':
      walkExpr(e.c, io);
      walkExpr(e.t, io);
      walkExpr(e.e, io);
      return;
    case 'reduce':
      walkSet(e.over, io);
      if (e.pred) walkExpr(e.pred, io);
      if (e.select) walkExpr(e.select, io);
      return;
    case 'dist':
      walkExpr(e.a, io);
      walkExpr(e.b, io);
      return;
    case 'nearest':
      walkExpr(e.r, io);
      if (e.pred) walkExpr(e.pred, io);
      return;
    case 'raycast':
      walkExpr(e.dx, io);
      walkExpr(e.dy, io);
      walkExpr(e.maxDist, io);
      walkExpr(e.blocked, io);
      return;
  }
}

function walkSet(s: SetExpr, io: RuleIO): void {
  if (s.of) walkExpr(s.of, io);
}

/**
 * True only when the emit *provably* lands at the current timestamp: either no
 * `at` at all, or `at` is literally the clock. Anything computed (Dijkstra's
 * `at = dist + weight`) is left alone -- we cannot prove its sign statically,
 * and flagging it would bury the real defect in false positives.
 */
function isZeroDelay(at: Expr | undefined): boolean {
  if (!at) return true;
  return at.k === 'ref' && at.scope === 'global' && (at.name === '@time' || at.name === '@tick');
}

function walkActions(actions: Action[], io: RuleIO): void {
  for (const a of actions) {
    switch (a.k) {
      case 'set':
      case 'add': {
        const t = a.target;
        if (t.scope === 'array') {
          io.writes.add(`[]${t.name}`);
          walkExpr(t.idx, io);
        } else if (t.scope === 'at') {
          io.writes.add(t.name);
          walkExpr(t.e, io);
        } else if (t.scope === 'local') {
          io.localsBound.add(t.name);
          if (a.k === 'add') io.localsRead.add(t.name);
        } else if (!isReserved(t.name)) {
          io.writes.add(t.name);
        }
        walkExpr(a.k === 'set' ? a.value : a.delta, io);
        // `add` is a read-modify-write.
        if (a.k === 'add' && t.scope !== 'array' && t.scope !== 'local' && !isReserved(t.name)) {
          io.reads.add(t.name);
        }
        break;
      }
      case 'let':
        walkExpr(a.value, io);
        io.localsBound.add(a.name);
        break;
      case 'spawn':
        io.spawns = true;
        Object.values(a.components).forEach((v) => walkExpr(v, io));
        break;
      case 'destroy':
        io.destroys = true;
        walkExpr(a.e, io);
        break;
      case 'emit': {
        io.emits.add(a.event);
        if (isZeroDelay(a.at)) io.zeroDelayEmits.add(a.event);
        if (a.at) walkExpr(a.at, io);
        if (a.self) walkExpr(a.self, io);
        if (a.payload) {
          // The handler for this event will receive these names as locals.
          const keys = io.emitPayloads.get(a.event) ?? new Set<string>();
          for (const k of Object.keys(a.payload)) keys.add(k);
          io.emitPayloads.set(a.event, keys);
          Object.values(a.payload).forEach((v) => walkExpr(v, io));
        }
        break;
      }
      case 'if':
        walkExpr(a.c, io);
        walkActions(a.then, io);
        if (a.else) walkActions(a.else, io);
        break;
      case 'forEach':
        walkSet(a.over, io);
        walkActions(a.body, io);
        break;
      case 'halt':
        io.halts = true;
        break;
    }
  }
}

export function ruleIO(rule: Rule): RuleIO {
  const io = emptyIO();
  if (rule.when) walkExpr(rule.when, io);
  walkActions(rule.do, io);
  return io;
}

/**
 * Detect an event cycle where no edge provably advances the clock. Such a
 * cycle pops and re-pushes at the same timestamp forever: the simulation
 * livelocks without the clock moving.
 */
function findZeroDelayCycles(program: RuleProgram, ios: Map<string, RuleIO>): Diagnostic[] {
  const handlers = new Map<string, string[]>();
  for (const r of program.rules) {
    if (r.trigger.k === 'event') {
      const l = handlers.get(r.trigger.name) ?? [];
      l.push(r.id);
      handlers.set(r.trigger.name, l);
    }
  }

  // Edge event -> event, kept only when the emit cannot advance the clock.
  const succ = new Map<string, Set<string>>();
  for (const [evt, ruleIds] of handlers) {
    const outs = new Set<string>();
    for (const id of ruleIds) {
      const io = ios.get(id) as RuleIO;
      for (const e of io.zeroDelayEmits) outs.add(e);
    }
    succ.set(evt, outs);
  }

  const diags: Diagnostic[] = [];
  const WHITE = 0;
  const GREY = 1;
  const BLACK = 2;
  const color = new Map<string, number>();
  for (const e of succ.keys()) color.set(e, WHITE);

  const stack: string[] = [];
  const dfs = (e: string): void => {
    color.set(e, GREY);
    stack.push(e);
    for (const n of succ.get(e) ?? []) {
      if (!color.has(n)) continue;
      if (color.get(n) === GREY) {
        const cycle = [...stack.slice(stack.indexOf(n)), n].join(' -> ');
        diags.push({
          severity: 'warning',
          code: 'zero-delay-cycle',
          message: `Event cycle with no provable time advance: ${cycle}. If a guard never stops it, this run will not terminate.`,
        });
      } else if (color.get(n) === WHITE) {
        dfs(n);
      }
    }
    stack.pop();
    color.set(e, BLACK);
  };

  for (const e of succ.keys()) if (color.get(e) === WHITE) dfs(e);
  return diags;
}

export function analyze(program: RuleProgram): Diagnostic[] {
  const diags: Diagnostic[] = [];
  const ios = new Map<string, RuleIO>();
  for (const r of program.rules) ios.set(r.id, ruleIO(r));

  const declared = new Set(Object.keys(program.schema));
  const arrays = new Set(Object.keys(program.arrays ?? {}).map((a) => `[]${a}`));

  const emitted = new Set<string>();
  for (const io of ios.values()) for (const e of io.emits) emitted.add(e);

  // An event handler receives its emitter's payload as locals, and `stepEvent`
  // binds them *before* evaluating the guard. Gather them per event so neither
  // the unbound-local nor the guard-reads-local check reports a false positive.
  const payloadLocals = new Map<string, Set<string>>();
  for (const io of ios.values()) {
    for (const [event, keys] of io.emitPayloads) {
      const set = payloadLocals.get(event) ?? new Set<string>();
      for (const k of keys) set.add(k);
      payloadLocals.set(event, set);
    }
  }
  const boundByEvent = (r: Rule): Set<string> =>
    r.trigger.k === 'event' ? (payloadLocals.get(r.trigger.name) ?? new Set()) : new Set();

  const seen = new Set<string>();
  for (const r of program.rules) {
    if (seen.has(r.id)) {
      diags.push({ severity: 'error', code: 'duplicate-rule-id', message: `Duplicate rule id "${r.id}".`, ruleId: r.id });
    }
    seen.add(r.id);

    const io = ios.get(r.id) as RuleIO;
    const fromPayload = boundByEvent(r);

    // A guard is evaluated before the body, so it cannot see a local the body
    // binds with `let`. Payload locals are the exception: they are bound before
    // the guard runs.
    const guardLocals = new Set<string>();
    if (r.when) {
      const g = emptyIO();
      walkExpr(r.when, g);
      for (const n of g.localsRead) {
        if (isReserved(n) || fromPayload.has(n)) continue;
        guardLocals.add(n);
        diags.push({
          severity: 'error',
          code: 'guard-reads-local',
          message: `Rule "${r.id}" reads local "${n}" in its guard, but locals are bound in the body, which runs after the guard. It will always read 0.`,
          ruleId: r.id,
        });
      }
    }

    for (const n of io.localsRead) {
      if (isReserved(n) || io.localsBound.has(n) || guardLocals.has(n) || fromPayload.has(n)) continue;
      diags.push({
        severity: 'warning',
        code: 'unbound-local',
        message: `Rule "${r.id}" reads local "${n}", which is never bound by a \`let\` or supplied by an event payload.`,
        ruleId: r.id,
      });
    }

    for (const name of [...io.reads, ...io.writes]) {
      if (name.startsWith('[]')) {
        if (!arrays.has(name)) {
          diags.push({ severity: 'error', code: 'unknown-array', message: `Rule "${r.id}" touches undeclared array "${name.slice(2)}".`, ruleId: r.id });
        }
      } else if (!declared.has(name)) {
        // Globals are untyped and created on write, so only flag reads of
        // names that are neither a component nor a declared global.
        if (!(program.globals && name in program.globals)) {
          diags.push({ severity: 'warning', code: 'unknown-name', message: `Rule "${r.id}" references "${name}", which is neither a component nor a declared global.`, ruleId: r.id });
        }
      }
    }

    // A handler for an event no rule emits can still be woken by the scenario's
    // setup (that is how graph searches seed their frontier), so this is info.
    if (r.trigger.k === 'event' && !emitted.has(r.trigger.name)) {
      diags.push({
        severity: 'info',
        code: 'externally-triggered',
        message: `Rule "${r.id}" handles "${r.trigger.name}", which no rule emits. It can only fire if setup seeds it.`,
        ruleId: r.id,
      });
    }
  }

  const handled = new Set(program.rules.filter((r) => r.trigger.k === 'event').map((r) => (r.trigger as { name: string }).name));
  for (const [id, io] of ios) {
    for (const e of io.emits) {
      if (!handled.has(e)) {
        diags.push({ severity: 'warning', code: 'unhandled-event', message: `Rule "${id}" emits "${e}" but no rule handles it.`, ruleId: id });
      }
    }
  }

  if (program.meta.scheduler === 'event') {
    diags.push(...findZeroDelayCycles(program, ios));
  }

  // Two rules at the same priority writing the same component: the total order
  // falls back to rule id, which is deterministic but probably not intended.
  const byPriority = new Map<number, Rule[]>();
  for (const r of program.rules) {
    const p = r.priority ?? 0;
    byPriority.set(p, [...(byPriority.get(p) ?? []), r]);
  }
  for (const [p, group] of byPriority) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = ios.get(group[i].id) as RuleIO;
        const b = ios.get(group[j].id) as RuleIO;
        const clash = [...a.writes].filter((w) => b.writes.has(w));
        if (clash.length) {
          diags.push({
            severity: 'info',
            code: 'write-conflict',
            message: `Rules "${group[i].id}" and "${group[j].id}" share priority ${p} and both write ${clash.join(', ')}. Order falls back to rule id.`,
          });
        }
      }
    }
  }

  return diags;
}
