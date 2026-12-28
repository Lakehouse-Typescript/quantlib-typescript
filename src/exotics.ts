import { finite, integer, positive } from "./math.js";
import { black76, blackScholes, normalCdf, type OptionInput, validateOption } from "./options.js";

export interface Barrier {
  level: number;
  direction: "up" | "down";
  knock: "in" | "out";
}

function touches(barrier: Barrier, spot: number) {
  positive(barrier.level, "barrier level");
  if (barrier.knock !== "in" && barrier.knock !== "out") throw new RangeError("invalid knock");
  if (barrier.direction !== "up" && barrier.direction !== "down")
    throw new RangeError("invalid barrier direction");
  return barrier.direction === "up" ? spot >= barrier.level : spot <= barrier.level;
}

// Product of an exponential and a Gaussian tail. The reflected density can
// have a huge multiplier and a tiny mass when carry dominates volatility.
function weightedCdf(x: number, logWeight: number): number {
  if (x === -Infinity) return 0;
  if (x === Infinity) return Math.exp(logWeight);
  if (x > -32) return Math.exp(logWeight + Math.log(normalCdf(x)));
  const r = 1 / (x * x);
  const series = 1 - r * (1 - r * (3 - r * (15 - r * (105 - 945 * r))));
  return Math.exp(logWeight - (x * x) / 2 - Math.log(-x) - Math.log(2 * Math.PI) / 2 + Math.log(series));
}

function intervalMass(low: number, high: number, logWeight: number) {
  return low > 0
    ? weightedCdf(-low, logWeight) - weightedCdf(-high, logWeight)
    : weightedCdf(high, logWeight) - weightedCdf(low, logWeight);
}

/** Continuous monitoring from valuation through expiry, with zero rebate. */
export function barrierOption(input: OptionInput & { barrier: Barrier }): number {
  const vanilla = blackScholes(input).price;
  const { barrier, spot, strike, time, rate, volatility, dividendYield = 0, type } = input;
  const knockIn = barrier.knock === "in";
  const carry = (rate - dividendYield) * time;
  const variance = volatility * volatility * time;
  if (touches(barrier, spot)) return knockIn ? vanilla : 0;
  if (variance === 0) return touches(barrier, spot * Math.exp(carry)) === knockIn ? vanilla : 0;

  // Integrate the payoff over the surviving, in-the-money interval of log(S_T/S_0).
  // Subtract the reflected normal density to remove paths that touched the barrier.
  const h = Math.log(barrier.level / spot);
  const k = Math.log(strike / spot);
  const lo = Math.max(type === "call" ? k : -Infinity, barrier.direction === "down" ? h : -Infinity);
  const hi = Math.min(type === "put" ? k : Infinity, barrier.direction === "up" ? h : Infinity);
  if (lo >= hi) return knockIn ? vanilla : 0;

  const sigma = Math.sqrt(variance);
  const survivingMass = (mean: number) => {
    const l = (lo - mean) / sigma;
    const u = (hi - mean) / sigma;
    const shift = (2 * h) / sigma;
    return intervalMass(l, u, 0) - intervalMass(l - shift, u - shift, (2 * h * mean) / variance);
  };
  const equity = spot * Math.exp(-dividendYield * time) * survivingMass(carry + variance / 2);
  const cash = strike * Math.exp(-rate * time) * survivingMass(carry - variance / 2);
  const value = finite(type === "call" ? equity - cash : cash - equity, "barrier price");
  const out = Math.min(vanilla, Math.max(0, value));
  return knockIn ? vanilla - out : out;
}

/** Equally spaced future fixings including maturity, with no past observations. */
export function geometricAsianOption(input: OptionInput & { observations: number }): number {
  validateOption(input);
  const { spot, strike, time, rate, volatility, dividendYield = 0, type } = input;
  const n = integer(input.observations, "observations", 1, 1000000);
  const averageTime = (time * (n + 1)) / (2 * n);
  const effectiveVol = volatility * Math.sqrt(((n + 1) * (2 * n + 1)) / (6 * n * n));
  const logCarry = (rate - dividendYield - (volatility * volatility) / 2) * averageTime;
  const forward = spot * Math.exp(logCarry + (effectiveVol * effectiveVol * time) / 2);
  return black76({ type, forward, strike, time, volatility: effectiveVol, discount: Math.exp(-rate * time) })
    .price;
}

export interface MonteCarloInput extends OptionInput {
  payoff?: "vanilla" | "arithmetic-asian" | "geometric-asian" | Barrier;
  /** Discrete future fixings or monitoring dates. Defaults to twelve for path-dependent payoffs. */
  observations?: number;
  /** Number of independent samples. Each sample uses two paths when antithetic is enabled. */
  samples?: number;
  seed?: number;
  antithetic?: boolean;
  /** Use a geometric Asian with coefficient one as the control for arithmetic averaging. */
  controlVariate?: boolean;
}

