import { World } from '@simulab/engine';
import { caScenarios } from './ca';
import { agentScenarios } from './agents';
import { graphScenarios } from './graph';
import { schedulingScenarios } from './scheduling';
import { defaults, type BuiltScenario, type Scenario } from './types';

export * from './types';
export * from './templates';
export * from './ca';
export * from './agents';
export * from './graph';
export * from './scheduling';

export const scenarios: Scenario[] = [
  ...caScenarios,
  ...agentScenarios,
  ...graphScenarios,
  ...schedulingScenarios,
];

export const scenarioById = new Map(scenarios.map((s) => [s.id, s]));

export function getScenario(id: string): Scenario {
  const s = scenarioById.get(id);
  if (!s) throw new Error(`Unknown scenario: ${id}`);
  return s;
}

export interface Instance {
  scenario: Scenario;
  built: BuiltScenario;
  world: World;
}

/** Build the program, create the world, seed it, and run `init` rules. */
export function instantiate(idOrScenario: string | Scenario, overrides: Record<string, number> = {}): Instance {
  const scenario = typeof idOrScenario === 'string' ? getScenario(idOrScenario) : idOrScenario;
  const built = scenario.build(defaults(scenario, overrides));
  const world = new World(built.program);
  built.setup(world);
  world.runInit();
  return { scenario, built, world };
}
