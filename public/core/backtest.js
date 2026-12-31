// Daily portfolio backtest engine. Conventions:
//  - Decide after the close of day i with data up to that day, fill at the open of day i+1. Stops and targets are also judged on the close and executed at the next open.
//  - Prices are split and dividend adjusted, so returns include reinvested dividends. Fractional shares are allowed.
//  - The macro score is set weekly (close of the first trading day) and applies from the next trading day. HY OAS uses only the previous business day.
import * as I from './indicators.js';
import { idxLE, toISO } from './util.js';
import { regimeFor, REGIMES } from './macro.js';

// ---------------------------------------------------------------- quantities usable in conditions
const ICHI = [['a', 9, 'Conversion'], ['b', 26, 'Base'], ['s', 52, 'Span B'], ['m', 26, 'Shift']];
export const OPERANDS = {
  num: ['Number', [['v', 0]]], close: ['Close', []], open: ['Open', []], sma: ['SMA', [['n', 50]]], ema: ['EMA', [['n', 20]]],
  rsi: ['RSI', [['n', 14]]], roc: ['Change % (momentum)', [['n', 126]]], dif: ['MACD DIF', [['f', 12], ['s', 26]]], dea: ['MACD DEA', [['f', 12], ['s', 26], ['g', 9]]],
  bup: ['Bollinger upper', [['n', 20], ['k', 2]]], bmid: ['Bollinger middle', [['n', 20]]], blow: ['Bollinger lower', [['n', 20], ['k', 2]]],
  hh: ['Prior N-day high', [['n', 55]]], ll: ['Prior N-day low', [['n', 20]]], k: ['KDJ K', [['n', 9]]], dd: ['KDJ D', [['n', 9]]], atrp: ['ATR % of price', [['n', 14]]],
  // Ichimoku. The cloud uses data from before the shift, so it is known on the day. The lagging span uses later closes and must not be added here
  iconv: ['Ichimoku conversion', [['n', 9]]], ibase: ['Ichimoku base', [['n', 26]]], cup: ['Ichimoku cloud top', ICHI], clow: ['Ichimoku cloud bottom', ICHI],
};
export const OPS = { gt: 'above', lt: 'below', up: 'crosses above', dn: 'crosses below', near: 'near' };
// Conditions take two extras: tol is the allowed distance for "near"; w counts a match within the last w trading days including today (today only when omitted)
export const NEAR = 3;

function operand(x, b, memo) {
  const key = JSON.stringify(x); if (memo.has(key)) return memo.get(key);
  let r; const c = b.c;
  switch (x.t) {
    case 'num': r = c.map(() => +x.v); break;
    case 'close': r = c; break; case 'open': r = b.o; break;
    case 'sma': r = I.sma(c, +x.n); break; case 'ema': r = I.ema(c, +x.n); break; case 'rsi': r = I.rsi(c, +x.n); break; case 'roc': r = I.roc(c, +x.n); break;
    case 'dif': r = I.macd(c, +x.f, +x.s).dif; break; case 'dea': r = I.macd(c, +x.f, +x.s, +x.g).dea; break;
    case 'bup': r = I.boll(c, +x.n, +x.k).up; break; case 'bmid': r = I.sma(c, +x.n); break; case 'blow': r = I.boll(c, +x.n, +x.k).low; break;
    case 'hh': r = I.shift(I.highest(b.h, +x.n)); break; case 'll': r = I.shift(I.lowest(b.l, +x.n)); break;
    case 'k': r = I.kdj(b, +x.n).k; break; case 'dd': r = I.kdj(b, +x.n).d; break;
    case 'atrp': r = I.atr(b, +x.n).map((a, i) => a == null ? null : a / c[i] * 100); break;
    case 'iconv': case 'ibase': r = I.ichimoku(b, +x.n).conv; break;
    case 'cup': case 'clow': { const q = I.ichimoku(b, +x.a, +x.b, +x.s, +x.m), f = x.t === 'cup' ? Math.max : Math.min; r = c.map((_, i) => q.spanA[i] == null || q.spanB[i] == null ? null : f(q.spanA[i], q.spanB[i])); break; }
    default: throw new Error('Unknown indicator ' + x.t);
  }
  memo.set(key, r); return r;
}
function condArray(cd, b, memo) {
  const l = operand(cd.l, b, memo), r = operand(cd.r, b, memo), out = new Uint8Array(l.length);
  for (let i = 0; i < l.length; i++) {
    if (l[i] == null || r[i] == null) continue;
    if (cd.op === 'near') out[i] = Math.abs(l[i] - r[i]) <= Math.abs(+(cd.tol ?? NEAR)); else if (cd.op === 'gt') out[i] = l[i] > r[i]; else if (cd.op === 'lt') out[i] = l[i] < r[i];
    else if (i && l[i - 1] != null && r[i - 1] != null) out[i] = cd.op === 'up' ? l[i] > r[i] && l[i - 1] <= r[i - 1] : l[i] < r[i] && l[i - 1] >= r[i - 1];
  }
  const w = Math.round(+cd.w || 1); if (w > 1) { let hit = -Infinity; for (let i = 0; i < out.length; i++) { if (out[i]) hit = i; out[i] = i - hit < w ? 1 : 0; } }
  return out;
}
function combine(g, b, memo) {
  if (!g?.conds?.length) return new Uint8Array(b.c.length);
  const a = g.conds.map((c) => condArray(c, b, memo));
  return a[0].map((_, i) => (g.mode === 'any' ? a.some((x) => x[i]) : a.every((x) => x[i])) ? 1 : 0);
}

