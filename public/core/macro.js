// Weekly macro score. The six indicators, their bands and weights all live in this file; edit it to use your own.

import { idxLE, md, weekday } from './util.js';

export const MACRO_SERIES = {
  HY: { src: 'fred', id: 'BAMLH0A0HYM2', name: 'HY OAS (high-yield credit spread)' }, T10Y2Y: { src: 'fred', id: 'T10Y2Y', name: '10Y-2Y spread' },
  T10Y3M: { src: 'fred', id: 'T10Y3M', name: '10Y-3M spread' }, GSPC: { src: 'bars', id: '^GSPC', name: 'S&P 500' },
  SOX: { src: 'bars', id: '^SOX', name: 'PHLX Semiconductor' }, DXY: { src: 'bars', id: 'DX-Y.NYB', name: 'US dollar index' },
  VIX: { src: 'bars', id: '^VIX', name: 'VIX' }, VIX9D: { src: 'bars', id: '^VIX9D', name: 'VIX9D' }, VIX3M: { src: 'bars', id: '^VIX3M', name: 'VIX3M' },
};
export const ITEMS = [['HY', 'HY OAS', 2], ['VIX', 'VIX term structure', 1], ['DXY', 'US dollar (DXY)', 1], ['10Y2Y', '10Y-2Y spread', 1], ['10Y3M', '10Y-3M spread', 1], ['SOX', 'SOX/SPX ratio', 1]];

export const REGIMES = [
  { key: 'on', min: 8, name: 'Risk-ON', capLo: 1, cap: 1, mod: 0, strongOnly: false, pause: false, text: 'Fully invested, act on buy signals' },
  { key: 'bull', min: 3, name: 'Bullish', capLo: 0.8, cap: 0.8, mod: -2, strongOnly: false, pause: false, text: '80% invested' },
  { key: 'neutral', min: -2, name: 'Neutral', capLo: 0.5, cap: 0.7, mod: -5, strongOnly: true, pause: false, text: '50–70% invested, top-rated names only' },
  { key: 'bear', min: -7, name: 'Bearish', capLo: 0.3, cap: 0.3, mod: -8, strongOnly: true, pause: false, text: '30% invested, rest in cash, top-rated names only' },
  { key: 'off', min: -99, name: 'Risk-OFF', capLo: 0, cap: 0, mod: null, strongOnly: true, pause: true, text: 'No new positions, review holdings' },
];
export const regimeFor = (total) => REGIMES.find((r) => total >= r.min);

const NEAR = 0.02, DROP = 0.03, LOOK = 5, HY_FAST = 75, DXY_FLAT = 1;
export function scoreHY(bp, widen) {
  if ((widen != null && widen > HY_FAST) || bp > 600) return -2;
  if (bp > 450) return -1;
  if (bp >= 350) return 0;
  return bp < 300 && widen != null && widen < 0 ? 2 : 1;
}
export const scoreVIX = (r) => (r < 0.8 ? 2 : r < 0.9 ? 1 : r < 1 ? 0 : r <= 1.1 ? -1 : -2);
export function scoreDXY(pct, px, ma) {
  if (pct > 5) return -2;
  if (pct >= DXY_FLAT) return -1;
  if (pct <= -DXY_FLAT) return ma != null && px < ma ? 2 : 1;
  return 0;
}
export const scoreCurve = (bp) => (bp > 150 ? 2 : bp >= 50 ? 1 : bp >= 0 ? 0 : bp >= -50 ? -1 : -2);

const at = (s, d) => { const i = idxLE(s.d, d); return i < 0 ? null : { i, d: s.d[i], v: s.v[i] }; };
function three(s, d) { const cur = at(s, d); return cur ? { cur, wk: at(s, cur.d - 7), m4: at(s, cur.d - 28) } : null; }
function ratio(a, b) { const m = new Map(b.d.map((d, i) => [d, b.v[i]])), d = [], v = []; a.d.forEach((x, i) => { const y = m.get(x); if (y) { d.push(x); v.push(a.v[i] / y); } }); return { d, v }; }
function ma50(s) { const out = new Array(s.v.length).fill(null); let sum = 0; for (let i = 0; i < s.v.length; i++) { sum += s.v[i]; if (i >= 50) sum -= s.v[i - 50]; if (i >= 49) out[i] = sum / 50; } return out; }

