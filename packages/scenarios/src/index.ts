import { World, allScenarios, defaults, instantiateCustom, type Scenario } from '@simulab/engine';
import { registerBuiltins } from './plugins';
import type { BuiltScenario } from './types';

// Registering on import keeps the worker and the main thread in step: both
// import this module, and `registerBuiltins` is idempotent.
registerBuiltins();

export * from './types';
export * from './plugins';
export * from './templates';
export * from './ca';
export * from './agents';
export * from './graph';
export * from './scheduling';
export * from './particles';
export * from './drones';
export * from './traffic';
export * from './routing';

/** Every scenario contributed by every registered plugin. */
export const scenarios: Scenario[] = allScenarios();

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

export { defaults, instantiateCustom };
