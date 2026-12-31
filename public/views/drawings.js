// Drawing tools: horizontal line, trend line, Fibonacci retracement, rectangle. Built on the lightweight-charts primitive interface.
import { idxLE } from '../core/util.js'; import { alpha } from '../ui.js';
export const TOOLS = { h: ['Horizontal line', 1], t: ['Trend line', 2], f: ['Fibonacci retracement', 2], r: ['Rectangle', 2] };
const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
// logicalToCoordinate only takes integers, so fractional positions are interpolated here
const toX = (chart, i) => { const ts = chart.timeScale(), a = Math.floor(i), x = ts.logicalToCoordinate(a); return x == null || a === i ? x : x + (ts.logicalToCoordinate(a + 1) - x) * (i - a); };
const near = (px, py, a, b) => { const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / l)) : 0; return Math.hypot(px - a.x - t * dx, py - a.y - t * dy); };

export class Drawings {
  constructor(chart, series, colors) { this.chart = chart; this.series = series; this.items = []; this.times = []; this.sel = -1; this.draft = null; this.colors = colors; this._view = { zOrder: () => 'top', renderer: () => ({ draw: (t) => t.useMediaCoordinateSpace(({ context: c, mediaSize: m }) => this.paint(c, m)) }) }; }
  attached({ requestUpdate }) { this.req = requestUpdate; } detached() { this.req = null; } updateAllViews() {} paneViews() { return [this._view]; }
  update() { this.req?.(); }
  // time <-> x. Past the last bar, extrapolate by the average gap so lines can reach the empty area on the right
  gap() { const t = this.times, n = t.length; return n > 20 ? (t[n - 1] - t[n - 21]) / 20 : 1; }
  x(time) { const t = this.times, n = t.length; if (!n) return null; const i = time > t[n - 1] ? n - 1 + (time - t[n - 1]) / this.gap() : (() => { const k = idxLE(t, time); return k < 0 ? 0 : k; })(); return toX(this.chart, i); }
  time(px) { const l = this.chart.timeScale().coordinateToLogical(px), t = this.times, n = t.length; if (l == null || !n) return null; const i = Math.round(l); return i < 0 ? t[0] : i < n ? t[i] : Math.round(t[n - 1] + (i - n + 1) * this.gap()); }
  pt(p) { const x = this.x(p[0]), y = this.series.priceToCoordinate(p[1]); return x == null || y == null ? null : { x, y }; }
  at(x, y) { const t = this.time(x), p = this.series.coordinateToPrice(y); return t == null || p == null ? null : [t, +p.toPrecision(7)]; }
  paint(c, m) {
    const all = this.draft ? [...this.items, this.draft] : this.items; c.save(); c.font = '12px system-ui,sans-serif'; c.lineJoin = 'round';
    all.forEach((d, i) => {
      const col = this.colors[d.k] || this.colors.t, on = i === this.sel, a = this.pt(d.p[0]), b = d.p[1] && this.pt(d.p[1]); if (!a) return; c.strokeStyle = col; c.fillStyle = col; c.lineWidth = on ? 2.5 : 1.5;
      const line = (x1, y1, x2, y2) => { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); };
      if (d.k === 'h') { line(0, a.y, m.width, a.y); c.fillText(d.p[0][1].toFixed(2), 6, a.y - 5); }
      else if (b && d.k === 't') { line(a.x, a.y, b.x, b.y); if (on || d === this.draft) c.fillText(`${((d.p[1][1] / d.p[0][1] - 1) * 100).toFixed(1)}%`, b.x + 8, b.y - 6); }
      else if (b && d.k === 'r') { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(a.x - b.x), h = Math.abs(a.y - b.y); c.fillStyle = alpha(col, 0.13); c.fillRect(x, y, w, h); c.strokeRect(x, y, w, h); }
      else if (b && d.k === 'f') { const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), hi = d.p[1][1], lo = d.p[0][1]; let prev; for (const f of FIB) { const p = hi + (lo - hi) * f, y = this.series.priceToCoordinate(p); if (y == null) continue; if (prev != null && f <= 0.786 && f > 0.236) { c.fillStyle = alpha(col, 0.07); c.fillRect(x1, Math.min(prev, y), x2 - x1, Math.abs(y - prev)); } prev = y; c.fillStyle = col; line(x1, y, x2, y); c.fillText(`${f}  ${p.toFixed(2)}`, x1 + 4, y - 4); } c.setLineDash([4, 4]); line(a.x, a.y, b.x, b.y); c.setLineDash([]); }
      if (on) for (const q of [a, b]) if (q) { c.fillStyle = this.colors.bg; c.beginPath(); c.arc(d.k === 'h' ? m.width / 2 : q.x, q.y, 5, 0, 7); c.fill(); c.stroke(); }
    }); c.restore();
  }
  hit(x, y) { // returns {i, h}, where h is the grabbed end point (-1 = the whole shape)
    for (let i = this.items.length - 1; i >= 0; i--) { const d = this.items[i], a = this.pt(d.p[0]), b = d.p[1] && this.pt(d.p[1]); if (!a) continue;
      if (d.k === 'h') { if (Math.abs(y - a.y) < 7) return { i, h: 0 }; continue; } if (!b) continue;
      if (Math.hypot(x - a.x, y - a.y) < 10) return { i, h: 0 }; if (Math.hypot(x - b.x, y - b.y) < 10) return { i, h: 1 };
      if (d.k === 'r') { const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y); if (x > x1 - 6 && x < x2 + 6 && y > y1 - 6 && y < y2 + 6 && (Math.abs(x - x1) < 7 || Math.abs(x - x2) < 7 || Math.abs(y - y1) < 7 || Math.abs(y - y2) < 7)) return { i, h: -1 }; continue; }
      if (d.k === 'f') { const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x); if (x > x1 && x < x2 && FIB.some((f) => Math.abs(this.series.priceToCoordinate(d.p[1][1] + (d.p[0][1] - d.p[1][1]) * f) - y) < 6)) return { i, h: -1 }; }
      if (near(x, y, a, b) < 7) return { i, h: -1 }; }
    return null;
  }
}
/** Ichimoku cloud: leading spans A and B with the fill between them, drawn past the last bar */
export class Cloud {
  constructor(chart, series, x, col) { this.chart = chart; this.series = series; this.x = x; this.col = col; this._v = { zOrder: () => 'bottom', renderer: () => ({ draw: (t) => t.useMediaCoordinateSpace(({ context: c }) => this.paint(c)) }) }; }
  attached({ requestUpdate }) { this.req = requestUpdate; } detached() { this.req = null; } updateAllViews() {} paneViews() { return [this._v]; }
  span(from, to) { const n = this.x.spanA.length; return [Math.max(0, Math.floor(from)), Math.min(n - 1, Math.ceil(to))]; }
  autoscaleInfo(from, to) { const [a, b] = this.span(from, to); let lo = Infinity, hi = -Infinity; for (let i = a; i <= b; i++) for (const v of [this.x.spanA[i], this.x.spanB[i]]) if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; } return lo > hi ? null : { priceRange: { minValue: lo, maxValue: hi } }; }
  paint(c) {
    const r = this.chart.timeScale().getVisibleLogicalRange(); if (!r) return; const [a, b] = this.span(r.from - 1, r.to + 1), P = []; // each point: x, and y of A and B
    for (let i = a; i <= b; i++) { const A = this.x.spanA[i], B = this.x.spanB[i], X = toX(this.chart, i), y = (v) => v == null ? null : this.series.priceToCoordinate(v); P.push(X == null ? null : { x: X, a: y(A), b: y(B) }); }
    const ok = (p) => p && p.a != null && p.b != null; let run = null; c.save();
    const flush = () => { if (run && run.p.length > 1) { c.beginPath(); run.p.forEach((q, i) => i ? c.lineTo(q.x, q.a) : c.moveTo(q.x, q.a)); for (let i = run.p.length - 1; i >= 0; i--) c.lineTo(run.p[i].x, run.p[i].b); c.closePath(); c.fillStyle = run.up ? this.col.upFill : this.col.dnFill; c.fill(); } run = null; };
    for (const p of P) { // join runs of one colour; where A and B cross, switch colour at the crossing point
      if (!ok(p)) { flush(); continue; } const up = p.a <= p.b; if (!run) { run = { up, p: [p] }; continue; }
      if (up !== run.up) { const q = run.p.at(-1), d0 = q.a - q.b, d1 = p.a - p.b, t = d0 / (d0 - d1), X = { x: q.x + (p.x - q.x) * t, a: q.a + (p.a - q.a) * t }; X.b = X.a; run.p.push(X); flush(); run = { up, p: [X] }; } run.p.push(p);
    } flush();
    c.lineWidth = 1; c.lineJoin = 'round'; for (const [k, col] of [['a', this.col.up], ['b', this.col.dn]]) { c.strokeStyle = col; c.beginPath(); let on = false; for (const p of P) { if (!p || p[k] == null) { on = false; continue; } on ? c.lineTo(p.x, p[k]) : c.moveTo(p.x, p[k]); on = true; } c.stroke(); } c.restore();
  }
}
/** Main pane shading: macro regime */
export class Bands { constructor(chart) { this.chart = chart; this.list = []; this._v = { zOrder: () => 'bottom', renderer: () => ({ draw: (t) => t.useMediaCoordinateSpace(({ context: c, mediaSize: m }) => { for (const b of this.list) { const x1 = toX(this.chart, b.a - 0.5), x2 = toX(this.chart, b.b - 0.5); if (x1 == null || x2 == null || x2 < 0 || x1 > m.width) continue; c.fillStyle = b.c; c.fillRect(x1, 0, x2 - x1, m.height); } }) }) }; } attached({ requestUpdate }) { this.req = requestUpdate; } detached() {} updateAllViews() {} paneViews() { return [this._v]; } }