/** Precompute ratios and averages, reused when scoring history day by day */
export function prepare(data) {
  const p = { ...data };
  if (data.VIX9D && data.VIX) p.r93 = ratio(data.VIX9D, data.VIX);
  if (data.VIX && data.VIX3M) p.r3 = ratio(data.VIX, data.VIX3M);
  if (data.SOX && data.GSPC) { p.rs = ratio(data.SOX, data.GSPC); p.rsMA = ma50(p.rs); }
  if (data.DXY) p.dxyMA = ma50(data.DXY);
  return p;
}

function trend(p, day) {
  const i = idxLE(p.rs.d, day);
  if (i < 50 + LOOK) return null;
  const v = p.rs.v, m = p.rsMA, dist = (k) => (m[k] == null ? null : v[k] / m[k] - 1);
  const x = dist(i), x5 = dist(i - LOOK), why = [];
  let s, t;
  if (x > NEAR) [s, t] = x5 != null && x > x5 ? [2, 'above its 50-day average and pulling away'] : [1, 'above its 50-day average'];
  else if (x >= -NEAR) [s, t] = [0, 'near its 50-day average'];
  else {
    let lo = null;
    for (let k = i; k > i - 180 && k >= 0 && m[k] != null && v[k] < m[k]; k--) if (lo == null || v[k] <= v[lo]) lo = k; // on ties take the earlier bar
    if (lo != null && lo > i - LOOK) why.push(`${md(p.rs.d[lo])} closed at a new low for this leg`);
    for (let k = i - LOOK + 1; k <= i; k++) { const g = v[k] / v[k - 1] - 1; if (g <= -DROP) why.push(`${md(p.rs.d[k])} one-day ${(g * 100).toFixed(1)}%`); }
    for (let k = i - LOOK + 1; k < i; k++) if ((dist(k) ?? -1) >= -NEAR) { why.push('failed retest of the 50-day average'); break; }
    [s, t] = why.length ? [-2, 'below its 50-day average and accelerating'] : [-1, 'below its 50-day average, decline slowing'];
  }
  return { score: s, text: t, why, dist: x, dist5: x5, ma: m[i], val: v[i], d: p.rs.d[i] };
}

/**
 * Score the close of day. opt.hyLag: HY OAS is published the next morning, so a decision can only see the previous business day (the default, to avoid look-ahead).
 * Returns { day, items, raw, total, complete, missing[], regime }
 */
export function evaluate(p, day, opt = {}) {
  const lag = opt.hyLag ?? 1, items = {};
  if (p.HY) {
    let hd = day; for (let k = 0; k < lag; k++) { hd -= 1; while (weekday(hd) === 0 || weekday(hd) === 6) hd -= 1; }
    const t = three(p.HY, hd);
    if (t && hd - t.cur.d <= 7) {
      const bp = t.cur.v * 100, widen = t.m4 ? bp - t.m4.v * 100 : null, s = scoreHY(+bp.toFixed(6), widen == null ? null : +widen.toFixed(6));
      items.HY = { score: s, value: bp, unit: 'bp', d: t.cur.d, wk: t.wk && t.wk.v * 100, m4: t.m4 && t.m4.v * 100, note: widen == null ? '' : `4 weeks ${widen >= 0 ? '+' : ''}${widen.toFixed(0)} bp` };
    }
  }
  const fresh = (s) => { const c = s && at(s, day); return c && day - c.d <= 7; };
  const [vr, basis] = fresh(p.r93) ? [p.r93, 'VIX9D/VIX'] : [p.r3, 'VIX/VIX3M'];
  if (fresh(vr)) { const t = three(vr, day); items.VIX = { score: scoreVIX(t.cur.v), value: t.cur.v, unit: '', d: t.cur.d, wk: t.wk?.v, m4: t.m4?.v, note: basis, basis }; }
  if (fresh(p.DXY)) {
    const t = three(p.DXY, day);
    if (t.m4 && t.cur.d - t.m4.d >= 21) { const pct = (t.cur.v / t.m4.v - 1) * 100, ma = p.dxyMA[t.cur.i]; items.DXY = { score: scoreDXY(pct, t.cur.v, ma), value: t.cur.v, unit: '', d: t.cur.d, wk: t.wk?.v, m4: t.m4.v, pct, ma, note: `4 weeks ${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%${ma ? `, ${t.cur.v > ma ? 'above' : 'below'} its 50-day average` : ''}` }; }
  }
  for (const [k, id] of [['10Y2Y', 'T10Y2Y'], ['10Y3M', 'T10Y3M']]) if (fresh(p[id])) {
    const t = three(p[id], day), bp = t.cur.v * 100;
    items[k] = { score: scoreCurve(+bp.toFixed(6)), value: bp, unit: 'bp', d: t.cur.d, wk: t.wk && t.wk.v * 100, m4: t.m4 && t.m4.v * 100, note: t.m4 ? `4 weeks ${bp - t.m4.v * 100 >= 0 ? '+' : ''}${(bp - t.m4.v * 100).toFixed(0)} bp` : '' };
  }
  if (fresh(p.rs)) { const t = trend(p, day); if (t) { const q = three(p.rs, day); items.SOX = { score: t.score, value: t.val, unit: '', d: t.d, wk: q.wk?.v, m4: q.m4?.v, dist: t.dist, note: `${(t.dist * 100).toFixed(1)}% from its 50-day average, ${t.text}${t.why.length ? ` (${t.why.join(', ')})` : ''}` }; } }
  let raw = 0, total = 0; const missing = [];
  for (const [k, , w] of ITEMS) { if (items[k]) { raw += items[k].score; total += w * items[k].score; } else missing.push(k); }
  return { day, items, raw, total, complete: !missing.length, missing, regime: regimeFor(total).key };
}

