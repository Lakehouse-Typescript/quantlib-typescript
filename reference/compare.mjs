import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { strict as assert } from "node:assert";
import { evaluate } from "../dist/requests.js";

function generate() {
  const python = process.env.PYTHON ?? (existsSync(".venv/bin/python") ? ".venv/bin/python" : "python3");
  return execFileSync(python, ["reference/generate.py", process.env.CASES ?? "100"], {
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
  });
}
const live = process.argv.includes("--live");
const { version, cases } = JSON.parse(
  live ? generate() : readFileSync(new URL("cases.json", import.meta.url), "utf8"),
);
let checked = 0;
const models = new Set();
function compare(got, expected, label) {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(got), label);
    assert.equal(got.length, expected.length, label);
    expected.forEach((entry, i) => compare(got[i], entry, `${label}[${i}]`));
  } else if (expected !== null && typeof expected === "object") {
    for (const [key, value] of Object.entries(expected)) compare(got[key], value, `${label}.${key}`);
  } else {
    checked++;
    if (typeof expected === "number") {
      const tolerance = 1e-9 * (1 + Math.abs(expected));
      assert.ok(
        Number.isFinite(got) && Math.abs(got - expected) <= tolerance,
        `${label} expected ${expected}, received ${got} (tolerance ${tolerance})`,
      );
    } else assert.equal(got, expected, label);
  }
}
assert.ok(cases.length > 0);
const browser = process.argv.includes("--browser");
const results = browser
  ? await (await import("./browser.mjs")).browserResults(cases)
  : cases.map(({ model, input }) => evaluate(model, input));
assert.equal(results.length, cases.length);
for (const [i, { model, expected }] of cases.entries()) {
  models.add(model);
  compare(results[i], expected, `case ${i + 1} ${model}`);
}
console.log(
  `${browser ? "Browser" : "Node"} vs QuantLib ${version} ${live ? "live" : "fixtures"}: ${checked} values matched across ${cases.length} cases and ${models.size} models.`,
);
