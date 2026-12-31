export const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const num = (x, k = 2) => x == null || !Number.isFinite(x) ? '—' : x.toLocaleString('en-US', { minimumFractionDigits: k, maximumFractionDigits: k });
export const money = (x) => x == null || !Number.isFinite(x) ? '—' : (x < 0 ? '−$' : '$') + Math.abs(x).toLocaleString('en-US', { maximumFractionDigits: 0 });
export const pct = (x, k = 1, sign = false) => x == null || !Number.isFinite(x) ? '—' : (x < 0 ? '−' : sign && x > 0 ? '+' : '') + Math.abs(x * 100).toFixed(k) + '%';
export const score = (x) => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x);
export const cls = (x) => (x > 0 ? 'up' : x < 0 ? 'dn' : '');
export const big = (x) => x == null ? '—' : x >= 1e9 ? (x / 1e9).toFixed(2) + 'B' : x >= 1e6 ? (x / 1e6).toFixed(1) + 'M' : x >= 1e3 ? (x / 1e3).toFixed(0) + 'K' : String(Math.round(x));
export const cssv = (n) => { const el = document.createElement('i'); el.style.cssText = `color:var(${n});display:none`; document.body.append(el); const c = getComputedStyle(el).color; el.remove(); return c; };
export const alpha = (rgb, a) => { const m = /rgba?\(([^)]+)\)/.exec(rgb); if (!m) return rgb; const p = m[1].split(/[\s,/]+/).slice(0, 3); return `rgba(${p.join(',')},${a})`; };
let tt; export function toast(msg, bad) { let e = $('#toast'); e.textContent = msg; e.className = 'show' + (bad ? ' bad' : ''); clearTimeout(tt); tt = setTimeout(() => (e.className = ''), bad ? 6000 : 2600); }
export const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
export async function copy(t) { try { await navigator.clipboard.writeText(t); toast('Copied'); } catch { toast('The browser blocked copying', true); } }

/** Small line chart: series [{name, color (CSS variable), v[], fill, w}], x in days. Has a crosshair and tooltip. */
export function lineChart(el, { days, series, fmt = (x) => x.toFixed(2), h = 260, log = false, bands, zero, marks, label = '' }) {
  const NS = 'http://www.w3.org/2000/svg';
  const draw = () => {
    const W = Math.max(280, el.clientWidth || 800), L = 8, Rr = 70, T = 10, B = 24, n = days.length, x = (i) => L + (W - L - Rr) * i / Math.max(1, n - 1);
    let lo = Infinity, hi = -Infinity; for (const s of series) for (const v of s.v) if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } if (zero != null) { lo = Math.min(lo, zero); hi = Math.max(hi, zero); } if (lo === hi) { lo -= 1; hi += 1; }
    const f = log ? Math.log : (q) => q, pad = (f(hi) - f(lo)) * 0.05, a = f(lo) - (zero === lo ? 0 : pad), b = f(hi) + (zero === hi ? 0 : pad), y = (v) => T + (h - T - B) * (1 - (f(v) - a) / (b - a));
    const step = Math.max(1, Math.floor(n / Math.min(n, (W - Rr) * 1.2)));
    const path = (v) => { let d = '', pen = false; for (let i = 0; i < n; i += step) { if (v[i] == null) { pen = false; continue; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v[i]).toFixed(1)}`; pen = true; } if (v[n - 1] != null) d += `L${x(n - 1).toFixed(1)} ${y(v[n - 1]).toFixed(1)}`; return d; };
    const ticks = []; if (log) { const r = (b - a) / 4; for (let i = 0; i <= 4; i++) ticks.push(Math.exp(a + r * i)); } else { const raw = (hi - lo) / 4 || 1, m = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].map((q) => q * m).find((q) => q >= raw); for (let q = Math.ceil(lo / st) * st; q <= hi + 1e-9; q += st) ticks.push(Math.abs(q) < 1e-12 ? 0 : q); }
    const xt = []; let ly = -99; const yrs = (days[n - 1] - days[0]) / 365; for (let i = 0; i < n; i++) { const s = new Date(days[i] * 864e5).toISOString(), k = yrs > 2.5 ? s.slice(0, 4) : s.slice(0, 7), p = i ? new Date(days[i - 1] * 864e5).toISOString().slice(0, k.length) : null; if (i && k !== p && x(i) - ly > 52 && x(i) < W - Rr - 16) { xt.push([x(i), k]); ly = x(i); } }
    el.innerHTML = `<svg width="${W}" height="${h}" role="img" aria-label="${esc(label)}">${(bands || []).map((q) => `<rect x="${x(q.a)}" width="${Math.max(1, x(q.b) - x(q.a))}" y="${T}" height="${h - T - B}" style="fill:var(${q.c});opacity:.16"/>`).join('')}${ticks.map((t) => `<line x1="${L}" x2="${W - Rr}" y1="${y(t)}" y2="${y(t)}" class="grid"/><text x="${W - Rr + 6}" y="${y(t) + 4}">${esc(fmt(t))}</text>`).join('')}${xt.map(([q, s]) => `<text x="${q}" y="${h - 7}" text-anchor="middle">${s}</text>`).join('')}${marks != null ? `<line x1="${x(marks)}" x2="${x(marks)}" y1="${T}" y2="${h - B}" class="split"/>` : ''}${series.map((s) => `${s.fill ? `<path d="${path(s.v)}L${x(n - 1)} ${y(zero ?? lo)}L${x(0)} ${y(zero ?? lo)}Z" style="fill:var(${s.color});opacity:.14"/>` : ''}<path d="${path(s.v)}" fill="none" style="stroke:var(${s.color})" stroke-width="${s.w || 2}" stroke-linejoin="round"/>`).join('')}<g class="hov" style="display:none"><line y1="${T}" y2="${h - B}" class="cross"/></g></svg><div class="tip" hidden></div>`;
    const svg = el.firstChild, g = $('.hov', svg), tip = el.lastChild;
    svg.onpointermove = (e) => { const r = svg.getBoundingClientRect(), i = Math.max(0, Math.min(n - 1, Math.round((e.clientX - r.left - L) / (W - L - Rr) * (n - 1)))); g.style.display = ''; g.firstChild.setAttribute('x1', x(i)); g.firstChild.setAttribute('x2', x(i)); tip.hidden = false; tip.innerHTML = `<b>${new Date(days[i] * 864e5).toISOString().slice(0, 10)}</b>` + series.map((s) => `<span><i style="background:var(${s.color})"></i>${esc(s.name)} <b>${s.v[i] == null ? '—' : esc(fmt(s.v[i]))}</b></span>`).join(''); const tw = tip.offsetWidth; tip.style.left = Math.max(0, Math.min(W - tw, x(i) + (x(i) > W / 2 ? -tw - 12 : 12))) + 'px'; };
    svg.onpointerleave = () => { g.style.display = 'none'; tip.hidden = true; };
  };
  el.classList.add('lc'); draw(); el._ro?.disconnect(); let w = el.clientWidth; el._ro = new ResizeObserver(() => { if (Math.abs(el.clientWidth - w) > 4) { w = el.clientWidth; draw(); } }); el._ro.observe(el);
}
export const legend = (list) => `<div class="legend">${list.map(([n, c]) => `<span><i style="background:var(${c})"></i>${esc(n)}</span>`).join('')}</div>`;
