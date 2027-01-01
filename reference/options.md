# European options

[Project overview](../README.md) · [Quick start](../README.md#quick-start) · [CLI](../README.md#command-line) · [Features](../FEATURES.md) · [Guide](../GUIDE.md)

[Price an option and infer volatility](#price-an-option-and-infer-volatility) · [Choose forward dynamics](#choose-forward-dynamics) · [Read the sensitivities](#read-the-sensitivities) · [Recover annual volatility](#recover-annual-volatility) · [Reprice a hedged portfolio](#reprice-a-hedged-portfolio)

Use `blackScholes` for a spot price with continuous financing and dividends.
Use `black76` for a lognormal forward or `bachelier` for a normal forward.
All prices are for one unit of the underlying. Supply time in years and rates
as annual decimals.

## Price an option and infer volatility

```ts
import { blackScholes, digitalOption, impliedVolatility } from "quantlib-typescript";

const terms = {
  type: "call",
  spot: 100,
  strike: 100,
  time: 1,
  rate: 0.05,
  dividendYield: 0,
} as const;

const option = { ...terms, volatility: 0.2 };
const { price, delta, vega } = blackScholes(option);
// 10.45058357, 0.63683065, 37.52403469

const volatility = impliedVolatility({ ...terms, price }); // 0.20
const cash = digitalOption({ ...option, payoff: "cash", cash: 100 });
const asset = digitalOption({ ...option, payoff: "asset" });
// The call pays one share less 100 in cash when exercised.
// asset - cash equals the European call price.
```

`digitalOption` returns the present value of the specified payoff. A cash
digital pays the supplied amount, defaulting to one. An asset digital delivers
one unit of the underlying.

## Choose forward dynamics

```ts
import { bachelier, bachelierImpliedVolatility, black76 } from "quantlib-typescript";

const terms = {
  type: "put",
  forward: -0.002,
  strike: -0.005,
  time: 2,
  discount: 0.96,
} as const;

const shifted = black76({ ...terms, displacement: 0.01, volatility: 0.2 });
const normal = bachelier({ ...terms, volatility: 0.001 });
const normalVol = bachelierImpliedVolatility({ ...terms, price: normal.price });
```

Black-76 adds `displacement` to both forward and strike. The shifted forward
must be positive and the shifted strike can be zero. The example applies 20%
relative volatility to the shifted forward. Bachelier uses absolute volatility
in forward units. For a decimal interest rate, 0.001 represents 10 basis
points per square root of a year. Both models accept a positive discount
factor, defaulting to one.

## Read the sensitivities

| Result | Interpretation |
| --- | --- |
| `price` | Discounted expected payoff |
| `delta`, `gamma` | First and second derivatives with respect to spot for Black–Scholes, or forward for the forward models |
| `vega` | Derivative with respect to annual volatility |
| `itmProbability` | Probability of exercise under the pricing measure |
| `theta` | Black–Scholes calendar-time decay per year |
| `rho`, `dividendRho` | Black–Scholes derivatives with respect to the risk-free rate and dividend yield |

Multiply lognormal vega by 0.01 for a one-percentage-point volatility move.
Multiply rho by 0.0001 for a one-basis-point rate move. At expiry or zero
volatility the model uses discounted intrinsic value, half weight at an exact
tie, and zero gamma and vega. Theta is zero at expiry.

## Recover annual volatility

Use `impliedVolatility`, `black76ImpliedVolatility` or
`bachelierImpliedVolatility` with the corresponding pricing inputs, replacing
`volatility` with `price`. Each solver requires positive time and returns zero
at the discounted intrinsic value. Lognormal inversion requires a positive
strike after any shift. Its price must be below the discounted shifted
forward for a call or the discounted shifted strike for a put. Bachelier
accepts any finite premium at or above discounted intrinsic value.

For deep in-the-money quotes, use the out-of-the-money side when available.
Its premium preserves more significant digits of the time value.

The [QuantLib Black calculator](https://github.com/lballabio/QuantLib/blob/master/ql/pricingengines/blackcalculator.cpp)
and [forward formulas](https://github.com/lballabio/QuantLib/blob/master/ql/pricingengines/blackformula.cpp)
provide reference conventions. The normal distribution uses the NIST
[power series](https://dlmf.nist.gov/7.6.E2) and
[continued fraction](https://dlmf.nist.gov/7.9.E1).

## Reprice a hedged portfolio

`pricePortfolio` combines European option positions on one underlying with
an optional stock hedge. Give each position a unique ID and use a signed
quantity in underlying units. For example, one long option contract with a
100-share multiplier has quantity 100. A short stock hedge has negative shares.

```ts
import { pricePortfolio } from "quantlib-typescript";

const book = pricePortfolio({
  spot: 100,
  rate: 0.04,
  dividendYield: 0.01,
  shares: -25,
  positions: [
    { id: "call", type: "call", quantity: 100, strike: 100, time: 0.5, volatility: 0.25 },
    { id: "put", type: "put", quantity: -40, strike: 96, time: 1, volatility: 0.28 },
  ],
  scenarios: [
    { name: "Selloff", spotChange: -0.10, volatilityShift: 0.04 },
    { name: "One month later", elapsed: 1 / 12, rateShift: 0.005 },
  ],
});

console.log(book.npv, book.delta);
console.table(book.scenarios);
```

Each position reports its unit price, signed NPV and quantity-weighted Greeks.
Totals include the stock hedge at spot and one delta per share. Scenarios
reprice independently from the base market. `spotChange` is relative, so
-0.10 means a 10% fall. `volatilityShift`, `rateShift` and `dividendShift`
are additive annual decimals. `elapsed` advances time in years up to and
including the first expiry. Scenario `pnl` measures the change in marked
value with holdings fixed. Account separately for financing, dividends
received and trading costs.
