export { Rng } from './rng.js';
export { Hasher } from './hash.js';
export {
  Component,
  ComponentStore,
  type Bank,
  type CompKind,
  type CompSpec,
  type Schema,
  type StoreSnapshot,
} from './store.js';
export {
  GraphTopology,
  GridTopology,
  NullTopology,
  SpatialHashTopology,
  type GraphEdge,
  type NeighborQuery,
  type Topology,
} from './topology.js';
export { EventQueue, type SimEvent } from './events.js';
export { Compiler, type Ctx, type NumFn, type VoidFn } from './ir/compile.js';
export * from './ir/types.js';
export * as ir from './ir/builder.js';
export {
  World,
  type CompiledRule,
  type Metrics,
  type StepResult,
  type WorldSnapshot,
} from './world.js';
export { TimeMachine, type TimeMachineOptions } from './timetravel.js';
export { analyze, ruleIO, type Diagnostic, type RuleIO } from './analysis.js';
export type { RenderHint } from './render-hint.js';
export { applySetup, type InitValue, type SetupOp } from './setup.js';
export {
  checkSource,
  compileSource,
  instantiateCustom,
  DslError,
  type CustomSpec,
} from './dsl.js';
