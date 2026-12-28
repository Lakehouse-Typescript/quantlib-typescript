import assert from "node:assert/strict";
import test from "node:test";
import {
  barrierOption,
  binomialOption,
  blackScholes,
  geometricAsianOption,
  monteCarloOption,
  solveRoot,
  blackVarianceSurface,
  sabrVolatility,
} from "quantlib-typescript";

const call = { type: "call", spot: 100, strike: 100, volatility: 0.2, rate: 0.05, time: 1 };
const put = { ...call, type: "put" };
const close = (x, y, tol = 1e-10) => assert.ok(Math.abs(x - y) <= tol, `${x} vs ${y} (tolerance ${tol})`);

test("root bracket, stopping precision and failure modes", () => {
  close(
    solveRoot((x) => x * x - 2, 0, 2),
    Math.SQRT2,
    1e-13,
  );
  close(
    solveRoot((x) => -x, -Number.MAX_VALUE, Number.MAX_VALUE),
    0,
  );
  assert.equal(
    solveRoot((x) => x, 0, 1),
    0,
  );
  assert.equal(
    solveRoot((x) => x, -1, 0),
    0,
  );
  assert.throws(() => solveRoot((x) => x, 2, 1), /lower/);
  assert.throws(() => solveRoot((x) => x, 2, 3), /bracketed/);
  assert.throws(() => solveRoot((x) => (x === 0 ? NaN : x), -1, 1), /finite/);
  assert.throws(() => solveRoot((x) => x * x - 2, 0, 2, { maxIterations: 1 }), /maxIterations/);
  assert.throws(() => solveRoot((x) => x, -1, 1, { tolerance: 0 }), /tolerance/);
});

test("tree prices and hedge ratios converge to European analytics", () => {
  for (const terms of [call, put]) {
    const expected = blackScholes(terms);
    for (const method of ["crr", "exact-crr", "jarrow-rudd"]) {
      const tree = binomialOption({ ...terms, method });
      close(tree.price, expected.price, 0.006);
      close(tree.delta, expected.delta, 0.0002);
      close(tree.gamma, expected.gamma, 0.00005);
    }
  }
});

test("American and Bermudan exercise add value to a put", () => {
  const terms = { ...put, steps: 300 };
  const european = binomialOption(terms);
  const bermudan = binomialOption({ ...terms, exercise: [75, 150, 225] });
  const american = binomialOption({ ...terms, exercise: "american" });
  assert.ok(american.price > bermudan.price && bermudan.price > european.price);
  close(american.price, 6.09, 0.01);
  close(
    binomialOption({ ...call, exercise: "american", method: "exact-crr" }).price,
    binomialOption({ ...call, method: "exact-crr" }).price,
  );
  close(binomialOption({ ...terms, exercise: [300] }).price, european.price);
});

test("zero variance and expiry use exact discounted exercise values", () => {
  const deep = { ...put, spot: 75, volatility: 0 };
  assert.equal(binomialOption({ ...deep, exercise: "american" }).price, 25);
  assert.equal(binomialOption({ ...deep, exercise: [0] }).delta, -1);
  close(binomialOption({ ...deep, exercise: [250] }).price, 100 * Math.exp(-0.025) - 75);
  assert.equal(binomialOption({ ...put, time: 0 }).delta, -0.5);
  assert.equal(binomialOption({ ...call, spot: 80, time: 0 }).delta, 0);
  assert.equal(binomialOption({ ...call, time: 0, strike: 80 }).price, 20);
});

test("invalid trees fail before producing a value", () => {
  for (const bad of [
    { steps: 0 },
    { steps: 1.5 },
    { exercise: [501] },
    { exercise: "unknown" },
    { method: "plain" },
    { volatility: 0.0001 },
  ]) {
    assert.throws(() => binomialOption({ ...call, ...bad }), RangeError);
  }
});

