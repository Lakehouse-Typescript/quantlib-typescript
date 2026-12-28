import assert from "node:assert/strict";
import test from "node:test";
import {
  blackScholes,
  blackVarianceSurface,
  flatCurve,
  priceCapFloor,
  priceEuropean,
  priceForward,
  priceFra,
  priceSwap,
  priceSwaption,
  schedule,
  yearFraction,
} from "quantlib-typescript";

const today = "2025-01-15";
const start = "2026-01-15",
  end = "2030-01-15";
const discount = flatCurve(today, 0.025);
const forecast = flatCurve(today, 0.037);
const floatingSchedule = schedule({ start, end, tenorMonths: 6 });
const swap = {
  type: "payer",
  fixedRate: 0.035,
  notional: 1_000_000,
  fixedSchedule: schedule({ start, end, tenorMonths: 12 }),
  floatingSchedule,
  spread: 0.002,
};
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);

test("dated forwards match equity and currency carry, expiry and call-put parity", () => {
  const terms = { expiry: start, spot: 1.05, strike: 1.04 };
  const dividends = flatCurve(today, 0.015);
  const f = priceForward(terms, discount, dividends);
  close(f.forward, 1.05 * Math.exp(0.01));
  close(priceForward({ ...terms, quantity: -3 }, discount, dividends).npv, -3 * f.npv);
  close(priceForward({ ...terms, strike: f.forward }, discount, dividends).npv, 0);
  const volatility = blackVarianceSurface({
    times: [1, 2],
    strikes: [1, 1.1],
    volatilities: [
      [0.1, 0.12],
      [0.12, 0.13],
    ],
  });
  const value = (type) => priceEuropean({ ...terms, type, volatility }, discount, dividends);
  const call = value("call"),
    put = value("put");
  close(call.price - put.price, f.npv);
  close(call.volatility, Math.sqrt(0.1 ** 2 * 0.6 + 0.12 ** 2 * 0.4));
  close(
    call.price,
    blackScholes({
      ...terms,
      time: 1,
      type: "call",
      volatility: call.volatility,
      rate: 0.025,
      dividendYield: 0.015,
    }).price,
  );
  close(priceEuropean({ ...terms, expiry: today, type: "call", volatility: 0.2 }, discount).price, 0.01);
  assert.throws(() => priceForward(terms, discount, flatCurve(start, 0.01)), /reference date/);
  assert.throws(
    () =>
      priceEuropean(
        { ...terms, type: "put", expiry: "2025-01-31", dayCount: "30E/360", volatility: 0.1 },
        flatCurve("2025-01-30", 0),
      ),
    /collapses/,
  );
});

test("FRA settles at the start using the projected accrual factor", () => {
  const args = { type: "payer", notional: 1e6, start, end: floatingSchedule[1], fixedRate: 0.04 };
  const { forwardRate, amount, npv } = priceFra(args, discount, forecast);
  const accrual = yearFraction(start, args.end, "ACT/360");
  close(amount * (1 + forwardRate * accrual), (forwardRate - 0.04) * accrual * 1e6);
  close(npv, amount * discount.discount(start));
  close(priceFra({ ...args, type: "receiver" }, discount, forecast).npv, -npv);
  close(priceFra({ ...args, fixedRate: forwardRate }, discount, forecast).npv, 0);
  close(
    priceFra(args, discount).npv,
    1e6 * (discount.discount(start) - (1 + 0.04 * accrual) * discount.discount(args.end)),
  );
  assert.throws(() => priceFra({ ...args, type: "seller" }, discount), /payer/);
});

const cap = {
  type: "cap",
  schedule: floatingSchedule,
  notional: swap.notional,
  strike: swap.fixedRate,
  volatility: 0.2,
};

