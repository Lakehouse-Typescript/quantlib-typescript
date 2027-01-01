// Run `npm run demo` from the repository root.

import assert from "node:assert/strict";
import {
  blackScholes,
  bondYield,
  bootstrapCurve,
  impliedVolatility,
  monteCarloOption,
  priceBond,
  priceBondFromYield,
  priceEuropean,
  pricePortfolio,
  priceSwap,
  schedule,
} from "quantlib-typescript";

// All quotes are illustrative and use the same currency.
const today = "2026-04-20";
const horizon = { start: today, end: "2031-04-20" };
const annual = schedule({ ...horizon, tenorMonths: 12 });
const semiannual = schedule({ ...horizon, tenorMonths: 6 });
const curve = bootstrapCurve(today, [
  { type: "deposit", maturity: "2026-10-20", rate: 0.028 },
  { type: "swap", schedule: annual, rate: 0.039 },
]);
const swap = priceSwap(
  {
    type: "payer",
    notional: 1_000_000,
    fixedRate: 0.037,
    fixedSchedule: annual,
    floatingSchedule: semiannual,
  },
  curve,
);
assert.ok(Math.abs(swap.fairRate - 0.039) < 1e-12);
console.log(`Five-year swap    NPV ${swap.npv.toFixed(2)}   par rate ${(100 * swap.fairRate).toFixed(3)}%`);

const bond = { schedule: semiannual, faceAmount: 1000, couponRate: 0.045 };
const settlement = "2026-04-22";
const quote = priceBond(bond, curve, settlement);
const yieldRate = bondYield(bond, quote.cleanPrice, settlement);
const risk = priceBondFromYield(bond, yieldRate, settlement);
assert.ok(Math.abs(risk.dirtyPrice - quote.dirtyPrice) < 1e-10);
console.log(
  `Fixed-rate bond   clean ${quote.cleanPrice.toFixed(4)}   yield ${(yieldRate * 100).toFixed(4)}%   DV01 ${((risk.dv01 * bond.faceAmount) / 100).toFixed(4)}`,
);

const expiry = "2027-04-20";
const spot = 100;
const rate = curve.zeroRate(expiry);
const call = priceEuropean({ type: "call", spot, strike: 100, expiry, volatility: 0.2 }, curve);
const terms = { type: "call", spot, strike: 100, time: call.time, rate };
const volatility = impliedVolatility({ ...terms, price: call.price });
const analytical = blackScholes({ ...terms, volatility });
const simulation = monteCarloOption({ ...terms, volatility, samples: 20000, seed: 42 });
assert.ok(Math.abs(volatility - 0.2) < 1e-12);
assert.ok(Math.abs(analytical.price - simulation.price) < 4 * simulation.standardError);
console.log(
  `One-year call     price ${call.price.toFixed(4)}   implied vol ${(100 * volatility).toFixed(2)}%   simulated ${simulation.price.toFixed(4)} ± ${simulation.standardError.toFixed(4)} (1 SE)`,
);

const hedged = pricePortfolio({
  spot,
  rate,
  shares: -100 * call.delta,
  positions: [{ id: "ATM call", quantity: 100, type: "call", strike: 100, time: call.time, volatility }],
  scenarios: [
    { name: "Spot down 5%", spotChange: -0.05 },
    { name: "Spot up 5%", spotChange: 0.05 },
    { name: "Vol up 2 points", volatilityShift: 0.02 },
    { name: "One day later", elapsed: 1 / 365 },
  ],
});
assert.ok(Math.abs(hedged.delta) < 1e-10);
console.log(
  `Hedge             ${(-100 * call.delta).toFixed(2)} shares   net delta ${Math.abs(hedged.delta).toFixed(6)}`,
);
for (const { name, pnl } of hedged.scenarios) console.log(`  ${name.padEnd(20)} P&L ${pnl.toFixed(2)}`);
