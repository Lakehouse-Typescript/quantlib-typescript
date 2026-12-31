import assert from "node:assert/strict";
import test from "node:test";
import {
  addDays,
  addMonths,
  adjust,
  advanceBusinessDays,
  businessDaysBetween,
  dayCount,
  endOfMonth,
  isBusinessDay,
  isEndOfMonth,
  schedule,
  validateDate,
  yearFraction,
} from "../dist/dates.js";

test("civil dates reject rollovers and stay within the supported range", () => {
  for (const date of ["1901-01-01", "2000-02-29", "2199-12-31"]) {
    assert.equal(validateDate(date), date);
  }
  for (const date of [
    "1900-12-31",
    "2024-02-30",
    "2100-02-29",
    "2024-13-01",
    "2024-3-01",
    "2200-01-01",
    "2024-01-01T00:00",
    "",
    null,
    new Date(),
  ]) {
    assert.throws(() => validateDate(date), RangeError);
  }
  assert.throws(() => addDays("1901-01-01", -1), RangeError);
  assert.throws(() => addMonths("2199-12-31", 1), RangeError);
  assert.throws(() => addMonths("2001-01-31", 0.75), /integer/);
  assert.throws(() => addMonths("2001-01-31", 1, "yes"), /boolean/);
  assert.throws(() => addDays("2001-01-31", NaN), /integer/);
});

test("calendar arithmetic crosses DST, leap years and shortened months", () => {
  assert.equal(addDays("2024-03-30", 2), "2024-04-01");
  assert.equal(addDays("2024-03-01", -1), "2024-02-29");
  assert.equal(addMonths("2024-03-31", -1), "2024-02-29");
  assert.equal(addMonths("2024-02-29", 12), "2025-02-28");
  assert.equal(addMonths("2024-02-29", 1), "2024-03-29");
  assert.equal(addMonths("2024-02-29", 1, true), "2024-03-31");
  assert.equal(addMonths("2024-02-28", 1, true), "2024-03-28");
});

test("actual day counts use the requested denominator, splitting ISDA at January 1", () => {
  assert.equal(dayCount("2024-01-01", "2025-01-01"), 366);
  assert.equal(yearFraction("2024-01-01", "2025-01-01"), 366 / 365);
  assert.equal(yearFraction("2025-01-01", "2024-01-01", "ACT/360"), -366 / 360);
  assert.equal(dayCount("2024-03-30", "2024-04-01", "ACT/ACT-ISDA"), 2);
  for (const [start, end, expected] of [
    ["1999-07-01", "2000-07-01", 184 / 365 + 182 / 366],
    ["2003-07-15", "2004-01-15", 170 / 365 + 14 / 366],
    ["2023-12-31", "2025-01-02", 1 + 2 / 365],
    ["2024-02-27", "2024-03-01", 3 / 366],
    ["2024-02-29", "2024-02-29", 0],
  ]) {
    assert.ok(Math.abs(yearFraction(start, end, "ACT/ACT-ISDA") - expected) < 1e-12);
    assert.ok(Math.abs(yearFraction(end, start, "ACT/ACT-ISDA") + expected) < 1e-12);
  }
  assert.throws(() => yearFraction("2024-01-01", "2024-02-01", "actual"), /day count/);
});

test("30/360 distinguishes Bond Basis, US February rules and European end dates", () => {
  for (const [start, end, bond, us, eu] of [
    ["2024-02-29", "2024-03-31", 32, 30, 31],
    ["2023-02-28", "2024-02-29", 361, 360, 361],
    ["2024-01-31", "2024-02-29", 29, 29, 29],
    ["2024-04-15", "2024-05-31", 46, 46, 45],
    ["2024-04-30", "2024-05-31", 30, 30, 30],
    ["2024-03-31", "2024-02-29", -31, -31, -31],
  ]) {
    assert.equal(dayCount(start, end, "30/360"), bond);
    assert.equal(dayCount(start, end, "30/360-US"), us);
    assert.equal(dayCount(start, end, "30E/360"), eu);
    assert.equal(yearFraction(start, end, "30/360-US"), us / 360);
  }
});

test("TARGET includes Easter, fixed holidays and special year-end closures", () => {
  for (const date of [
    "1998-12-31",
    "1999-12-31",
    "2001-12-31",
    "2024-01-01",
    "2024-03-29",
    "2024-04-01",
    "2024-05-01",
    "2024-12-25",
    "2024-12-26",
  ]) {
    assert.equal(isBusinessDay(date, "TARGET"), false, date);
  }
  for (const date of ["1999-04-02", "2002-12-31", "2024-03-28", "2024-04-02", "2025-01-02"]) {
    assert.equal(isBusinessDay(date, "TARGET"), true, date);
  }
});

