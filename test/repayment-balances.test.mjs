import assert from "node:assert/strict";
import test from "node:test";
import { flatCurve, presentValue, repaymentBalances, repaymentCashflows } from "../dist/index.js";

const row = Object.freeze({
  dueDate: "2028-02-29",
  currencyCode: "USD",
  decimalPlaces: 2,
  principalMinor: 100n,
  interestMinor: 12,
  totalMinor: 112,
  principalPaidMinor: 38n,
  interestPaidMinor: 12n,
  paidMinor: 50,
  outstandingMinor: 62n,
});

test("a single pass groups by currency, scale and due date, keeping zero receipts", () => {
  const unpaid = {
    ...row,
    dueDate: "2028-01-31",
    principalPaidMinor: 0,
    interestPaidMinor: 0n,
    paidMinor: 0,
    outstandingMinor: 112n,
  };
  const settled = { ...row, principalPaidMinor: 100, paidMinor: 112n, outstandingMinor: 0 };
  const high = 9_007_199_254_740_993n;
  function* inputs() {
    yield row;
    yield { ...settled, currencyCode: "JPY", decimalPlaces: 0 };
    yield unpaid;
    yield {
      ...row,
      currencyCode: "KWD",
      decimalPlaces: 3,
      principalMinor: high,
      totalMinor: high + 12n,
      outstandingMinor: high - 38n,
    };
    yield settled;
  }
  const balances = repaymentBalances(inputs());
  assert.deepEqual(
    balances.map((b) => [b.currencyCode, b.decimalPlaces]),
    [
      ["JPY", 0],
      ["KWD", 3],
      ["USD", 2],
    ],
  );
  const [yen, dinar, usd] = balances;
  assert.equal(yen.outstanding.cashflows[0].amount, 0);
  assert.equal(yen.paid.cashflows[0].amount, 112);
  assert.equal(dinar.scheduled.principalMinor, high);
  assert.equal(dinar.outstanding.totalMinor, high - 38n);
  assert.deepEqual(usd.scheduled, repaymentCashflows([unpaid, settled, row]));
  assert.deepEqual(
    usd.paid.cashflows.map((x) => [x.date, x.principalMinor, x.interestMinor, x.amount]),
    [
      ["2028-01-31", 0n, 0n, 0],
      ["2028-02-29", 138n, 24n, 1.62],
    ],
  );
  assert.equal(usd.outstanding.totalMinor, 174n);
  const curve = flatCurve("2028-01-01", 0);
  assert.equal(presentValue(usd.outstanding.cashflows, curve, "2028-01-31"), 0.62);
  assert.equal(presentValue(usd.outstanding.cashflows, curve, "2028-02-29"), 0);
  for (const balance of balances) {
    for (const key of ["principalMinor", "interestMinor", "totalMinor"]) {
      assert.equal(balance.scheduled[key], balance.paid[key] + balance.outstanding[key]);
      for (const [index, flow] of balance.scheduled.cashflows.entries()) {
        assert.equal(
          flow[key],
          balance.paid.cashflows[index][key] + balance.outstanding.cashflows[index][key],
        );
      }
    }
  }
});

test("an empty portfolio is valid and allocation totals are optional", () => {
  assert.deepEqual(repaymentBalances([]), []);
  const [result] = repaymentBalances([
    { ...row, totalMinor: undefined, paidMinor: undefined, outstandingMinor: undefined },
  ]);
  assert.equal(result.outstanding.totalMinor, 62n);
});

test("invalid components and offsetting errors are rejected before aggregation", () => {
  for (const [change, pattern] of [
    [{ decimalPlaces: 3 }, /decimalPlaces/],
    [{ currencyCode: "usd" }, /currencyCode/],
    [{ dueDate: "2027-02-29" }, /date/],
    [{ principalPaidMinor: -1n }, /principalPaidMinor/],
    [{ interestPaidMinor: undefined }, /interestPaidMinor/],
    [{ interestPaidMinor: 1.5 }, /interestPaidMinor/],
    [{ principalPaidMinor: 2 ** 53 }, /principalPaidMinor/],
    [{ interestPaidMinor: 13, principalPaidMinor: 37 }, /fit/],
    [{ interestPaidMinor: 0, principalPaidMinor: 101 }, /fit/],
    [{ totalMinor: 113n }, /totalMinor/],
    [{ paidMinor: 51 }, /paidMinor/],
    [{ outstandingMinor: 61 }, /outstandingMinor/],
  ])
    assert.throws(() => repaymentBalances([row, { ...row, ...change }]), pattern);
});
