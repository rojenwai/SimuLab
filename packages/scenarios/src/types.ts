import type { RuleProgram, World } from '@simulab/engine';

export type Family = 'ca' | 'agents' | 'graph' | 'scheduling';

/** How the front end should draw this world. The engine itself is render-agnostic. */
export type RenderHint =
  | { kind: 'grid'; width: number; height: number; colorBy: string; palette: string[] }
  | { kind: 'agents'; width: number; height: number; posX: string; posY: string; colorBy?: string; palette?: string[]; radius?: number }
  | { kind: 'graph'; posX: string; posY: string; colorBy: string; palette: string[] }
  | { kind: 'gantt'; running: string; stateComp: string };

export interface BuiltScenario {
  program: RuleProgram;
  /** Seed initial state. Runs before `init` rules, after the world exists. */
  setup: (world: World) => void;
  render: RenderHint;
}

export interface ParamSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  default: number;
}

export interface Scenario {
  id: string;
  name: string;
  family: Family;
  description: string;
  params: ParamSpec[];
  build: (params: Record<string, number>) => BuiltScenario;
}

export function defaults(s: Scenario, overrides: Record<string, number> = {}): Record<string, number> {
  const p: Record<string, number> = {};
  for (const spec of s.params) p[spec.key] = spec.default;
  return { ...p, ...overrides };
}