export interface SimulationResult {
  price: number;
  standardError: number;
  confidenceInterval95: [number, number];
  samples: number;
  paths: number;
  seed: number;
}

// Mulberry32 with open-interval uniforms and paired Box-Muller normals.
function normalGenerator(seed: number) {
  let state = seed;
  function uniform() {
    state = (state + 0x6d2b79f5) | 0;
    let z = Math.imul(state ^ (state >>> 15), 1 | state);
    z ^= z + Math.imul(z ^ (z >>> 7), 61 | z);
    return (((z ^ (z >>> 14)) >>> 0) + 0.5) / 4294967296;
  }
  let spare: number | undefined;
  return () => {
    if (spare !== undefined) {
      const z = spare;
      spare = undefined;
      return z;
    }
    const radius = Math.sqrt(-2 * Math.log(uniform()));
    const angle = 2 * Math.PI * uniform();
    spare = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
}

/** Risk-neutral GBM simulation with exact lognormal steps at each observation. */
export function monteCarloOption(input: MonteCarloInput): SimulationResult {
  validateOption(input);
  const {
    type,
    spot,
    strike,
    rate,
    volatility,
    time,
    dividendYield = 0,
    payoff = "vanilla",
    antithetic = true,
    controlVariate = payoff === "arithmetic-asian",
  } = input;
  const samples = integer(input.samples ?? 20000, "samples", 2, 10000000);
  const seed = integer(input.seed ?? 42, "seed", 0, 0xffffffff);
  const n = integer(input.observations ?? (payoff === "vanilla" ? 1 : 12), "observations", 1, 1000000);
  if (typeof antithetic !== "boolean" || typeof controlVariate !== "boolean")
    throw new TypeError("antithetic and controlVariate must be booleans");
  if (controlVariate && payoff !== "arithmetic-asian")
    throw new RangeError("controlVariate applies to arithmetic-asian");
  if (
    payoff !== "vanilla" &&
    payoff !== "arithmetic-asian" &&
    payoff !== "geometric-asian" &&
    (!payoff || typeof payoff !== "object")
  )
    throw new RangeError("invalid payoff");
  const barrier = typeof payoff === "object" ? payoff : undefined;
  // With deterministic carry the path is monotone, so endpoints are sufficient.
  // Evaluating the exact endpoint preserves a touch at the final fixing.
  if (barrier && (volatility === 0 || time === 0)) {
    const price = barrierOption({ ...input, barrier });
    return {
      price,
      standardError: 0,
      confidenceInterval95: [price, price],
      samples,
      paths: samples * (antithetic ? 2 : 1),
      seed,
    };
  }
  const touched = barrier ? touches(barrier, spot) : false;
  const controlPrice = controlVariate ? geometricAsianOption({ ...input, observations: n }) : 0;
  const dt = time / n;
  const drift = (rate - dividendYield - (volatility * volatility) / 2) * dt;
  const diffusion = volatility * Math.sqrt(dt);
  const discount = Math.exp(-rate * time);
  const sign = type === "call" ? 1 : -1;
  const intrinsic = (s: number) => Math.max(0, sign * (s - strike));
  const normal = normalGenerator(seed);
  const shocks = new Float64Array(n);
  function path(direction: number) {
    let logReturn = 0,
      sum = 0,
      logSum = 0,
      value = spot;
    let hit = touched;
    for (let i = 0; i < n; i++) {
      logReturn += drift + direction * shocks[i]!;
      value = spot * Math.exp(logReturn);
      sum += value;
      logSum += logReturn;
      if (barrier && !hit) hit = barrier.direction === "up" ? value >= barrier.level : value <= barrier.level;
    }
    if (barrier && hit !== (barrier.knock === "in")) return 0;
    if (payoff === "geometric-asian") return discount * intrinsic(spot * Math.exp(logSum / n));
    if (payoff === "arithmetic-asian") {
      const control = controlVariate ? intrinsic(spot * Math.exp(logSum / n)) : 0;
      return controlPrice + discount * (intrinsic(sum / n) - control);
    }
    return discount * intrinsic(value);
  }

  let mean = 0,
    m2 = 0;
  for (let i = 1; i <= samples; i++) {
    for (let j = 0; j < n; j++) shocks[j] = normal() * diffusion;
    const sample = antithetic ? (path(1) + path(-1)) / 2 : path(1);
    const difference = sample - mean;
    mean += difference / i;
    m2 += difference * (sample - mean);
  }
  const standardError = finite(Math.sqrt(m2 / ((samples - 1) * samples)), "standard error");
  const margin = 1.959963984540054 * standardError;
  return {
    price: finite(mean, "simulation price"),
    standardError,
    confidenceInterval95: [mean - margin, mean + margin],
    samples,
    paths: samples * (antithetic ? 2 : 1),
    seed,
  };
}
