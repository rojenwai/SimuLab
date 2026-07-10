/**
 * Simulation analytics.
 *
 * Subscribes to the bus; never touches the world. Series are ring-buffered so
 * a long run cannot grow without bound.
 *
 * Time travel makes this subtler than it looks. When the timeline rewinds, the
 * series must rewind with it -- otherwise scrubbing back and replaying forward
 * appends a second copy of history. `truncate(tick)` drops everything after a
 * tick, and re-recording the same tick overwrites rather than appends.
 */

import type { EventBus } from './bus';

export interface Series {
  name: string;
  /** Parallel arrays: value[i] was recorded at tick[i]. */
  ticks: number[];
  values: number[];
}

export interface AnalyticsOptions {
  /** Samples retained per series. */
  window?: number;
}

export class Analytics {
  private readonly series = new Map<string, Series>();
  private readonly unsubscribe: (() => void)[] = [];
  readonly window: number;

  /** Counters that accumulate within a tick and flush on the `tick` event. */
  private spawnsThisTick = 0;
  private destroysThisTick = 0;
  private emitsThisTick = 0;
  private readonly ruleFires = new Map<string, number>();

  constructor(bus: EventBus, opts: AnalyticsOptions = {}) {
    this.window = opts.window ?? 600;

    this.unsubscribe.push(
      bus.on('spawn', () => this.spawnsThisTick++),
      bus.on('destroy', () => this.destroysThisTick++),
      bus.on('emit', () => this.emitsThisTick++),
      bus.on('rule', ({ id, fires }) => this.ruleFires.set(id, (this.ruleFires.get(id) ?? 0) + fires)),
      bus.on('metric', ({ name, value, tick }) => this.record(name, value, tick)),
      bus.on('tick', ({ tick, entities }) => {
        this.record('entities', entities, tick);
        this.record('births', this.spawnsThisTick, tick);
        this.record('deaths', this.destroysThisTick, tick);
        this.record('events', this.emitsThisTick, tick);

        let fires = 0;
        for (const [id, n] of this.ruleFires) {
          fires += n;
          this.record(`rule:${id}`, n, tick);
        }
        this.record('ruleFires', fires, tick);

        this.spawnsThisTick = 0;
        this.destroysThisTick = 0;
        this.emitsThisTick = 0;
        this.ruleFires.clear();
      }),
    );
  }

  /** Overwrites when the same tick is recorded twice (a replay after a seek). */
  record(name: string, value: number, tick: number): void {
    let s = this.series.get(name);
    if (!s) {
      s = { name, ticks: [], values: [] };
      this.series.set(name, s);
    }

    // A rewind landed us before the tail: drop the stale future first, then
    // fall through so the boundary tick is overwritten rather than duplicated.
    if (s.ticks.length && s.ticks[s.ticks.length - 1] > tick) this.truncateSeries(s, tick);

    const last = s.ticks.length - 1;
    if (last >= 0 && s.ticks[last] === tick) {
      s.values[last] = value;
      return;
    }

    s.ticks.push(tick);
    s.values.push(value);
    if (s.ticks.length > this.window) {
      s.ticks.shift();
      s.values.shift();
    }
  }

  private truncateSeries(s: Series, tick: number): void {
    let keep = s.ticks.length;
    while (keep > 0 && s.ticks[keep - 1] > tick) keep--;
    s.ticks.length = keep;
    s.values.length = keep;
  }

  /** Drop every sample after `tick`. Call this when the timeline rewinds. */
  truncate(tick: number): void {
    for (const s of this.series.values()) this.truncateSeries(s, tick);
    this.spawnsThisTick = 0;
    this.destroysThisTick = 0;
    this.emitsThisTick = 0;
    this.ruleFires.clear();
  }

  get(name: string): Series | undefined {
    return this.series.get(name);
  }

  values(name: string): number[] {
    return this.series.get(name)?.values ?? [];
  }

  latest(name: string): number | undefined {
    const s = this.series.get(name);
    return s && s.values.length ? s.values[s.values.length - 1] : undefined;
  }

  names(): string[] {
    return [...this.series.keys()].sort();
  }

  reset(): void {
    this.series.clear();
    this.truncate(-1);
  }

  dispose(): void {
    for (const off of this.unsubscribe) off();
    this.unsubscribe.length = 0;
  }
}
