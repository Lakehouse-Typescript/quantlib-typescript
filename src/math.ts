/** Neumaier summation retains small payments when larger opposing flows cancel. */
export class CompensatedSum {
  private sum = 0;
  private correction = 0;

  add(term: number): void {
    const next = this.sum + term;
    this.correction += Math.abs(this.sum) >= Math.abs(term) ? this.sum - next + term : term - next + this.sum;
    this.sum = next;
  }

  get value(): number {
    return this.sum + this.correction;
  }
}

export function finite(value: number, name: string): number {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be finite`);
  return value;
}

export function positive(value: number, name: string): number {
  if (!(finite(value, name) > 0)) throw new RangeError(`${name} must be positive`);
  return value;
}

export function nonNegative(value: number, name: string): number {
  if (finite(value, name) < 0) throw new RangeError(`${name} must be nonnegative`);
  return value;
}

export function integer(value: number, name: string, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new RangeError(`${name} must be an integer between ${min} and ${max}`);
  return value;
}

export interface RootOptions {
  /** Absolute tolerance in units of x. */
  tolerance?: number;
  maxIterations?: number;
}

/** Find a zero of a continuous function by bisecting a sign-changing bracket. */
export function solveRoot(
  fn: (x: number) => number,
  lower: number,
  upper: number,
  { tolerance = 1e-13, maxIterations = 256 }: RootOptions = {},
): number {
  positive(tolerance, "tolerance");
  integer(maxIterations, "maxIterations", 1, 10000);
  if (finite(lower, "lower") >= finite(upper, "upper")) throw new RangeError("lower must be less than upper");
  const left = finite(fn(lower), "f(lower)");
  if (left === 0) return lower;
  const right = finite(fn(upper), "f(upper)");
  if (right === 0) return upper;
  if (Math.sign(left) === Math.sign(right)) throw new RangeError("root must be bracketed");
  for (let i = 0; i < maxIterations; i++) {
    const mid = lower / 2 + upper / 2;
    if (mid === lower || mid === upper || (upper - lower) / 2 <= tolerance) return mid;
    const value = finite(fn(mid), "f(x)");
    if (value === 0) return mid;
    if (Math.sign(value) === Math.sign(left)) lower = mid;
    else upper = mid;
  }
  throw new RangeError("root solver exceeded maxIterations");
}
