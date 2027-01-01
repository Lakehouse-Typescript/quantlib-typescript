# Numerical verification

[Project overview](../README.md) · [Quick start](../README.md#quick-start) · [CLI](../README.md#command-line) · [Features](../FEATURES.md) · [Guide](../GUIDE.md)

The reference suite compares the compiled TypeScript package with the C++ [QuantLib](https://www.quantlib.org/) engines through their [Python bindings](https://pypi.org/project/QuantLib/). Run these commands from a source checkout. The library and its command-line tool use only JavaScript at runtime.

## Reproduce the stored results

```sh
npm ci
npm run check
```

The check builds the library, runs the unit tests, checks TypeScript and formatting, compares the stored results and installs a freshly packed archive in a temporary project. The package check compiles the public types, runs the examples and calls the installed CLI.

Run `npm run test:parity` for just the recorded comparisons. QuantLib 1.44.1 generated 202 cases with 497 checked values across 23 operations. Each numeric result must be finite and within `1e-9 × (1 + abs(expected))` of its reference value. The checker requires exact strings, booleans and array lengths. For structured results, the fixture names the fields to compare. These figures describe the sampled cases and their conventions.

| Group | Independent comparisons |
| --- | --- |
| Equity and forward options | European prices and Greeks, recovery of the generating volatility, cash and asset digitals, Black-76 and Bachelier prices and forward Greeks |
| Trees and exotics | European, American and Bermudan exercise on matched grids, geometric averaging, up/down knock-in and knock-out barriers |
| Volatility | Shifted SABR smile and interpolated Black variance |
| Rates | Discount factors, piecewise deposit and swap calibration, clean and dirty bond prices, yield, duration, convexity, swaps, FRA, caps, floors and physical swaptions |
| Conventions | Six day-count bases, settlement holidays, rolling rules and coupon schedules |

The unit suite also checks parity relationships, finite-difference sensitivities, repricing of calibration instruments, Monte Carlo sampling uncertainty and portfolio shocks. `npm run coverage` produces a local report on a recent Node.js release.

## Check browser execution

Run `npm run test:browser` with Chrome installed, or set `CHROME` to a Chromium executable. The check loads the compiled ES modules from a temporary loopback server and compares every stored case in a fresh headless browser. The public library uses standard ES2022 features. The CLI and verification scripts run in Node.js.

## Compare directly with QuantLib

Use a separate Python environment for reference generation. The runner looks for `PYTHON`, then `.venv/bin/python`, then `python3`.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install 'QuantLib>=1.44'
npm run test:live
CASES=1000 npm run test:live
```

`CASES` selects the number of seeded equity market inputs, defaulting to 100. Each input generates several pricing requests. The first 24 also run the tree, barrier and Asian comparisons. Fixed-income, market-date and volatility cases run every time. At 1,000 inputs the QuantLib 1.44.1 comparison checks 18,577 values in 6,282 requests.

To regenerate the compact fixture, run `.venv/bin/python reference/generate.py 8 > reference/cases.json`, then `npm run test:parity`. The JSON records the producing version. Market inputs are synthetic. Date rules, coupon schedules and pricing conventions are specified explicitly in the generators.

## Implementation references

The library follows the [QuantLib lattice conventions](https://github.com/lballabio/QuantLib/blob/master/ql/methods/lattices/binomialtree.cpp), [geometric averaging engine](https://github.com/lballabio/QuantLib/blob/master/ql/pricingengines/asian/analytic_discr_geom_av_price.cpp), [barrier contracts](https://github.com/lballabio/QuantLib/blob/master/ql/pricingengines/barrier/analyticbarrierengine.cpp), [Black variance interpolation](https://github.com/lballabio/QuantLib/blob/master/ql/termstructures/volatility/equityfx/blackvariancesurface.cpp) and [SABR convention](https://github.com/lballabio/QuantLib/blob/master/ql/termstructures/volatility/sabr.cpp). See the [dates guide](dates.md) for the treatment of explicit stubs with month-end schedules.
