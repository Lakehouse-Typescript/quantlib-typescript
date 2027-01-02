import { finite, nonNegative, positive } from "./math.js";

export interface SabrInput {
  time: number;
  strike: number;
  forward: number;
  alpha: number;
  beta: number;
  nu: number;
  rho: number;
  displacement?: number;
}

/** Hagan's shifted lognormal SABR approximation, in annualized Black volatility units. */
export function sabrVolatility(input: SabrInput): number {
  const { time, alpha, beta, nu, rho, displacement = 0 } = input;
  nonNegative(time, "time");
  positive(alpha, "alpha");
  nonNegative(nu, "nu");
  if (nonNegative(beta, "beta") > 1) throw new RangeError("beta must be in [0, 1]");
  if (Math.abs(finite(rho, "rho")) >= 1) throw new RangeError("rho must be in (-1, 1)");
  nonNegative(displacement, "displacement");
  const f = positive(input.forward + displacement, "shifted forward");
  const k = positive(input.strike + displacement, "shifted strike");
  const elasticity = 1 - beta;
  const logM = Math.abs(f - k) < k / 2 ? Math.log1p((f - k) / k) : Math.log(f) - Math.log(k);
  const local = alpha * Math.exp(-0.5 * elasticity * (Math.log(f) + Math.log(k)));
  const z = (nu * logM) / local;
  const orthogonal = Math.sqrt((1 - rho) * (1 + rho));
  // The asinh representation avoids cancellation at large negative z.
  const ratio =
    Math.abs(z) < 1e-5
      ? 1 - (rho * z) / 2 + ((2 - 3 * rho * rho) * z * z) / 12
      : z / (Math.asinh((z - rho) / orthogonal) + Math.atanh(rho));
  const shape = (elasticity * logM) ** 2;
  const correction =
    ((elasticity * local) ** 2 + 6 * rho * beta * nu * local + (2 - 3 * rho * rho) * nu * nu) / 24;
  return positive(
    (local * ratio * (1 + time * correction)) / (1 + shape / 24 + (shape * shape) / 1920),
    "SABR volatility",
  );
}

export interface SurfaceInput {
  times: readonly number[];
  strikes: readonly number[];
  /** Row per strike, column per maturity. */
  volatilities: readonly (readonly number[])[];
  /** Extend the outermost volatility flat in strike and beyond the last expiry. */
  extrapolate?: boolean;
}

export interface BlackVarianceSurface {
  variance(time: number, strike: number): number;
  volatility(time: number, strike: number): number;
  forwardVolatility(start: number, end: number, strike: number): number;
}

function axis(values: readonly number[], name: string) {
  if (!Array.isArray(values) || values.length === 0) throw new RangeError(`expected ${name}`);
  let prev = -Infinity;
  return Array.from(values, (value) => {
    if (finite(value, name) <= prev) throw new RangeError(`${name} must increase strictly`);
    return (prev = value);
  });
}

function interpolate(grid: number[], x: number, value: (i: number) => number) {
  if (x <= grid[0]!) return value(0);
  if (x >= grid.at(-1)!) return value(grid.length - 1);
  let lo = 0,
    hi = grid.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (grid[mid]! <= x) lo = mid;
    else hi = mid;
  }
  const w = (x - grid[lo]!) / (grid[hi]! - grid[lo]!);
  return (1 - w) * value(lo) + w * value(hi);
}

/** Bilinear interpolation in total Black variance, anchored at zero variance at time zero. */
export function blackVarianceSurface(input: SurfaceInput): BlackVarianceSurface {
  const times = axis(input.times, "times");
  positive(times[0]!, "first expiry");
  const strikes = axis(input.strikes, "strikes");
  const { volatilities, extrapolate = false } = input;
  if (typeof extrapolate !== "boolean") throw new TypeError("extrapolate must be a boolean");
  if (!Array.isArray(volatilities) || volatilities.length !== strikes.length)
    throw new RangeError("expected a row per strike");
  const variances = strikes.map((_, i) => {
    const row = volatilities[i];
    if (!Array.isArray(row) || row.length !== times.length)
      throw new RangeError("expected a column per expiry");
    return times.map((t, j) => finite(t * nonNegative(row[j]!, "volatility") ** 2, "variance"));
  });

  function validate(time: number, strike: number) {
    nonNegative(time, "time");
    finite(strike, "strike");
    if (!extrapolate && (time > times.at(-1)! || strike < strikes[0]! || strike > strikes.at(-1)!))
      throw new RangeError("outside the volatility surface");
  }

  // Index of the first expiry strictly after time.
  function segment(time: number) {
    let lo = 0, hi = times.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (times[mid]! <= time) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function slope(row: number[], i: number) {
    if (i === 0) return row[0]! / times[0]!;
    if (i === times.length) return row[i - 1]! / times[i - 1]!;
    return (row[i]! - row[i - 1]!) / (times[i]! - times[i - 1]!);
  }

  function variance(time: number, strike: number) {
    validate(time, strike);
    const t = Math.max(times[0]!, Math.min(time, times.at(-1)!));
    const v = interpolate(strikes, strike, (i) => interpolate(times, t, (j) => variances[i]![j]!));
    return finite(v * (time / t), "variance");
  }
  return {
    variance,
    volatility(time, strike) {
      const t = time === 0 ? times[0]! : time;
      return Math.sqrt(variance(t, strike) / t);
    },
    forwardVolatility(start, end, strike) {
      const duration = positive(end - start, "forward interval");
      validate(end, strike);
      nonNegative(start, "time");
      const first = segment(start);
      const last = first === times.length || end <= times[first]! ? first : segment(end);
      // Subtracting nearly equal total variances loses precision on short intervals.
      // Use slopes at the edges and telescope all complete interior segments.
      const rate = interpolate(strikes, strike, (i) => {
        const row = variances[i]!;
        if (first === last) return slope(row, first);
        const left = slope(row, first) * (times[first]! - start);
        const middle = row[last - 1]! - row[first]!;
        const right = end === times[last - 1]! ? 0 : slope(row, last) * (end - times[last - 1]!);
        return (left + middle + right) / duration;
      });
      return Math.sqrt(nonNegative(rate, "forward variance"));
    },
  };
}
