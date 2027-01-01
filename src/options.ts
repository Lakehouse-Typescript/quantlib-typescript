import { finite, nonNegative, positive, solveRoot } from "./math.js";

export type OptionType = "call" | "put";

interface Contract {
  type: OptionType;
  strike: number;
  /** Years until exercise. */
  time: number;
  /** Annualized, in absolute units for Bachelier and decimal returns otherwise. */
  volatility: number;
}

export interface OptionInput extends Contract {
  spot: number;
  /** Continuously compounded annual risk-free rate. */
  rate: number;
  /** Continuous annual dividend yield, default 0. */
  dividendYield?: number;
}

export interface ForwardOptionInput extends Contract {
  forward: number;
  /** Present value of a unit payment at exercise, default 1. */
  discount?: number;
}

export interface Black76Input extends ForwardOptionInput {
  /** Nonnegative shift applied to both forward and strike. */
  displacement?: number;
}

export interface ForwardOptionResult {
  price: number;
  /** First derivative with respect to the underlying price. */
  delta: number;
  /** Second derivative with respect to the underlying price. */
  gamma: number;
  /** Price change per unit of annual volatility. */
  vega: number;
  /** Exercise probability under the pricing measure. */
  itmProbability: number;
}

export interface OptionResult extends ForwardOptionResult {
  /** Calendar-time decay per year. */
  theta: number;
  /** Price sensitivity to the continuous annual risk-free rate. */
  rho: number;
  /** Price sensitivity to the continuous annual dividend yield. */
  dividendRho: number;
}

export type DigitalOptionInput = OptionInput &
  ({ payoff: "cash"; cash?: number } | { payoff: "asset"; cash?: never });

export type ImpliedVolatilityInput<T extends Contract = OptionInput> = Omit<T, "volatility"> & {
  price: number;
};

const inverseSqrtTwoPi = 1 / Math.sqrt(2 * Math.PI);

export function normalPdf(x: number): number {
  if (x === Infinity || x === -Infinity) return 0;
  finite(x, "x");
  return inverseSqrtTwoPi * Math.exp(-0.5 * x * x);
}

/** Standard normal CDF. Compute the smaller tail directly to retain precision. */
export function normalCdf(x: number): number {
  const density = normalPdf(x);
  const a = Math.abs(x);
  if (a < 2) {
    // Positive-term power series for erf, NIST DLMF 7.6.2.
    let term = x;
    let sum = term;
    for (let n = 3; ; n += 2) {
      term *= (x * x) / n;
      if (sum + term === sum) break;
      sum += term;
    }
    return 0.5 + density * sum;
  }
  // Laplace's continued fraction for the Mills ratio, DLMF 7.9.1.
  let tail = 0;
  for (let n = 100; n > 0; n--) tail = n / (a + tail);
  const probability = density / (a + tail);
  return x < 0 ? probability : 1 - probability;
}

function direction(type: OptionType): number {
  if (type === "call") return 1;
  if (type === "put") return -1;
  throw new RangeError('type must be "call" or "put"');
}

function validateContract(input: Contract): void {
  direction(input.type);
  finite(input.strike, "strike");
  nonNegative(input.time, "time");
  nonNegative(input.volatility, "volatility");
}

export function validateOption(input: OptionInput): void {
  validateContract(input);
  positive(input.spot, "spot");
  nonNegative(input.strike, "strike");
  finite(input.rate, "rate");
  if (input.dividendYield !== undefined) finite(input.dividendYield, "dividendYield");
}

function forwardTerms(input: ForwardOptionInput) {
  validateContract(input);
  const { type, forward, strike, volatility, time, discount = 1 } = input;
  positive(discount, "discount");
  finite(forward, "forward");
  const sign = direction(type);
  const difference = finite(forward - strike, "forward minus strike");
  const stdDev = finite(volatility * Math.sqrt(time), "standard deviation");
  const intrinsic = finite(discount * Math.max(0, sign * difference), "discounted intrinsic value");
  return { sign, difference, stdDev, discount, intrinsic };
}

