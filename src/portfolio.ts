import { CompensatedSum, finite, nonNegative, positive } from "./math.js";
import { blackScholes, type OptionInput, type OptionResult } from "./options.js";

export interface PortfolioPosition extends Pick<OptionInput, "type" | "strike" | "time" | "volatility"> {
  id: string;
  /** Signed number of underlying units, including any contract multiplier. */
  quantity: number;
}

export interface PortfolioScenario {
  name: string;
  /** Relative spot move, e.g. -0.05 for a five percent decline. */
  spotChange?: number;
  /** Absolute annualized volatility change, e.g. 0.01 for one volatility point. */
  volatilityShift?: number;
  rateShift?: number;
  dividendShift?: number;
  /** Years elapsed since the base valuation, through the first expiry. */
  elapsed?: number;
}

export interface PortfolioInput extends Pick<OptionInput, "spot" | "rate" | "dividendYield"> {
  shares?: number;
  positions: readonly PortfolioPosition[];
  scenarios?: readonly PortfolioScenario[];
}

type Risk = Omit<OptionResult, "price" | "itmProbability"> & { npv: number };

export interface PortfolioResult extends Risk {
  /** Price per unit, with NPV and Greeks scaled by signed quantity. */
  positions: (Risk & { id: string; quantity: number; price: number })[];
  scenarios: { name: string; npv: number; pnl: number }[];
}

function uniqueLabel(value: string, field: string, seen: Set<string>) {
  if (typeof value !== "string" || value.trim() === "")
    throw new RangeError(`${field} must be a nonempty string`);
  if (seen.has(value)) throw new RangeError(`duplicate ${field} ${value}`);
  seen.add(value);
}

/** European options on one underlying, with an optional static stock hedge.
 * Each scenario reprices the same holdings independently from the base market. */
export function pricePortfolio(input: PortfolioInput): PortfolioResult {
  const { spot, rate, dividendYield = 0, shares = 0, positions, scenarios = [] } = input;
  positive(spot, "spot");
  finite(rate, "rate");
  finite(dividendYield, "dividendYield");
  finite(shares, "shares");
  if (!Array.isArray(positions)) throw new RangeError("positions must be an array");
  if (!Array.isArray(scenarios)) throw new RangeError("scenarios must be an array");

  const npv = new CompensatedSum();
  const delta = new CompensatedSum();
  const gamma = new CompensatedSum();
  const vega = new CompensatedSum();
  const theta = new CompensatedSum();
  const rho = new CompensatedSum();
  const dividendRho = new CompensatedSum();
  npv.add(finite(shares * spot, "stock value"));
  delta.add(shares);
  const rows: PortfolioResult["positions"] = [];
  const ids = new Set<string>();
  let firstExpiry = Infinity;
  for (const position of positions) {
    uniqueLabel(position?.id, "position id", ids);
    const { id, quantity, type, strike, time, volatility } = position;
    finite(quantity, "quantity");
    const value = blackScholes({ type, strike, time, volatility, spot, rate, dividendYield });
    firstExpiry = Math.min(firstExpiry, time);
    const row = {
      id,
      quantity,
      price: value.price,
      npv: quantity * value.price,
      delta: quantity * value.delta,
      gamma: quantity * value.gamma,
      vega: quantity * value.vega,
      theta: quantity * value.theta,
      rho: quantity * value.rho,
      dividendRho: quantity * value.dividendRho,
    };
    npv.add(row.npv);
    delta.add(row.delta);
    gamma.add(row.gamma);
    vega.add(row.vega);
    theta.add(row.theta);
    rho.add(row.rho);
    dividendRho.add(row.dividendRho);
    rows.push(row);
  }

  const totals: Risk = {
    npv: finite(npv.value, "npv"),
    delta: finite(delta.value, "delta"),
    gamma: finite(gamma.value, "gamma"),
    vega: finite(vega.value, "vega"),
    theta: finite(theta.value, "theta"),
    rho: finite(rho.value, "rho"),
    dividendRho: finite(dividendRho.value, "dividendRho"),
  };
  const changes: PortfolioResult["scenarios"] = [];
  const names = new Set<string>();
  for (const scenario of scenarios) {
    uniqueLabel(scenario?.name, "scenario name", names);
    const {
      name,
      spotChange = 0,
      volatilityShift = 0,
      rateShift = 0,
      dividendShift = 0,
      elapsed = 0,
    } = scenario;
    nonNegative(elapsed, "elapsed");
    if (elapsed > firstExpiry) throw new RangeError("elapsed exceeds the first expiry");
    finite(volatilityShift, "volatilityShift");
    const market = {
      spot: positive(spot * (1 + finite(spotChange, "spotChange")), "scenario spot"),
      rate: finite(rate + finite(rateShift, "rateShift"), "scenario rate"),
      dividendYield: finite(
        dividendYield + finite(dividendShift, "dividendShift"),
        "scenario dividend yield",
      ),
    };
    if (
      elapsed === 0 &&
      volatilityShift === 0 &&
      market.spot === spot &&
      market.rate === rate &&
      market.dividendYield === dividendYield
    ) {
      changes.push({ name, npv: totals.npv, pnl: 0 });
      continue;
    }
    const scenarioValue = new CompensatedSum();
    scenarioValue.add(shares * market.spot);
    for (const { type, strike, time, volatility, quantity } of positions) {
      const value = blackScholes({
        ...market,
        type,
        strike,
        time: time - elapsed,
        volatility: volatility + volatilityShift,
      });
      scenarioValue.add(quantity * value.price);
    }
    const scenarioNpv = finite(scenarioValue.value, "scenario NPV");
    changes.push({ name, npv: scenarioNpv, pnl: finite(scenarioNpv - totals.npv, "scenario P&L") });
  }
  return { ...totals, positions: rows, scenarios: changes };
}

export type { Risk as PositionRisk };
