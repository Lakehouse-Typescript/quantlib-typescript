import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { batch, evaluate, modelNames } from "../dist/requests.js";

const run = (args, input = "") =>
  spawnSync(process.execPath, ["dist/cli.js", ...args], { encoding: "utf8", input });
const samples = JSON.parse(readFileSync(new URL("../examples/batch.json", import.meta.url), "utf8"));
const call = samples[0].input;

test("CLI help, single stdin and mixed batch file", () => {
  const help = run(["--help"]);
  assert.equal(help.status, 0);
  for (const name of modelNames) assert.ok(help.stdout.includes(name));
  const single = run(["blackScholes", "-"], JSON.stringify(call));
  assert.equal(single.status, 0);
  assert.equal(single.stderr, "");
  const all = run(["batch", "examples/batch.json"]);
  assert.equal(all.status, 0);
  assert.deepEqual(JSON.parse(all.stdout), batch(samples));
  assert.deepEqual(JSON.parse(single.stdout), JSON.parse(all.stdout)[0]);
});

test("CLI rejects invalid input and reports one-based failed requests without partial output", () => {
  for (const [args, input, reason] of [
    [["unknown"], "", /unknown model/],
    [["batch"], "bad json", /JSON/],
    [
      ["batch"],
      JSON.stringify([samples[0], { model: "blackScholes", input: { ...call, time: -1 } }]),
      /request 2: time/,
    ],
    [["schedule", "one", "two"], "", /one input file/],
  ]) {
    const result = run(args, input);
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
    assert.equal(result.stdout, "");
  }
  assert.throws(() => batch({}), /array/);
  assert.throws(() => batch([{ model: "constructor", input: {} }]), /unknown model/);
  assert.throws(() => evaluate("priceBond", null), /object/);
  assert.throws(() => evaluate("blackScholes", { ...call, dividendYield: null }), /dividendYield/);
  assert.throws(() => evaluate("priceForward", { terms: {}, curve: 1 }), /curve object/);
  assert.throws(
    () => evaluate("pricePortfolio", { ...samples[3].input, scenarios: [{ name: "shock", volShift: 1 }] }),
    /volShift/,
  );
  assert.throws(() => evaluate("schedule", { calendar: { base: "none", holiday: [] } }), /holiday/);
  assert.throws(() => evaluate("barrierOption", { ...call, barrier: { rebate: 10 } }), /rebate/);
  assert.throws(() => evaluate("discountCurve", {}), /nodes/);
  assert.throws(() => evaluate("discountCurve", { nodes: [] }), /dates/);
});

test("JSON adapter handles flat, interpolated and bootstrapped curves with dated instruments", () => {
  const referenceDate = "2025-01-15",
    expiry = "2026-01-15";
  const dates = [referenceDate, expiry];
  const curve = { referenceDate, rate: 0.05 };
  const dividends = { referenceDate, nodes: [{ date: expiry, discount: 0.99 }] };
  assert.deepEqual(evaluate("flatCurve", { ...curve, dates }), [1, Math.exp(-0.05)]);
  assert.deepEqual(evaluate("discountCurve", { ...dividends, dates }), [1, 0.99]);
  const input = { terms: { spot: 100, strike: 100, expiry }, curve, dividends };
  const forward = evaluate("priceForward", input);
  assert.ok(Math.abs(forward.npv - (99 - 100 * Math.exp(-0.05))) < 1e-12);
  const terms = { ...input.terms, type: "call", volatility: 0.2 };
  const surface = { times: [1], strikes: [100], volatilities: [[0.2]] };
  assert.deepEqual(
    evaluate("priceEuropean", { ...input, terms }),
    evaluate("priceEuropean", { ...input, terms: { ...terms, volatility: surface } }),
  );
  assert.ok(evaluate("priceEuropean", { curve, terms }).price > 0);
  assert.ok(evaluate("priceForward", { terms: input.terms, curve }).npv > 0);
  const quotes = [{ type: "deposit", maturity: expiry, rate: 0.036 }];
  const df = evaluate("bootstrapCurve", { referenceDate, quotes, dates });
  assert.ok(Math.abs(df[1] - 1 / (1 + (0.036 * 365) / 360)) < 1e-14);
});

test("all recorded requests pass through the JSON model adapter", () => {
  const { cases } = JSON.parse(readFileSync(new URL("../reference/cases.json", import.meta.url), "utf8"));
  const results = batch(cases.map(({ model, input }) => ({ model, input })));
  assert.equal(results.length, cases.length);
  assert.ok(results.every((value) => value !== undefined));
});