/** Split and dividend adjusted OHLC */
export function adjusted(b) { const f = b.adj.map((a, i) => a / b.c[i]); return { symbol: b.symbol, d: b.d, c: b.adj, o: b.o.map((x, i) => x * f[i]), h: b.h.map((x, i) => x * f[i]), l: b.l.map((x, i) => x * f[i]), v: b.v }; }

const periodKey = (d, p) => p === 'W' ? Math.floor((d + 3) / 7) : p === 'M' ? toISO(d).slice(0, 7) : p === 'Q' ? toISO(d).slice(0, 4) + 'Q' + Math.floor((+toISO(d).slice(5, 7) - 1) / 3) : p === 'Y' ? toISO(d).slice(0, 4) : null;

export const DEFAULTS = {
  capital: 100000, feeBps: 0, feeFixed: 0, slipBps: 5, cashReserve: 0, nameCap: 1, cashRate: true,
  macro: { mode: 'off', neutral: 0.7, off: 0.3 },
};

/**
 * cfg: { type:'rules'|'rotation'|'hold', symbols[], start, end (days), weight, maxPos, entry, exit, stop, trail, take, maxDays,
 *        regime:{min} macro score at or above min: hold every symbol (conditions and stops ignored); below min: trade by the conditions. Rules type only
 *        top, lookback, every:'W'|'M'|'Q'|'Y'|'N', absMom, weights{}, capital, feeBps, feeFixed, slipBps, cashReserve, nameCap, cashRate, macro{mode:'off'|'block'|'scale',...} }
 * market: { bars:{sym:raw bars}, benchmark: sym, tbill:{d,v}, macro:[weekly evaluate()] }
 */
