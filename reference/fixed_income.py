"""Generate rate, bond and swap reference prices using the QuantLib bindings."""

import QuantLib as ql


def _schedule(start, end, frequency):
    return ql.Schedule(
        start, end, ql.Period(frequency), ql.NullCalendar(),
        ql.Unadjusted, ql.Unadjusted, ql.DateGeneration.Backward, False,
    )


def _dates(schedule):
    return [date.ISO() for date in schedule]


def _curve(spec):
    return ql.YieldTermStructureHandle(ql.FlatForward(
        ql.DateParser.parseISO(spec["referenceDate"]), spec["rate"], ql.Actual365Fixed(),
    ))


def _index(curve=None):
    return ql.IborIndex(
        "Reference", ql.Period(6, ql.Months), 0, ql.EURCurrency(), ql.NullCalendar(),
        ql.Unadjusted, False, ql.Actual360(), curve or ql.YieldTermStructureHandle(),
    )


def _bond_cases(today):
    ql.Settings.instance().evaluationDate = today
    specs = [
        # frequency, day count, face, coupon, redemption, flat rate, yield, settlement days
        (ql.Semiannual, "30/360", 1000, 0.045, 100, 0.033, 0.0375, 2),
        (ql.Annual, "ACT/365F", 100, 0, 100, -0.003, -0.015, 0),
        (ql.Quarterly, "ACT/360", 10000, 0.026, 101.5, 0.041, 0.049, 3),
        (ql.Semiannual, "30E/360", 500, 0.08, 100, 0.01, -0.0035, 1),
        (ql.Annual, "ACT/ACT-ISDA", 250, 0.031, 100, 0.044, 0.0, 0),
    ]
    counters = {
        "30/360": ql.Thirty360(ql.Thirty360.BondBasis),
        "30E/360": ql.Thirty360(ql.Thirty360.European),
        "ACT/365F": ql.Actual365Fixed(),
        "ACT/360": ql.Actual360(),
        "ACT/ACT-ISDA": ql.ActualActual(ql.ActualActual.ISDA),
    }
    for freq, basis, face, coupon, redemption, flat, rate, lag in specs:
        dc = counters[basis]
        schedule = _schedule(ql.Date(31, 1, 2020), ql.Date(31, 1, 2030), freq)
        terms = dict(schedule=_dates(schedule), frequency=freq, dayCount=basis,
                     faceAmount=face, couponRate=coupon, redemption=redemption)
        curve = dict(referenceDate=today.ISO(), rate=flat)
        bond = ql.FixedRateBond(lag, face, schedule, [coupon], dc, ql.Unadjusted,
                                redemption, schedule[0], ql.NullCalendar())
        bond.setPricingEngine(ql.DiscountingBondEngine(_curve(curve)))
        settle = bond.settlementDate()
        args = dict(terms=terms, settlement=settle.ISO())
        yield dict(
            model="priceBond", input=dict(**args, curve=curve),
            expected=dict(npv=bond.NPV(), settlementValue=bond.settlementValue(),
                          cleanPrice=bond.cleanPrice(), dirtyPrice=bond.dirtyPrice(),
                          accruedInterest=bond.accruedAmount()),
        )
        y = ql.InterestRate(rate, dc, ql.Compounded, freq)
        clean = bond.cleanPrice(rate, dc, ql.Compounded, freq, settle)
        yield dict(
            model="priceBondFromYield", input=dict(**args, yieldRate=rate),
            expected=dict(
                cleanPrice=clean,
                dirtyPrice=bond.dirtyPrice(rate, dc, ql.Compounded, freq, settle),
                macaulayDuration=ql.BondFunctions.duration(bond, y, ql.Duration.Macaulay, settle),
                modifiedDuration=ql.BondFunctions.duration(bond, y, ql.Duration.Modified, settle),
                convexity=ql.BondFunctions.convexity(bond, y, settle),
            ),
        )
        price = ql.BondPrice(clean, ql.BondPrice.Clean)
        yield dict(
            model="bondYield", input=dict(**args, cleanPrice=clean),
            expected=bond.bondYield(price, dc, ql.Compounded, freq, settle, 1e-13, 250),
        )


