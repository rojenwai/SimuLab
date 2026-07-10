/**
 * Scenario types now live in the engine, so a plugin defined anywhere can
 * describe one without depending on this collection. Re-exported here for the
 * many call sites that still import them from `@simulab/scenarios`.
 */

export type { BuiltScenario, ParamSpec, RenderHint, Scenario } from '@simulab/engine';
export { defaults } from '@simulab/engine';

/** Families the built-in plugins contribute. Plugins may add their own. */
export type Family = 'ca' | 'agents' | 'graph' | 'scheduling' | 'particles' | 'drones' | 'traffic' | 'routing';
