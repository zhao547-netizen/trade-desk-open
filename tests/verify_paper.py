"""Independent check of the paper account: matching rewritten from the written rules, without using paper.js.
Usage: python3 -I tests/verify_paper.py out.json public/data"""
import json, sys
R = json.load(open(sys.argv[1])); DIR = sys.argv[2]; C = R['cfg']; S = C['slipBps'] / 1e4

def load(s):
    j = json.load(open(f'{DIR}/{s}.json')); d = 0; out = {}; prev = None
    for i, k in enumerate(j['d']):
        d += k; ratio = j['r'][i] if j.get('r') else 1.0
        bar = dict(o=j['o'][i], h=j['h'][i], l=j['l'][i], c=j['c'][i], ratio=ratio, div=0.0)
        if prev and ratio / prev['ratio'] - 1 > 2.1e-5: bar['div'] = prev['c'] * (1 - prev['ratio'] / ratio)
        out[d] = prev = bar
    return out
D = {s: load(s) for s in {o['sym'] for o in R['orders']}}; days = [d for d in sorted(load('SPY')) if d >= R['start']]
cash, pos, live, fills, eq, got = R['capital'], {}, [], [], [], 0.0
placed = {}
for o in R['orders']: placed.setdefault(o['day'], []).append(o)
fee = lambda v: v * C['feeBps'] / 1e4 + C['feeFixed']

def touch(o, b):
    """Returns (price, filled at the open?)"""
    if o['type'] == 'mkt': return b['o'], True
    falling = (o['side'], o['type']) in (('B', 'lmt'), ('S', 'stp'))
    if falling:
        if b['o'] <= o['px']: return b['o'], True
        return (o['px'], False) if b['l'] <= o['px'] else None
    if b['o'] >= o['px']: return b['o'], True
    return (o['px'], False) if b['h'] >= o['px'] else None

def trade(o, day, raw, at_open, b):
    global cash
    px = raw if o['type'] == 'lmt' else raw * (1 + S if o['side'] == 'B' else 1 - S); s = o['sym']; live.remove(o)
    if o['side'] == 'S':
        n = min(o['sh'], pos.get(s, 0))
        if n <= 0: return None
        cash += n * px - fee(n * px); pos[s] -= n
        for x in [x for x in live if x['side'] == 'S' and x['sym'] == s and (pos[s] <= 1e-9 or (x.get('pair') and x['pair'] == o.get('pair')))]: live.remove(x)
        fills.append((day, s, 'S', n, px)); return None
    n = min(o['sh'], int((cash - C['feeFixed']) / (px * (1 + C['feeBps'] / 1e4)) + 1e-9))
    if n < 1: return None
    cash -= n * px + fee(n * px); pos[s] = pos.get(s, 0) + n; fills.append((day, s, 'B', n, px)); pair = len(fills)
    # prices the day is certain to pass after the fill
    if at_open: after = dict(o=px, h=max(b['h'], px), l=min(b['l'], px))
    elif o['type'] == 'lmt': after = dict(o=px, h=max(px, b['c']), l=min(px, b['l']))
    else: after = dict(o=px, h=max(px, b['h']), l=min(px, b['c']))
    kids = [dict(sym=s, side='S', type=t, px=o[k], sh=n, tif='gtc', pair=pair) for t, k in (('stp', 'stop'), ('lmt', 'take'))]
    live.extend(kids); return kids, after

def key(h):
    o, (_, at_open) = h; sell = o['side'] == 'S'
    return ((0 if sell else 1) if at_open else (3 if sell else 2), o['type'] == 'lmt')
for day in days:
    for s in pos:
        b = D[s].get(day)
        if b and b['div'] and pos[s] > 1e-9: x = pos[s] * round(b['div'], 4) * (1 - C['divTax']); cash += x; got += x
    hits = [(o, t) for o in live if day in D[o['sym']] for t in [touch(o, D[o['sym']][day])] if t]; born = []
    for o, (raw, at_open) in sorted(hits, key=key):
        if o in live:
            k = trade(o, day, raw, at_open, D[o['sym']][day])
            if k: born.append(k)
    second = [(o, t) for kids, after in born for o in kids if o in live for t in [touch(o, after)] if t]
    for o, (raw, at_open) in sorted(second, key=key):
        if o in live: trade(o, day, raw, at_open, None)
    for o in [o for o in live if o['tif'] == 'day' and o['since'] < day]: live.remove(o)
    eq.append(cash + sum(n * D[s][day]['c'] for s, n in pos.items() if n > 1e-9))
    for o in placed.get(day, []): live.append({**o, 'since': day})
mine = [tuple(f) for f in fills]; js = [tuple(f) for f in R['fills']]
bad = [(a, b) for a, b in zip(sorted(mine), sorted(js)) if a[:3] != b[:3] or abs(a[3] - b[3]) > 1e-9 or abs(a[4] - b[4]) > 1e-9]
err = max(abs(a / b - 1) for a, b in zip(eq, R['eq']))
print(f'fills {len(mine)} vs {len(js)}, {len(bad)} different; max relative equity gap {err:.2e}; cash {cash:.4f} vs {R["cash"]:.4f}; dividends {got:.4f} vs {R["divs"]:.4f}')
if bad or len(mine) != len(js) or len(eq) != len(R['eq']) or err > 1e-9: print(bad[:3]); sys.exit('mismatch')
print('match')
