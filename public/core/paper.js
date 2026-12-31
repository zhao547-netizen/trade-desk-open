// Paper trading engine. Records simulated orders only and connects to no broker.
//  - Orders placed after the close match from the next trading day: market at the open; limit and stop against the day range, or the open on a gap.
//  - Orders placed intraday: market at the current quote; limit and stop use only 15-minute bars after the order that day, daily bars afterwards. Prices from before the order are never used.
//  - If stop and target are both hit on one day, the stop counts first. No leverage, no short selling.
//  - Recorded fills never change. After a split, the ratio is inferred from how the price on the fill date has changed, and shares and cost are converted together.
//  - Cash dividends are credited net of tax on the ex-date, with amounts inferred from adjusted prices.
import { idxLE, weekday, nyParts } from './util.js';

export const TYPES = { mkt: 'Market', lmt: 'Limit', stp: 'Stop' };
export const CFG = { slipBps: 5, feeFixed: 0, feeBps: 0, divTax: 0.3, mode: 'warn' }; // mode: warn = a rule break needs a second confirmation, block = it is refused
export const newPaper = (capital, day, at) => ({ v: 1, capital, day, at, seq: 0, cfg: { ...CFG }, orders: [], fills: [] });

const at = (b, d) => { const i = idxLE(b.d, d); return i >= 0 && b.d[i] === d ? i : -1; };
/** Recorded price / the price for that day in current data = later split factor. Within 4% counts as a data revision and is ignored */
export function splitK(r, b) { if (!b || r.rp == null) return 1; const i = at(b, r.rd); if (i < 0) return 1; const k = r.rp / b[r.rf][i]; return Math.abs(k - 1) < 0.04 ? 1 : k; }
/** Dividend per share on day i (ex-date), inferred from the jump in the adjustment factor */
export function dividend(b, i) { if (i < 1) return 0; const a = b.adj[i - 1] / b.c[i - 1], z = b.adj[i] / b.c[i], g = 1 - a / z; return g > 2e-5 ? +(b.c[i - 1] * g).toFixed(4) : 0; }

const tick = (b, i) => ({ o: b.o[i], h: b.h[i], l: b.l[i], c: b.c[i] });
function dayBar(o, day, m) { // price range this order can see on this day
  const b = m.bars[o.sym], i = b ? at(b, day) : -1; if (i < 0) return null; let r;
  if (o.iday === day) {
    const q = m.m15?.[o.sym]; if (!q) return null; let k = idxLE(q.d, o.t0 - 1) + 1; const end = (day + 1) * 86400;
    for (; k < q.d.length && q.d[k] < end; k++) { const t = tick(q, k); if (!r) r = t; else { r.h = Math.max(r.h, t.h); r.l = Math.min(r.l, t.l); r.c = t.c; } }
    if (!r || r.h > b.h[i] * 1.03 || r.l < b.l[i] * 0.97) return null; // no matching when the two data sets disagree
  } else if (day < o.from) return null; else r = tick(b, i);
  const s = o.sub; if (s && s.d === day) { // stop and target created by a fill today: use only prices known to come after the fill
    if (s.k === 'o') r = { ...r, o: s.px, h: Math.max(r.h, s.px), l: Math.min(r.l, s.px) };
    else if (s.k === 'lmt') r = { o: s.px, h: Math.max(s.px, r.c), l: Math.min(s.px, r.l), c: r.c };
    else r = { o: s.px, h: Math.max(s.px, r.h), l: Math.min(s.px, r.c), c: r.c };
  }
  return r;
}
function trigger(type, side, px, b) {
  if (type === 'mkt') return { px: b.o, open: true };
  const dn = (side === 'B') === (type === 'lmt'); // touched from above: buy limit, sell stop
  if (dn ? b.o <= px : b.o >= px) return { px: b.o, open: true };
  return (dn ? b.l <= px : b.h >= px) ? { px, open: false } : null;
}
const slipOf = (cfg, type, side) => (type === 'lmt' ? 0 : cfg.slipBps / 1e4 * (side === 'B' ? 1 : -1));
export const feeOf = (cfg, v) => (v > 0 ? v * cfg.feeBps / 1e4 + cfg.feeFixed : 0);
const NIL = 1e-6;

/**
 * Replay from the opening day: apply recorded fills, then match open orders (new fills are written back to p). Running it again gives the same result.
 * m: { cal: SPY daily bars, bars:{sym}, m15:{sym}, closed: latest closed day }
 */
