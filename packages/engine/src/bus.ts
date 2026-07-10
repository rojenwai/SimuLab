/**
 * Observability event bus.
 *
 * Distinct from `EventQueue`, and the distinction matters:
 *
 *   EventQueue  simulation-time. Ordered by (time, seq). Drives the model.
 *               Dijkstra's priority queue *is* this.
 *   EventBus    wall-clock. Fire-and-forget. Drives instrumentation.
 *
 * Listeners are strictly observers. The engine never reads anything back from
 * them, so a listener cannot perturb a run -- determinism survives whether you
 * attach an analytics recorder, five, or none. Anything a listener mutates on
 * the world is a bug in the listener.
 *
 * Emission is kept off the per-entity path. `rule` fires once per rule per
 * tick with an aggregate count, not once per matching entity, because a
 * 100k-cell sweep would otherwise spend more time in the bus than in the rules.
 */

export interface BusEvents {
  /** After the world is constructed and seeded. */
  ready: { tick: number };
  /** After every completed step. */
  tick: { tick: number; time: number; entities: number };
  spawn: { entity: number; tick: number };
  destroy: { entity: number; tick: number };
  /** Aggregate for one rule across one step. */
  rule: { id: string; fires: number; tick: number };
  /** A simulation-time event was scheduled. */
  emit: { event: string; at: number; tick: number };
  halt: { tick: number; reason: string };
  /** Plugin-defined scalar, surfaced in analytics and charts. */
  metric: { name: string; value: number; tick: number };
}

export type BusEventName = keyof BusEvents;
type Listener<K extends BusEventName> = (payload: BusEvents[K]) => void;

export class EventBus {
  private readonly listeners = new Map<BusEventName, Set<(p: never) => void>>();

  /** Returns an unsubscribe function. */
  on<K extends BusEventName>(event: K, fn: Listener<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn as (p: never) => void);
    return () => set.delete(fn as (p: never) => void);
  }

  /** True when anyone is listening. Callers use this to skip building payloads. */
  has(event: BusEventName): boolean {
    const set = this.listeners.get(event);
    return set !== undefined && set.size > 0;
  }

  emit<K extends BusEventName>(event: K, payload: BusEvents[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      // A broken listener must never take the simulation down with it.
      try {
        (fn as Listener<K>)(payload);
      } catch {
        /* observers are not allowed to fail the run */
      }
    }
  }

  clear(): void {
    this.listeners.clear();
  }
}
