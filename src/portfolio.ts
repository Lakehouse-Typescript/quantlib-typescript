import { finite, nonNegative, positive } from "./math.js";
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

  const totals: Risk = {
    npv: finite(shares * spot, "stock value"),
    delta: shares,
    gamma: 0,
    vega: 0,
    theta: 0,
    rho: 0,
    dividendRho: 0,
  };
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
    for (const key of ["npv", "delta", "gamma", "vega", "theta", "rho", "dividendRho"] as const)
      totals[key] = finite(totals[key] + row[key], key);
    rows.push(row);
  }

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
    let npv = shares * market.spot;
    for (const { type, strike, time, volatility, quantity } of positions) {
      const value = blackScholes({
        ...market,
        type,
        strike,
        time: time - elapsed,
        volatility: volatility + volatilityShift,
      });
      npv += quantity * value.price;
    }
    changes.push({ name, npv: finite(npv, "scenario NPV"), pnl: finite(npv - totals.npv, "scenario P&L") });
  }
  return { ...totals, positions: rows, scenarios: changes };
}

export type { Risk as PositionRisk };
