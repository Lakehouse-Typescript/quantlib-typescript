# QuantLib TypeScript - Price bonds, swaps and options with yield curves

Build a yield curve from market quotes, price a bond or swap, and see how a change in volatility affects an options portfolio. The same calculations run in Node.js and browsers.

This independent TypeScript implementation of [QuantLib](https://www.quantlib.org/) includes Black–Scholes pricing, Monte Carlo simulation and a command-line tool that reads JSON.

Node.js 20+ · [Quick start](#quick-start) · [Install from source](#install-from-source) · [CLI](#command-line) · [Features](https://github.com/Lakehouse-Typescript/quantlib-typescript/blob/main/FEATURES.md) · [Bond and CLI examples](GUIDE.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE)

<a id="try-it-locally"></a>

## Quick start

Run the [portfolio example](examples/portfolio.mjs) from the repository root. It builds a discount curve from a deposit rate and a swap rate.

```sh
npm ci
npm run demo
```

The five-year swap has a par rate of `3.900%`. The bond’s clean price is `102.8753` per 100 of face value.

## Price a European option

Price a one-year call at 20% volatility. Pass the resulting price to `impliedVolatility` to recover the original 20%.

```ts
import { blackScholes, impliedVolatility } from "quantlib-typescript";

const contract = { type: "call", spot: 100, strike: 100, time: 1, rate: 0.05 } as const;
const quote = blackScholes({ ...contract, volatility: 0.2 });
console.log(quote.price.toFixed(4), quote.delta.toFixed(4)); // 10.4506 0.6368

const vol = impliedVolatility({ ...contract, price: quote.price });
console.log(vol.toFixed(4)); // 0.2000
```

Time is in years. Rates are decimals, so `0.05` means 5% a year with continuous compounding. To estimate the price change when volatility rises from 20% to 21%, multiply vega by 0.01.

[Option pricing](reference/options.md) · [Curves and bonds](reference/rates.md) · [Market calendars](reference/dates.md) · [Verification](reference/README.md)

Use `npm run check` to verify the build and `npm pack` to create an installable archive. For valuation research, validate conventions and calibration against your instruments.

## Command line

After `npm run build`, use `node dist/cli.js --help` for options or `node dist/cli.js --version` to check the version. The installed command is `quantlib-ts`.

Run `node dist/cli.js batch examples/batch.json` to price several requests together. Each item names a model and gives its inputs, so you can rerun a single request with the corresponding model command.

## Install from source

### Run the local CLI

After `npm install` and `npm run build` in the repository root, use these commands to see the options and version for `quantlib-ts`.

```sh
npm run --silent cli -- --help
npm run --silent cli -- --version
```

### Test the npm archive

Pack the checkout and install the archive in a temporary project. The final command prints the version of `quantlib-ts` from that project.

```sh
npm install
app=$(mktemp -d)
npm pack --silent --pack-destination "$app"
npm --prefix "$app" install "$app"/*.tgz
"$app/node_modules/.bin/quantlib-ts" --version
```
