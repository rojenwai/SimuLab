/**
 * Discrete-event queue: a binary min-heap keyed by (time, sequence).
 *
 * The monotonic `seq` counter breaks ties deterministically, which is what
 * makes FIFO-within-a-timestamp (and hence BFS layer order) reproducible.
 *
 * This heap *is* the priority queue for Dijkstra and A*: a rule emits `settle`
 * at `time = tentative distance`, and popping in time order settles nodes in
 * distance order. No separate PQ implementation exists in the engine.
 */

export interface SimEvent {
  time: number;
  seq: number;
  name: string;
  /** Entity the handler binds as `self`; -1 for global events. */
  self: number;
  locals: Record<string, number> | null;
}

export class EventQueue {
  private heap: SimEvent[] = [];
  private counter = 0;

  get size(): number {
    return this.heap.length;
  }

  clear(): void {
    this.heap.length = 0;
    this.counter = 0;
  }

  push(name: string, self: number, time: number, locals: Record<string, number> | null = null): void {
    const ev: SimEvent = { time, seq: this.counter++, name, self, locals };
    this.heap.push(ev);
    this.siftUp(this.heap.length - 1);
  }

  peek(): SimEvent | undefined {
    return this.heap[0];
  }

  pop(): SimEvent | undefined {
    const h = this.heap;
    if (h.length === 0) return undefined;
    const top = h[0];
    const last = h.pop() as SimEvent;
    if (h.length > 0) {
      h[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  private less(a: SimEvent, b: SimEvent): boolean {
    return a.time !== b.time ? a.time < b.time : a.seq < b.seq;
  }

  private siftUp(i: number): void {
    const h = this.heap;
    const node = h[i];
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(node, h[p])) break;
      h[i] = h[p];
      i = p;
    }
    h[i] = node;
  }

  private siftDown(i: number): void {
    const h = this.heap;
    const n = h.length;
    const node = h[i];
    for (;;) {
      const l = 2 * i + 1;
      if (l >= n) break;
      const rr = l + 1;
      const c = rr < n && this.less(h[rr], h[l]) ? rr : l;
      if (!this.less(h[c], node)) break;
      h[i] = h[c];
      i = c;
    }
    h[i] = node;
  }

  snapshot(): { heap: SimEvent[]; counter: number } {
    return {
      heap: this.heap.map((e) => ({ ...e, locals: e.locals ? { ...e.locals } : null })),
      counter: this.counter,
    };
  }

  restore(s: { heap: SimEvent[]; counter: number }): void {
    this.heap = s.heap.map((e) => ({ ...e, locals: e.locals ? { ...e.locals } : null }));
    this.counter = s.counter;
  }
}
