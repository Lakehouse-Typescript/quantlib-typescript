import test from "node:test";
import assert from "node:assert/strict";
import {
  bachelier,
  bachelierImpliedVolatility,
  black76,
  black76ImpliedVolatility,
  blackScholes,
  digitalOption,
  impliedVolatility,
  normalCdf,
  normalPdf,
} from "../dist/options.js";

const call = { type: "call", spot: 100, strike: 100, time: 1, volatility: 0.2, rate: 0.05 };

function near(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);
}

test("standard normal CDF retains small tail probabilities", () => {
  for (const [x, probability] of [
    [0, 0.5],
    [-1, 0.15865525393145705],
    [-2, 0.02275013194817921],
    [-4, 0.00003167124183311992],
    [-8, 6.220960574271784e-16],
    [-15, 3.670966199312751e-51],
    [-35, 1.124910706472406e-268],
  ]) {
    near(normalCdf(x), probability, probability * 2e-14);
    near(normalCdf(x) + normalCdf(-x), 1);
  }
  near(normalPdf(0), 1 / Math.sqrt(2 * Math.PI));
  assert.equal(normalCdf(Infinity), 1);
  assert.equal(normalCdf(-Infinity), 0);
  assert.equal(normalPdf(-Infinity), 0);
  assert.throws(() => normalCdf(NaN), RangeError);
});

test("European price and sensitivities match QuantLib BlackCalculator", () => {
  const checks = [
    [
      call,
      [
        10.450583572185579, 0.6368306511756194, 0.018762017345846885, 37.524034691693785, -6.4140275464382,
        53.232481545376366, -63.683065117561945,
      ],
    ],
    [
      { type: "put", spot: 95, strike: 90, time: 0.5, volatility: 0.31, rate: -0.01, dividendYield: 0.04 },
      [
        6.746664794444292, -0.3963045410167153, 0.018235397941734045, 25.509042295743228, -9.857716329454238,
        -22.197798095516124, 18.824465698293977,
      ],
    ],
  ];
  for (const [input, values] of checks) {
    const result = blackScholes(input);
    ["price", "delta", "gamma", "vega", "theta", "rho", "dividendRho"].forEach((key, i) =>
      near(result[key], values[i]),
    );
  }
});

test("spot Greeks agree with price bumps including time decay and dividends", () => {
  for (const type of ["call", "put"]) {
    const input = { ...call, type, strike: 105, time: 1.7, dividendYield: 0.04 };
    const result = blackScholes(input);
    for (const [field, greek] of [
      ["spot", "delta"],
      ["time", "theta"],
      ["rate", "rho"],
      ["volatility", "vega"],
      ["dividendYield", "dividendRho"],
    ]) {
      const h = field === "spot" ? 1e-4 : 1e-5;
      const bump = (x) => blackScholes({ ...input, [field]: input[field] + x });
      const up = bump(h);
      const down = bump(-h);
      const sensitivity = (up.price - down.price) / (2 * h);
      near(result[greek], field === "time" ? -sensitivity : sensitivity, 2e-7);
      if (field === "spot") near(result.gamma, (up.delta - down.delta) / (2 * h));
    }
  }
});

test("digitals match published Haug examples and decompose vanilla premiums", () => {
  near(
    digitalOption({
      type: "put",
      strike: 80,
      spot: 100,
      dividendYield: 0.06,
      rate: 0.06,
      time: 0.75,
      volatility: 0.35,
      payoff: "cash",
      cash: 10,
    }),
    2.671,
    1e-4,
  );
  near(
    digitalOption({
      type: "put",
      strike: 65,
      spot: 70,
      dividendYield: 0.05,
      rate: 0.07,
      time: 0.5,
      volatility: 0.27,
      payoff: "asset",
    }),
    20.2069,
    1e-4,
  );
  for (const type of ["call", "put"]) {
    const input = { ...call, type, dividendYield: 0.02 };
    const unit = digitalOption({ ...input, payoff: "cash" });
    const asset = digitalOption({ ...input, payoff: "asset" });
    const result = blackScholes(input);
    near(unit, Math.exp(-input.rate * input.time) * result.itmProbability);
    near((type === "call" ? 1 : -1) * (asset - input.strike * unit), result.price);
  }
});

test("forward models match QuantLib values including negative forwards and strikes", () => {
  near(
    black76({ type: "call", strike: 105, forward: 100, volatility: 0.3, time: 1.3, discount: 0.94 }).price,
    10.865589137239555,
  );
  near(
    black76({
      type: "put",
      strike: -0.005,
      forward: -0.002,
      volatility: 0.2,
      time: 2,
      discount: 0.96,
      displacement: 0.01,
    }).price,
    3.420073576529131e-5,
    1e-17,
  );
  near(
    bachelier({ type: "call", strike: 0.01, forward: -0.005, volatility: 0.012, time: 3, discount: 0.97 })
      .price,
    0.00277627573734597,
    1e-17,
  );
  near(
    bachelier({ type: "put", strike: -0.01, forward: -0.005, volatility: 0.02, time: 2, discount: 0.95 })
      .price,
    0.008511661047571466,
    1e-17,
  );
});

