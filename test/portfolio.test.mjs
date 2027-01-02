import test from "node:test";
import assert from "node:assert/strict";
import { blackScholes } from "../dist/options.js";
import { pricePortfolio } from "../dist/portfolio.js";

const market = { spot: 100, rate: 0.04, dividendYield: 0.01 };
const call = { id: "call", quantity: 100, type: "call", strike: 100, time: 0.5, volatility: 0.25 };
const put = { id: "put", quantity: -40, type: "put", strike: 96, time: 1, volatility: 0.28 };
const book = { ...market, shares: -25, positions: [call, put] };

function near(value, expected, tolerance = 1e-10) {
  assert.ok(Math.abs(value - expected) <= tolerance, `${value} differs from ${expected}`);
}

test("portfolio reports unit prices and signed position values, including the stock hedge in totals", () => {
  const result = pricePortfolio(book);
  const long = blackScholes({ ...market, ...call });
  const short = blackScholes({ ...market, ...put });
  assert.deepEqual(
    result.positions.map((p) => p.id),
    ["call", "put"],
  );
  assert.equal(result.positions[0].price, long.price);
  assert.equal(result.positions[1].price, short.price);
  assert.equal(result.positions[1].quantity, -40);
  assert.equal(result.positions[1].npv, -40 * short.price);
  near(result.npv, 100 * long.price - 40 * short.price - 25 * market.spot);
  for (const greek of ["delta", "gamma", "vega", "rho", "dividendRho", "theta"]) {
    near(result.positions[0][greek], 100 * long[greek]);
    near(result.positions[1][greek], -40 * short[greek]);
    near(result[greek], 100 * long[greek] - 40 * short[greek] + (greek === "delta" ? -25 : 0));
  }
  assert.deepEqual(result.scenarios, []);
});

test("each scenario reprices independently at the shifted market through the shortest expiry", () => {
  const scenarios = [
    { name: "base" },
    {
      name: "fall",
      spotChange: -0.1,
      volatilityShift: 0.04,
      rateShift: 0.005,
      dividendShift: -0.01,
      elapsed: 0.25,
    },
    { name: "expiry", spotChange: 0.1, elapsed: 0.5 },
  ];
  const input = { ...book, scenarios };
  const before = structuredClone(input);
  const result = pricePortfolio(input);
  assert.deepEqual(input, before);
  assert.deepEqual(result.scenarios[0], { name: "base", npv: result.npv, pnl: 0 });
  const shocked = { spot: 90, rate: 0.045, dividendYield: 0 };
  const callThen = blackScholes({ ...shocked, ...call, time: 0.25, volatility: 0.29 });
  const putThen = blackScholes({ ...shocked, ...put, time: 0.75, volatility: 0.32 });
  const expected = 100 * callThen.price - 40 * putThen.price - 25 * 90;
  assert.equal(result.scenarios[1].name, "fall");
  near(result.scenarios[1].npv, expected);
  near(result.scenarios[1].pnl, expected - result.npv);
  const remaining = blackScholes({ ...market, ...put, time: 0.5, spot: 110 });
  near(result.scenarios[2].npv, 100 * 10 - 40 * remaining.price - 25 * 110);
});

test("put-call parity hedge removes spot, volatility and convexity risk", () => {
  const result = pricePortfolio({
    spot: 100,
    rate: 0.04,
    shares: -100,
    positions: [call, { ...call, id: "short", type: "put", quantity: -100 }],
    scenarios: [{ name: "stock and volatility", spotChange: -0.3, volatilityShift: 0.2 }],
  });
  near(result.npv, -100 * 100 * Math.exp(-0.04 * 0.5));
  near(result.delta, 0);
  near(result.gamma, 0);
  near(result.vega, 0);
  near(result.scenarios[0].pnl, 0);
});

test("a standalone stock hedge carries one delta per share", () => {
  const result = pricePortfolio({
    spot: 50,
    rate: 0,
    shares: 3,
    positions: [],
    scenarios: [{ name: "rally", spotChange: 0.2, elapsed: 1 }],
  });
  assert.equal(result.npv, 150);
  assert.equal(result.delta, 3);
  assert.equal(result.scenarios[0].pnl, 30);
  assert.equal(pricePortfolio({ ...market, positions: [] }).npv, 0);
});

test("invalid names, contracts and shocks fail explicitly", () => {
  for (const [args, pattern] of [
    [{ positions: null }, /positions/],
    [{ scenarios: null }, /scenarios/],
    [{ shares: Infinity }, /shares/],
    [{ positions: [null] }, /position id/],
    [{ positions: [{ ...put, id: " " }] }, /position id/],
    [{ positions: [call, call] }, /duplicate position id/],
    [{ positions: [{ ...call, quantity: NaN }] }, /quantity/],
    [{ positions: [{ ...call, time: -1 }] }, /time/],
    [{ scenarios: [null] }, /scenario name/],
    [{ scenarios: [{ name: "a" }, { name: "a" }] }, /duplicate scenario name/],
  ])
    assert.throws(() => pricePortfolio({ ...book, ...args }), pattern);
  for (const [args, pattern] of [
    [{ elapsed: 0.51 }, /first expiry/],
    [{ elapsed: -0.1 }, /elapsed/],
    [{ spotChange: -1 }, /scenario spot/],
    [{ volatilityShift: -0.26 }, /volatility/],
    [{ rateShift: NaN }, /rateShift/],
    [{ dividendShift: "1" }, /dividendShift/],
  ])
    assert.throws(() => pricePortfolio({ ...book, scenarios: [{ name: "shock", ...args }] }), pattern);
});

test("offsetting trades preserve a smaller holding and its scenario returns", () => {
  const scenarios = [{ name: "flat" }, { name: "up", spotChange: 0.1 }];
  const small = { ...call, quantity: 1 };
  const expected = pricePortfolio({ ...market, positions: [small], scenarios });
  const result = pricePortfolio({
    ...market,
    positions: [{ ...call, id: "long", quantity: 1e18 }, small, { ...call, id: "short", quantity: -1e18 }],
    scenarios,
  });
  assert.deepEqual({ ...result, positions: [result.positions[1]] }, expected);
  assert.equal(result.scenarios[0].npv, result.npv);
  assert.equal(result.scenarios[0].pnl, 0);
});
