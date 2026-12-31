// Every indicator uses only current and earlier data; null where there is not enough. The one exception is the Ichimoku lagging span, which plots closes backwards: chart only, never for backtests.
const nul = (n) => new Array(n).fill(null);
export function sma(a, n) { const r = nul(a.length); let s = 0, k = 0; for (let i = 0; i < a.length; i++) { if (a[i] == null) { s = 0; k = 0; continue; } s += a[i]; k++; if (k > n) { s -= a[i - n]; k = n; } if (k === n) r[i] = s / n; } return r; }
/** EMA seeded with the simple mean of the first n values (the usual equivalent of TradingView ta.ema) */
export function ema(a, n) { const r = nul(a.length), k = 2 / (n + 1); let p = null, s = 0, c = 0; for (let i = 0; i < a.length; i++) { const x = a[i]; if (x == null) continue; if (p == null) { s += x; if (++c === n) r[i] = p = s / n; } else r[i] = p = x * k + p * (1 - k); } return r; }
/** Wilder smoothing */
export function rma(a, n) { const r = nul(a.length); let p = null, s = 0, c = 0; for (let i = 0; i < a.length; i++) { const x = a[i]; if (x == null) continue; if (p == null) { s += x; if (++c === n) r[i] = p = s / n; } else r[i] = p = (p * (n - 1) + x) / n; } return r; }
export function stdev(a, n) { const m = sma(a, n), r = nul(a.length); for (let i = n - 1; i < a.length; i++) { if (m[i] == null) continue; let s = 0; for (let j = i - n + 1; j <= i; j++) s += (a[j] - m[i]) ** 2; r[i] = Math.sqrt(s / n); } return r; }
export function rsi(a, n = 14) { const u = nul(a.length), d = nul(a.length); for (let i = 1; i < a.length; i++) { const x = a[i] - a[i - 1]; u[i] = Math.max(x, 0); d[i] = Math.max(-x, 0); } const U = rma(u, n), D = rma(d, n); return U.map((x, i) => x == null ? null : D[i] === 0 ? (x === 0 ? 50 : 100) : 100 - 100 / (1 + x / D[i])); }
export function macd(a, f = 12, s = 26, g = 9) { const F = ema(a, f), S = ema(a, s), dif = a.map((_, i) => F[i] == null || S[i] == null ? null : F[i] - S[i]), dea = ema(dif, g); return { dif, dea, hist: dif.map((x, i) => x == null || dea[i] == null ? null : x - dea[i]) }; }
export function boll(a, n = 20, k = 2) { const mid = sma(a, n), sd = stdev(a, n); return { mid, up: mid.map((m, i) => m == null ? null : m + k * sd[i]), low: mid.map((m, i) => m == null ? null : m - k * sd[i]) }; }
export function atr(b, n = 14) { return rma(b.c.map((_, i) => i ? Math.max(b.h[i] - b.l[i], Math.abs(b.h[i] - b.c[i - 1]), Math.abs(b.l[i] - b.c[i - 1])) : b.h[i] - b.l[i]), n); }
function ext(a, n, f) { const r = nul(a.length), q = []; for (let i = 0; i < a.length; i++) { while (q.length && f(a[i], a[q[q.length - 1]])) q.pop(); q.push(i); if (q[0] <= i - n) q.shift(); if (i >= n - 1) r[i] = a[q[0]]; } return r; }
export const highest = (a, n) => ext(a, n, (x, y) => x >= y);
export const lowest = (a, n) => ext(a, n, (x, y) => x <= y);
/** KDJ(9,3,3), a stochastic variant */
export function kdj(b, n = 9, m1 = 3, m2 = 3) { const H = highest(b.h, n), L = lowest(b.l, n), K = nul(b.c.length), D = nul(b.c.length), J = nul(b.c.length); let k = 50, d = 50; for (let i = n - 1; i < b.c.length; i++) { const rsv = H[i] === L[i] ? 50 : (b.c[i] - L[i]) / (H[i] - L[i]) * 100; k = (k * (m1 - 1) + rsv) / m1; d = (d * (m2 - 1) + k) / m2; K[i] = k; D[i] = d; J[i] = 3 * k - 2 * d; } return { k: K, d: D, j: J }; }
/**
 * Ichimoku. a = conversion, n = base, s = leading span B period, m = displacement.
 * Displacement is counted like the built-in TradingView indicator: the current bar is number 1, so spans are drawn m-1 bars ahead.
 * spanA and spanB are m-1 longer than the bars; the extra part is the future cloud. Position i uses data from i-(m-1) and earlier.
 */
export function ichimoku(b, a = 9, n = 26, s = 52, m = 26) {
  const mid = (k) => { const H = highest(b.h, k), L = lowest(b.l, k); return H.map((x, i) => x == null ? null : (x + L[i]) / 2); }, off = Math.max(0, m - 1), N = b.c.length, conv = mid(a), base = mid(n), B = mid(s), fwd = (f) => Array.from({ length: N + off }, (_, i) => i < off ? null : f(i - off));
  return { conv, base, off, spanA: fwd((i) => conv[i] == null || base[i] == null ? null : (conv[i] + base[i]) / 2), spanB: fwd((i) => B[i]), lag: b.c.map((_, i) => b.c[i + off] ?? null) };
}
export function roc(a, n) { return a.map((x, i) => i < n || !a[i - n] ? null : (x / a[i - n] - 1) * 100); }
export const shift = (a, n = 1) => a.map((_, i) => i < n ? null : a[i - n]);
export function heikin(b) { const o = [], h = [], l = [], c = []; for (let i = 0; i < b.c.length; i++) { c[i] = (b.o[i] + b.h[i] + b.l[i] + b.c[i]) / 4; o[i] = i ? (o[i - 1] + c[i - 1]) / 2 : (b.o[i] + b.c[i]) / 2; h[i] = Math.max(b.h[i], o[i], c[i]); l[i] = Math.min(b.l[i], o[i], c[i]); } return { ...b, o, h, l, c }; }
