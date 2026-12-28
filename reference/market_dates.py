"""Generate date fixtures using the optional Python bindings to QuantLib."""

import QuantLib as ql


def cases():
    result = []
    date = ql.DateParser.parseISO
    calendars = {
        "US-Settlement": ql.UnitedStates(ql.UnitedStates.Settlement),
        "TARGET": ql.TARGET(),
        "weekends": ql.WeekendsOnly(),
        "none": ql.NullCalendar(),
    }
    conventions = {
        "following": ql.Following,
        "preceding": ql.Preceding,
        "modifiedFollowing": ql.ModifiedFollowing,
        "modifiedPreceding": ql.ModifiedPreceding,
        "halfMonthModifiedFollowing": ql.HalfMonthModifiedFollowing,
        "unadjusted": ql.Unadjusted,
        "nearest": ql.Nearest,
    }

    def record(model, inputs, expected):
        result.append(dict(model=model, input=inputs, expected=expected))

    for basis, counter in {
        "ACT/365F": ql.Actual365Fixed(),
        "ACT/360": ql.Actual360(),
        "ACT/ACT-ISDA": ql.ActualActual(ql.ActualActual.ISDA),
        "30/360": ql.Thirty360(ql.Thirty360.BondBasis),
        "30/360-US": ql.Thirty360(ql.Thirty360.USA),
        "30E/360": ql.Thirty360(ql.Thirty360.European),
    }.items():
        for start, end in [
            ("1999-07-01", "2000-07-01"),
            ("2024-02-29", "2024-03-31"),
            ("2024-03-31", "2023-02-28"),
        ]:
            record("yearFraction", dict(start=start, end=end, basis=basis),
                   counter.yearFraction(date(start), date(end)))

    for name, days in {
        "TARGET": ["1999-04-02", "2001-12-31", "2024-03-29", "2024-04-01", "2024-05-01", "2024-12-26"],
        "US-Settlement": ["1977-10-24", "2021-06-18", "2021-12-31", "2022-06-20", "2023-11-10", "2024-03-29", "2026-07-03"],
        "weekends": ["2024-03-31"],
        "none": ["2024-03-31"],
    }.items():
        for day in days:
            record("isBusinessDay", dict(date=day, calendar=name),
                   calendars[name].isBusinessDay(date(day)))

    for day, convention, name in [
        ("2024-03-31", "following", "TARGET"),
        ("2024-03-31", "modifiedFollowing", "TARGET"),
        ("2024-04-01", "preceding", "TARGET"),
        ("2024-04-01", "modifiedPreceding", "TARGET"),
        ("2024-05-01", "nearest", "TARGET"),
        ("2024-06-15", "halfMonthModifiedFollowing", "weekends"),
        ("2024-07-04", "unadjusted", "US-Settlement"),
        ("2026-07-03", "following", "US-Settlement"),
    ]:
        record("adjust", dict(date=day, convention=convention, calendar=name),
               calendars[name].adjust(date(day), conventions[convention]).ISO())

    for spec in [
        dict(start="2024-01-30", end="2024-05-15", tenorMonths=1, direction="forward"),
        dict(start="2024-01-30", end="2024-05-15", tenorMonths=1),
        dict(start="2024-03-28", end="2024-06-30", tenorMonths=1, direction="forward",
             calendar="TARGET", convention="modifiedFollowing", terminationConvention="unadjusted", endOfMonth=True),
        dict(start="1996-08-22", end="1997-08-31", tenorMonths=6, calendar="US-Settlement",
             convention="modifiedFollowing", terminationConvention="following", endOfMonth=True),
        dict(start="2025-01-10", end="2027-10-20", tenorMonths=6, calendar="TARGET",
             firstDate="2025-03-15", nextToLastDate="2027-09-15", convention="following"),
    ]:
        conv = spec.get("convention", "unadjusted")
        direction = ql.DateGeneration.Forward if spec.get("direction") == "forward" else ql.DateGeneration.Backward
        schedule = ql.Schedule(
            date(spec["start"]), date(spec["end"]), ql.Period(spec["tenorMonths"], ql.Months),
            calendars[spec.get("calendar", "weekends")], conventions[conv],
            conventions[spec.get("terminationConvention", conv)], direction, spec.get("endOfMonth", False),
            date(spec["firstDate"]) if "firstDate" in spec else ql.Date(),
            date(spec["nextToLastDate"]) if "nextToLastDate" in spec else ql.Date(),
        )
        record("schedule", spec, [d.ISO() for d in schedule])
    return result


if __name__ == "__main__":
    import json
    print(json.dumps(cases(), indent=2))
