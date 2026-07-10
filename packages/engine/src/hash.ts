/**
 * FNV-1a state hashing.
 *
 * Floats are quantized to 1e-6 before mixing. Determinism is guaranteed within
 * one engine build; quantizing keeps benign last-bit noise from failing a
 * comparison while still catching any real divergence.
 */

const PRIME = 0x01000193;

export class Hasher {
  private h = 0x811c9dc5;

  byte(x: number): this {
    this.h ^= x & 0xff;
    this.h = Math.imul(this.h, PRIME);
    return this;
  }

  u32(x: number): this {
    return this.byte(x).byte(x >>> 8).byte(x >>> 16).byte(x >>> 24);
  }

  /** Quantize to 1e-6 so cross-run float noise below tolerance is invisible. */
  float(v: number): this {
    if (!Number.isFinite(v)) return this.u32(v > 0 ? 0x7f800000 : v < 0 ? 0xff800000 : 0x7fc00000);
    return this.u32(Math.round(v * 1e6) | 0);
  }

  value(v: number, isFloat: boolean): this {
    return isFloat ? this.float(v) : this.u32(v | 0);
  }

  digest(): number {
    return this.h >>> 0;
  }
}
