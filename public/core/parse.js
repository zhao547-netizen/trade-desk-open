// Normalizes three sources to { symbol, source, meta, d[], o[], h[], l[], c[], adj[], v[] }; d is days (daily) or seconds (intraday).
import { toDay, idxLE } from './util.js';

export function parseYahoo(j, intraday = false) {
  const r = j?.chart?.result?.[0];
  if (!r || !r.timestamp) throw new Error(j?.chart?.error?.description || 'No price data');
  const q = r.indicators.quote[0], ac = r.indicators.adjclose?.[0]?.adjclose, off = r.meta.gmtoffset || 0;
  const s = { symbol: r.meta.symbol, source: 'Yahoo', d: [], o: [], h: [], l: [], c: [], adj: [], v: [],
    meta: { name: r.meta.longName || r.meta.shortName || r.meta.symbol, type: r.meta.instrumentType, currency: r.meta.currency } };
  // Daylight saving: applying the current offset can be an hour off, but never crosses a day (the open is 9:30).
  for (let i = 0; i < r.timestamp.length; i++) {
    let c = q.close[i];
    // after the close Yahoo often leaves the last close empty; the real one is in meta
    if (c == null && i === r.timestamp.length - 1 && r.meta.regularMarketPrice && !intraday && Math.floor((r.meta.regularMarketTime + off) / 86400) === Math.floor((r.timestamp[i] + off) / 86400)) c = r.meta.regularMarketPrice;
    if (c == null || !(c > 0) && s.meta.type !== 'INDEX') continue;
    const t = intraday ? r.timestamp[i] + off : Math.floor((r.timestamp[i] + off) / 86400);
    const o = q.open[i] || c, h = Math.max(q.high[i] || c, o, c), l = Math.min(q.low[i] || c, o, c);
    if (s.d.length && s.d[s.d.length - 1] === t) { // intraday Yahoo adds an extra bar with the latest price: merge it
      const k = s.d.length - 1; s.h[k] = Math.max(s.h[k], h); s.l[k] = Math.min(s.l[k], l); s.c[k] = c; s.adj[k] = ac?.[i] ?? c; if (q.volume[i]) s.v[k] = q.volume[i];
      continue;
    }
    s.d.push(t); s.o.push(o); s.h.push(h); s.l.push(l); s.c.push(c); s.adj.push(ac?.[i] ?? c); s.v.push(q.volume[i] || 0);
  }
  return s;
}

/** Tiingo daily: open/high/low/close are unadjusted, adj* are split and dividend adjusted. Charts use split-adjusted prices, rebuilt here from splitFactor. */
export function parseTiingo(rows, symbol) {
  const s = { symbol, source: 'Tiingo', d: [], o: [], h: [], l: [], c: [], adj: [], v: [], meta: { name: symbol, type: 'EQUITY', currency: 'USD' } };
  let f = 1; const fac = new Array(rows.length);
  for (let i = rows.length - 1; i >= 0; i--) { fac[i] = f; f *= rows[i].splitFactor || 1; }
  rows.forEach((r, i) => {
    s.d.push(toDay(r.date)); s.o.push(r.open / fac[i]); s.h.push(r.high / fac[i]); s.l.push(r.low / fac[i]);
    s.c.push(r.close / fac[i]); s.adj.push(r.adjClose); s.v.push(r.volume * fac[i]);
  });
  return s;
}

/** Compact snapshot format: dates stored as differences */
export function parseCompact(j) {
  let x = 0;
  const d = j.d.map((k) => (x += k)), adj = j.r ? j.c.map((c, i) => c * j.r[i]) : j.c.slice();
  return { symbol: j.symbol, source: j.source, meta: j.meta, d, o: j.o, h: j.h, l: j.l, c: j.c, adj, v: j.v };
}

export function parseBars(text, symbol, intraday = false) {
  const j = JSON.parse(text);
  if (Array.isArray(j)) return parseTiingo(j, symbol);
  return j.chart ? parseYahoo(j, intraday) : parseCompact(j);
}

/** FRED CSV → { d[], v[] } */
export function parseFred(csv) {
  const d = [], v = [], lines = csv.split('\n');
  if (!/^(observation_date|DATE)/.test(lines[0])) throw new Error('FRED did not return CSV');
  for (let i = 1; i < lines.length; i++) {
    const [a, b] = lines[i].trim().split(',');
    if (!a || !b || b === '.') continue;
    d.push(toDay(a)); v.push(+b);
  }
  return { d, v };
}

export const closes = (bars) => ({ d: bars.d, v: bars.c });
/** Drop everything after day (not closed yet) */
export function cutSeries(s, day) { const i = idxLE(s.d, day) + 1; return { d: s.d.slice(0, i), v: s.v.slice(0, i) }; }
export function cutBars(b, day) {
  const i = idxLE(b.d, day) + 1; if (i === b.d.length) return b;
  const o = { ...b }; for (const k of ['d', 'o', 'h', 'l', 'c', 'adj', 'v']) o[k] = b[k].slice(0, i); return o;
}

/** Daily bars to weekly or monthly */
export function resample(b, tf) {
  if (tf !== 'W' && tf !== 'M') return b;
  const o = { ...b, d: [], o: [], h: [], l: [], c: [], adj: [], v: [] }; let key = null, k = -1;
  for (let i = 0; i < b.d.length; i++) {
    const g = tf === 'W' ? Math.floor((b.d[i] + 3) / 7) : new Date(b.d[i] * 864e5).toISOString().slice(0, 7);
    if (g !== key) { key = g; k++; o.d.push(b.d[i]); o.o.push(b.o[i]); o.h.push(b.h[i]); o.l.push(b.l[i]); o.c.push(b.c[i]); o.adj.push(b.adj[i]); o.v.push(b.v[i]); }
    else { o.h[k] = Math.max(o.h[k], b.h[i]); o.l[k] = Math.min(o.l[k], b.l[i]); o.c[k] = b.c[i]; o.adj[k] = b.adj[i]; o.v[k] += b.v[i]; }
  }
  return o;
}