test("continuous barriers satisfy knock-in plus knock-out parity", () => {
  for (const type of ["call", "put"])
    for (const strike of [80, 100, 120]) {
      const terms = { ...call, type, strike };
      for (const [direction, level] of [
        ["up", 110],
        ["down", 90],
      ]) {
        const price = (knock) => barrierOption({ ...terms, barrier: { level, direction, knock } });
        close(price("in") + price("out"), blackScholes(terms).price);
        assert.ok(price("in") >= 0 && price("out") >= 0);
      }
    }
  const up = { level: 110, direction: "up", knock: "out" };
  close(barrierOption({ ...call, barrier: up }), 0.118614052789);
  close(barrierOption({ ...call, barrier: { ...up, level: 100 } }), 0);
  close(barrierOption({ ...call, barrier: { ...up, level: 95, knock: "in" } }), blackScholes(call).price);
  close(barrierOption({ ...call, volatility: 0, barrier: { ...up, level: 104 } }), 0);
  close(
    barrierOption({ ...call, volatility: 0.001, barrier: up }),
    blackScholes({ ...call, volatility: 0.001 }).price,
  );
  assert.throws(() => barrierOption({ ...call, barrier: { ...up, direction: "sideways" } }), /direction/);
  assert.throws(() => barrierOption({ ...call, barrier: { ...up, knock: "none" } }), /knock/);
});

test("Monte Carlo means are reproducible with correct paired standard errors", () => {
  for (const antithetic of [true, false]) {
    const args = { ...put, samples: 12001, seed: 999, antithetic };
    const result = monteCarloOption(args);
    assert.deepEqual(result, monteCarloOption(args));
    assert.notEqual(result.price, monteCarloOption({ ...args, seed: 1000 }).price);
    assert.equal(result.paths, result.samples * (antithetic ? 2 : 1));
    close(result.price, blackScholes(put).price, 4 * result.standardError);
    const [low, high] = result.confidenceInterval95;
    close((low + high) / 2, result.price);
    close(high - result.price, 1.95996398454 * result.standardError);
  }
  const flat = monteCarloOption({ ...call, volatility: 0, samples: 3 });
  assert.equal(flat.standardError, 0);
  close(flat.price, blackScholes({ ...call, volatility: 0 }).price);
});

test("Asian control variate reduces noise while preserving the price estimate", () => {
  const data = { ...call, observations: 12 };
  const geometric = geometricAsianOption(data);
  close(geometric, 5.94020022163349);
  close(geometricAsianOption({ ...put, observations: 1 }), blackScholes(put).price);
  const mc = monteCarloOption({ ...data, payoff: "geometric-asian" });
  close(mc.price, geometric, 4 * mc.standardError);
  const arithmetic = { ...data, payoff: "arithmetic-asian" };
  const reduced = monteCarloOption(arithmetic);
  const raw = monteCarloOption({ ...arithmetic, controlVariate: false });
  assert.ok(reduced.standardError < raw.standardError / 10);
  assert.ok(reduced.price > geometric);
  close(reduced.price, raw.price, 4 * raw.standardError);
  close(monteCarloOption({ ...arithmetic, observations: 1 }).price, blackScholes(call).price);
});

test("discretely monitored barriers split the same vanilla paths", () => {
  for (const [direction, level] of [
    ["up", 120],
    ["down", 80],
  ]) {
    const data = { ...call, observations: 6, samples: 5000 };
    const value = (knock) => monteCarloOption({ ...data, payoff: { direction, level, knock } }).price;
    close(value("in") + value("out"), monteCarloOption(data).price);
    assert.ok(value("out") > barrierOption({ ...data, barrier: { direction, level, knock: "out" } }));
  }
  assert.equal(
    monteCarloOption({ ...call, payoff: { direction: "down", level: 101, knock: "out" }, samples: 2 }).price,
    0,
  );
});

test("path generation rejects malformed controls and counts", () => {
  for (const bad of [
    { seed: -1 },
    { samples: 1 },
    { observations: 0 },
    { antithetic: "yes" },
    { controlVariate: true },
    { payoff: "future" },
    { payoff: null },
  ]) {
    assert.throws(() => monteCarloOption({ ...call, ...bad }));
  }
  assert.throws(() => geometricAsianOption({ ...call, observations: 0 }), /observations/);
});