function deterministic(terms: ReturnType<typeof forwardTerms>): ForwardOptionResult {
  const { sign, difference, discount, intrinsic } = terms;
  const itmProbability = difference === 0 ? 0.5 : Number(sign * difference > 0);
  return {
    price: intrinsic,
    delta: discount * sign * itmProbability,
    gamma: 0,
    vega: 0,
    itmProbability,
  };
}

// For narrow intervals subtracting two CDFs can erase the entire time value.
// Integrate the Taylor expansion of the density about the interval midpoint.
function intervalProbability(midpoint: number, width: number): number {
  if (midpoint > 40) return 0;
  const m2 = midpoint * midpoint;
  const w2 = width * width;
  return normalPdf(midpoint) * width * (1 + w2 * ((m2 - 1) / 24 + (w2 * (m2 * m2 - 6 * m2 + 3)) / 1920));
}

/** Discounted (optionally shifted) Black-76 value and forward sensitivities. */
export function black76(input: Black76Input): ForwardOptionResult {
  const terms = forwardTerms(input);
  const { sign, difference, stdDev, discount, intrinsic } = terms;
  const { displacement = 0 } = input;
  nonNegative(displacement, "displacement");
  const forward = positive(input.forward + displacement, "shifted forward");
  const strike = nonNegative(input.strike + displacement, "shifted strike");
  if (stdDev === 0 || strike === 0) return deterministic(terms);

  const logRatio =
    Math.abs(difference) < strike / 2
      ? Math.log1p(difference / strike)
      : Math.log(forward) - Math.log(strike);
  const mid = logRatio / stdDev;
  const d1 = mid + stdDev / 2;
  const d2 = mid - stdDev / 2;

  // Compute the out-of-the-money premium, then use put-call parity.
  const a = Math.abs(mid);
  const lowerTail = normalCdf(-a - stdDev / 2);
  const mass = stdDev < 0.001 ? intervalProbability(a, stdDev) : normalCdf(-a + stdDev / 2) - lowerTail;
  const extra = Math.min(forward, strike) * mass - Math.abs(difference) * lowerTail;
  const density = normalPdf(d1);
  return {
    price: finite(intrinsic + discount * Math.max(0, extra), "option price"),
    delta: sign * discount * normalCdf(sign * d1),
    gamma: finite((discount * density) / forward / stdDev, "gamma"),
    vega: finite(discount * density * forward * Math.sqrt(input.time), "vega"),
    itmProbability: normalCdf(sign * d2),
  };
}

/** Discounted Bachelier value and forward sensitivities under normal dynamics. */
export function bachelier(input: ForwardOptionInput): ForwardOptionResult {
  const terms = forwardTerms(input);
  const { sign, difference, stdDev, discount, intrinsic } = terms;
  if (stdDev === 0) return deterministic(terms);
  const d = difference / stdDev;
  const density = normalPdf(d);
  const itmProbability = normalCdf(sign * d);
  const extra = stdDev * density - Math.abs(difference) * normalCdf(-Math.abs(d));
  return {
    price: finite(intrinsic + discount * Math.max(0, extra), "option price"),
    delta: sign * discount * itmProbability,
    gamma: finite((discount * density) / stdDev, "gamma"),
    vega: finite(discount * density * Math.sqrt(input.time), "vega"),
    itmProbability,
  };
}

// Black's formula is homogeneous in forward and strike. Discounting both
// before pricing keeps spot arbitrage bounds exact even for large carry.
function spotTerms(input: OptionInput) {
  validateOption(input);
  const { spot, rate, strike, time, dividendYield = 0 } = input;
  const yieldFactor = positive(Math.exp(-dividendYield * time), "dividend discount factor");
  const discount = positive(Math.exp(-rate * time), "risk-free discount factor");
  return { yieldFactor, discountedSpot: spot * yieldFactor, discountedStrike: strike * discount };
}

