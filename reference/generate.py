"""Produce deterministic valuations using the installed QuantLib engine."""

import json
import math
import random
import sys
import QuantLib as q

TODAY = q.Date(15, 1, 2025)
CLOCK = q.Actual365Fixed()
CALENDAR = q.NullCalendar()


def quote(x):
    return q.QuoteHandle(q.SimpleQuote(x))


def flat(rate):
    return q.YieldTermStructureHandle(q.FlatForward(TODAY, rate, CLOCK))


def equity_cases(count):
    q.Settings.instance().evaluationDate = TODAY
    rng = random.Random(773)
    cases = []
    for i in range(count):
        days = rng.choice([90, 180, 360, 720, 1080])
        time = days / 365
        expiry = TODAY + days
        spot = rng.uniform(40, 200)
        strike = spot * rng.uniform(0.75, 1.25)
        rate, dividend = rng.uniform(-0.02, 0.09), rng.uniform(0, 0.05)
        vol = rng.uniform(0.16, 0.65)
        kind, side = ("put", q.Option.Put) if i % 2 else ("call", q.Option.Call)
        args = dict(type=kind, spot=spot, strike=strike, rate=rate, time=time,
                    dividendYield=dividend, volatility=vol)
        process = q.BlackScholesMertonProcess(
            quote(spot), flat(dividend), flat(rate),
            q.BlackVolTermStructureHandle(q.BlackConstantVol(TODAY, CALENDAR, vol, CLOCK)))
        engine = q.AnalyticEuropeanEngine(process)
        payoff = q.PlainVanillaPayoff(side, strike)
        exercise = q.EuropeanExercise(expiry)
        option = q.VanillaOption(payoff, exercise)
        option.setPricingEngine(engine)
        result = dict(price=option.NPV(), delta=option.delta(), gamma=option.gamma(),
                      vega=option.vega(), theta=option.theta(), rho=option.rho(),
                      dividendRho=option.dividendRho())
        cases.append(dict(model="blackScholes", input=args, expected=result))
        if option.vega() > 0.01:
            iv = dict(args, price=option.NPV())
            del iv["volatility"]
            cases.append(dict(model="impliedVolatility", input=iv, expected=vol))
        for label, digital in [
            ("cash", q.CashOrNothingPayoff(side, strike, 1)),
            ("asset", q.AssetOrNothingPayoff(side, strike)),
        ]:
            instrument = q.VanillaOption(digital, exercise)
            instrument.setPricingEngine(engine)
            cases.append(dict(model="digitalOption", input=dict(args, payoff=label),
                              expected=instrument.NPV()))

        for name, calculator in [("black76", q.BlackCalculator), ("bachelier", q.BachelierCalculator)]:
            forward = spot * math.exp((rate-dividend)*time)
            discount = math.exp(-rate*time)
            vol_input = vol if name == "black76" else spot * vol
            calc = calculator(payoff, forward, vol_input * math.sqrt(time), discount)
            market = dict(type=kind, strike=strike, forward=forward, time=time,
                          discount=discount, volatility=vol_input)
            cases.append(dict(model=name, input=market,
                              expected=dict(price=calc.value(), delta=calc.deltaForward(),
                                            gamma=calc.gammaForward(), vega=calc.vega(time))))

        if i >= 24:
            continue
        for style, rule in [("american", q.AmericanExercise(TODAY, expiry)), ("european", exercise),
                            ([50, 100], q.BermudanExercise([TODAY+days//3, TODAY+2*days//3, expiry]))]:
            method, code = ("crr", "crr") if i % 4 < 2 else ("jarrow-rudd", "jr")
            option = q.VanillaOption(payoff, rule)
            option.setPricingEngine(q.BinomialVanillaEngine(process, code, 150))
            cases.append(dict(model="binomialOption", input=dict(args, steps=150, exercise=style, method=method),
                              expected=dict(price=option.NPV(), delta=option.delta(), gamma=option.gamma())))

        for direction, knock, barrier_type in [
            ("up", "in", q.Barrier.UpIn), ("up", "out", q.Barrier.UpOut),
            ("down", "in", q.Barrier.DownIn), ("down", "out", q.Barrier.DownOut),
        ]:
            level = spot * (1.15 if direction == "up" else 0.85)
            option = q.BarrierOption(barrier_type, level, 0, payoff, exercise)
            option.setPricingEngine(q.AnalyticBarrierEngine(process))
            barrier = dict(level=level, direction=direction, knock=knock)
            cases.append(dict(model="barrierOption", input=dict(args, barrier=barrier), expected=option.NPV()))

        dates = [TODAY + j*days//6 for j in range(1, 7)]
        option = q.DiscreteAveragingAsianOption(q.Average.Geometric, 1, 0, dates, payoff, exercise)
        option.setPricingEngine(q.AnalyticDiscreteGeometricAveragePriceAsianEngine(process))
        cases.append(dict(model="geometricAsianOption", input=dict(args, observations=6), expected=option.NPV()))
    return cases


def volatility_cases():
    cases = []
    for strike in [-0.009, 0, 0.015, 0.025, 0.05, 0.1]:
        vol = q.shiftedSabrVolatility(strike, 0.025, 3, 0.04, 0.5, 0.35, -0.3, 0.01)
        args = dict(strike=strike, forward=0.025, time=3, alpha=0.04, beta=0.5, nu=0.35,
                    rho=-0.3, displacement=0.01)
        cases.append(dict(model="sabrVolatility", input=args, expected=vol))
    dates = [TODAY + n for n in [90, 365, 730]]
    strikes = [80, 100, 120]
    vols = [[0.31, 0.26, 0.24], [0.22, 0.21, 0.21], [0.21, 0.20, 0.22]]
    surface = q.BlackVarianceSurface(TODAY, CALENDAR, dates, strikes, q.Matrix(vols), CLOCK)
    data = dict(times=[CLOCK.yearFraction(TODAY, d) for d in dates], strikes=strikes, volatilities=vols)
    for time, strike in [(0.01, 100), (0.1, 90), (0.75, 85), (1.1, 119), (2, 120)]:
        cases.append(dict(model="blackVarianceSurface", input=dict(surface=data, time=time, strike=strike),
                          expected=dict(volatility=surface.blackVol(time, strike),
                                        variance=surface.blackVariance(time, strike))))
    return cases


def rates_cases():
    q.Settings.instance().evaluationDate = TODAY
    cases = []
    start = TODAY + q.Period(1, q.Years)
    end = start + q.Period(3, q.Years)
    fixed = q.Schedule(start, end, q.Period(1, q.Years), CALENDAR, q.Unadjusted, q.Unadjusted,
                       q.DateGeneration.Forward, False)
    floating = q.Schedule(start, end, q.Period(6, q.Months), CALENDAR, q.Unadjusted, q.Unadjusted,
                          q.DateGeneration.Forward, False)
    basis = q.Actual360()
    nominal = 1_000_000
    strike = 0.0375
    discount, forecast = flat(0.029), flat(0.034)
    curves = dict(curve=dict(referenceDate=TODAY.ISO(), rate=0.029),
                  forecast=dict(referenceDate=TODAY.ISO(), rate=0.034))
    index = q.IborIndex("Test", q.Period(6, q.Months), 0, q.EURCurrency(), CALENDAR,
                        q.Unadjusted, False, basis, forecast)
    leg = q.IborLeg([nominal], floating, index, basis, q.Unadjusted)
    for model, vol, cap_engine, swaption_engine in [
        ("black", 0.24, q.BlackCapFloorEngine, q.BlackSwaptionEngine),
        ("normal", 0.01, q.BachelierCapFloorEngine, q.BachelierSwaptionEngine),
    ]:
        for label, cls in [("cap", q.Cap), ("floor", q.Floor)]:
            instrument = cls(leg, [strike])
            instrument.setPricingEngine(cap_engine(discount, quote(vol)))
            terms = dict(type=label, schedule=[d.ISO() for d in floating], notional=nominal, strike=strike,
                         model=model, volatility=vol)
            cases.append(dict(model="priceCapFloor", input=dict(terms=terms, **curves),
                              expected=dict(npv=instrument.NPV(), vega=instrument.vega())))
        for label, side in [("payer", q.VanillaSwap.Payer), ("receiver", q.VanillaSwap.Receiver)]:
            swap = q.VanillaSwap(side, nominal, fixed, strike, q.Thirty360(q.Thirty360.BondBasis),
                                 floating, index, 0.001, basis, q.Unadjusted)
            swaption = q.Swaption(swap, q.EuropeanExercise(start))
            swaption.setPricingEngine(swaption_engine(discount, quote(vol)))
            swap_data = dict(type=label, notional=nominal, fixedRate=strike, spread=0.001,
                             fixedSchedule=[d.ISO() for d in fixed], floatingSchedule=[d.ISO() for d in floating])
            terms = dict(expiry=start.ISO(), swap=swap_data, volatility=vol, model=model)
            cases.append(dict(model="priceSwaption", input=dict(terms=terms, **curves),
                              expected=dict(npv=swaption.NPV(), vega=swaption.vega())))
    fra = q.ForwardRateAgreement(index, start, floating[1], q.Position.Long, strike, nominal, discount)
    terms = dict(type="payer", notional=nominal, fixedRate=strike, start=start.ISO(), end=floating[1].ISO())
    cases.append(dict(model="priceFra", input=dict(terms=terms, **curves),
                      expected=dict(npv=fra.NPV(), forwardRate=fra.forwardRate().rate(), amount=fra.amount())))
    return cases


if __name__ == "__main__":
    sample_count = int(sys.argv[1]) if len(sys.argv) > 1 else 8
    cases = equity_cases(sample_count) + volatility_cases() + rates_cases()
    from market_dates import cases as date_cases
    from fixed_income import cases as fixed_cases
    cases.extend(date_cases())
    cases.extend(fixed_cases())
    print(json.dumps(dict(version=q.__version__, cases=cases), allow_nan=False, indent=2))