/** Weekly reading: score the close of the first trading day of each week, effective from the next trading day. mode: full = only when all six are present; ext = HY counts as 0 when it alone is missing */
export function weeklyHistory(data, days, mode = 'full') {
  const p = prepare(data), out = []; let wk = null;
  for (const d of days) {
    const g = Math.floor((d + 3) / 7); // weeks start on Monday
    if (g === wk) continue; wk = g;
    const e = evaluate(p, d);
    if (e.complete || (mode === 'ext' && e.missing.length === 1 && e.missing[0] === 'HY')) out.push(e);
  }
  return out;
}

/** The next lines in the unfavourable direction */
export function tripwires(e) {
  const out = [], add = (k, cond, ns, buf) => { const w = ITEMS.find((x) => x[0] === k)[2], nt = e.total + w * (ns - e.items[k].score); out.push({ k, cond, total: nt, regime: regimeFor(nt), change: regimeFor(nt).key !== e.regime, buf }); };
  const I = e.items;
  const up = (k, x, list, fmt, unit) => { const n = list.find(([t, s]) => x < t && s < I[k].score); if (n) add(k, `${fmt(n[0])}`, n[1], `${unit(n[0] - x)} away`); };
  if (I.HY) up('HY', I.HY.value, [[350, 0], [450, -1], [600, -2]], (t) => `HY OAS rises above ${t} bp`, (x) => `${x.toFixed(0)} bp`);
  if (I.VIX) up('VIX', I.VIX.value, [[0.8, 1], [0.9, 0], [1, -1], [1.1, -2]], (t) => `${I.VIX.basis} rises above ${t.toFixed(2)}`, (x) => x.toFixed(3));
  if (I.DXY) up('DXY', I.DXY.pct, [[-1, 0], [1, -1], [5, -2]], (t) => `DXY gains more than ${t}% in 4 weeks`, (x) => `${x.toFixed(2)} pts`);
  for (const [k, n] of [['10Y2Y', '10Y-2Y'], ['10Y3M', '10Y-3M']]) if (I[k]) { const x = I[k].value, f = [[150, 1], [50, 0], [0, -1], [-50, -2]].find(([t, s]) => x >= t && s < I[k].score); if (f) add(k, `${n} falls below ${f[0]} bp`, f[1], `${(x - f[0]).toFixed(0)} bp away`); }
  if (I.SOX && I.SOX.score >= 0) add('SOX', 'SOX/SPX falls more than 2% below its 50-day average', -1, `${((I.SOX.dist + NEAR) * 100).toFixed(1)}% away`);
  else if (I.SOX && I.SOX.score === -1) add('SOX', 'SOX/SPX makes a new low or drops 3% or more in a day', -2, 'any day');
  return out;
}

/** Semiconductor freeze: a close below line freezes, need closes in a row at or above it lift the freeze */
export function semiFreeze(sox, line, need = 3, from = 0) {
  let frozen = false, since = null, run = 0;
  for (let i = Math.max(0, idxLE(sox.d, from)); i < sox.d.length; i++) {
    if (sox.v[i] < line) { if (!frozen) since = sox.d[i]; frozen = true; run = 0; }
    else if (frozen && ++run >= need) { frozen = false; since = sox.d[i]; run = 0; }
  }
  const n = sox.d.length - 1;
  return { frozen, since, run, last: sox.v[n], d: sox.d[n], line, gap: sox.v[n] / line - 1 };
}
