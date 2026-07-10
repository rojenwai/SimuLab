export { Rng } from './rng';
export { Hasher } from './hash';
export { Registry } from './registry';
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
  SpaceTopology,
  SpatialHashTopology,
  TopologyBase,
  topologies,
  type GraphEdge,
  type NeighborQuery,
  type RayHit,
  type TopoSpecLike,
  type Topology,
  type TopologyFactory,
  type Vec2,
} from './topology';
export { EventQueue, type SimEvent } from './events';
export { EventBus, type BusEventName, type BusEvents } from './bus';
export { Analytics, type AnalyticsOptions, type Series } from './analytics';
export { Compiler, type Ctx, type NumFn, type VoidFn } from './ir/compile';
export * from './ir/types';
export * as ir from './ir/builder';
export * as physics from './physics';
export {
  World,
  type CompiledRule,
  type Metrics,
  type StepResult,
  type WorldSnapshot,
} from './world';
export { TimeMachine, type TimeMachineOptions } from './timetravel';
export { analyze, ruleIO, type Diagnostic, type RuleIO } from './analysis';
export type {
  AgentsHint,
  GraphHint,
  GridHint,
  RenderHint,
  RenderHintBase,
  TimelineHint,
} from './render-hint';
export { defaults, type BuiltScenario, type ParamSpec, type Scenario } from './scenario';
export {
  allScenarios,
  plugins,
  registerPlugin,
  setRendererSink,
  type SimulationPlugin,
} from './plugin';
export { applySetup, type InitValue, type SetupOp } from './setup';
export {
  checkSource,
  compileSource,
  instantiateCustom,
  DslError,
  type CustomSpec,
} from './dsl';
