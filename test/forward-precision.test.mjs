import assert from "node:assert/strict";
import test from "node:test";
import { blackVarianceSurface } from "../dist/index.js";

test("short forwards retain the variance slope across expiry boundaries", () => {
  const surface = blackVarianceSurface({
    times: [1, 2],
    strikes: [90, 110],
    volatilities: [[0.2, 0.2], [0.4, 0.4]],
    extrapolate: true,
  });
  const eps = Number.EPSILON;
  for (const t of [0.5, 1, 1.5, 2, 3]) {
    const actual = surface.forwardVolatility(t, t + (t >= 2 ? 2 : 1) * eps, 100);
    assert.ok(Math.abs(actual - Math.sqrt(0.1)) < 1e-14);
  }
  assert.ok(Math.abs(surface.forwardVolatility(1 - eps, 1 + eps, 90) - 0.2) < 1e-14);
});

test("forward variance weights partial and complete segments before validation", () => {
  const surface = blackVarianceSurface({
    times: [1, 2, 4, 8],
    strikes: [100],
    volatilities: [[1, 0.5, 1, 1]],
  });
  assert.throws(() => surface.forwardVolatility(1, 1.5, 100), RangeError);
  assert.equal(surface.forwardVolatility(1.5, 6, 100), Math.sqrt((6 - 0.75) / 4.5));
  assert.throws(() => surface.forwardVolatility(1, 9, 100), RangeError);
});
