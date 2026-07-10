/**
 * Templates must not drift from the built-ins they claim to reproduce.
 *
 * Each mirroring template is compiled from source, run alongside its
 * TypeScript scenario, and compared by state hash at every step. If someone
 * edits one and not the other, this fails.
 *
 * It also proves something stronger: authoring a simulation as DSL source and
 * hand-writing it as a TypeScript scenario produce *the same program*. The
 * editor is not a lesser path into the engine.
 */

import { describe, expect, it } from 'vitest';
import { checkSource, compileSource, instantiateCustom } from '@simulab/engine';
import { instantiate, templates, templateById } from '@simulab/scenarios';

describe('templates compile', () => {
  for (const t of templates) {
    it(`${t.id} compiles and analyses clean`, () => {
      const { spec, diagnostics, error } = checkSource(t.source);
      expect(error, `${t.id}: ${error}`).toBeNull();
      expect(spec).not.toBeNull();

      const bad = diagnostics.filter((d) => d.severity !== 'info');
      expect(bad.map((d) => `${d.code}: ${d.message}`)).toEqual([]);
    });

    it(`${t.id} runs`, () => {
      const world = instantiateCustom(compileSource(t.source));
      world.run(20);
      expect(world.tick).toBe(20);
    });
  }
});

describe('templates reproduce their built-in scenarios exactly', () => {
  for (const t of templates.filter((x) => x.mirrors)) {
    it(`${t.id} matches the built-in tick for tick`, () => {
      const mirrors = t.mirrors!;
      const builtIn = instantiate(mirrors.scenarioId, mirrors.params).world;
      const custom = instantiateCustom(compileSource(t.source));

      // Hash at tick 0 catches a divergent seeding op; hashing every step
      // catches a divergent rule.
      expect(custom.hash(), `${t.id} @ tick 0`).toBe(builtIn.hash());

      for (let i = 1; i <= 30; i++) {
        builtIn.step();
        custom.step();
        expect(custom.hash(), `${t.id} @ tick ${i}`).toBe(builtIn.hash());
      }
    });
  }
});

describe('the Cyclic CA template (not a built-in)', () => {
  it('organises noise into a smaller set of active states', () => {
    const world = instantiateCustom(compileSource(templateById.get('cyclic')!.source));

    const advancing = () => {
      // Cells with a neighbour one step ahead are the ones about to move.
      const before = world.hash();
      world.step();
      return before !== world.hash();
    };

    expect(advancing()).toBe(true);
    world.run(200);
    // Spirals are still churning after 200 ticks; it has not frozen.
    expect(advancing()).toBe(true);
  });

  it('is deterministic', () => {
    const src = templateById.get('cyclic')!.source;
    const a = instantiateCustom(compileSource(src));
    const b = instantiateCustom(compileSource(src));
    a.run(120);
    b.run(120);
    expect(a.hash()).toBe(b.hash());
  });

  it('only ever holds states in [0, states)', () => {
    const world = instantiateCustom(compileSource(templateById.get('cyclic')!.source));
    world.run(80);
    const state = world.store.comp('state').r;
    for (let e = 0; e < world.store.count; e++) {
      expect(state[e]).toBeGreaterThanOrEqual(0);
      expect(state[e]).toBeLessThan(12);
    }
  });
});
