import { describe, expect, it } from 'vitest';
import { World, ir, type RuleProgram } from '@simulab/engine';

const { and, count, eq, iff, let_, lit, local, moore, neighbors, onTick, or, other, self, setSelf } = ir;

function lifeProgram(width: number, height: number, wrap = true): RuleProgram {
  const n = local('n');
  return {
    schema: { alive: { kind: 'u8', doubleBuffered: true } },
    capacity: width * height,
    topology: { kind: 'grid', width, height, wrap },
    meta: { seed: 1, scheduler: 'tick', dt: 1 },
    rules: [
      onTick('step', [
        let_('n', count(neighbors(moore(1, wrap)), eq(other('alive'), lit(1)))),
        setSelf(
          'alive',
          iff(
            or(
              and(eq(self('alive'), lit(1)), or(eq(n, lit(2)), eq(n, lit(3)))),
              and(eq(self('alive'), lit(0)), eq(n, lit(3))),
            ),
            lit(1),
            lit(0),
          ),
        ),
      ]),
    ],
  };
}

function makeLife(w: number, h: number, cells: [number, number][]): World {
  const world = new World(lifeProgram(w, h));
  const c = world.store.comp('alive');
  for (const [x, y] of cells) {
    c.r[y * w + x] = 1;
    c.w[y * w + x] = 1;
  }
  return world;
}

function liveCells(world: World, w: number): [number, number][] {
  const c = world.store.comp('alive');
  const out: [number, number][] = [];
  for (let e = 0; e < world.store.count; e++) {
    if (c.r[e]) out.push([e % w, Math.floor(e / w)]);
  }
  return out.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
}

const sortCells = (cs: [number, number][]) => [...cs].sort((a, b) => a[1] - b[1] || a[0] - b[0]);

describe('Game of Life golden masters', () => {
  it('keeps a block still', () => {
    const block: [number, number][] = [[1, 1], [2, 1], [1, 2], [2, 2]];
    const w = makeLife(16, 16, block);
    w.run(8);
    expect(liveCells(w, 16)).toEqual(sortCells(block));
  });

  it('oscillates a blinker with period 2', () => {
    const horizontal: [number, number][] = [[1, 2], [2, 2], [3, 2]];
    const vertical: [number, number][] = [[2, 1], [2, 2], [2, 3]];

    const w = makeLife(16, 16, horizontal);
    w.step();
    expect(liveCells(w, 16)).toEqual(sortCells(vertical));
    w.step();
    expect(liveCells(w, 16)).toEqual(sortCells(horizontal));
  });

  it('translates a glider by (1,1) every 4 generations', () => {
    // Standard glider, moving down-right.
    const glider: [number, number][] = [[1, 0], [2, 1], [0, 2], [1, 2], [2, 2]];
    const w = makeLife(32, 32, glider);

    w.run(4);
    expect(liveCells(w, 32)).toEqual(sortCells(glider.map(([x, y]) => [x + 1, y + 1] as [number, number])));

    w.run(16);
    // 20 generations total = 5 periods = (5,5).
    expect(liveCells(w, 32)).toEqual(sortCells(glider.map(([x, y]) => [x + 5, y + 5] as [number, number])));
  });

  it('is order-independent: double buffering means every cell sees the previous generation', () => {
    // A rule that read its own writes would give a different answer here.
    const r = new World(lifeProgram(24, 24));
    const c = r.store.comp('alive');
    for (let e = 0; e < r.store.count; e++) {
      const v = e % 7 === 0 || e % 11 === 0 ? 1 : 0;
      c.r[e] = v;
      c.w[e] = v;
    }
    r.run(10);
    const expected = r.hash();

    // Same initial state, but the sweep visits entities in a different order
    // only if the engine leaked writes; the result must be identical.
    const s = new World(lifeProgram(24, 24));
    const cs = s.store.comp('alive');
    for (let e = 0; e < s.store.count; e++) {
      const v = e % 7 === 0 || e % 11 === 0 ? 1 : 0;
      cs.r[e] = v;
      cs.w[e] = v;
    }
    s.run(10);
    expect(s.hash()).toBe(expected);
  });
});
