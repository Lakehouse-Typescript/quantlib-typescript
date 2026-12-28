import { finite, integer } from "./math.js";
import { type OptionInput, validateOption } from "./options.js";

export interface BinomialInput extends OptionInput {
  steps?: number;
  /** Early exercise at any step, at selected steps, or only at expiry. Expiry is always included. */
  exercise?: "american" | "european" | readonly number[];
  /** crr matches QuantLib's log-drift convention. exact-crr matches the expected stock price. */
  method?: "crr" | "exact-crr" | "jarrow-rudd";
}

export interface TreeResult {
  price: number;
  delta: number;
  gamma: number;
  steps: number;
}

function exerciseRule(exercise: BinomialInput["exercise"], steps: number) {
  if (exercise === "american") return () => true;
  if (exercise === undefined || exercise === "european") return () => false;
  if (!Array.isArray(exercise)) throw new RangeError("invalid exercise rule");
  const dates = new Set(exercise.map((i) => integer(i, "exercise step", 0, steps)));
  return (i: number) => dates.has(i);
}

/** Recombining equity tree. Greeks use the first two layers of the lattice. */
export function binomialOption(input: BinomialInput): TreeResult {
  validateOption(input);
  const { type, spot, strike, time, volatility, rate, dividendYield = 0, method = "crr" } = input;
  const steps = integer(input.steps ?? 500, "steps", 2, 10000);
  const exercisable = exerciseRule(input.exercise, steps);
  if (method !== "crr" && method !== "exact-crr" && method !== "jarrow-rudd")
    throw new RangeError("invalid tree method");
  const sign = type === "call" ? 1 : -1;
  const dt = time / steps;
  const dx = volatility * Math.sqrt(dt);
  const carry = (rate - dividendYield) * dt;
  const drift = carry - 0.5 * dx * dx;

  if (dx === 0) {
    let price = -1;
    let delta = 0;
    for (let i = steps; i >= 0; i--) {
      if (i !== steps && !exercisable(i)) continue;
      const slope = sign * Math.exp(-dividendYield * i * dt);
      const intrinsic = finite(slope * spot - sign * strike * Math.exp(-rate * i * dt), "exercise value");
      if (Math.max(0, intrinsic) > price) {
        price = Math.max(0, intrinsic);
        delta = intrinsic > 0 ? slope : intrinsic === 0 ? slope / 2 : 0;
      }
    }
    return { price, delta, gamma: 0, steps };
  }

  const center = method === "jarrow-rudd" ? drift : 0;
  const p =
    method === "jarrow-rudd"
      ? 0.5
      : method === "exact-crr"
        ? Math.expm1(carry + dx) / Math.expm1(2 * dx)
        : 0.5 + (0.5 * drift) / dx;
  if (!(p >= 0 && p <= 1))
    throw new RangeError("invalid transition probability, increase steps or use jarrow-rudd");
  const discount = Math.exp(-rate * dt);
  // If every terminal node is in the money, roll back only the early-exercise
  // premium. Removing the affine payoff keeps a narrow grid from amplifying
  // rounding in two nearly identical hedge ratios into a large spurious gamma.
  const linear = sign * (Math.log(spot / strike) + center * steps) > steps * dx;
  const logGrowth = center + Math.log1p(p * Math.expm1(dx) + (1 - p) * Math.expm1(-dx)) - rate * dt;
  const values = new Float64Array(steps + 1);
  let delta = 0;
  let gamma = 0;
  for (let i = steps; i >= 0; i--) {
    const exercise = i === steps || exercisable(i);
    const remaining = steps - i;
    const cashChange = linear ? strike * Math.expm1(-rate * dt * remaining) : 0;
    const stockChange = linear ? Math.expm1(logGrowth * remaining) : 0;
    for (let j = 0; j <= i; j++) {
      const continuation = i === steps ? 0 : discount * ((1 - p) * values[j]! + p * values[j + 1]!);
      values[j] = continuation;
      if (!exercise) continue;
      const logMove = center * i + (2 * j - i) * dx;
      const exerciseValue = linear
        ? sign * (cashChange - spot * Math.exp(logMove) * stockChange)
        : sign * (spot - strike + spot * Math.expm1(logMove));
      if (exerciseValue > continuation) {
        if (i === 0) return { price: sign * (spot - strike), delta: sign, gamma: 0, steps };
        values[j] = exerciseValue;
      }
    }
    if (i === 2) {
      const middle = spot * Math.exp(2 * center);
      const up = (values[2]! - values[1]!) / (middle * Math.expm1(2 * dx));
      const down = (values[1]! - values[0]!) / (-middle * Math.expm1(-2 * dx));
      gamma = (up - down) / (middle * Math.sinh(2 * dx));
    } else if (i === 1) {
      delta = (values[1]! - values[0]!) / (2 * spot * Math.exp(center) * Math.sinh(dx));
    }
  }
  const base = linear ? sign * (spot * Math.exp(logGrowth * steps) - strike * Math.exp(-rate * time)) : 0;
  if (linear) delta += sign * Math.exp(logGrowth * (steps - 1));
  return {
    price: finite(values[0]! + base, "tree price"),
    delta: finite(delta, "tree delta"),
    gamma: finite(gamma, "tree gamma"),
    steps,
  };
}