test("SABR smile has a continuous ATM limit, a flat lognormal case and a displacement", () => {
  const data = { time: 2, alpha: 0.04, nu: 0.45, beta: 0.5, rho: -0.3, forward: 0.02, strike: 0.02 };
  const atm = sabrVolatility(data);
  close(sabrVolatility({ ...data, strike: 0.02 + 1e-10 }), atm, 1e-8);
  close(sabrVolatility({ ...data, beta: 1, nu: 0, strike: 0.25 }), data.alpha);
  close(sabrVolatility({ ...data, forward: -0.01, strike: -0.01, displacement: 0.03 }), atm);
  assert.ok(sabrVolatility({ ...data, strike: 0.01 }) > atm);
  for (const bad of [{ strike: 0 }, { alpha: 0 }, { rho: 1 }, { beta: 1.2 }, { nu: -1 }, { time: -1 }])
    assert.throws(() => sabrVolatility({ ...data, ...bad }), RangeError);
});

test("Black surface snapshots data and interpolates total variance in strike and expiry", () => {
  const data = {
    times: [1, 2],
    strikes: [80, 100, 120],
    volatilities: [
      [0.3, 0.3],
      [0.2, 0.2],
      [0.1, 0.2],
    ],
  };
  const surface = blackVarianceSurface(data);
  data.volatilities[0][0] = 5;
  data.strikes[0] = 40;
  close(surface.volatility(0, 80), 0.3);
  close(surface.variance(0, 100), 0);
  close(surface.variance(0.1, 100), 0.004);
  close(surface.variance(1.5, 110), 0.0525);
  close(surface.forwardVolatility(1, 2, 120), Math.sqrt(0.07));
  assert.throws(() => surface.variance(1, 70), /outside/);
  assert.throws(() => surface.volatility(3, 100), /outside/);
  const flat = blackVarianceSurface({ times: [1], strikes: [0], volatilities: [[0.25]], extrapolate: true });
  close(flat.volatility(3, -1), 0.25);
  close(flat.variance(0.1, 5), 0.00625);
  const decreasing = blackVarianceSurface(data);
  assert.throws(() => decreasing.forwardVolatility(1, 2, 40), /forward variance/);
  for (const bad of [
    { times: [] },
    { strikes: [1, 1, 2] },
    { times: [0, 1] },
    { volatilities: [] },
    { volatilities: [[], [], []] },
    { extrapolate: 1 },
  ])
    assert.throws(() => blackVarianceSurface({ ...data, ...bad }));
});

test("exercise now uses intrinsic Greeks and a narrow linear tree preserves zero gamma", () => {
  const immediate = binomialOption({ ...put, spot: 90, rate: 0.1, steps: 20, exercise: [0] });
  assert.deepEqual(immediate, { price: 10, delta: -1, gamma: 0, steps: 20 });
  for (const type of ["call", "put"]) {
    const direction = type === "call" ? 1 : -1;
    const result = binomialOption({
      ...call,
      type,
      strike: 100 - direction * 10,
      rate: 0,
      volatility: 1e-13,
    });
    close(result.price, 10);
    close(result.delta, direction);
    assert.equal(result.gamma, 0);
  }
  const tiny = binomialOption({ ...call, rate: 0, volatility: 1e-15 });
  assert.ok(tiny.price > 0 && Number.isFinite(tiny.gamma));
  const deep = { ...put, spot: 50, rate: 0.1, method: "jarrow-rudd", volatility: 0.001 };
  close(binomialOption(deep).price, blackScholes(deep).price);
  close(binomialOption({ ...deep, exercise: "american" }).price, 50);
  close(binomialOption({ ...deep, exercise: [250] }).price, 100 * Math.exp(-0.05) - 50);
});

test("deterministic path detects a touch exactly at the final observation", () => {
  for (const direction of ["up", "down"]) {
    const rate = direction === "up" ? 0.05 : -0.05;
    const input = { ...call, rate, strike: 90, volatility: 0, observations: 52, samples: 2 };
    const level = 100 * Math.exp(rate);
    const payoff = { direction, level, knock: "out" };
    assert.equal(monteCarloOption({ ...input, payoff }).price, 0);
    const hit = monteCarloOption({ ...input, antithetic: false, payoff: { ...payoff, knock: "in" } });
    close(hit.price, blackScholes(input).price);
    assert.equal(hit.paths, 2);
    assert.equal(hit.standardError, 0);
  }
});
