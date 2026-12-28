import assert from "node:assert/strict";
import test from "node:test";
import {
  accrualPeriods,
  bootstrapCurve,
  compoundFactor,
  discountCurve,
  discountFactor,
  equivalentRate,
  flatCurve,
  impliedRate,
  presentValue,
} from "../dist/curves.js";
import { schedule, yearFraction } from "../dist/dates.js";
import { accruedInterest, bondCashflows, bondYield, priceBond, priceBondFromYield } from "../dist/bonds.js";
import { indexRate, priceSwap } from "../dist/swaps.js";

const today = "2026-04-20";
function near(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance, [actual, expected, tolerance].join(" / "));
}

test("compound, discount, convert and recover positive and negative rates", () => {
  for (const from of ["simple", "continuous", 1, 2, 4, 365]) {
    for (const rate of [-0.015, 0, 0.0525]) {
      const t = 2.75;
      const growth = compoundFactor(rate, t, from);
      near(discountFactor(rate, t, from) * growth, 1);
      near(impliedRate(growth, t, from), rate);
      for (const to of ["simple", "continuous", 1, 12]) {
        near(compoundFactor(equivalentRate(rate, t, from, to), t, to), growth);
      }
    }
  }
  near(compoundFactor(0.06, 1.5, 2), 1.03 ** 3);
  near(compoundFactor(0.03, 0), 1);
  near(equivalentRate(1e-15, 2, 4, "continuous"), 1e-15, 1e-29);
  assert.throws(() => compoundFactor(-0.5, 2, "simple"), /positive/);
  assert.throws(() => discountFactor(-2, 1, 2), /positive/);
  assert.throws(() => discountFactor(0.03, -0.1), /time/);
  assert.throws(() => impliedRate(1.01, 0), /time/);
  for (const f of [0, -1, 1.5, "monthly"]) assert.throws(() => compoundFactor(0.05, 2, f), /frequency/);
});

test("zero and forward rates honor the requested basis and compounding", () => {
  const flat = flatCurve(today, 0.05, "ACT/365F", 2);
  const later = "2027-04-20";
  near(flat.discount(today), 1);
  near(flat.discount(later), 1 / 1.025 ** 2);
  near(flat.zeroRate(later, 2), 0.05);
  near(flat.zeroRate(later), 2 * Math.log(1.025));
  near(flat.zeroRate(later, "simple", "ACT/360"), ((1.025 ** 2 - 1) * 360) / 365);
  near(flat.forwardRate(today, later), 1.025 ** 2 - 1);
  near(flat.forwardRate("2026-06-01", later, "ACT/365F", 2), 0.05);
  assert.throws(() => flat.discount("2026-04-19"), /reference date/);
  assert.throws(() => flat.forwardRate(later, later), /time/);
  assert.throws(() => flat.zeroRate(today), /time/);
  assert.throws(() => flatCurve(today, NaN), /finite/);
});

test("discount nodes are copied and interpolated in log space with opt-in flat forward extrapolation", () => {
  const nodes = [
    { date: today, discount: 1 },
    { date: "2026-04-30", discount: 1.01 },
    { date: "2026-05-10", discount: 0.99 },
    { date: "2026-05-20", discount: 0.98 },
  ];
  const curve = discountCurve(today, nodes);
  const extended = discountCurve(today, nodes, "ACT/365F", true);
  nodes[1].discount = 100;
  assert.equal(curve.discount("2026-04-30"), 1.01);
  assert.equal(curve.discount(today), 1);
  near(curve.discount("2026-05-05"), Math.sqrt(1.01 * 0.99));
  near(extended.discount("2026-05-30"), 0.98 ** 2 / 0.99);
  assert.throws(() => curve.discount("2026-05-21"), /final/);
  assert.throws(() => {
    curve.nodes[1].discount = 5;
  }, TypeError);
  assert.throws(() => discountCurve(today, []), /node/);
  assert.throws(() => discountCurve(today, {}), /array/);
  assert.throws(() => discountCurve(today, [nodes[2], nodes[1]]), /increase/);
  assert.throws(() => discountCurve(today, [{ date: "2026-05-01", discount: 0 }]), /positive/);
  assert.throws(() => discountCurve(today, [{ date: today, discount: 0.95 }]), /increase/);
  assert.throws(() => discountCurve(today, nodes, "ACT/365F", "false"), /boolean/);
});