export function run(p, m) {
  const c = { ...CFG, ...p.cfg }, pos = new Map(), trades = [], divs = [], cd = m.cal.d, i0 = Math.max(0, idxLE(cd, p.day)), fresh = [];
  let cash = p.capital, fees = 0, slip = 0, tax = 0;
  const days = cd.slice(i0); for (const f of p.fills) if (f.d > days.at(-1)) days.push(f.d); // just opened, no daily bar yet
  const by = new Map(); for (const f of p.fills) { if (!by.has(f.d)) by.set(f.d, []); by.get(f.d).push(f); }
  const eq = [], expo = [], open = () => p.orders.filter((o) => o.status === 'open');

  const apply = (f) => {
    const b = m.bars[f.sym]; if (f.rp == null && b) { const i = at(b, f.d); if (i >= 0) f.rp = b.o[i]; }
    const k = splitK(f, b), sh = f.sh * k, v = f.sh * f.px, sg = f.side === 'B' ? 1 : -1; cash -= sg * v + f.fee; fees += f.fee; slip += f.slip;
    let q = pos.get(f.sym); if (!q) { q = { sym: f.sym, sh: 0, cost: 0, max: 0, real: 0, div: 0, in: f.d, broke: false }; pos.set(f.sym, q); }
    if (sg > 0) { q.sh += sh; q.cost += v + f.fee; q.max = Math.max(q.max, q.cost); q.broke ||= !!f.broke; }
    else { const part = Math.min(1, sh / q.sh); q.real += v - f.fee - q.cost * part; q.cost *= 1 - part; q.sh -= sh; }
    if (q.sh < NIL) { trades.push({ sym: q.sym, in: q.in, out: f.d, pnl: q.real + q.div, ret: (q.real + q.div) / q.max, broke: q.broke }); pos.delete(f.sym); }
  };
  const exec = (o, day, t, k, intra) => {
    const px = t.px * (1 + slipOf(c, o.type, o.side)), held = pos.get(o.sym)?.sh || 0, want = o.sh * k; let sh = want;
    if (o.side === 'S') { if (held < NIL) { o.status = 'cancelled'; o.why = 'no position left'; o.done = day; return; } sh = Math.min(want, held); }
    else { const one = px * (1 + c.feeBps / 1e4), max = Math.floor((cash - c.feeFixed) / one + 1e-9); if (want > max) { sh = max; o.why = max > 0 ? `cash covers only ${max} shares` : ''; } if (sh < 1) { o.status = 'rejected'; o.why = 'not enough cash at the fill'; o.done = day; return; } }
    const b = m.bars[o.sym], f = { id: ++p.seq, oid: o.id, d: day, sym: o.sym, side: o.side, type: o.type, sh, px, fee: feeOf(c, sh * px), slip: Math.abs(px - t.px) * sh, rd: day, rf: 'o', rp: b.o[at(b, day)], broke: !!o.broke, tag: o.tag || '' };
    p.fills.push(f); fresh.push(f); Object.assign(o, { status: 'filled', done: day, fid: f.id }); apply(f);
    if (o.side === 'S') { for (const x of open()) if (x.side === 'S' && x.sym === o.sym && (x.grp && x.grp === o.grp || !pos.has(o.sym))) { x.status = 'cancelled'; x.done = day; x.why = pos.has(o.sym) ? 'the other protective order was filled' : 'no position left'; } }
    else protect(p, o, f, k, { iday: o.iday === day ? day : null, t0: o.t0, sub: { d: day, k: intra ? o.type : 'o', px } });
  };
  const match = (day, list) => {
    const hit = []; for (const o of list) { const b = dayBar(o, day, m); if (!b) continue; const k = splitK(o, m.bars[o.sym]), t = trigger(o.type, o.side, o.px == null ? null : o.px / k, b); if (t) hit.push({ o, t, k }); }
    const rank = ({ o, t }) => (t.open ? (o.side === 'S' ? 0 : 2) : o.side === 'B' ? 4 : 6) + (o.type === 'lmt' ? 1 : 0); // at the open sells go first; intraday buys go first (never borrow cash that arrives later that day)
    for (const { o, t, k } of hit.sort((a, b) => rank(a) - rank(b) || a.o.id - b.o.id)) if (o.status === 'open') exec(o, day, t, k, !t.open);
  };

  for (const day of days) {
    for (const q of pos.values()) { const b = m.bars[q.sym], i = b ? at(b, day) : -1, dv = i > 0 ? dividend(b, i) : 0; if (dv) { const g = q.sh * dv, n = g * (1 - c.divTax); cash += n; tax += g - n; q.div += n; divs.push({ d: day, sym: q.sym, per: dv, sh: q.sh, net: n }); } }
    for (const f of by.get(day) || []) apply(f);
    if (day > p.day) { const n = p.orders.length; match(day, open()); if (p.orders.length > n) match(day, p.orders.slice(n).filter((o) => o.status === 'open')); }
    if (day <= m.closed) for (const o of open()) if (o.tif === 'day' && (o.iday === day || day >= o.from)) { o.status = 'expired'; o.done = day; }
    let v = 0; for (const q of pos.values()) { const b = m.bars[q.sym], i = b ? idxLE(b.d, day) : -1; v += i >= 0 ? q.sh * b.c[i] : q.cost; }
    eq.push(cash + v); expo.push(v / (cash + v));
  }
  const total = eq.at(-1), rows = [...pos.values()].map((q) => { const b = m.bars[q.sym], px = b?.c.at(-1) ?? null, val = px == null ? q.cost : q.sh * px; return { ...q, avg: q.cost / q.sh, px, val, w: val / total, pnl: val - q.cost, ret: val / q.cost - 1 }; }).sort((a, b) => b.val - a.val);
  // versus SPY: an account opened intraday starts from the SPY price at that moment (p.b0), one opened after the close from that close
  const z = p.b0, j = z ? at(m.cal, z.d) : -1; if (z && z.rp == null && j >= 0) z.rp = m.cal.o[j];
  const s0 = idxLE(cd, days[0]), base = j >= 0 ? z.px / splitK({ rp: z.rp, rd: z.d, rf: 'o' }, m.cal) * m.cal.adj[j] / m.cal.c[j] : m.cal.adj[s0];
  const bench = days.map((d) => (z && (j < 0 || d < z.d) ? p.capital : p.capital * m.cal.adj[idxLE(cd, d)] / base));
  let peak = 0, mdd = 0; for (const x of eq) { peak = Math.max(peak, x); mdd = Math.min(mdd, x / peak - 1); }
  const win = trades.filter((t) => t.pnl > 0), sum = (l, f) => l.reduce((a, x) => a + f(x), 0), side = (z) => ({ n: trades.filter((t) => t.broke === z).length + rows.filter((r) => r.broke === z).length, pnl: sum(trades.filter((t) => t.broke === z), (t) => t.pnl) + sum(rows.filter((r) => r.broke === z), (r) => r.pnl + r.real + r.div) });
  return { days, eq, expo, bench, cash, total, inv: total - cash, rows, trades, divs, fees, slip, tax, peak, mdd, dd: total / peak - 1, ret: total / p.capital - 1, benchRet: bench.at(-1) / p.capital - 1,
    real: sum(trades, (t) => t.pnl) + sum(rows, (r) => r.real + r.div), unreal: sum(rows, (r) => r.pnl), winRate: trades.length ? win.length / trades.length : null, broke: side(true), kept: side(false), fresh };
}