export function runBacktest(cfg0, market) {
  const cfg = { ...DEFAULTS, ...cfg0, macro: { ...DEFAULTS.macro, ...cfg0.macro } }, warn = [];
  const bench = market.adj?.[market.benchmark] || adjusted(market.bars[market.benchmark]);
  const cal = bench.d, i0 = Math.max(0, idxLE(cal, cfg.start - 1) + 1), i1 = idxLE(cal, cfg.end);
  if (i1 - i0 < 20) throw new Error('The backtest range is too short; it needs at least 20 trading days');
  // align each symbol with the calendar
  const S = cfg.symbols.map((sym) => {
    const b = market.adj?.[sym] || adjusted(market.bars[sym]), pos = new Int32Array(cal.length).fill(-1), last = new Int32Array(cal.length).fill(-1);
    let k = 0, p = -1; for (let i = 0; i < cal.length; i++) { while (k < b.d.length && b.d[k] < cal[i]) p = k++; if (k < b.d.length && b.d[k] === cal[i]) { pos[i] = k; p = k++; } last[i] = p; }
    const memo = (market.memo ||= new Map()); if (!memo.has(sym)) memo.set(sym, new Map());
    const s = { sym, b, pos, last };
    if (cfg.type === 'rules') { s.in = combine(cfg.entry, b, memo.get(sym)); s.out = combine(cfg.exit, b, memo.get(sym)); if (cfg.rankN) s.rank = operand({ t: 'roc', n: cfg.rankN }, b, memo.get(sym)); }
    if (cfg.type === 'rotation') { s.mom = operand({ t: 'roc', n: cfg.lookback }, b, memo.get(sym)); if (cfg.trendN) s.ma = operand({ t: 'sma', n: cfg.trendN }, b, memo.get(sym)); }
    if (b.d[0] > cal[i0]) warn.push(`${sym} has data only from ${toISO(b.d[0])} and is left out before that`);
    return s;
  });
  const M = cfg.macro.mode, W = market.macro || [], wd = W.map((x) => x.day); let macroMiss = 0;
  const capAt = (i) => { // macro cap known after the close of day i
    if (M === 'off') return { cap: 1, pause: false };
    const k = idxLE(wd, cal[i]); if (k < 0 || cal[i] - wd[k] > 21) { macroMiss++; return { cap: 1, pause: false, none: true }; }
    const r = regimeFor(W[k].total); return { cap: r.key === 'neutral' ? cfg.macro.neutral : r.key === 'off' ? cfg.macro.off : r.cap, pause: r.pause, key: r.key, total: W[k].total };
  };
  const G = cfg.type === 'rules' && cfg.regime ? cfg.regime : null; let gMiss = 0, gHold = 0, gAll = 0;
  const holding = (i) => { gAll++; const k = idxLE(wd, cal[i]); if (k < 0 || cal[i] - wd[k] > 21) { gMiss++; return false; } const h = W[k].total >= G.min; if (h) gHold++; return h; }; // after the close of day i, should we hold given the known macro score
  const maxInv = 1 - cfg.cashReserve, slip = cfg.slipBps / 1e4, fee = (v) => v > 0 ? v * cfg.feeBps / 1e4 + cfg.feeFixed : 0;
  let cash = cfg.capital, costs = 0, traded = 0, blocked = 0;
  const pos = new Map(), trades = [], fills = [], n = i1 - i0 + 1, eq = new Float64Array(n), expo = new Float64Array(n), days = cal.slice(i0, i1 + 1), capLog = [];
  const desired = new Map(); // base weights the strategy wants
  let k0 = null, orders = null, lastKey = null, lastWk = null;
  const px = (s, i) => (s.last[i] < 0 ? null : s.b.c[s.last[i]]), by = Object.fromEntries(S.map((s) => [s.sym, s]));

  const fill = (sym, dSh, i, why) => {
    const s = by[sym], o = s.b.o[s.pos[i]], p = o * (dSh > 0 ? 1 + slip : 1 - slip), val = Math.abs(dSh) * p, f = fee(val); let q = pos.get(sym);
    cash -= dSh * p + f; costs += f + Math.abs(dSh) * o * slip; traded += val;
    if (!q) { q = { sym, sh: 0, cost: 0, real: 0, in: i, inDay: cal[i], inPx: p, hi: 0, maxCost: 0, why }; pos.set(sym, q); }
    if (dSh > 0) { q.cost += dSh * p + f; q.sh += dSh; q.maxCost = Math.max(q.maxCost, q.cost); }
    else { const part = Math.min(1, -dSh / q.sh); q.real += -dSh * p - f - q.cost * part; q.cost *= 1 - part; q.sh += dSh; }
    fills.push({ d: cal[i], sym, side: dSh > 0 ? 'B' : 'S', sh: Math.abs(dSh), px: p, val, fee: f, why });
    if (q.sh < 1e-9) { trades.push({ sym, in: q.inDay, out: cal[i], inPx: q.inPx, outPx: p, days: cal[i] - q.inDay, bars: i - q.in, pnl: q.real, ret: q.real / q.maxCost, why, ...(G && { hold: !!q.hold }) }); pos.delete(sym); }
  };

  for (let i = i0; i <= i1; i++) {
    // ---- 1. Open: execute the orders set after the previous close
    if (orders) {
      const later = [];
      const sells = orders.filter((o) => o.sh < 0), buys = orders.filter((o) => o.sh > 0);
      for (const o of sells) if (by[o.sym].pos[i] < 0) later.push(o); else { const q = pos.get(o.sym); if (q) fill(o.sym, o.all ? -q.sh : Math.max(-q.sh, o.sh), i, o.why); }
      const can = buys.filter((o) => by[o.sym].pos[i] >= 0), need = can.reduce((a, o) => { const v = o.sh * by[o.sym].b.o[by[o.sym].pos[i]] * (1 + slip); return a + v + fee(v); }, 0);
      const r = need > cash ? Math.max(0, (cash - cfg.feeFixed * can.length) / (need - cfg.feeFixed * can.length)) : 1;
      if (r > 0) for (const o of can) fill(o.sym, o.sh * r, i, o.why);
      orders = later.length ? later : null;
    }
    // ---- 2. Close: mark to market
    let hold = 0; for (const [sym, q] of pos) { const p = px(by[sym], i); hold += q.sh * p; q.hi = Math.max(q.hi, p); }
    if (cfg.cashRate && market.tbill && i > i0 && cash > 0) { const t = idxLE(market.tbill.d, cal[i - 1] - 1); if (t >= 0) cash *= 1 + Math.max(0, market.tbill.v[t]) / 100 / 365 * (cal[i] - cal[i - 1]); }
    const E = cash + hold, t = i - i0; eq[t] = E; expo[t] = hold / E;
    if (i === i1) break;
    // ---- 3. After the close: decide the orders for tomorrow
    const cp = capAt(i), cap = Math.min(maxInv, cp.cap), wk = periodKey(cal[i], 'W'), macroDay = M !== 'off' && wk !== lastWk; lastWk = wk;
    if (macroDay || i === i0) capLog.push({ d: cal[i], cap: cp.cap, key: cp.key, total: cp.total });
    const plan = new Map(), add = (sym, sh, why, all) => plan.set(sym, { sym, sh: (plan.get(sym)?.sh || 0) + sh, why, all }); let event = false, rebalance = false, entries = [];
    const nameW = (w) => Math.min(w, cfg.nameCap);
    if (cfg.type === 'rules') {
      const long = G ? holding(i) : false;
      for (const [sym, q] of pos) {
        const s = by[sym], j = s.pos[i]; if (long) { q.hold = true; continue; } if (q.hold) { add(sym, -q.sh, 'switch to trading', true); desired.delete(sym); event = true; continue; } if (j < 0) continue;
        const p = s.b.c[j], g = p / (q.cost / q.sh) - 1; let why = null;
        if (s.out[j]) why = 'exit rule'; else if (cfg.stop && g <= -cfg.stop) why = 'stop'; else if (cfg.trail && p <= q.hi * (1 - cfg.trail)) why = 'trailing stop'; else if (cfg.take && g >= cfg.take) why = 'target'; else if (cfg.maxDays && i - q.in >= cfg.maxDays) why = 'time limit';
        if (why) { add(sym, -q.sh, why, true); desired.delete(sym); event = true; }
      }
      let cand = S.filter((s) => s.pos[i] >= 0 && (long || (s.in[s.pos[i]] && !s.out[s.pos[i]])) && !pos.has(s.sym) && !plan.has(s.sym));
      if (s_rank(cand)) cand.sort((a, b) => (b.rank[b.pos[i]] ?? -1e9) - (a.rank[a.pos[i]] ?? -1e9));
      const room = cfg.maxPos - (pos.size - [...plan.values()].filter((o) => o.all).length);
      for (const s of cand.slice(0, Math.max(0, room))) { desired.set(s.sym, nameW(cfg.weight)); entries.push(s.sym); event = true; }
    } else {
      const key = cfg.every === 'N' ? 'x' : periodKey(cal[i], cfg.every), next = cfg.every === 'N' ? 'x' : periodKey(cal[i + 1], cfg.every);
      rebalance = i === i0 || (cfg.every !== 'N' && key !== next); // decided after the last close of each period
      if (cfg.type === 'hold' && !rebalance && S.some((s) => s.pos[i] >= 0 && s.b.d[0] === cal[i])) rebalance = true; // a newly listed symbol joins
      if (rebalance) {
        event = true; desired.clear(); const live = S.filter((s) => s.pos[i] >= 0);
        if (cfg.type === 'hold') { const tot = live.reduce((a, s) => a + (cfg.weights?.[s.sym] ?? 1), 0); for (const s of live) desired.set(s.sym, nameW((cfg.weights?.[s.sym] ?? 1) / tot)); }
        else { const r = live.filter((s) => s.mom[s.pos[i]] != null && (!cfg.absMom || s.mom[s.pos[i]] > 0) && (!cfg.trendN || (s.ma[s.pos[i]] != null && s.b.c[s.pos[i]] > s.ma[s.pos[i]]))).sort((a, b) => b.mom[b.pos[i]] - a.mom[a.pos[i]]).slice(0, cfg.top); for (const s of r) desired.set(s.sym, nameW(1 / cfg.top)); }
        for (const [sym, q] of pos) if (!desired.has(sym)) add(sym, -q.sh, 'rotated out', true);
      }
    }
    // total exposure cap
    const sumD = [...desired.values()].reduce((a, b) => a + b, 0), limit = M === 'block' ? maxInv : cap, k = sumD > limit ? limit / sumD : 1;
    const wOf = (sym) => { const q = pos.get(sym); return q ? q.sh * px(by[sym], i) / E : 0; };
    if (rebalance) for (const [sym, w] of desired) { const d = w * k - wOf(sym); if (Math.abs(d) > 1e-6) add(sym, d * E / px(by[sym], i), pos.has(sym) ? 'rebalance' : 'buy'); }
    else {
      if (k0 != null && M === 'scale' && (event || macroDay)) for (const [sym, q] of pos) if (desired.has(sym) && !plan.get(sym)?.all) { const cur = wOf(sym), tgt = desired.get(sym) * k; if (Math.abs(k / k0 - 1) > 0.01) add(sym, q.sh * (cfg.type === 'rules' ? k / k0 - 1 : tgt / cur - 1), k < k0 ? 'macro reduce' : 'macro add back'); }
      for (const sym of entries) add(sym, desired.get(sym) * k * E / px(by[sym], i), 'buy');
    }
    if (M === 'scale' && macroDay && !rebalance) { // gains pushed exposure over the cap: trim once a week
      let ex = 0; for (const [sym] of pos) { const o = plan.get(sym); ex += o?.all ? 0 : wOf(sym) + (o ? o.sh * px(by[sym], i) / E : 0); }
      if (ex > cap * 1.02) for (const [sym, q] of pos) { const o = plan.get(sym); if (!o?.all) add(sym, -(q.sh + (o?.sh || 0)) * (1 - cap / ex), 'trim to cap'); }
    }
    if (M === 'block') { // block new buys only: exposure after sells first, buys must fit the room left; no buys in the pause regime
      let after = 0; for (const [sym] of pos) { const o = plan.get(sym); after += o?.all ? 0 : wOf(sym) + Math.min(0, (o?.sh || 0) * px(by[sym], i) / E); }
      if (macroDay && cfg.type !== 'rules' && !rebalance && !cp.pause) for (const [sym, w] of desired) { const d = w - wOf(sym); if (d > 0.005 && !plan.has(sym) && by[sym].pos[i] >= 0) add(sym, d * E / px(by[sym], i), 'top up'); }
      const bs = [...plan.values()].filter((o) => o.sh > 0), want = bs.reduce((a, o) => a + o.sh * px(by[o.sym], i) / E, 0), room = cp.pause ? 0 : Math.max(0, cap - after);
      if (want > room + 1e-9) { blocked++; const f = room / want; for (const o of bs) { o.sh *= f; if (f < 0.01) { plan.delete(o.sym); if (cfg.type === 'rules' && !pos.has(o.sym)) desired.delete(o.sym); } } }
    }
    if (M !== 'block' && cp.pause) for (const o of [...plan.values()]) if (o.sh > 0) { plan.delete(o.sym); blocked++; if (cfg.type === 'rules' && !pos.has(o.sym)) desired.delete(o.sym); }
    k0 = k;
    if (plan.size) orders = [...(orders || []).filter((o) => !plan.has(o.sym)), ...[...plan.values()].filter((o) => Math.abs(o.sh) > 1e-9)];
  }
  function s_rank(c) { return cfg.rankN && c.length > 1; }
  if (M !== 'off' && macroMiss) warn.push(`${macroMiss} trading days have no macro score; no cap is applied there`);
  if (gMiss) warn.push(`${gMiss} trading days have no macro score; the entry and exit rules are used there`);
  // benchmark: bought at the open of the same day and held, no costs
  const bo = bench.o[i0 + 1], beq = new Float64Array(n); beq[0] = cfg.capital; for (let t = 1; t < n; t++) beq[t] = cfg.capital * bench.c[i0 + t] / bo;
  const openPos = [...pos.values()].map((q) => { const p = px(by[q.sym], i1); return { sym: q.sym, in: q.inDay, inPx: q.inPx, px: p, w: q.sh * p / eq[n - 1], ret: (q.sh * p - q.cost + q.real) / q.maxCost }; });
  const rf = rfDaily(days, market.tbill);
  return { days, eq: [...eq], expo: [...expo], bench: [...beq], trades, fills, openPos, capLog, warn, costs, traded, blocked, ...(G && { holdShare: gAll ? gHold / gAll : 0 }),
    stats: stats(days, eq, rf, trades, { expo, traded, costs }), benchStats: stats(days, beq, rf) };
}

