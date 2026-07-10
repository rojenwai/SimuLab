/**
 * Deterministic PRNG: xoshiro128** seeded via SplitMix32.
 *
 * Chosen over PCG32 because every operation stays in 32-bit integer space
 * (Math.imul), so no BigInt is required. Determinism is a hard requirement:
 * time travel and comparison mode both rely on bit-identical replay.
 *
 * Math.random() is banned engine-wide.
 */

function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

export class Rng {
  private s0 = 0;
  private s1 = 0;
  private s2 = 0;
  private s3 = 0;

  constructor(seed: number) {
    this.seed(seed);
  }

  /** SplitMix32 expansion of a 32-bit seed into the four-word xoshiro state. */
  seed(seed: number): void {
    let a = seed >>> 0;
    const next = (): number => {
      a = (a + 0x9e3779b9) | 0;
      let t = a ^ (a >>> 16);
      t = Math.imul(t, 0x21f0aaad);
      t ^= t >>> 15;
      t = Math.imul(t, 0x735a2d97);
      t ^= t >>> 15;
      return t >>> 0;
    };
    this.s0 = next();
    this.s1 = next();
    this.s2 = next();
    this.s3 = next();
    // The all-zero state is a fixed point; nudge off it.
    if ((this.s0 | this.s1 | this.s2 | this.s3) === 0) this.s0 = 1;
  }

  nextU32(): number {
    const result = Math.imul(rotl(Math.imul(this.s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (this.s1 << 9) >>> 0;

    this.s2 ^= this.s0;
    this.s3 ^= this.s1;
    this.s1 ^= this.s2;
    this.s0 ^= this.s3;
    this.s2 ^= t;
    this.s3 = rotl(this.s3, 11);

    this.s0 >>>= 0;
    this.s1 >>>= 0;
    this.s2 >>>= 0;
    this.s3 >>>= 0;
    return result;
  }

  /** Uniform in [0, 1). */
  nextFloat(): number {
    return this.nextU32() / 4294967296;
  }

  /** Uniform integer in [0, n). */
  nextInt(n: number): number {
    return Math.floor(this.nextFloat() * n);
  }

  /** Uniform in [lo, hi). */
  nextRange(lo: number, hi: number): number {
    return lo + this.nextFloat() * (hi - lo);
  }

  /** Independent substream, so parallel draws stay reproducible. */
  fork(streamId: number): Rng {
    return new Rng((this.nextU32() ^ Math.imul(streamId, 0x9e3779b9)) >>> 0);
  }

  saveState(): Uint32Array {
    return Uint32Array.of(this.s0, this.s1, this.s2, this.s3);
  }

  loadState(s: ArrayLike<number>): void {
    this.s0 = s[0] >>> 0;
    this.s1 = s[1] >>> 0;
    this.s2 = s[2] >>> 0;
    this.s3 = s[3] >>> 0;
  }
}