/** After a buy fills, turn its stop and target into two one-cancels-other sell orders */
function protect(p, o, f, k, x) {
  if (!o.stop && !o.take) return; const grp = o.stop && o.take ? 'g' + f.id : null;
  for (const [type, px, tag] of [['stp', o.stop, 'Stop loss'], ['lmt', o.take, 'Take profit']]) if (px) p.orders.push({ id: ++p.seq, at: o.at, sym: o.sym, side: 'S', type, px: px / k, sh: f.sh, tif: 'gtc', from: f.d + (x.iday ? 1 : 0), iday: x.iday, t0: x.t0, sub: x.sub, status: 'open', grp, tag, rd: f.rd, rf: f.rf, rp: f.rp });
}

/** In session? Returns the New York date, whether the market is open, and local seconds */
export function session(ms) { const { day, min } = nyParts(ms), w = weekday(day); return { day, min, on: w > 0 && w < 6 && min >= 570 && min < 960, sec: day * 86400 + min * 60 + Math.floor(ms / 1000) % 60 }; }

/** SPY price when the account was opened intraday: the matching 15-minute bar, interpolated between open and close by time. Null outside the session */
export function openBase(ms, q) { const s = session(ms), k = s.on && q ? idxLE(q.d, s.sec) : -1; return k < 0 || s.sec - q.d[k] >= 900 ? null : { d: s.day, px: q.o[k] + (q.c[k] - q.o[k]) * (s.sec - q.d[k]) / 900 }; }

/**
 * Place an order. inp: { sym, side, type, sh, px, tif, stop, take, broke, why, note }
 * ctx: { now, clock (replay day, optional), acct, bar: daily bars of the symbol, quote:{px, at (seconds)} }. Throws when invalid; returns {order, fill}
 */