test("US Settlement handles observed holidays, historical changes and Juneteenth", () => {
  const calendar = "US-Settlement";
  for (const date of [
    "1969-02-21",
    "1969-05-30",
    "1977-10-24",
    "2021-12-31",
    "2022-06-20",
    "2023-01-02",
    "2023-11-10",
    "2024-01-15",
    "2024-02-19",
    "2024-05-27",
    "2024-07-04",
    "2024-09-02",
    "2024-10-14",
    "2024-11-28",
    "2024-12-25",
    "2026-07-03",
  ]) {
    assert.equal(isBusinessDay(date, calendar), false, date);
  }
  for (const date of ["1977-11-11", "2021-06-18", "2024-03-29", "2024-10-28", "2024-12-26"]) {
    assert.equal(isBusinessDay(date, calendar), true, date);
  }
});

test("custom calendars overlay closures and exceptional openings locally", () => {
  const calendar = { base: "TARGET", holidays: ["2024-03-28"], businessDays: ["2024-03-30"] };
  assert.equal(advanceBusinessDays("2024-03-27", 1, calendar), "2024-03-30");
  assert.equal(advanceBusinessDays("2024-03-27", 1, "TARGET"), "2024-03-28");
  assert.equal(isBusinessDay("2024-03-30", {}), false);
  assert.equal(isBusinessDay("2024-03-30", "none"), true);
  for (const invalid of [
    "US",
    1,
    null,
    [],
    { holidays: "2024-12-25" },
    { holidays: ["2024-02-30"] },
    { businessDays: ["2024-03-29"], holidays: ["2024-03-29"] },
  ]) {
    assert.throws(() => isBusinessDay("2024-03-29", invalid));
  }
});

test("roll conventions respect half months, month boundaries and nearest ties", () => {
  assert.equal(adjust("2024-03-31", "unadjusted", "TARGET"), "2024-03-31");
  assert.equal(adjust("2024-03-31", "following", "TARGET"), "2024-04-02");
  assert.equal(adjust("2024-03-31", "modifiedFollowing", "TARGET"), "2024-03-28");
  assert.equal(adjust("2024-04-01", "preceding", "TARGET"), "2024-03-28");
  assert.equal(adjust("2024-04-01", "modifiedPreceding", "TARGET"), "2024-04-02");
  assert.equal(adjust("2024-06-15", "halfMonthModifiedFollowing"), "2024-06-14");
  assert.equal(adjust("2024-06-16", "halfMonthModifiedFollowing"), "2024-06-17");
  assert.equal(adjust("2024-06-15", "nearest"), "2024-06-14");
  assert.equal(adjust("2024-05-01", "nearest", "TARGET"), "2024-05-02");
  assert.throws(() => adjust("2024-04-02", "invalid"), /convention/);
  assert.throws(() => adjust("1901-01-01", "preceding", "TARGET"), /range/);
});

test("business-day counts and signed advances observe interval endpoints", () => {
  const start = "2024-03-28";
  const end = "2024-04-03";
  assert.equal(advanceBusinessDays(start, 2, "TARGET"), end);
  assert.equal(advanceBusinessDays(end, -2, "TARGET"), start);
  assert.equal(advanceBusinessDays("2024-03-30", 0, "TARGET"), "2024-04-02");
  assert.equal(advanceBusinessDays("2024-03-30", 0, "TARGET", "preceding"), start);
  assert.throws(() => advanceBusinessDays("2199-12-31", 1), /range/);
  assert.throws(() => advanceBusinessDays(start, 1.5), /integer/);
  assert.equal(businessDaysBetween(start, end, "TARGET"), 2);
  assert.equal(businessDaysBetween(end, start, "TARGET", true, true), -3);
  assert.equal(businessDaysBetween(start, end, "TARGET", false, false), 1);
  assert.equal(businessDaysBetween(start, start), 0);
  assert.equal(businessDaysBetween(start, start, "TARGET", true, true), 1);
  assert.equal(businessDaysBetween("2024-03-30", start, "TARGET"), 0);
  assert.equal(businessDaysBetween("2024-03-30", start, "TARGET", false, true), -1);
});

test("end of month can be calendar-based or business-day based", () => {
  assert.equal(endOfMonth("2024-03-10"), "2024-03-31");
  assert.equal(endOfMonth("2024-03-10", "TARGET"), "2024-03-28");
  assert.equal(isEndOfMonth("2024-03-28"), false);
  assert.equal(isEndOfMonth("2024-03-28", "TARGET"), true);
  assert.equal(isEndOfMonth("2024-03-29", "TARGET"), true);
});

