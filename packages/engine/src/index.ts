export { Rng } from './rng';
export { Hasher } from './hash';
export {
  Component,
  ComponentStore,
  type Bank,
  type CompKind,
  type CompSpec,
  type Schema,
  type StoreSnapshot,
} from './store';
export {
  GraphTopology,
  GridTopology,
  NullTopology,
  SpatialHashTopology,
  type GraphEdge,
  type NeighborQuery,
  type Topology,
} from './topology';
export { EventQueue, type SimEvent } from './events';
export { Compiler, type Ctx, type NumFn, type VoidFn } from './ir/compile';
export * from './ir/types';
export * as ir from './ir/builder';
export {
  World,
  type CompiledRule,
  type Metrics,
  type StepResult,
  type WorldSnapshot,
} from './world';
export { TimeMachine, type TimeMachineOptions } from './timetravel';
export { analyze, ruleIO, type Diagnostic, type RuleIO } from './analysis';
export type { RenderHint } from './render-hint';
export { applySetup, type InitValue, type SetupOp } from './setup';
export {
  checkSource,
  compileSource,
  instantiateCustom,
  DslError,
  type CustomSpec,
} from './dsl';