export function place(p, inp, ctx) {
  const c = { ...CFG, ...p.cfg }, { acct, bar: b, now } = ctx, bad = (t) => { throw new Error(t); }, B = inp.side === 'B', n = b?.d.length - 1;
  if (!(n >= 0)) bad('No prices for this symbol, so the order cannot be placed'); if (!(inp.sh > 0) || inp.sh % 1) bad('Shares must be a positive whole number');
  if (inp.type !== 'mkt' && !(inp.px > 0)) bad(inp.type === 'lmt' ? 'A limit order needs a price' : 'A stop order needs a trigger price');
  const s = ctx.clock != null ? { day: ctx.clock, min: 1000, on: false } : session(now), live = s.on && ctx.quote && now / 1000 - ctx.quote.at < 25 * 60 ? ctx.quote.px : null, last = live ?? ctx.quote?.px ?? b.c[n], ref = inp.type === 'mkt' ? last : inp.px;
  if (B) {
    if (inp.stop && !(inp.stop < ref)) bad('The stop loss must be below the buy price'); if (inp.take && !(inp.take > ref)) bad('The take profit must be above the buy price');
    if (inp.type === 'stp' && inp.px <= last) bad('A buy trigger must be above the current price; use a limit order below it');
    const res = p.orders.filter((o) => o.status === 'open' && o.side === 'B').reduce((a, o) => a + o.sh * (o.est || 0), 0), need = inp.sh * ref * (1 + Math.max(0, slipOf(c, inp.type, 'B'))), all = need + feeOf(c, need);
    if (all > acct.cash - res + 0.005) bad(`Not enough cash: needs $${Math.ceil(all).toLocaleString('en-US')}, available $${Math.floor(Math.max(0, acct.cash - res)).toLocaleString('en-US')}. The paper account has no leverage`);
  } else {
    const held = acct.rows.find((r) => r.sym === inp.sym)?.sh || 0, sell = p.orders.filter((o) => o.status === 'open' && o.side === 'S' && o.sym === inp.sym && !o.tag).reduce((a, o) => a + o.sh, 0);
    if (inp.sh > held - sell + NIL) bad(held ? `You can sell at most ${Math.floor(held - sell + NIL)} shares` : `The paper account holds no ${inp.sym}, and short selling is not supported`); if (inp.type === 'stp' && inp.px >= last) bad('A sell stop must be below the current price; use a limit order above it');
  }
  const pre = s.min < 570 && ctx.clock == null, o = { id: ++p.seq, at: now, sym: inp.sym, side: inp.side, type: inp.type, px: inp.type === 'mkt' ? null : inp.px, sh: inp.sh, tif: inp.tif || 'gtc', stop: (B && inp.stop) || null, take: (B && inp.take) || null,
    from: s.day + (pre ? 0 : 1), iday: s.on ? s.day : null, t0: s.sec, status: 'open', est: ref, broke: !!inp.broke, rule: inp.why || [], note: inp.note || '', rd: b.d[n], rf: 'c', rp: b.c[n] };
  // the last daily bar may still change, so use the previous close as the split reference
  if (ctx.clock == null && b.d[n] >= s.day && n > 0 && s.min < 975) Object.assign(o, { rd: b.d[n - 1], rp: b.c[n - 1] });
  p.orders.push(o); if (o.type !== 'mkt' || live == null) return { order: o };
  const px = live * (1 + slipOf(c, 'mkt', o.side)), i = at(b, s.day), f = { id: ++p.seq, oid: o.id, d: s.day, sym: o.sym, side: o.side, type: 'mkt', sh: o.sh, px, fee: feeOf(c, o.sh * px), slip: Math.abs(px - live) * o.sh, rd: s.day, rf: 'o', rp: i >= 0 ? b.o[i] : null, broke: o.broke, tag: '' };
  p.fills.push(f); Object.assign(o, { status: 'filled', done: s.day, fid: f.id }); if (B) protect(p, o, f, 1, { iday: s.day, t0: s.sec, sub: null });
  return { order: o, fill: f };
}
export function cancel(p, id, day) { const o = p.orders.find((x) => x.id === id && x.status === 'open'); if (o) Object.assign(o, { status: 'cancelled', done: day, why: 'cancelled by you' }); return o; }

/** Convert the paper account to the shape the sizing rules expect. Open buy orders count as used */
export function asPortfolio(p, acct, prices, meta) {
  const h = new Map(acct.rows.map((r) => [r.sym, { sym: r.sym, sh: r.sh, cost: r.avg }])); let cash = acct.cash;
  for (const o of p.orders) if (o.status === 'open' && o.side === 'B') { const px = prices[o.sym] ?? o.est, q = h.get(o.sym); cash -= o.sh * px; if (q) q.sh += o.sh; else h.set(o.sym, { sym: o.sym, sh: o.sh, cost: o.est }); }
  return { cash, peak: acct.peak, holdings: [...h.values()].map((x) => { const w = meta(x.sym) || {}; return { ...x, sector: w.sector, factor: w.factor, semi: w.semi }; }) };
}
/** Which rules this buy breaks. r is the sizeOne result */
export function violations(r, sh) { const v = r.blocked.map((c) => c.name); if (!v.length && r.addSh != null && sh > r.addSh) v.push(`over the limit of ${r.addSh} shares (${r.bind?.name || ''})`); return v; }