test("bootstrap reproduces spot and forward deposits and swaps across sparse segments", () => {
  const short = { type: "deposit", maturity: "2026-07-20", rate: -0.0125 };
  const forward = { type: "deposit", start: "2026-08-20", maturity: "2026-10-20", rate: -0.0035 };
  const mid = {
    type: "swap",
    schedule: schedule({ start: today, end: "2028-04-20", tenorMonths: 6 }),
    rate: 0.005,
  };
  const far = {
    type: "swap",
    schedule: schedule({ start: "2027-04-20", end: "2034-04-20", tenorMonths: 12 }),
    rate: 0.0475,
  };
  const quotes = [far, mid, short, forward];
  const curve = bootstrapCurve(today, quotes);
  assert.equal(quotes[0], far);
  assert.equal(curve.nodes.length, 5);
  near(curve.discount(short.maturity), 1 / (1 + (short.rate * 91) / 360));
  near(curve.forwardRate(forward.start, forward.maturity, "ACT/360"), forward.rate);
  for (const swap of [mid, far]) {
    const value = priceSwap(
      {
        type: "payer",
        notional: 1e6,
        fixedRate: swap.rate,
        fixedSchedule: swap.schedule,
        floatingSchedule: schedule({ start: swap.schedule[0], end: swap.schedule.at(-1), tenorMonths: 3 }),
      },
      curve,
    );
    near(value.npv, 0, 1e-8);
    near(value.fairRate, swap.rate);
  }
  assert.throws(() => bootstrapCurve(today, [short, short]), /pillars/);
  assert.throws(() => bootstrapCurve(today, [{ ...short, rate: -5 }]), /principal/);
  assert.throws(() => bootstrapCurve(today, [{ ...forward, start: "2025-04-05" }]), /before/);
  assert.throws(() => bootstrapCurve(today, [{ type: "other", rate: 0 }]), /quote type/);
  assert.throws(() => bootstrapCurve(today, []), /quote/);
  // The two deposit dates collapse to the same 30E/360 curve time.
  assert.throws(
    () => bootstrapCurve(today, [{ ...short, start: "2026-05-30", maturity: "2026-05-31" }], "30E/360"),
    /positive curve time/,
  );
  const wide = bootstrapCurve(today, [{ type: "deposit", maturity: "2056-04-20", rate: 0.15 }]);
  near(wide.forwardRate(today, "2056-04-20", "ACT/360"), 0.15);
});

test("cashflows use actual payment dates and settlement-date discount ratios", () => {
  const dates = ["2026-01-31", "2026-02-28", "2026-03-31"];
  const periods = accrualPeriods(dates, "ACT/360", "following");
  assert.equal(periods[0].date, "2026-03-02");
  near(periods[0].accrual, 28 / 360);
  assert.equal(periods[1].start, dates[1]);
  const curve = flatCurve(dates[0], 0.06, "ACT/360");
  const flows = dates.map((date, i) => ({ date, amount: i === 2 ? 103 : 3 }));
  near(presentValue(flows, curve, dates[1]), 103 * Math.exp((-0.06 * 31) / 360));
  near(presentValue(flows, curve, dates[2]), 0);
  assert.throws(() => presentValue(flows, curve, "2025-01-01"), /before|precedes/);
  assert.throws(() => presentValue([{ date: today, amount: Infinity }], curve), /finite/);
  assert.throws(() => accrualPeriods([today], "ACT/360"), /two dates/);
  assert.throws(() => accrualPeriods([today, today], "ACT/360"), /accrual/);
  assert.throws(() => accrualPeriods(["2026-02-27", "2026-02-28"], "ACT/360", "preceding"), /Payment/);
});

const bond = {
  schedule: schedule({ start: "2020-01-31", end: "2030-01-31", tenorMonths: 6 }),
  faceAmount: 1000,
  couponRate: 0.045,
};
const settlement = "2026-04-22";

