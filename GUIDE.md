# QuantLib TypeScript — Bond and CLI examples

[Project overview](README.md) · [Quick start](README.md#quick-start) · [CLI](README.md#command-line) · [Features](FEATURES.md)

## Calibrate a curve and price a bond

```ts
import { bootstrapCurve, priceBond, schedule } from "quantlib-typescript";

const start = "2026-04-20";
const end = "2031-04-20";
const curve = bootstrapCurve(start, [
  { type: "deposit", maturity: "2026-10-20", rate: 0.028 },
  { type: "swap", schedule: schedule({ start, end, tenorMonths: 12 }), rate: 0.039 },
]);

const bond = {
  schedule: schedule({ start, end, tenorMonths: 6 }),
  couponRate: 0.045,
  faceAmount: 1_000,
};
const price = priceBond(bond, curve, "2026-04-22");
console.log(price.npv.toFixed(2), price.cleanPrice.toFixed(4)); // 1028.84, 102.8753
```

Dates are ISO calendar dates. Each curve has its own reference date. Bond NPV uses currency units, while clean price, dirty price and accrued interest use units per 100 of face. The [rates guide](reference/rates.md) explains settlement, compounding, yield inversion and multi-curve swaps.

## Use the CLI

Run `node dist/cli.js` in the built checkout or `quantlib-ts` after installing the package. The CLI reads JSON from standard input or a file and writes JSON to standard output.

```sh
echo '{"type":"put","spot":100,"strike":100,"time":1,"rate":0.05,"volatility":0.2,"exercise":"american"}' | node dist/cli.js binomialOption
node dist/cli.js batch examples/batch.json
node dist/cli.js --help
```

[Batch inputs](examples/batch.json) are ordered arrays of `{ model, input }` requests. Validation errors go to standard error with an exit code of 1. Batch errors identify the request by its one-based position. See [JSON inputs](FEATURES.md#json-inputs) for the curve and instrument formats.

## Verify the build

Run `npm run check` for unit tests, strict TypeScript checks, formatting, stored reference comparisons and a clean archive installation. The [verification guide](reference/README.md) covers live comparisons against QuantLib, browser verification and local coverage.
