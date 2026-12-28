# QuantLib TypeScript — Option pricing, yield curves and portfolio risk

Price options, bonds and swaps in Node.js or a browser. This independent TypeScript implementation of [QuantLib](https://www.quantlib.org/) includes Black–Scholes pricing, Monte Carlo simulation and a JSON command line.

Node.js 20+ · [Quick start](#quick-start) · [Features](https://github.com/Lakehouse-Typescript/quantlib-typescript/blob/main/FEATURES.md) · [Bond and CLI examples](GUIDE.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs)

<a id="try-it-locally"></a>

## Quick start

Run the [portfolio example](examples/portfolio.mjs) from the checkout.

```sh
npm ci
npm run demo
```

The demo builds a discount curve from two illustrative quotes. It prices a bond at `102.8753` per 100 of face value and reports a five-year swap par rate of `3.900%`.

## Price a European option

Run this TypeScript example in the built checkout. It recovers the annual volatility from a one-year call price.

```ts
import { blackScholes, impliedVolatility } from "quantlib-typescript";

const contract = { type: "call", spot: 100, strike: 100, time: 1, rate: 0.05 } as const;
const quote = blackScholes({ ...contract, volatility: 0.2 });
console.log(quote.price.toFixed(4), quote.delta.toFixed(4)); // 10.4506 0.6368

const vol = impliedVolatility({ ...contract, price: quote.price });
console.log(vol.toFixed(4)); // 0.2000
```

Enter time in years and rates as decimals. The spot model uses continuous compounding. For a one-point move in volatility, multiply vega by 0.01.

[Option pricing](reference/options.md) · [Curves and bonds](reference/rates.md) · [Market calendars](reference/dates.md) · [Verification](reference/README.md)

Use `npm run check` to verify the build and `npm pack` to create an installable archive. For valuation research, validate conventions and calibration against your instruments.
