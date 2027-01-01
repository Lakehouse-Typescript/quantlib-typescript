# Model guide

[Project overview](README.md) · [Quick start](README.md#quick-start) · [CLI](README.md#command-line) · [Guide](GUIDE.md)

Use decimal rates and annualized volatility, a consistent currency for each valuation and ISO dates for calendar calculations. Inputs are plain objects. Valuation functions return fresh results. The library runs synchronously using JavaScript double precision.

| Workflow | Functions | Conventions |
| --- | --- | --- |
| European options | `blackScholes`, `black76`, `bachelier`, `digitalOption` | Continuous dividends, shifted lognormal or normal forwards, cash or asset digitals |
| Implied volatility | `impliedVolatility`, `black76ImpliedVolatility`, `bachelierImpliedVolatility` | Annual volatility from a discounted premium |
| Portfolio risk | `pricePortfolio` | Signed European positions on one underlying, optional shares and independent revaluation scenarios |
| Early exercise | `binomialOption` | European, American and Bermudan vanilla calls and puts |
| Path dependence | `geometricAsianOption`, `barrierOption`, `monteCarloOption` | Geometric Brownian motion, European expiry |
| Market data | `blackVarianceSurface`, `sabrVolatility`, `priceEuropean`, `priceForward` | Strike and tenor interpolation, shifted lognormal SABR, dated equity or FX carry |
| Dates | `schedule`, `adjust`, `yearFraction` and [calendar utilities](reference/dates.md) | TARGET, US Settlement, weekends, every day or custom overrides |
| Curves | `flatCurve`, `discountCurve`, `bootstrapCurve` | Flat rates, log-linear discounts and single-curve deposit and par swap calibration |
| Loan repayments | [`repaymentCashflows`, `repaymentBalances`, `presentValue`](#loan-repayments) | Exact principal and interest by due date, discounted in currency units |
| Fixed income | `priceBond`, `priceBondFromYield`, `bondYield`, `priceSwap` | Fixed coupons and bullet redemption, fixed-for-floating swaps with optional separate forecasts |
| Rates derivatives | `priceFra`, `priceCapFloor`, `priceSwaption` | Simple forwards, Black or normal volatility, physical swaptions |
| Numerics | `normalPdf`, `normalCdf`, `solveRoot` | Standard normal density and probabilities, bracketed bisection for continuous functions |

See the [options guide](reference/options.md) for sensitivities and scenario units. The [rates guide](reference/rates.md) describes coupons, compounding, discount factors, yield and duration. All examples use illustrative inputs.

## Loan repayments

Pass `bank.loans.repaymentRows(loanId)` from [Fineract](https://github.com/Lakehouse-Typescript/fineract-typescript) directly to `repaymentCashflows`. This example builds equivalent rows for a USD 300 loan with three monthly payments of USD 103.

```ts
import { flatCurve, presentValue, repaymentCashflows, schedule } from "quantlib-typescript";

const start = "2026-01-31";
const dates = schedule({
  start, end: "2026-04-30", tenorMonths: 1, direction: "forward", endOfMonth: true,
});
const rows = dates.slice(1).map((dueDate) => ({
  dueDate, currencyCode: "USD", decimalPlaces: 2,
  principalMinor: 10_000, interestMinor: 300, totalMinor: 10_300,
}));
const receipts = repaymentCashflows(rows);
console.log(receipts.principalMinor, receipts.interestMinor); // 30000n 900n
const curve = flatCurve(start, 0);
console.log(presentValue(receipts.cashflows, curve)); // 309
console.log(presentValue(receipts.cashflows, curve, "2026-02-28")); // 206
```

Use a nonempty iterable of scheduled repayments in one currency and scale (0 to 6 decimal places). Supply nonnegative safe integers or `bigint` amounts. An optional `totalMinor` checks that principal and interest add up. The report combines payments due on the same date, sorts them chronologically and keeps exact `bigint` totals for each date and the full schedule. Each cash flow's `amount` is a floating-point value in major currency units. Valuation includes payments strictly after settlement and uses the contractual amounts, including for loans with a payment history.

### Scheduled, paid and outstanding balances

Use `repaymentBalances` to reconcile a stream of serviced installments across currencies in one pass. Each currency has its own decimal scale and three schedules with matching due dates. Paid amounts appear on the due date of the installment they cover. A fully paid installment keeps a zero outstanding cash flow on that date.

```ts
import { flatCurve, presentValue, repaymentBalances } from "quantlib-typescript";

const [usd] = repaymentBalances([{
  dueDate: "2026-02-28", currencyCode: "USD", decimalPlaces: 2,
  principalMinor: 10_000n, interestMinor: 300n,
  principalPaidMinor: 1_200n, interestPaidMinor: 300n,
}]);
if (usd) {
  console.log(usd.outstanding.totalMinor); // 8800n
  const curve = flatCurve("2026-01-31", 0);
  console.log(presentValue(usd.outstanding.cashflows, curve)); // 88
}
```

The result is sorted by currency code, then by due date within each schedule. An empty stream returns an empty array. The calculation checks each payment against the scheduled principal and interest before combining dates. Supply `totalMinor`, `paidMinor` and `outstandingMinor` for additional consistency checks. Use the exact minor units for reconciliation and the floating-point cash flows for valuation.

## Early exercise

```ts
import { binomialOption } from "quantlib-typescript";

const put = {
  type: "put", spot: 100, strike: 100, rate: 0.05, volatility: 0.2, time: 1, steps: 500,
} as const;
const american = binomialOption({ ...put, exercise: "american" });
const quarterly = binomialOption({ ...put, exercise: [125, 250, 375] });
console.log(american.price.toFixed(4)); // 6.0889
```

The default exercise is European. Give a list of step indices for Bermudan exercise. Step zero is today and maturity is always included. The tree uses 500 steps by default and accepts 2 through 10,000. Calculation time scales quadratically and memory linearly. The price comes from backward induction. Delta and gamma use the first two layers, with intrinsic sensitivities when immediate exercise is strictly optimal. At zero volatility the engine compares deterministic discounted payoffs on exercise dates.

| Method | Transition rule |
| --- | --- |
| `crr` (default) | QuantLib's Cox–Ross–Rubinstein convention, matching the mean log increment |
| `exact-crr` | Symmetric log jumps with the probability chosen to match the forward stock price |
| `jarrow-rudd` | Equal probabilities with log drift in each step |

Increase the step count or select Jarrow–Rudd if the requested drift and volatility produce a transition probability outside the unit interval. Check convergence by comparing multiple step counts.

## Asians, barriers and simulation

```ts
import { barrierOption, geometricAsianOption, monteCarloOption } from "quantlib-typescript";

const call = { type: "call", spot: 100, strike: 100, time: 1, rate: 0.05, volatility: 0.2 } as const;
const geometric = geometricAsianOption({ ...call, observations: 12 });
const arithmetic = monteCarloOption({
  ...call, payoff: "arithmetic-asian", observations: 12, samples: 20_000, seed: 42,
});
const barrier = { direction: "up", knock: "out", level: 130 } as const;
const continuous = barrierOption({ ...call, barrier });
const monthly = monteCarloOption({ ...call, payoff: barrier, observations: 12 });
```

Asian payoffs use equally weighted fixings at `T/n, 2T/n, …, T`, with the strike applied to the average. The geometric analytical price uses the exact normal distribution of the average log price. The arithmetic simulation uses the matching geometric payoff as a control variate with coefficient one. Set `controlVariate: false` to estimate the raw payoff.

The analytical barrier price integrates the surviving density under continuous monitoring. A barrier has direction `"up"` or `"down"` and knock `"in"` or `"out"`. Rebate is zero. Simulation checks the initial spot and the discrete observation grid. Touching the level counts as a hit. More frequent monitoring can change the price.

`monteCarloOption` also accepts `"vanilla"` (default) and `"geometric-asian"`. The default path-dependent grid has 12 observations. Each of 20,000 independent samples averages a path and its antithetic partner. Set `antithetic: false` for one path per sample. A 32-bit unsigned seed (default 42) drives Mulberry32 with Box–Muller normals. Calls with the same inputs reproduce the same paths. The standard error uses the sample variance across independent estimates. The approximate 95% interval measures sampling error under the chosen model and grid.

## Volatility and carry

```ts
import { blackVarianceSurface, flatCurve, priceEuropean, priceForward } from "quantlib-typescript";

const discount = flatCurve("2025-01-15", 0.04);
const income = flatCurve("2025-01-15", 0.015);
const volatility = blackVarianceSurface({
  times: [0.5, 1, 2],
  strikes: [90, 110],
  volatilities: [[0.25, 0.24, 0.23], [0.20, 0.20, 0.21]],
});
const terms = { expiry: "2026-01-15", spot: 100, strike: 100 };
const call = priceEuropean({ ...terms, type: "call", volatility }, discount, income);
const forward = priceForward({ ...terms, quantity: 100 }, discount, income);
```

Supply a row of annualized volatilities per strike and a column per positive expiry in years. Both axes increase strictly. The surface interpolates total variance bilinearly, starting from zero variance at time zero. Use `variance(time, strike)`, `volatility(time, strike)` and `forwardVolatility(start, end, strike)`. The forward calculation requires nondecreasing total variance over the interval. With `extrapolate: true`, outside strikes and later times use the closest boundary volatility. The caller supplies the quote grid and controls its arbitrage checks.

`sabrVolatility({ forward, strike, time, alpha, beta, nu, rho, displacement? })` returns Hagan's approximate annualized lognormal volatility. Alpha is positive, beta is in [0, 1], nu is nonnegative, and correlation lies strictly between −1 and 1. The optional nonnegative displacement makes both shifted levels positive. Supply the resulting volatility and the same displacement to `black76`.

`priceEuropean` accepts a scalar volatility or a surface. The expiry clock defaults to ACT/365F. Greeks use the equivalent flat expiry rates with volatility held fixed. `priceForward` returns fair forward price, discount and signed NPV. Quantity defaults to one. Both use the dividend curve for continuous income or the foreign yield curve for FX. Omit it for zero dividends.

## Rate derivatives

```ts
import { flatCurve, priceCapFloor, priceFra, priceSwaption, schedule } from "quantlib-typescript";

const curve = flatCurve("2025-01-15", 0.029);
const forecast = flatCurve("2025-01-15", 0.034);
const start = "2026-01-15";
const horizon = { start, end: "2029-01-15" };
const floatingSchedule = schedule({ ...horizon, tenorMonths: 6 });
const swap = {
  type: "payer", notional: 1_000_000, fixedRate: 0.0375,
  fixedSchedule: schedule({ ...horizon, tenorMonths: 12 }), floatingSchedule,
} as const;
const fra = priceFra({
  type: "payer", start, end: "2026-07-15", notional: 1_000_000, fixedRate: 0.0375,
}, curve, forecast);
const cap = priceCapFloor({
  type: "cap", schedule: floatingSchedule, notional: 1_000_000, strike: 0.0375, volatility: 0.24,
}, curve, forecast);
const swaption = priceSwaption({ expiry: start, swap, model: "normal", volatility: 0.01 }, curve, forecast);
```

Omit the forecast curve to project and discount from one curve. Curves share a reference date. An FRA pays its discounted rate difference at the start of the accrual period. A payer pays fixed. FRA and cap/floor accruals default to ACT/360.

Caps and floors fix at each period start and pay in arrears. Use `fixings` keyed by accrual start for existing periods. The result includes outstanding optionlets and aggregate NPV and vega. Swaptions exercise on or before the start of both swap legs and settle physically. The engine uses the absolute fixed-leg annuity, adjusts the strike for any floating spread, and returns forward swap rate, effective strike, NPV, annuity, delta and vega. Delta differentiates the price with respect to that forward with the annuity held constant.

For both instruments, `model: "black"` uses relative volatility, with optional `displacement`. Use `model: "normal"` with absolute volatility in rate units. Volatility is a single annual input, and `volatilityDayCount` defaults to ACT/365F. Choose a basis that gives each future fixing or exercise a positive time from valuation. Vega is per unit change in that annual input.

## JSON inputs

Use the exported function name as the CLI model. Functions taking a single input object use that same object. `quantlib-ts --help` lists every supported model. The [batch example](examples/batch.json) shows how to combine instruments.

| CLI model | Input |
| --- | --- |
| `blackScholes`, `black76`, `bachelier`, their implied volatility functions, `pricePortfolio`, `digitalOption`, `binomialOption`, `monteCarloOption`, `barrierOption`, `geometricAsianOption`, `sabrVolatility`, `schedule` | Function input object |
| `priceBond` | `{ terms, curve, settlement? }` |
| `bondYield`, `priceBondFromYield` | `{ terms, cleanPrice, settlement }` or `{ terms, yieldRate, settlement }` |
| `priceSwap`, `priceFra`, `priceCapFloor`, `priceSwaption` | `{ terms, curve, forecast? }` |
| `priceEuropean`, `priceForward` | `{ terms, curve, dividends? }`. European volatility accepts a number or a surface grid |
| `flatCurve`, `discountCurve`, `bootstrapCurve` | A curve specification plus `dates`, returning one discount per date |
| `blackVarianceSurface` | `{ surface, time, strike }`, returning total variance and annual volatility |
| `adjust`, `isBusinessDay`, `yearFraction` | `{ date, convention?, calendar? }`, `{ date, calendar? }` or `{ start, end, basis? }` |

A curve specification contains `referenceDate`, optional `dayCount` and one of `rate`, `nodes` or `quotes`. Flat rates accept `compounding`. Node and quote curves accept `extrapolate`. A surface grid uses the same object as `blackVarianceSurface` in TypeScript.
