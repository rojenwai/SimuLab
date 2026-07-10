/**
 * Every simulation family, declared as a plugin.
 *
 * A plugin names the topologies it introduces, the renderer that draws it, and
 * the scenarios it ships. Registering it is the only contact with the core.
 *
 * The four original families introduce no topologies -- grid, space, graph and
 * none already exist -- and use the four built-in renderers. The four new ones
 * demonstrate the point of the exercise: Particle Physics, Drone Swarm, Traffic
 * and Network Routing were added without a single line changing in
 * `packages/engine/src`.
 */

import { registerPlugin, type SimulationPlugin } from '@simulab/engine';
import { caScenarios } from './ca';
import { agentScenarios } from './agents';
import { graphScenarios } from './graph';
import { schedulingScenarios } from './scheduling';
import { particleScenarios } from './particles';
import { droneScenarios } from './drones';
import { trafficScenarios } from './traffic';
import { routingScenarios } from './routing';

export const cellularAutomataPlugin: SimulationPlugin = {
  id: 'cellular-automata',
  name: 'Cellular Automata',
  description: 'Lattice rules. Local, synchronous, and startlingly expressive.',
  scenarios: caScenarios,
};

export const agentsPlugin: SimulationPlugin = {
  id: 'agent-based',
  name: 'Agent-Based',
  description: 'Autonomous agents in continuous space; behaviour emerges from local rules.',
  scenarios: agentScenarios,
};

export const graphPlugin: SimulationPlugin = {
  id: 'graph-algorithms',
  name: 'Graph Algorithms',
  description: 'Discrete-event search. The scheduler heap is the priority queue.',
  scenarios: graphScenarios,
};

export const schedulingPlugin: SimulationPlugin = {
  id: 'scheduling',
  name: 'Scheduling & Queues',
  description: 'One program, three policies. Only the dispatcher key changes.',
  scenarios: schedulingScenarios,
};

export const particlesPlugin: SimulationPlugin = {
  id: 'particle-physics',
  name: 'Particle Physics',
  description: 'Forces, integration and collision, built from movement primitives.',
  scenarios: particleScenarios,
};

export const dronesPlugin: SimulationPlugin = {
  id: 'drone-swarm',
  name: 'Drone Swarm',
  description: 'Sensors via raycast, targets via nearest, coordination via separation.',
  scenarios: droneScenarios,
};

export const trafficPlugin: SimulationPlugin = {
  id: 'traffic',
  name: 'Traffic Systems',
  description: 'Car-following on a ring road. Phantom jams from nothing but reaction time.',
  scenarios: trafficScenarios,
};

export const routingPlugin: SimulationPlugin = {
  id: 'network-routing',
  name: 'Network Routing',
  description: 'Packets, queues, drops and latency over a discrete-event network.',
  scenarios: routingScenarios,
};

export const builtinPlugins: SimulationPlugin[] = [
  cellularAutomataPlugin,
  agentsPlugin,
  graphPlugin,
  schedulingPlugin,
  particlesPlugin,
  dronesPlugin,
  trafficPlugin,
  routingPlugin,
];

let registered = false;

/** Idempotent: the worker and the main thread both import this module. */
export function registerBuiltins(): void {
  if (registered) return;
  registered = true;
  for (const p of builtinPlugins) registerPlugin(p);
}
