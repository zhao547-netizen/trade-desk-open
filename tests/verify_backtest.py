"""Independent check: six strategies rewritten in pandas from the same prices, sharing no engine code, compared day by day.
Usage: node tests/export_for_check.mjs /tmp/bt.json && python3 -I tests/verify_backtest.py /tmp/bt.json public/data"""
import json, sys, numpy as np, pandas as pd
js, D = json.load(open(sys.argv[1])), sys.argv[2]
def load(s):
    j = json.load(open(f"{D}/{s}.json")); ix = pd.to_datetime(np.cumsum(j["d"]), unit="D"); r = np.array(j.get("r", [1.0] * len(j["c"])))
    return pd.DataFrame({k: np.array(j[k]) * r for k in "ohlc"}, index=ix)
tb = pd.read_csv(f"{D}/DGS3MO.csv", index_col=0, parse_dates=True)["v"] / 100
def accrue(cash, prev, d):  # uses the rate published before the previous trading day, accrued by calendar day
    q = tb[tb.index < prev]; return cash * (1 + max(q.iloc[-1], 0) / 365 * (d - prev).days) if cash > 0 else cash
SL = 0.0005; out = {}
def compare(name, eq):
    a = np.array(js[name]["eq"]); b = np.array(eq); e = np.abs(a / b - 1).max(); ret = b[1:] / b[:-1] - 1
    dd = (b / np.maximum.accumulate(b) - 1).min(); s = js[name]["stats"]
    print(f"{name:12s} days {len(b)}  final engine {a[-1]:.2f} / check {b[-1]:.2f}  max daily gap {e:.2e}  max drawdown {s['mdd']:.4%}/{dd:.4%}  volatility {s['vol']:.4%}/{ret.std(ddof=1)*252**.5:.4%}")
    assert e < 1e-6 and abs(s["mdd"] - dd) < 1e-6 and abs(s["vol"] - ret.std(ddof=1) * 252**.5) < 1e-6
# 1) SPY 50/200 moving averages
spy = load("SPY"); days = pd.to_datetime(js["cross"]["days"]); on = (spy.c.rolling(50).mean() > spy.c.rolling(200).mean())
cash, sh, eq, want = 100000.0, 0.0, [], None
for i, d in enumerate(days):
    if want is not None and want > 0 and sh == 0: p = spy.o[d] * (1 + SL); sh = min(want, cash / p); cash -= sh * p
    if want == 0 and sh > 0: cash += sh * spy.o[d] * (1 - SL); sh = 0.0
    if i: cash = accrue(cash, days[i - 1], d)
    e = cash + sh * spy.c[d]; eq.append(e); want = (e / spy.c[d] if sh == 0 else None) if on[d] else (0 if sh > 0 else None)
compare("cross", eq)
# 2) monthly momentum rotation over 8 ETFs: top three equal weight, positive 126-day gain only, 3 bps commission
U = "SPY QQQ IWM EFA TLT IEF GLD SMH".split(); P = {s: load(s) for s in U}; O = pd.DataFrame({s: P[s].o for s in U}); C = pd.DataFrame({s: P[s].c for s in U}); mom = C / C.shift(126) - 1
cash, sh, eq, tgt, fee = 100000.0, dict.fromkeys(U, 0.0), [], None, 0.0003
for i, d in enumerate(days):
    if tgt is not None:
        for s in U:
            if tgt[s] < sh[s]: q = sh[s] - tgt[s]; cash += q * O[s][d] * (1 - SL) * (1 - fee); sh[s] = tgt[s]
        buy = {s: tgt[s] - sh[s] for s in U if tgt[s] > sh[s]}; need = sum(q * O[s][d] * (1 + SL) * (1 + fee) for s, q in buy.items()); k = min(1, cash / need) if need else 0
        for s, q in buy.items(): cash -= k * q * O[s][d] * (1 + SL) * (1 + fee); sh[s] += k * q
        tgt = None
    if i: cash = accrue(cash, days[i - 1], d)
    e = cash + sum(sh[s] * C[s][d] for s in U); eq.append(e)
    if i == 0 or (i + 1 < len(days) and days[i + 1].month != d.month): m = mom.loc[d]; top = m[m > 0].sort_values(ascending=False).index[:3]; tgt = {s: (e / 3 / C[s][d] if s in top else 0.0) for s in U}
compare("rot", eq)
# 3) moving averages + weekly macro trim
cap = {pd.Timestamp(a): (1 if t >= 8 else .8 if t >= 3 else .7 if t >= -2 else .3) for a, t in js["caps"]}; days = pd.to_datetime(js["cross_macro"]["days"])
cash, sh, eq, order, prevk, cur = 100000.0, 0.0, [], 0.0, None, max((x for x in cap if x < days[0]), default=None); cur = cap[cur] if cur is not None else None
for i, d in enumerate(days):
    if order < 0: q = min(sh, -order); cash += q * spy.o[d] * (1 - SL); sh -= q
    if order > 0: p = spy.o[d] * (1 + SL); q = min(order, cash / p); cash -= q * p; sh += q
    order = 0.0
    if i: cash = accrue(cash, days[i - 1], d)
    e = cash + sh * spy.c[d]; eq.append(e); new = d in cap; cur = cap.get(d, cur); week0 = i == 0 or d.isocalendar()[:2] != days[i - 1].isocalendar()[:2]
    k = cur if (on[d]) else 1.0
    if sh > 1e-9 and not on[d]: order = -sh
    elif sh < 1e-9 and on[d]: order = k * e / spy.c[d]
    elif sh > 1e-9 and week0:
        if abs(k / prevk - 1) > .01: order = sh * (k / prevk - 1)
        x = (sh + order) * spy.c[d] / e
        if x > k * 1.02: order -= (sh + order) * (1 - k / x)
    prevk = k