test("month-tenor schedules keep their original anchor across February", () => {
  const terms = { start: "2024-01-30", end: "2024-05-15", tenorMonths: 1 };
  assert.deepEqual(schedule({ ...terms, direction: "forward" }), [
    "2024-01-30",
    "2024-02-29",
    "2024-03-30",
    "2024-04-30",
    "2024-05-15",
  ]);
  assert.deepEqual(schedule(terms), ["2024-01-30", "2024-02-15", "2024-03-15", "2024-04-15", "2024-05-15"]);
  assert.deepEqual(schedule({ ...terms, tenorMonths: 12 }), [terms.start, terms.end]);
});

test("explicit first and penultimate dates are preserved independently of EOM", () => {
  assert.deepEqual(
    schedule({
      start: "2026-01-15",
      end: "2027-12-31",
      firstDate: "2026-02-15",
      tenorMonths: 6,
      calendar: "none",
      endOfMonth: true,
    }),
    ["2026-01-15", "2026-02-15", "2026-06-30", "2026-12-31", "2027-06-30", "2027-12-31"],
  );
  assert.deepEqual(
    schedule({
      start: "2026-01-15",
      end: "2027-12-15",
      firstDate: "2026-02-27",
      nextToLastDate: "2027-11-15",
      tenorMonths: 6,
      calendar: "TARGET",
      convention: "following",
      direction: "forward",
      endOfMonth: true,
    }),
    ["2026-01-15", "2026-02-27", "2026-08-31", "2027-03-01", "2027-08-31", "2027-11-15", "2027-12-15"],
  );
});

test("a regular month-end cannot overtake the explicit penultimate coupon", () => {
  const terms = {
    start: "2024-03-28",
    end: "2024-06-28",
    tenorMonths: 1,
    direction: "forward",
    calendar: "TARGET",
    endOfMonth: true,
    convention: "modifiedFollowing",
  };
  // March 28 is the last TARGET business day. The regular May 28 would move to May 31.
  assert.deepEqual(schedule({ ...terms, nextToLastDate: "2024-05-30" }), [
    terms.start,
    "2024-04-30",
    "2024-05-30",
    terms.end,
  ]);
  // A stub that rolls onto the regular date still produces just one boundary.
  assert.deepEqual(schedule({ ...terms, nextToLastDate: "2024-06-01", convention: "preceding" }), [
    terms.start,
    "2024-04-30",
    "2024-05-31",
    terms.end,
  ]);
});

test("explicit stubs use the coupon convention even when maturity rolls the other way", () => {
  const terms = {
    start: "2024-01-01",
    end: "2024-06-30",
    tenorMonths: 3,
    direction: "forward",
    convention: "preceding",
    terminationConvention: "following",
  };
  assert.deepEqual(schedule({ ...terms, nextToLastDate: "2024-06-29" }), [
    terms.start,
    "2024-04-01",
    "2024-06-28",
    "2024-07-01",
  ]);
  assert.deepEqual(schedule({ ...terms, firstDate: "2024-06-29" }), [
    terms.start,
    "2024-06-28",
    "2024-07-01",
  ]);
});

test("schedule rolls duplicate boundaries once and respects the termination convention", () => {
  assert.deepEqual(
    schedule({
      start: "2004-07-30",
      end: "2005-07-31",
      tenorMonths: 6,
      direction: "forward",
      calendar: "TARGET",
      convention: "nearest",
      terminationConvention: "following",
    }),
    ["2004-07-30", "2005-01-31", "2005-08-01"],
  );
  assert.deepEqual(
    schedule({
      start: "2024-03-28",
      end: "2024-06-30",
      tenorMonths: 1,
      direction: "forward",
      calendar: "TARGET",
      convention: "modifiedFollowing",
      terminationConvention: "unadjusted",
      endOfMonth: true,
    }),
    ["2024-03-28", "2024-04-30", "2024-05-31", "2024-06-28", "2024-06-30"],
  );
});

test("invalid and degenerate schedules fail before pricing", () => {
  const terms = { start: "2024-01-01", end: "2024-12-31", tenorMonths: 3 };
  for (const overrides of [
    { tenorMonths: 0 },
    { tenorMonths: 2.5 },
    { direction: "outward" },
    { endOfMonth: 1 },
    { end: terms.start },
    { firstDate: terms.start },
    { nextToLastDate: terms.end },
    { firstDate: "2024-07-01", nextToLastDate: "2024-06-01" },
    { start: "2024-06-15", end: "2024-06-16", convention: "following" },
  ])
    assert.throws(() => schedule({ ...terms, ...overrides }));
});