function rfDaily(days, tb) { return days.map((d, i) => { if (!i || !tb) return 0; const k = idxLE(tb.d, days[i - 1] - 1); return k < 0 ? 0 : Math.max(0, tb.v[k]) / 100 / 365 * (d - days[i - 1]); }); }

export function stats(days, eq, rf, trades, x = {}) {
  const n = eq.length, r = []; for (let i = 1; i < n; i++) r.push(eq[i] / eq[i - 1] - 1);
  const yrs = (days[n - 1] - days[0]) / 365.25, ex = r.map((v, i) => v - (rf?.[i + 1] || 0)), mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  const mr = mean(r), sd = Math.sqrt(r.reduce((s, v) => s + (v - mr) ** 2, 0) / (r.length - 1)), me = mean(ex), sde = Math.sqrt(ex.reduce((s, v) => s + (v - me) ** 2, 0) / (ex.length - 1)), dn = Math.sqrt(ex.reduce((s, v) => s + Math.min(0, v) ** 2, 0) / ex.length);
  let pk = eq[0], pi = 0, mdd = 0, a = 0, b = 0, uw = 0; for (let i = 0; i < n; i++) { if (eq[i] >= pk) { pk = eq[i]; pi = i; } const d = eq[i] / pk - 1; if (d < mdd) { mdd = d; a = pi; b = i; } uw = Math.max(uw, days[i] - days[pi]); }
  const o = { start: eq[0], end: eq[n - 1], ret: eq[n - 1] / eq[0] - 1, cagr: yrs > 0 ? (eq[n - 1] / eq[0]) ** (1 / yrs) - 1 : 0, vol: sd * Math.sqrt(252), sharpe: sde ? me / sde * Math.sqrt(252) : null, sortino: dn ? me / dn * Math.sqrt(252) : null, mdd, mddFrom: days[a], mddTo: days[b], underwater: uw, years: yrs };
  o.calmar = mdd ? o.cagr / -mdd : null;
  if (trades) {
    const w = trades.filter((t) => t.pnl > 0), l = trades.filter((t) => t.pnl <= 0), sum = (q) => q.reduce((s, t) => s + t.pnl, 0);
    Object.assign(o, { nTrades: trades.length, winRate: trades.length ? w.length / trades.length : null, pf: l.length && sum(l) ? sum(w) / -sum(l) : null, avgWin: w.length ? mean(w.map((t) => t.ret)) : null, avgLoss: l.length ? mean(l.map((t) => t.ret)) : null, avgDays: trades.length ? mean(trades.map((t) => t.days)) : null });
  }
  if (x.expo) { o.exposure = mean([...x.expo]); o.turnover = x.traded / mean([...eq]) / yrs / 2; o.costs = x.costs; }
  return o;
}