compare("cross_macro", eq)
# 4) SPY Ichimoku: buy above the cloud with conversion over base, sell below the cloud. The cloud uses values from 25 trading days earlier
mid = lambda n: (spy.h.rolling(n).max() + spy.l.rolling(n).min()) / 2
A, B = ((mid(9) + mid(26)) / 2).shift(25), mid(52).shift(25); up, lo = pd.concat([A, B], axis=1).max(axis=1), pd.concat([A, B], axis=1).min(axis=1)
buy, sell = (spy.c > up) & (mid(9) > mid(26)), spy.c < lo; days = pd.to_datetime(js["ichi"]["days"]); cash, sh, eq, want, n = 100000.0, 0.0, [], None, 0
for i, d in enumerate(days):
    if want is not None and want > 0 and sh == 0: p = spy.o[d] * (1 + SL); sh = min(want, cash / p); cash -= sh * p; n += 1
    if want == 0 and sh > 0: cash += sh * spy.o[d] * (1 - SL); sh = 0.0; n += 1
    if i: cash = accrue(cash, days[i - 1], d)
    e = cash + sh * spy.c[d]; eq.append(e); want = 0 if sh > 0 and sell[d] else e / spy.c[d] if sh == 0 and buy[d] else None
compare("ichi", eq); assert n == js["ichi"]["nfills"]; print(f"Ichimoku fills: {n}, count matches")
# 5) SPY low RSI with Ichimoku cross: buy on a cross above when RSI14 was 30 to 36 in the last 15 days; sell on a cross below with the close under EMA21
dl = spy.c.diff(); g0, l0 = dl.clip(lower=0).to_numpy(), (-dl).clip(lower=0).to_numpy(); G, L = np.full(len(dl), np.nan), np.full(len(dl), np.nan); G[14], L[14] = g0[1:15].mean(), l0[1:15].mean()
for j in range(15, len(dl)): G[j], L[j] = (G[j - 1] * 13 + g0[j]) / 14, (L[j - 1] * 13 + l0[j]) / 14
rsi = pd.Series(100 * G / (G + L), spy.index); near = rsi.between(30, 36).astype(float).rolling(15, min_periods=1).max() > 0; tk, kj = mid(9), mid(26)
ema = pd.Series(np.nan, spy.index); ema.iloc[20] = spy.c.iloc[:21].mean()
for j in range(21, len(ema)): ema.iloc[j] = ema.iloc[j - 1] + (spy.c.iloc[j] - ema.iloc[j - 1]) * 2 / 22
buy, sell = near & (tk > kj) & (tk.shift() <= kj.shift()), (tk < kj) & (tk.shift() >= kj.shift()) & (spy.c < ema); days = pd.to_datetime(js["rsitk"]["days"]); cash, sh, eq, want, n = 100000.0, 0.0, [], None, 0
for i, d in enumerate(days):
    if want is not None and want > 0 and sh == 0: p = spy.o[d] * (1 + SL); sh = min(want, cash / p); cash -= sh * p; n += 1
    if want == 0 and sh > 0: cash += sh * spy.o[d] * (1 - SL); sh = 0.0; n += 1
    if i: cash = accrue(cash, days[i - 1], d)
    e = cash + sh * spy.c[d]; eq.append(e); want = 0 if sh > 0 and sell[d] else e / spy.c[d] if sh == 0 and buy[d] else None
compare("rsitk", eq); assert n == js["rsitk"]["nfills"]; print(f"RSI + Ichimoku fills: {n}, count matches")
# 6) SPY macro switch: hold while the weekly score is >= 3; otherwise sell and trade (buy above the cloud with RSI2 < 5, sell at RSI4 > 60 or after 20 trading days)
def wilder(n):
    G, L = np.full(len(dl), np.nan), np.full(len(dl), np.nan); G[n], L[n] = g0[1:n + 1].mean(), l0[1:n + 1].mean()
    for j in range(n + 1, len(dl)): G[j], L[j] = (G[j - 1] * (n - 1) + g0[j]) / n, (L[j - 1] * (n - 1) + l0[j]) / n
    return pd.Series(np.where(L == 0, 100.0, 100 * G / (G + np.where(L == 0, 1, L))), spy.index)
r2, r4, tot = wilder(2), wilder(4), {pd.Timestamp(a): t for a, t in js["caps"]}; days = pd.to_datetime(js["macrosw"]["days"]); prev = [x for x in tot if x < days[0]]; score = tot[max(prev)] if prev else None
cash, sh, eq, want, n, mode, held = 100000.0, 0.0, [], None, 0, None, 0
for i, d in enumerate(days):
    if want is not None and want > 0 and sh == 0: p = spy.o[d] * (1 + SL); sh = min(want, cash / p); cash -= sh * p; n += 1; held = 0; mode = None
    elif want == 0 and sh > 0: cash += sh * spy.o[d] * (1 - SL); sh = 0.0; n += 1
    elif sh > 0: held += 1
    if i: cash = accrue(cash, days[i - 1], d)
    e = cash + sh * spy.c[d]; eq.append(e); score = tot.get(d, score); long = score is not None and score >= 3; sig = spy.c[d] > up[d] and r2[d] < 5 and not r4[d] > 60; want = None
    if sh > 0:
        if long: mode = "hold"
        elif mode == "hold" or r4[d] > 60 or held >= 20: want = 0
    elif long or sig: want = e / spy.c[d]
compare("macrosw", eq); assert n == js["macrosw"]["nfills"]; print(f"Macro switch fills: {n}, count matches\nAll six independent checks match")