/** European Black–Scholes–Merton option, with spot delta and gamma. */
export function blackScholes(input: OptionInput): OptionResult {
  const { yieldFactor, discountedSpot, discountedStrike } = spotTerms(input);
  const { spot, type, rate, dividendYield = 0, time, volatility } = input;
  const result = black76({ type, forward: discountedSpot, strike: discountedStrike, time, volatility });
  const delta = result.delta * yieldFactor;
  const theta =
    time === 0
      ? 0
      : rate * result.price - (rate - dividendYield) * spot * delta - (volatility * result.vega) / (2 * time);
  return {
    ...result,
    delta,
    gamma: finite(result.gamma * yieldFactor * yieldFactor, "gamma"),
    theta: finite(theta, "theta"),
    rho: finite(direction(type) * time * discountedStrike * result.itmProbability, "rho"),
    dividendRho: finite(-time * spot * delta, "dividend rho"),
  };
}

/** European cash-or-nothing or asset-or-nothing digital option. */
export function digitalOption(input: DigitalOptionInput): number {
  const result = blackScholes(input);
  if (input.payoff === "asset") {
    if (input.cash !== undefined) throw new RangeError("cash requires a cash payoff");
    return finite(input.spot * Math.abs(result.delta), "asset digital price");
  }
  if (input.payoff !== "cash") throw new RangeError('payoff must be "cash" or "asset"');
  const { cash = 1 } = input;
  nonNegative(cash, "cash");
  return finite(cash * result.itmProbability * Math.exp(-input.rate * input.time), "cash digital price");
}

function implied(
  input: ImpliedVolatilityInput<ForwardOptionInput>,
  priceAt: (type: OptionType, volatility: number) => number,
  upperPrice: number,
): number {
  const { price, type, time, forward, strike } = input;
  nonNegative(price, "price");
  positive(time, "time");
  const lowerPrice = priceAt(type, 0);
  if (price < lowerPrice || price >= upperPrice) {
    throw new RangeError("price outside the finite-volatility arbitrage bounds");
  }
  if (price === lowerPrice) return 0;

  // Solve for the out-of-the-money option to keep small time values visible.
  const otmType = forward > strike ? "put" : "call";
  const premium = price - lowerPrice;
  const residual = (volatility: number) => priceAt(otmType, volatility) - premium;
  let high = 1 / Math.sqrt(time);
  while (residual(high) < 0) high = positive(2 * high, "volatility bound");
  // Scaling the bracket makes the stopping tolerance relative to the
  // volatility, including for small normal volatilities quoted in rate units.
  while (residual(high / 2) > 0) high /= 2;
  return high * solveRoot((x) => residual(x * high), 0, 1, { tolerance: 2 * Number.EPSILON });
}

export function black76ImpliedVolatility(input: ImpliedVolatilityInput<Black76Input>): number {
  const { type, forward, strike, discount = 1, displacement = 0 } = input;
  positive(strike + displacement, "shifted strike");
  const upperPrice = discount * ((type === "call" ? forward : strike) + displacement);
  return implied(
    input,
    (side, volatility) => black76({ ...input, type: side, volatility }).price,
    upperPrice,
  );
}

export function bachelierImpliedVolatility(input: ImpliedVolatilityInput<ForwardOptionInput>): number {
  return implied(
    input,
    (side, volatility) => bachelier({ ...input, type: side, volatility }).price,
    Infinity,
  );
}

export function impliedVolatility(input: ImpliedVolatilityInput): number {
  const { discountedSpot, discountedStrike } = spotTerms({ ...input, volatility: 0 });
  const { type, time, price } = input;
  return black76ImpliedVolatility({ type, forward: discountedSpot, strike: discountedStrike, time, price });
}

export type { Contract as OptionContract };