export function monthly(days, eq) { const o = {}; let base = eq[0]; for (let i = 0; i < days.length; i++) { const k = toISO(days[i]).slice(0, 7), nx = i + 1 < days.length ? toISO(days[i + 1]).slice(0, 7) : null; if (k !== nx) { (o[k.slice(0, 4)] ||= {})[+k.slice(5)] = eq[i] / base - 1; base = eq[i]; } } return o; }

// ---------------------------------------------------------------- parameter scan
export function slots(cfg) {
  const out = [], push = (path, label, v) => out.push({ path, label, v });
  if (cfg.type === 'rules') for (const [g, gn] of [['entry', 'Entry '], ['exit', 'Exit ']]) (cfg[g]?.conds || []).forEach((c, i) => { for (const side of ['l', 'r']) for (const [p, , pn] of OPERANDS[c[side].t][1]) push([g, 'conds', i, side, p], `${gn}${i + 1} · ${OPERANDS[c[side].t][0]} ${pn || (p === 'n' ? 'length' : p === 'v' ? '' : p)}`.trim(), c[side][p]); if (c.op === 'near') push([g, 'conds', i, 'tol'], `${gn}${i + 1} · distance`, c.tol ?? NEAR); if (c.w > 1) push([g, 'conds', i, 'w'], `${gn}${i + 1} · within days`, c.w); });
  if (cfg.type === 'rules') { if (cfg.stop) push(['stop'], 'Stop', cfg.stop); if (cfg.trail) push(['trail'], 'Trailing stop', cfg.trail); push(['maxPos'], 'Max positions', cfg.maxPos); }
  if (cfg.type === 'rotation') { push(['lookback'], 'Momentum lookback', cfg.lookback); push(['top'], 'Hold top N', cfg.top); if (cfg.trendN) push(['trendN'], 'Trend filter average', cfg.trendN); }
  return out;
}
export function setPath(cfg, path, v) { const c = structuredClone(cfg); let o = c; for (const k of path.slice(0, -1)) o = o[k]; o[path.at(-1)] = v; return c; }

/** Pick parameters on the first part, validate on the rest. Returns the metrics of each set for both parts. */
export function scan(cfg, market, A, B, split = 0.7, onStep) {
  const mid = Math.round(cfg.start + (cfg.end - cfg.start) * split), rows = [], nB = B ? B.values.length : 1, tot = A.values.length * nB; let k = 0;
  for (const a of A.values) for (const b of B ? B.values : [null]) {
    let c = setPath(cfg, A.path, a); if (B) c = setPath(c, B.path, b);
    const row = { a, b };
    try { row.is = runBacktest({ ...c, end: mid }, market).stats; row.oos = runBacktest({ ...c, start: mid + 1 }, market).stats; } catch (e) { row.err = e.message; }
    rows.push(row); onStep?.(++k, tot);
  }
  return { rows, mid };
}
export const REG = REGIMES;