test("cap minus floor equals a matching swap, including negative normal rates", () => {
  for (const [model, volatility, projection] of [
    ["black", 0.2, forecast],
    ["normal", 0.01, flatCurve(today, -0.005)],
  ]) {
    const args = { ...cap, volatility, model };
    const price = (data) => priceCapFloor({ ...args, ...data }, discount, projection);
    const result = price({});
    const underlying = priceSwap(
      { ...swap, spread: 0, fixedSchedule: floatingSchedule, fixedDayCount: "ACT/360" },
      discount,
      projection,
    );
    close(result.npv - price({ type: "floor" }).npv, underlying.npv);
    const h = 1e-6;
    close(
      result.vega,
      (price({ volatility: volatility + h }).npv - price({ volatility: volatility - h }).npv) / (2 * h),
      0.01,
    );
    assert.equal(result.optionlets.length, floatingSchedule.length - 1);
  }
  const negative = flatCurve(today, -0.01);
  assert.throws(() => priceCapFloor(cap, discount, negative), /forward/);
  assert.ok(priceCapFloor({ ...cap, displacement: 0.05 }, discount, negative).npv > 0);
});

test("historical fixing replaces the first caplet forward with a known payoff", () => {
  const schedule = ["2024-01-15", "2024-10-15", "2025-04-15", "2025-10-15"];
  assert.throws(() => priceCapFloor({ ...cap, schedule }, discount), /Missing fixing/);
  const result = priceCapFloor({ ...cap, schedule, fixings: { "2024-10-15": 0.048 } }, discount);
  assert.equal(result.optionlets.length, 2);
  const first = result.optionlets[0];
  close(first.npv, cap.notional * (0.048 - cap.strike) * first.accrual * discount.discount(first.date));
  assert.equal(first.time, 0);
  assert.equal(first.vega, 0);
  for (const invalid of [
    { model: "hull-white" },
    { model: "normal", displacement: 0.02 },
    { type: "option" },
    { schedule: [schedule[0], schedule[1]] },
  ])
    assert.throws(() => priceCapFloor({ ...cap, ...invalid }, discount), RangeError);
});

test("swaption payer-receiver parity uses the spread-adjusted strike and signed legs", () => {
  for (const [model, volatility] of [
    ["black", 0.22],
    ["normal", 0.007],
  ]) {
    const price = (type) =>
      priceSwaption({ model, volatility, expiry: start, swap: { ...swap, type } }, discount, forecast);
    const payer = price("payer"),
      receiver = price("receiver");
    const underlying = priceSwap(swap, discount, forecast);
    close(payer.npv - receiver.npv, underlying.npv);
    close(payer.delta - receiver.delta, payer.annuity);
    close(payer.forward, priceSwap({ ...swap, spread: 0 }, discount, forecast).fairRate);
    close(payer.annuity, -10000 * underlying.fixedLegBPS);
    close(payer.vega, receiver.vega);
  }
  const intrinsic = priceSwaption({ swap, expiry: today, volatility: 0.2 }, discount);
  close(intrinsic.npv, Math.max(0, priceSwap(swap, discount).npv));
  assert.throws(() => priceSwaption({ swap, expiry: end, volatility: 0.2 }, discount), /exercise/);
  assert.throws(() => priceSwaption({ swap, expiry: "2025-01-14", volatility: 0.2 }, discount), /time/);
});

test("a future fixing or exercise needs positive volatility time even on month-end dates", () => {
  const curve = flatCurve("2025-01-30", 0.02);
  const schedule = ["2025-01-31", "2025-07-31"];
  const args = { volatilityDayCount: "30E/360", volatility: 0.2 };
  assert.throws(() => priceCapFloor({ ...cap, ...args, schedule }, curve), /collapses/);
  const terms = { ...swap, fixedSchedule: schedule, floatingSchedule: schedule };
  assert.throws(() => priceSwaption({ ...args, expiry: schedule[0], swap: terms }, curve), /collapses/);
  assert.equal(priceCapFloor({ ...cap, ...args, schedule }, flatCurve(schedule[0], 0.02)).vega, 0);
});