test("forward sensitivities agree with bumps and put-call parity", () => {
  for (const model of [black76, bachelier]) {
    const input = {
      type: "put",
      strike: 120,
      forward: 110,
      time: 2,
      discount: 1.05,
      volatility: model === black76 ? 0.32 : 32,
    };
    const put = model(input);
    const result = model({ ...input, type: "call" });
    near(result.price - put.price, input.discount * (input.forward - input.strike));
    near(result.delta - put.delta, input.discount);
    near(result.itmProbability + put.itmProbability, 1);
    const h = 1e-4;
    const up = model({ ...input, forward: input.forward + h });
    const down = model({ ...input, forward: input.forward - h });
    near(put.delta, (up.price - down.price) / (2 * h), 1e-9);
    near(put.gamma, (up.delta - down.delta) / (2 * h), 1e-10);
    const vol = (x) => model({ ...input, volatility: input.volatility + x }).price;
    near(put.vega, (vol(1e-5) - vol(-1e-5)) / 2e-5, 2e-8);
  }
});

test("all models recover annual volatility from the premium", () => {
  for (const type of ["call", "put"]) {
    for (const strike of [85, 100, 110]) {
      const input = { ...call, type, strike, dividendYield: 0.03, time: 0.5 };
      const { price } = blackScholes(input);
      near(impliedVolatility({ ...input, price }), input.volatility);
    }
    for (const [model, infer, coefficients] of [
      [black76, black76ImpliedVolatility, { volatility: 0.42, displacement: 0.022 }],
      [bachelier, bachelierImpliedVolatility, { volatility: 0.012 }],
    ]) {
      const terms = { type, forward: -0.003, strike: -0.001, time: 1.75, discount: 1.02 };
      const input = { ...terms, ...coefficients };
      near(infer({ ...input, price: model(input).price }), input.volatility);
    }
  }
  const large = { type: "call", forward: 100, strike: 97, time: 0.75, volatility: 65 };
  near(bachelierImpliedVolatility({ ...large, price: bachelier(large).price }), 65);
});

test("deterministic pricing follows intrinsic value and the half-delta convention", () => {
  const input = { ...call, volatility: 0 };
  const intrinsic = call.spot - call.strike * Math.exp(-call.rate);
  near(blackScholes(input).price, intrinsic);
  assert.equal(impliedVolatility({ ...input, price: intrinsic }), 0);
  const expiry = blackScholes({ ...call, time: 0 });
  assert.equal(expiry.price, 0);
  assert.equal(expiry.delta, 0.5);
  assert.equal(expiry.gamma, 0);
  assert.equal(expiry.theta, 0);
  assert.equal(expiry.vega, 0);
  assert.equal(digitalOption({ ...input, payoff: "cash", cash: 10, time: 0 }), 5);
  const fwd = { type: "put", forward: 0, strike: 0, time: 1, volatility: 0, discount: 0.95 };
  assert.equal(bachelier(fwd).delta, -0.475);
  assert.equal(black76({ ...fwd, forward: 1, type: "call", volatility: 0.4 }).price, 0.95);
  assert.equal(black76({ ...fwd, forward: 1, strike: -2, displacement: 2 }).price, 0);
});

test("very short total volatility preserves time value and small premiums", () => {
  const input = { type: "call", forward: 100, strike: 100, time: 1, volatility: 1e-10 };
  near(black76(input).price, 1e-8 / Math.sqrt(2 * Math.PI), 1e-23);
  const tiny = black76(input).price;
  near(black76ImpliedVolatility({ ...input, price: tiny }), input.volatility, 1e-23);
  assert.equal(black76({ ...input, strike: 110 }).price, 0);
  const far = { ...input, strike: Math.exp(2) * 100, volatility: 0.2 };
  const premium = black76(far).price;
  assert.ok(premium > 0 && premium < 1e-20);
  near(black76ImpliedVolatility({ ...far, price: premium }), far.volatility, 1e-10);
});

test("invalid contracts and premiums report the affected parameter", () => {
  for (const [field, value] of [
    ["spot", 0],
    ["strike", -1],
    ["volatility", -1],
    ["time", -1],
    ["rate", NaN],
    ["dividendYield", Infinity],
    ["type", "bad"],
  ]) {
    assert.throws(() => blackScholes({ ...call, [field]: value }), new RegExp(field));
  }
  assert.throws(() => digitalOption({ ...call, payoff: "other" }), /payoff/);
  assert.throws(() => digitalOption({ ...call, payoff: "cash", cash: -2 }), /cash/);
  assert.throws(() => digitalOption({ ...call, payoff: "asset", cash: 2 }), /cash/);
  const fwd = { type: "put", forward: -1, strike: 1, time: 1, volatility: 0.3 };
  assert.throws(() => black76(fwd), /forward/);
  assert.throws(() => black76({ ...fwd, displacement: -1 }), /displacement/);
  assert.throws(() => bachelier({ ...fwd, discount: 0 }), /discount/);
  assert.throws(() => bachelier({ ...fwd, discount: Number.MAX_VALUE }), /intrinsic/);
  assert.throws(() => bachelierImpliedVolatility({ ...fwd, price: 1.99 }), /bounds/);
  assert.throws(() => impliedVolatility({ ...call, price: 0 }), /bounds/);
  assert.throws(() => impliedVolatility({ ...call, price: call.spot }), /bounds/);
  assert.throws(() => impliedVolatility({ ...call, strike: 0, price: 100 }), /strike/);
  assert.throws(() => impliedVolatility({ ...call, price: 0, time: 0 }), /time/);
  assert.throws(() => impliedVolatility({ ...call, price: Infinity }), /price/);
});