test("bond quotes are per 100 face and NPV uses the reference date", () => {
  const curve = flatCurve(today, 0.033);
  const priced = priceBond(bond, curve, settlement);
  near(priceBond(bond, curve).settlementValue, priced.npv);
  near(priced.npv, 1050.9843446256134);
  near(priced.dirtyPrice, 105.11744028132202);
  near(priced.cleanPrice, 104.09244028132201);
  near(priced.accruedInterest, 1.025);
  near(priced.dirtyPrice, priced.settlementValue / 10);
  near(priced.npv, priced.settlementValue * curve.discount(settlement));
  const small = priceBond({ ...bond, faceAmount: 100 }, curve, settlement);
  near(small.cleanPrice, priced.cleanPrice);
  near(small.npv * 10, priced.npv);
  assert.equal(priced.cashflows.at(-1).type, "redemption");
  assert.equal(priced.cashflows.at(-1).amount, 1000);
  assert.equal(accruedInterest(bond, "2026-07-31"), 0);
  assert.equal(accruedInterest(bond, "2019-10-15"), 0);
  assert.equal(priceBond(bond, curve, bond.schedule.at(-1)).dirtyPrice, 0);
  const couponDate = priceBond(bond, curve, "2026-07-31");
  near(
    couponDate.npv - couponDate.settlementValue * curve.discount("2026-07-31"),
    22.5 * curve.discount("2026-07-31"),
  );
});

test("fixed-rate bond matches QuantLib's cached 2004 price with a holiday and a rolled final payment", () => {
  // QuantLib test-suite/bonds.cpp, testCachedFixed. All scheduled coupons span six full months.
  const terms = {
    schedule: schedule({ start: "2004-11-30", end: "2008-11-30", tenorMonths: 6 }),
    couponRate: 0.02875,
    dayCount: "30/360",
    paymentConvention: "modifiedFollowing",
    calendar: "US-Settlement",
  };
  const result = priceBond(terms, flatCurve("2004-11-22", 0.03, "ACT/360"), "2004-11-30");
  near(result.cleanPrice, 99.2981, 1e-6);
  assert.equal(result.cashflows[0].date, "2005-05-31");
  assert.equal(result.cashflows.at(-1).date, "2008-11-28");
  near(accruedInterest(terms, "2005-05-30"), 1.4375);
});

test("yield inversion, durations and convexity match QuantLib and centered price differences", () => {
  const y = 0.0375;
  const p = priceBondFromYield(bond, y, settlement);
  near(p.cleanPrice, 102.61023538543695);
  near(p.modifiedDuration, 3.418066099956776);
  near(p.macaulayDuration, 3.4821548393309656);
  near(p.convexity, 13.986119279399237);
  const h = 0.0001;
  const up = priceBondFromYield(bond, y + h, settlement);
  const down = priceBondFromYield(bond, y - h, settlement);
  near(p.dv01, (down.dirtyPrice - up.dirtyPrice) / 2, 2e-9);
  near(p.convexity, (down.dirtyPrice + up.dirtyPrice - 2 * p.dirtyPrice) / (h * h * p.dirtyPrice), 1e-6);
  for (const yieldRate of [-0.7, -0.0035, 0, 0.0375, 1.3]) {
    const { cleanPrice } = priceBondFromYield(bond, yieldRate, settlement);
    near(bondYield(bond, cleanPrice, settlement), yieldRate);
  }
});

test("zero coupons and irregular stubs use the supplied schedule, redemption and frequency", () => {
  const zero = { schedule: [today, "2029-04-20"], frequency: 1, redemption: 105, couponRate: 0 };
  near(priceBondFromYield(zero, 0.02, today).cleanPrice, 105 / 1.02 ** 3);
  near(bondYield(zero, 105 / 1.02 ** 3, today), 0.02);
  const monthEnd = { schedule: ["2026-01-31", "2026-07-31", "2027-01-31"], couponRate: 0.05 };
  const beforeCoupon = priceBondFromYield(monthEnd, 0.04, "2026-07-30");
  near(bondYield(monthEnd, beforeCoupon.cleanPrice, "2026-07-30"), 0.04);
  const stub = {
    ...bond,
    schedule: ["2025-12-31", "2026-02-28", "2026-08-31", "2027-02-28"],
    dayCount: "30/360-US",
  };
  const quoted = priceBondFromYield(stub, 0.07, "2026-03-31");
  near(bondYield(stub, quoted.cleanPrice, "2026-03-31"), 0.07);
  assert.throws(() => bondYield(zero, 0, today), /positive/);
  assert.throws(() => bondYield(bond, 100, "2030-01-31"), /payment/);
  assert.throws(() => priceBondFromYield(bond, -2, today), /positive/);
  assert.throws(() => priceBondFromYield({ ...bond, frequency: 0 }, 0.1, today), /frequency/);
  assert.throws(() => bondCashflows({ ...bond, faceAmount: 0 }), /positive/);
  assert.throws(() => bondCashflows({ ...bond, couponRate: -0.01 }), /nonnegative/);
});

