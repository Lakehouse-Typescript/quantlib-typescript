import {
  type OptionInput,
  type YieldCurve,
  type BlackVarianceSurface,
  type RootOptions,
  type PortfolioResult,
  type BondTerms,
  type SwapTerms,
  blackScholes,
  bootstrapCurve,
  schedule,
  priceBond,
  priceSwaption,
  pricePortfolio,
  blackVarianceSurface,
  priceEuropean,
  solveRoot,
  binomialOption,
  digitalOption,
  impliedVolatility,
} from "quantlib-typescript";

const option: OptionInput = { type: "call", spot: 100, strike: 100, time: 1, rate: 0.05, volatility: 0.2 };
const { price, delta } = blackScholes(option);
const volatility: number = impliedVolatility({ ...option, price });
const american: number = binomialOption({ ...option, exercise: "american" }).price;
const asset: number = digitalOption({ ...option, payoff: "asset" });
const rows = [{ id: "leg", quantity: 100, ...option }] as const;
const portfolio: PortfolioResult = pricePortfolio({
  positions: rows,
  spot: 100,
  rate: 0.05,
  shares: -100 * delta,
});
const dates = schedule({
  start: "2026-01-01",
  end: "2028-01-01",
  tenorMonths: 6,
  calendar: { base: "TARGET" },
});
const curve: YieldCurve = bootstrapCurve("2025-01-01", [{ type: "swap", schedule: dates, rate: 0.03 }]);
const terms: BondTerms = { schedule: dates, couponRate: 0.04 };
const clean: number = priceBond(terms, curve).cleanPrice;
const swap: SwapTerms = {
  type: "payer",
  fixedRate: 0.03,
  notional: 1000,
  fixedSchedule: dates,
  floatingSchedule: dates,
};
const swaption: number = priceSwaption(
  { expiry: "2026-01-01", swap, model: "normal", volatility: 0.01 },
  curve,
).npv;
const surface: BlackVarianceSurface = blackVarianceSurface({
  times: [1],
  strikes: [100],
  volatilities: [[0.3]],
});
const dated = priceEuropean({ ...option, expiry: "2026-01-01", volatility: surface }, curve);
const options: RootOptions = { tolerance: 1e-8 };
const root = solveRoot((x) => x * x - 2, 0, 2, options);
export { asset, volatility, american, portfolio, clean, swaption, dated, root };

// @ts-expect-error the spot model requires a spot
blackScholes({ type: "call", strike: 100, time: 1, volatility: 0.2, rate: 0.05 });
// @ts-expect-error the asset payoff delivers one share
digitalOption({ ...option, payoff: "asset", cash: 1 });
// @ts-expect-error day-count conventions are explicit
schedule({ start: "2026-01-01", end: "2027-01-01", tenorMonths: 3, convention: "forward" });

import { repaymentBalances, type RepaymentBalance, type ServicedRepaymentRow } from "quantlib-typescript";
const installment: ServicedRepaymentRow = {
  currencyCode: "KWD",
  decimalPlaces: 3,
  dueDate: "2028-02-29",
  principalMinor: 101n,
  interestMinor: 3,
  principalPaidMinor: 0,
  interestPaidMinor: 3n,
};
const portfolioBalances: RepaymentBalance[] = repaymentBalances([installment] as const);
const allocated: bigint | undefined = portfolioBalances[0]?.paid.totalMinor;
void allocated;
// @ts-expect-error Each installment needs a principal and interest allocation.
repaymentBalances([
  { currencyCode: "JPY", decimalPlaces: 0, dueDate: "2028-02-29", principalMinor: 1, interestMinor: 0 },
]);
