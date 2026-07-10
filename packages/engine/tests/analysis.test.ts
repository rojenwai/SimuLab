/**
 * Static analysis over the IR.
 *
 * These tests are the payoff of rules being data: we can answer "will this
 * terminate?" and "does this rule touch something that does not exist?"
 * without executing a single tick.
 */

import { describe, expect, it } from 'vitest';
import { analyze, ruleIO, ir, type RuleProgram } from '@simulab/engine';

const { add, emit, eq, glob, lit, onEvent, onTick, self, setSelf, timeNow, when_, selfId } = ir;

const base = (rules: RuleProgram['rules'], extra: Partial<RuleProgram> = {}): RuleProgram => ({
  schema: { a: { kind: 'i32' }, b: { kind: 'i32' } },
  capacity: 4,
  topology: { kind: 'none' },
  meta: { seed: 1, scheduler: 'tick', dt: 1, fillEntities: true },
  rules,
  ...extra,
});

const codes = (p: RuleProgram) => analyze(p).map((d) => d.code);

describe('read/write inference', () => {
  it('records reads and writes from expressions and actions', () => {
    const io = ruleIO(onTick('r', [setSelf('a', self('b'))]));
    expect([...io.reads]).toContain('b');
    expect([...io.writes]).toContain('a');
    expect([...io.reads]).not.toContain('a');
  });

  it('treats `add` as a read-modify-write', () => {
    const io = ruleIO(onTick('r', [ir.addSelf('a', lit(1))]));
    expect([...io.reads]).toContain('a');
    expect([...io.writes]).toContain('a');
  });

  it('ignores reserved @-names', () => {
    const io = ruleIO(onTick('r', [setSelf('a', selfId)]));
    expect([...io.reads]).not.toContain('@id');
  });

  it('walks nested conditionals and loops', () => {
    const io = ruleIO(onTick('r', [when_(eq(self('a'), lit(1)), [setSelf('b', lit(2))])]));
    expect([...io.reads]).toContain('a');
    expect([...io.writes]).toContain('b');
  });
});

describe('rule-scoped locals', () => {
  it('does not mistake a `let` binding for an undeclared component', () => {
    const p = base([onTick('r', [ir.let_('n', lit(3)), setSelf('a', ir.local('n'))])]);
    expect(codes(p)).not.toContain('unknown-name');
    expect(codes(p)).not.toContain('unbound-local');
  });

  it('flags a guard reading a local the body binds', () => {
    // The exact shape of a real bug: `when` runs before `do`, so `k` is 0.
    const p = base([
      onTick('r', [ir.let_('k', lit(5)), setSelf('a', lit(1))], { when: ir.gt(ir.local('k'), lit(0)) }),
    ]);
    const ds = analyze(p);
    expect(ds.map((d) => d.code)).toContain('guard-reads-local');
    expect(ds.find((d) => d.code === 'guard-reads-local')?.severity).toBe('error');
  });

  it('flags a local that is read but never bound', () => {
    expect(codes(base([onTick('r', [setSelf('a', ir.local('nope'))])]))).toContain('unbound-local');
  });

  it('does not flag engine-bound locals like @w', () => {
    const p = base([onTick('r', [setSelf('a', ir.edgeW)])]);
    expect(codes(p)).not.toContain('unbound-local');
  });
});

describe('name resolution', () => {
  it('flags a component that does not exist', () => {
    expect(codes(base([onTick('r', [setSelf('ghost', lit(1))])]))).toContain('unknown-name');
  });

  it('accepts declared globals', () => {
    const p = base([onTick('r', [setSelf('a', glob('k'))])], { globals: { k: 3 } });
    expect(codes(p)).not.toContain('unknown-name');
  });

  it('flags an undeclared array', () => {
    const p = base([onTick('r', [ir.setArr('missing', lit(0), lit(1))])]);
    expect(codes(p)).toContain('unknown-array');
  });

  it('accepts a declared array', () => {
    const p = base([onTick('r', [ir.setArr('dist', lit(0), lit(1))])], { arrays: { dist: { size: 4 } } });
    expect(codes(p)).not.toContain('unknown-array');
  });

  it('flags duplicate rule ids', () => {
    expect(codes(base([onTick('dup', [setSelf('a', lit(1))]), onTick('dup', [setSelf('b', lit(1))])]))).toContain(
      'duplicate-rule-id',
    );
  });
});

describe('non-termination detection', () => {
  const eventProgram = (rules: RuleProgram['rules']) =>
    base(rules, { meta: { seed: 1, scheduler: 'event', fillEntities: true } });

  it('flags an event that re-emits itself at the same timestamp', () => {
    // `ping` handler emits `ping` with no delay: the clock never advances.
    const p = eventProgram([onEvent('loop', 'ping', [emit('ping', { self: selfId })])]);
    expect(codes(p)).toContain('zero-delay-cycle');
  });

  it('flags a two-event cycle with no time advance', () => {
    const p = eventProgram([
      onEvent('a', 'ping', [emit('pong', { self: selfId, at: timeNow })]),
      onEvent('b', 'pong', [emit('ping', { self: selfId, at: timeNow })]),
    ]);
    expect(codes(p)).toContain('zero-delay-cycle');
  });

  it('does not flag a cycle whose emit provably advances the clock', () => {
    const p = eventProgram([onEvent('bfs', 'visit', [emit('visit', { self: selfId, at: add(timeNow, lit(1)) })])]);
    expect(codes(p)).not.toContain('zero-delay-cycle');
  });

  it('does not flag Dijkstra, whose delay is computed rather than literal', () => {
    // `at = dist + weight` cannot be proven positive statically, but flagging
    // it would drown the real defect in false positives.
    const p = eventProgram([
      onEvent('settle', 'settle', [emit('settle', { self: selfId, at: add(self('a'), lit(0)) })]),
    ]);
    expect(codes(p)).not.toContain('zero-delay-cycle');
  });
});

describe('event wiring', () => {
  it('warns about an emitted event nobody handles', () => {
    expect(codes(base([onTick('r', [emit('nobodyListens')])]))).toContain('unhandled-event');
  });

  it('notes a handler that only setup can trigger', () => {
    const p = base([onEvent('h', 'seeded', [setSelf('a', lit(1))])], {
      meta: { seed: 1, scheduler: 'event', fillEntities: true },
    });
    expect(codes(p)).toContain('externally-triggered');
  });
});

describe('write conflicts', () => {
  it('notes two same-priority rules writing the same component', () => {
    const p = base([
      onTick('x', [setSelf('a', lit(1))], { priority: 1 }),
      onTick('y', [setSelf('a', lit(2))], { priority: 1 }),
    ]);
    expect(codes(p)).toContain('write-conflict');
  });

  it('stays quiet when priorities differ', () => {
    const p = base([
      onTick('x', [setSelf('a', lit(1))], { priority: 1 }),
      onTick('y', [setSelf('a', lit(2))], { priority: 2 }),
    ]);
    expect(codes(p)).not.toContain('write-conflict');
  });
});