test("QuantLib's cached at-par vanilla swap uses separate payment adjustment", () => {
  // QuantLib test-suite/swap.cpp, testCachedValue.
  const dates = { start: "2002-06-19", end: "2012-06-19", direction: "forward", calendar: "TARGET" };
  const terms = {
    type: "payer",
    notional: 100,
    fixedRate: 0.06,
    spread: 0.001,
    calendar: "TARGET",
    paymentConvention: "modifiedFollowing",
    fixedSchedule: schedule({ ...dates, tenorMonths: 12 }),
    floatingSchedule: schedule({ ...dates, tenorMonths: 6, convention: "modifiedFollowing" }),
  };
  near(priceSwap(terms, flatCurve(dates.start, 0.05)).npv, -5.872863313209, 1e-11);
});

test("two-curve swaps reprice at fair rate or fair spread, with signed cashflows and BPS", () => {
  const terms = {
    type: "payer",
    notional: 1e6,
    fixedRate: 0.04,
    spread: 0.001,
    fixedSchedule: schedule({ start: today, end: "2031-04-20", tenorMonths: 12 }),
    floatingSchedule: schedule({ start: today, end: "2031-04-20", tenorMonths: 3 }),
  };
  const discount = flatCurve(today, 0.026);
  const projection = flatCurve(today, 0.035);
  const revalue = (changes) => priceSwap({ ...terms, ...changes }, discount, projection);
  const p = revalue({});
  near(p.npv, p.fixedLegNPV + p.floatingLegNPV);
  near(p.fixedLegNPV, presentValue(p.fixedLeg, discount));
  near(p.floatingLegNPV, presentValue(p.floatingLeg, discount));
  near(revalue({ type: "receiver" }).npv, -p.npv);
  near(revalue({ fixedRate: p.fairRate }).npv, 0, 1e-9);
  near(revalue({ spread: p.fairSpread }).npv, 0, 1e-9);
  near(revalue({ fixedRate: terms.fixedRate + 0.0001 }).npv - p.npv, p.fixedLegBPS, 1e-9);
  near(revalue({ spread: terms.spread + 0.0001 }).npv - p.npv, p.floatingLegBPS, 1e-9);
  assert.ok(p.fixedLegBPS < 0 && p.floatingLegBPS > 0);
  assert.throws(() => revalue({ type: "buyer" }), /payer/);
  assert.throws(() => priceSwap(terms, discount, flatCurve("2026-04-21", 0.04)), /reference date/);
  assert.throws(() => priceSwap(terms, flatCurve("2031-04-20", 0.05)), /outstanding/);
});

test("seasoned swap requires only outstanding historical fixings and projects future coupons", () => {
  const dates = ["2025-10-01", "2026-01-01", "2026-04-01", "2026-07-01", "2026-10-01"];
  const terms = {
    type: "receiver",
    notional: 1000,
    fixedRate: 0.04,
    spread: 0.0025,
    fixedSchedule: dates,
    floatingSchedule: dates,
  };
  const curve = flatCurve(today, 0.025);
  assert.throws(() => priceSwap(terms, curve), /2026-04-01/);
  const result = priceSwap({ ...terms, fixings: { "2026-04-01": 0.031, "2026-07-01": 0.99 } }, curve);
  assert.equal(result.floatingLeg.length, 2);
  const first = result.floatingLeg[0];
  near(first.amount, -1000 * yearFraction(first.start, first.end, "ACT/360") * 0.0335);
  near(result.floatingLeg[1].rate, curve.forwardRate(dates[3], dates[4], "ACT/360") + terms.spread);
  near(indexRate({ start: today, end: dates[3] }, today, curve, "ACT/360", { [today]: 0 }), 0);
  assert.throws(() => indexRate({ start: today, end: today }, today, curve, "ACT/360"), /end/);
});
