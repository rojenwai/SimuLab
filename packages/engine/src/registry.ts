/**
 * The extension seam.
 *
 * The core used to `switch (spec.kind)` to build a topology, which meant every
 * new simulation family required editing `world.ts`. Now the core looks up a
 * factory it has never heard of. Grid, Space, Graph and Null register
 * themselves exactly the way a third-party plugin does -- they get no
 * privileges the core withholds from anyone else.
 */

export class Registry<T> {
  private readonly items = new Map<string, T>();

  constructor(private readonly label: string) {}

  /**
   * Registering the same key twice is an error unless `override` is set.
   * Two plugins silently claiming `grid` would be a nightmare to debug.
   */
  register(key: string, value: T, opts: { override?: boolean } = {}): this {
    if (this.items.has(key) && !opts.override) {
      throw new Error(`${this.label}: "${key}" is already registered. Pass { override: true } if that is intended.`);
    }
    this.items.set(key, value);
    return this;
  }

  get(key: string): T {
    const found = this.items.get(key);
    if (!found) {
      const known = [...this.items.keys()].sort().join(', ') || '<none>';
      throw new Error(`${this.label}: unknown kind "${key}". Registered: ${known}.`);
    }
    return found;
  }

  tryGet(key: string): T | undefined {
    return this.items.get(key);
  }

  has(key: string): boolean {
    return this.items.has(key);
  }

  /** Sorted, for error messages and stable display. */
  keys(): string[] {
    return [...this.items.keys()].sort();
  }

  /** Registration order, which is the order a UI should present them in. */
  values(): T[] {
    return [...this.items.values()];
  }

  /** Tests only: restore a pristine registry. */
  reset(): void {
    this.items.clear();
  }
}