def _swap_cases(today):
    ql.Settings.instance().evaluationDate = today
    for side, fixed_rate, spread, discount, forecast, start_months in [
        ("payer", 0.03, 0, 0.035, 0.035, 0),
        ("receiver", 0.06, 0.001, 0.03, 0.05, 0),
        ("payer", -0.005, -0.002, -0.003, 0.002, 6),
        ("receiver", 0.0525, 0.0, 0.044, 0.032, 18),
    ]:
        start = today + ql.Period(start_months, ql.Months)
        end = start + ql.Period(7, ql.Years)
        fixed = _schedule(start, end, ql.Annual)
        floating = _schedule(start, end, ql.Semiannual)
        curve = dict(referenceDate=today.ISO(), rate=discount)
        projection = dict(referenceDate=today.ISO(), rate=forecast)
        terms = dict(type=side, fixedRate=fixed_rate, notional=1000, spread=spread,
                     fixedSchedule=_dates(fixed), floatingSchedule=_dates(floating))
        swap = ql.VanillaSwap(
            ql.VanillaSwap.Payer if side == "payer" else ql.VanillaSwap.Receiver,
            terms["notional"], fixed, fixed_rate, ql.Thirty360(ql.Thirty360.BondBasis),
            floating, _index(_curve(projection)), spread, ql.Actual360(), ql.Unadjusted, False,
        )
        swap.setPricingEngine(ql.DiscountingSwapEngine(_curve(curve)))
        yield dict(
            model="priceSwap", input=dict(terms=terms, curve=curve, forecast=projection),
            expected=dict(
                npv=swap.NPV(), fairRate=swap.fairRate(), fairSpread=swap.fairSpread(),
                fixedLegNPV=swap.fixedLegNPV(), floatingLegNPV=swap.floatingLegNPV(),
                fixedLegBPS=swap.fixedLegBPS(), floatingLegBPS=swap.floatingLegBPS(),
            ),
        )


def _curve_cases(today):
    ql.Settings.instance().evaluationDate = today
    samples = [today + ql.Period(m, ql.Months) for m in (0, 1, 4, 6, 12, 15, 21, 24, 36, 55, 60)]
    args = dict(referenceDate=today.ISO(), dates=_dates(samples))
    pillars = [today + ql.Period(m, ql.Months) for m in (0, 6, 24, 60)]
    for values in ([1, 0.98, 0.91, 0.8], [1, 1.01, 1.02, 0.98]):
        curve = ql.DiscountCurve(pillars, values, ql.Actual365Fixed())
        nodes = [dict(date=date.ISO(), discount=value) for date, value in zip(pillars[1:], values[1:])]
        yield dict(
            model="discountCurve", input=dict(**args, nodes=nodes),
            expected=[curve.discount(date) for date in samples],
        )

    for rates in [(0.025, 0.028, 0.033, 0.039), (-0.01, -0.007, -0.002, 0.003), (0.08, 0.078, 0.05, 0.04)]:
        helpers = []
        quotes = []
        for months, rate in zip((3, 6), rates[:2]):
            tenor = ql.Period(months, ql.Months)
            helpers.append(ql.DepositRateHelper(rate, tenor, 0, ql.NullCalendar(),
                                               ql.Unadjusted, False, ql.Actual360()))
            quotes.append(dict(type="deposit", maturity=(today + tenor).ISO(), rate=rate))
        for years, rate in zip((2, 5), rates[2:]):
            tenor = ql.Period(years, ql.Years)
            helpers.append(ql.SwapRateHelper(
                rate, tenor, ql.NullCalendar(), ql.Annual, ql.Unadjusted,
                ql.Thirty360(ql.Thirty360.BondBasis), _index(),
            ))
            quotes.append(dict(type="swap", schedule=_dates(_schedule(today, today + tenor, ql.Annual)),
                               rate=rate))
        curve = ql.PiecewiseLogLinearDiscount(today, helpers, ql.Actual365Fixed())
        yield dict(
            model="bootstrapCurve", input=dict(**args, quotes=quotes),
            expected=[curve.discount(date) for date in samples],
        )


def cases():
    today = ql.Date(20, 4, 2026)
    with ql.SavedSettings():
        return [*_bond_cases(today), *_swap_cases(today), *_curve_cases(today)]
