/**
 * A scenario is a parameterised simulation: give it numbers, get a program.
 *
 * These types live in the engine, not in the scenario collection, because a
 * plugin defined anywhere must be able to describe one without the collection
 * being a dependency.
 */

import type { RenderHint } from './render-hint';
import type { RuleProgram } from './ir/types';
import type { World } from './world';

export interface ParamSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
}

export interface BuiltScenario {
  program: RuleProgram;
  /** Seed initial state. Runs after the world exists, before `init` rules. */
  setup: (world: World) => void;
  render: RenderHint;
}

export interface Scenario {
  id: string;
  name: string;
  /** Free-form: plugins introduce their own families. */
  family: string;
  description: string;
  params: ParamSpec[];
  build: (params: Record<string, number>) => BuiltScenario;
}

export function defaults(s: Scenario, overrides: Record<string, number> = {}): Record<string, number> {
  const p: Record<string, number> = {};
  for (const spec of s.params) p[spec.key] = spec.default;
  return { ...p, ...overrides };
}
