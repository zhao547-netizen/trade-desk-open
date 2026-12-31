import { createChart, CandlestickSeries, BarSeries, LineSeries, AreaSeries, HistogramSeries, createSeriesMarkers, CrosshairMode, PriceScaleMode, LineStyle } from '../vendor/lightweight-charts.mjs';
import * as api from '../api.js'; import * as I from '../core/indicators.js'; import { resample } from '../core/parse.js'; import { idxLE, toISO } from '../core/util.js'; import { weeklyHistory } from '../core/macro.js';
import { st, save, rules, regime, loadQuotes } from '../store.js'; import { $, $$, esc, num, pct, cls, big, cssv, alpha, toast, debounce, score } from '../ui.js'; import { Drawings, Bands, Cloud, TOOLS } from './drawings.js';

const IND = { // type: [name, parameters, separate pane?]
  sma: ['SMA', [['n', 'Length', 50]], 0], ema: ['EMA', [['n', 'Length', 20]], 0], boll: ['Bollinger Bands', [['n', 'Length', 20], ['k', 'Width', 2]], 0], don: ['Donchian Channel', [['n', 'Length', 55]], 0], ichi: ['Ichimoku Cloud', [['a', 'Conversion', 9], ['b', 'Base', 26], ['s', 'Span B', 52], ['m', 'Shift', 26]], 0],
  vol: ['Volume', [], 1], rsi: ['RSI', [['n', 'Length', 14]], 1], macd: ['MACD', [['f', 'Fast', 12], ['s', 'Slow', 26], ['g', 'Signal', 9]], 1], kdj: ['KDJ', [['n', 'Length', 9]], 1], atr: ['ATR', [['n', 'Length', 14]], 1], rs: ['Strength vs S&P 500', [['n', 'Average', 50]], 1],
};
const TF = [['15m', '15m'], ['60m', '1h'], ['D', 'D'], ['W', 'W'], ['M', 'M']], TYPES = [['candle', 'Candles'], ['bar', 'Bars'], ['line', 'Line'], ['area', 'Area'], ['ha', 'Heikin Ashi']], COL = ['--s1', '--s2', '--s3', '--s4', '--s5', '--s7'];
let chart, main, draw, bands, cur, tool = null, items = [], root, markers = null, compare = null, seq = 0, ro;
export const pending = { markers: null }; // trade markers brought over from the Backtest page

export function render(el) {
  root = el; const c = st.set.chart;
  el.innerHTML = `<div class="chartpage"><section class="chartbox"><div class="bar">
    <form class="symform" role="search"><label class="sr" for="sym">Ticker</label><input id="sym" value="${esc(c.sym)}" autocomplete="off" spellcheck="false" placeholder="Ticker, e.g. NVDA"><div id="sugg" class="pop" hidden></div></form>
    <div class="seg" id="tf" role="group" aria-label="Timeframe">${TF.map(([k, n]) => `<button data-tf="${k}" aria-pressed="${c.tf === k}">${n}</button>`).join('')}</div>
    <label class="sr" for="ctype">Chart type</label><select id="ctype">${TYPES.map(([k, n]) => `<option value="${k}"${c.type === k ? ' selected' : ''}>${n}</option>`).join('')}</select>
    <div class="rel"><button id="indbtn" aria-expanded="false">Indicators</button><div id="indpop" class="pop wide" hidden></div></div>
    <button id="log" aria-pressed="${!!c.log}">Log</button><button id="mbg" aria-pressed="${!!c.macroBg}" title="Shade the background by macro regime">Macro shading</button>
    <form id="cmpf" class="cmp"><label class="sr" for="cmp">Compare with</label><input id="cmp" placeholder="Compare, e.g. SPY" autocomplete="off"></form>
    <button id="fit">Fit all</button><button id="sim">Paper trade</button></div>
    <div class="stage"><div class="tools" role="toolbar" aria-label="Drawing tools">${Object.entries({ '': ['Select', 0], ...TOOLS }).map(([k, [n]]) => `<button data-tool="${k}" title="${n}" aria-label="${n}" aria-pressed="${!k}">${ICON[k]}</button>`).join('')}<button id="del" title="Delete the selected drawing" aria-label="Delete the selected drawing">${ICON.x}</button></div>
    <div class="plot"><div id="legend" class="lg"></div><div id="lwc"></div><div id="cmsg" class="cmsg" hidden></div></div></div>
    <p class="src" id="csrc"></p></section>
    <aside class="watch"><div class="whead"><h2>Watchlist</h2><form id="addw"><label class="sr" for="addsym">Add to watchlist</label><input id="addsym" placeholder="Add ticker" autocomplete="off" spellcheck="false"><button>Add</button></form></div><div id="wl"></div></aside></div>`;
  $('#tf').onclick = (e) => { const k = e.target.dataset.tf; if (!k) return; c.tf = k; save('set'); $$('#tf button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tf === k)); load(); };
  $('#ctype').onchange = (e) => { c.type = e.target.value; save('set'); build(); };
  $('#log').onclick = (e) => { c.log = !c.log; e.target.setAttribute('aria-pressed', c.log); save('set'); scale(); };
  $('#mbg').onclick = (e) => { c.macroBg = !c.macroBg; e.target.setAttribute('aria-pressed', c.macroBg); save('set'); paintMacro(); };
  $('#fit').onclick = () => chart?.timeScale().fitContent();
  $('#sim').onclick = () => { st.ticket = { sym: c.sym }; location.hash = 'paper'; };
  $('#cmpf').onsubmit = (e) => { e.preventDefault(); compare = $('#cmp').value.trim().toUpperCase() || null; if (compare === cur?.sym) compare = null; build(true); };
  $('#indbtn').onclick = () => { const p = $('#indpop'); p.hidden = !p.hidden; $('#indbtn').setAttribute('aria-expanded', !p.hidden); if (!p.hidden) indMenu(); };
  $('.tools').onclick = (e) => { const b = e.target.closest('[data-tool]'); if (b) setTool(b.dataset.tool || null); };
  $('#del').onclick = removeSel; $('.symform').onsubmit = (e) => { e.preventDefault(); $('#sugg').hidden = true; go($('#sym').value); };
  $('#sym').onfocus = (e) => e.target.select(); $('#sym').oninput = debounce(async (e) => { const q = e.target.value.trim(), p = $('#sugg'); if (!q) { p.hidden = true; return; } try { const r = await api.search(q); if ($('#sym')?.value.trim() !== q) return; p.innerHTML = r.map((x) => `<button type="button" data-s="${esc(x.s)}"><b>${esc(x.s)}</b> <span>${esc(x.n)}</span><small>${esc(x.e)}</small></button>`).join('') || '<p>No matching ticker</p>'; p.hidden = false; } catch { p.hidden = true; } }, 250);
  $('#sugg').onclick = (e) => { const b = e.target.closest('[data-s]'); if (b) { $('#sugg').hidden = true; go(b.dataset.s); } };
  $('#addw').onsubmit = async (e) => { e.preventDefault(); const s = $('#addsym').value.trim().toUpperCase(); if (!s) return; if (st.watch.some((w) => w.sym === s)) return toast(`${s} is already on the watchlist`); try { await api.bars(s); } catch (x) { return toast(x.message, true); } st.watch.push({ sym: s }); save('watch'); $('#addsym').value = ''; await quotes(); };
  $('#wl').onclick = (e) => { const d = e.target.closest('[data-rm]'), r = e.target.closest('[data-sym]'); if (d) { st.watch = st.watch.filter((w) => w.sym !== d.dataset.rm); save('watch'); list(); } else if (r) go(r.dataset.sym); };
  document.addEventListener('keydown', keys); document.addEventListener('pointerdown', outside); list(); quotes(); load();
}
const ICON = Object.fromEntries(Object.entries({ '': '<path d="M5 3l12 9-5 1 3 6-2 1-3-6-4 3z"/>', h: '<path d="M3 12h18"/>', t: '<path d="M4 19L20 5"/><circle cx="4" cy="19" r="1.8"/><circle cx="20" cy="5" r="1.8"/>', f: '<path d="M3 5h18M3 10h18M3 14h18M3 19h18"/>', r: '<rect x="4" y="6" width="16" height="12"/>', x: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>' }).map(([k, v]) => [k, `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${v}</svg>`]));
export function destroy() { document.removeEventListener('keydown', keys); document.removeEventListener('pointerdown', outside); ro?.disconnect(); chart?.remove(); chart = main = draw = null; seq++; }
export function retheme() { if (chart) build(true); }
const outside = (e) => { for (const [p, b] of [['#indpop', '#indbtn'], ['#sugg', '.symform']]) { const x = $(p); if (x && !x.hidden && !x.contains(e.target) && !$(b).contains(e.target)) x.hidden = true; } };
const keys = (e) => { if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return; if (e.key === 'Delete' || e.key === 'Backspace') removeSel(); if (e.key === 'Escape') setTool(null); };
function go(s) { s = s.trim().toUpperCase(); if (!s) return; st.set.chart.sym = s; save('set'); $('#sym').value = s; load(); list(); }
async function quotes() { try { await loadQuotes(); list(); } catch { /* the chart works without quotes */ } }
function list() {
  const w = $('#wl'); if (!w) return; const r = st.macro && regime();
  w.innerHTML = `<table class="wt"><thead><tr><th>Ticker</th><th>Price</th><th>Change</th><th title="Rating after the macro adjustment">Adj.</th><th></th></tr></thead><tbody>${st.watch.map((x) => { const q = st.quotes[x.sym], eff = x.score != null && r?.mod != null ? x.score + r.mod : null; return `<tr class="${x.sym === st.set.chart.sym ? 'on' : ''}"><td><button class="lnk" data-sym="${esc(x.sym)}">${esc(x.sym)}</button></td><td>${num(q?.px)}</td><td class="${cls(q?.chg)}">${pct(q?.chg, 2, true)}</td><td title="${x.score != null ? `Raw rating ${x.score} (${esc(x.scoreDay || 'no date')})` : ''}">${eff ?? '—'}</td><td><button class="rm" data-rm="${esc(x.sym)}" aria-label="Remove ${esc(x.sym)}">×</button></td></tr>`; }).join('')}</tbody></table>`;
}
addEventListener('macro', () => { list(); if (chart) paintMacro(); }); // fill in adjusted ratings and shading when the macro score arrives after the page
function msg(t) { const m = $('#cmsg'); if (m) { m.hidden = !t; m.textContent = t || ''; } }
async function load() {
  const id = ++seq, c = st.set.chart; msg('Loading data…');
  try { const tf = c.tf, intr = tf === '15m' || tf === '60m', b = await api.bars(c.sym, intr ? tf : '1d'); if (id !== seq) return; const spx = intr || !c.ind.some((q) => q.t === 'rs') ? null : await api.bars('^GSPC').catch(() => null); if (id !== seq) return; cur = { b: resample(b, tf), intr, sym: c.sym, name: b.meta.name, info: b.info, spx }; msg(''); build();
    const i = b.info, last = b.d.at(-1); $('#csrc').innerHTML = `${esc(b.meta.name || c.sym)}, data from ${esc(i.source)}${intr ? '' : `, latest bar ${toISO(last)}`}. ${i.stale ? '<b class="warn">The source could not be reached, so this is older data. </b>' : ''}Prices are split adjusted, without dividends. Charts by <a href="https://www.tradingview.com/" target="_blank" rel="noopener">TradingView Lightweight Charts</a>.`;
  } catch (e) { if (id === seq) { msg(e.message); } }
}
const tOf = (d) => (cur.intr ? d : d * 86400);
function build(keep) {
  if (!cur) return; const c = st.set.chart, box = $('#lwc'), range = keep && chart ? chart.timeScale().getVisibleLogicalRange() : null; ro?.disconnect(); chart?.remove(); items = []; markers = null;
  const ink = cssv('--ink2'), grid = cssv('--line'), up = cssv('--up'), dn = cssv('--dn'), bg = cssv('--bg');
  chart = createChart(box, { width: box.clientWidth, height: box.clientHeight, layout: { background: { color: 'transparent' }, textColor: ink, fontSize: 12, attributionLogo: true, panes: { separatorColor: grid } }, grid: { vertLines: { color: grid }, horzLines: { color: grid } }, crosshair: { mode: CrosshairMode.Normal }, rightPriceScale: { borderColor: grid }, timeScale: { borderColor: grid, timeVisible: cur.intr, rightOffset: 6, minBarSpacing: 0.3 }, localization: { locale: 'en-US', dateFormat: 'yyyy-MM-dd' } });
  const b = cur.b, src = c.type === 'ha' ? I.heikin(b) : b, T = b.d.map(tOf), vals = (a, col) => a.map((v, i) => (v == null ? { time: T[i] } : col ? { time: T[i], value: v, color: col(v, i) } : { time: T[i], value: v }));
  const pf = { priceFormat: { type: 'price', precision: b.c.at(-1) < 5 ? 3 : 2, minMove: b.c.at(-1) < 5 ? 0.001 : 0.01 } };
  if (c.type === 'line' || c.type === 'area') { main = chart.addSeries(c.type === 'line' ? LineSeries : AreaSeries, { ...pf, lineWidth: 2, ...(c.type === 'line' ? { color: cssv('--s1') } : { lineColor: cssv('--s1'), topColor: alpha(cssv('--s1'), 0.3), bottomColor: alpha(cssv('--s1'), 0.02) }) }); main.setData(vals(b.c)); }
  else { main = chart.addSeries(c.type === 'bar' ? BarSeries : CandlestickSeries, c.type === 'bar' ? { ...pf, upColor: up, downColor: dn } : { ...pf, upColor: up, downColor: dn, borderUpColor: up, borderDownColor: dn, wickUpColor: up, wickDownColor: dn }); main.setData(T.map((t, i) => ({ time: t, open: src.o[i], high: src.h[i], low: src.l[i], close: src.c[i] }))); }
  let pane = 1, k = 0, ahead = 6; const line = (a, col, p = 0, o = {}) => { const s = chart.addSeries(LineSeries, { color: cssv(col), lineWidth: 1.5, priceLineVisible: false, lastValueVisible: p > 0, crosshairMarkerVisible: false, ...o }, p); s.setData(vals(a)); return s; };
  for (const q of c.ind) {
    if (compare && !IND[q.t][2]) continue; // comparing switches the pane to percent; averages and channels would each rebase to their own start and mislead, so skip them
    const col = COL[k % COL.length]; const it = { q, rows: [] }; items.push(it); const L = (n, a, cc, p, o) => { it.rows.push([n, a, cc]); return line(a, cc, p, o); };
    if (q.t === 'sma' || q.t === 'ema') { L(`${q.t.toUpperCase()} ${q.n}`, I[q.t](b.c, q.n), col); k++; }
    else if (q.t === 'boll') { const x = I.boll(b.c, q.n, q.k); L(`BB ${q.n} upper`, x.up, col); L('mid', x.mid, col, 0, { lineStyle: LineStyle.Dashed }); L('lower', x.low, col); k++; }
    else if (q.t === 'don') { L(`Donchian ${q.n} upper`, I.highest(b.h, q.n), col); L('lower', I.lowest(b.l, q.n), col); k++; }
    else if (q.t === 'ichi') { const x = I.ichimoku(b, q.a, q.b, q.s, q.m); L(`Ichimoku conv ${q.a}`, x.conv, '--s5'); L(`base ${q.b}`, x.base, '--s4'); it.rows.push(['span A', x.spanA, '--up'], ['span B', x.spanB, '--dn']); L('lagging', x.lag, '--s7', 0, { lineStyle: LineStyle.Dotted }); ahead = Math.max(ahead, x.off + 2); main.attachPrimitive(new Cloud(chart, main, x, { up, dn, upFill: alpha(up, 0.14), dnFill: alpha(dn, 0.14) })); }
    else { const p = pane++;
      if (q.t === 'vol') { it.rows.push(['Volume', b.v, null, big]); const s = chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false }, p); s.setData(vals(b.v, (_, i) => alpha(b.c[i] >= b.o[i] ? up : dn, 0.55))); }
      if (q.t === 'rsi') { const s = L(`RSI ${q.n}`, I.rsi(b.c, q.n), '--s7', p); for (const v of [30, 70]) s.createPriceLine({ price: v, color: ink, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false }); }
      if (q.t === 'macd') { const x = I.macd(b.c, q.f, q.s, q.g), s = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, p); s.setData(vals(x.hist, (v) => alpha(v >= 0 ? up : dn, 0.6))); L('DIF', x.dif, '--s1', p); L('DEA', x.dea, '--s2', p); it.rows.push(['hist', x.hist, null]); }
      if (q.t === 'kdj') { const x = I.kdj(b, q.n); L('K', x.k, '--s1', p); L('D', x.d, '--s2', p); L('J', x.j, '--s5', p); }
      if (q.t === 'atr') L(`ATR ${q.n}`, I.atr(b, q.n), '--s3', p);
      if (q.t === 'rs') rel(q, p, it, L);
    }
  }
  if (ahead > 6) chart.timeScale().applyOptions({ rightOffset: ahead });
  chart.panes().forEach((p, i) => p.setStretchFactor(i ? 1 : 4));
  const dc = { h: cssv('--s2'), t: cssv('--s1'), f: cssv('--s7'), r: cssv('--s3'), bg }; draw = new Drawings(chart, main, dc); draw.times = T; draw.items = (st.draw[cur.sym] || []).map((d) => ({ k: d.k, p: d.p.map(([t, p]) => [cur.intr ? t : Math.floor(t / 86400) * 86400, p]) })); main.attachPrimitive(draw);
  bands = new Bands(chart); main.attachPrimitive(bands); paintMacro(); scale(); if (compare) addCompare(T, line);
  const h = st.pf.holdings.find((x) => x.sym === cur.sym); if (h?.cost) { main.createPriceLine({ price: h.cost, color: cssv('--s2'), lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'cost' }); main.createPriceLine({ price: h.cost * (1 - rules().lossReview), color: dn, lineWidth: 1, lineStyle: LineStyle.Dotted, title: `−${Math.round(rules().lossReview * 100)}% review` }); }
  if (!cur.intr) { // backtest trades and paper fills together, sorted by time
    const mk = (fills, tag) => fills.map((f) => { const i = idxLE(b.d, f.d); return i < 0 ? null : { time: T[i], position: f.side === 'B' ? 'belowBar' : 'aboveBar', shape: f.side === 'B' ? 'arrowUp' : 'arrowDown', color: f.side === 'B' ? up : dn, text: tag + (f.side === 'B' ? 'Buy' : 'Sell') }; }).filter(Boolean);
    const all = [...(pending.markers?.sym === cur.sym ? mk(pending.markers.fills, '') : []), ...mk(st.paper?.fills.filter((f) => f.sym === cur.sym) || [], 'Paper ')].sort((x, y) => x.time - y.time); if (all.length) markers = createSeriesMarkers(main, all);
    const q = st.acct?.rows.find((x) => x.sym === cur.sym); if (q) main.createPriceLine({ price: q.avg, color: cssv('--s7'), lineWidth: 1, lineStyle: LineStyle.Dashed, title: 'paper cost' });
  }
  chart.subscribeCrosshairMove((e) => { legendAt(e.logical); if (draw.draft && e.point) { const q = draw.at(e.point.x, e.point.y); if (q) { draw.draft.p[1] = q; draw.update(); } } });
  chart.subscribeClick(click); drag(box); legendAt(null);
  if (range) { const n = T.length; if (keep === 'ahead' && range.to > n - 1 && range.to < n + ahead) range.to = n + ahead; chart.timeScale().setVisibleLogicalRange(range); } else { const n = T.length; chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - (cur.intr ? 200 : c.tf === 'D' ? 252 : 200)), to: n + ahead }); }
  ro = new ResizeObserver(() => chart?.resize(box.clientWidth, box.clientHeight)); ro.observe(box);
}
function scale() { const c = st.set.chart; chart?.priceScale('right').applyOptions({ mode: compare ? PriceScaleMode.Percentage : c.log ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal }); }
function rel(q, p, it, L) { if (!cur.spx) { L('Relative strength (no S&P data)', cur.b.d.map(() => null), '--s1', p); return; } const g = resample(cur.spx, st.set.chart.tf), m = new Map(g.d.map((d, i) => [d, g.c[i]])), a = cur.b.d.map((d, i) => { const y = m.get(d); return y ? cur.b.c[i] / y * 1000 : null; }); L('Relative strength', a, '--s1', p); L(`average ${q.n}`, I.sma(a, q.n), '--s2', p); }
async function addCompare(T, line) { const id = seq, my = chart; try { const b = resample(await api.bars(compare, cur.intr ? st.set.chart.tf : '1d'), st.set.chart.tf); if (id !== seq || chart !== my) return; const a = cur.b.d.map((d) => { const i = idxLE(b.d, d); return i < 0 ? null : b.c[i]; }); line(a, '--s2', 0, { title: compare, lastValueVisible: true, lineWidth: 2 }); items.push({ q: {}, rows: [[compare, a, '--s2']] }); scale(); } catch (e) { toast(e.message, true); compare = null; } }
let hist; async function paintMacro() {
  if (!bands) return; if (!st.set.chart.macroBg || cur.intr) { bands.list = []; bands.req?.(); return; }
  const my = bands; try { hist ||= weeklyHistory(await api.macroSeries(), (await api.macroSeries()).GSPC.d); if (my !== bands) return; const col = { on: '--up', bull: '--up', neutral: '--s4', bear: '--dn', off: '--dn' }, op = { on: 0.16, bull: 0.09, neutral: 0.07, bear: 0.09, off: 0.18 }, d = cur.b.d, out = []; for (const e of hist) { const a = idxLE(d, e.day) + 1, l = out.at(-1); if (l) l.b = a; if (!l || l.k !== e.regime) out.push({ k: e.regime, a, b: d.length, c: alpha(cssv(col[e.regime]), op[e.regime]) }); else l.b = d.length; } if (out.length) out.at(-1).b = d.length; bands.list = out; bands.req?.(); } catch (e) { toast('Macro history unavailable: ' + e.message, true); }
}
function legendAt(l) {
  const e = $('#legend'); if (!e || !cur) return; const b = cur.b, n = b.d.length, i = l == null ? n - 1 : Math.max(0, Math.min(n - 1, Math.round(l))), g = i ? b.c[i] / b.c[i - 1] - 1 : null, k = b.c[i] < 5 ? 3 : 2;
  e.innerHTML = `<div><b>${esc(cur.sym)}</b> <span>${cur.intr ? new Date(b.d[i] * 1000).toISOString().slice(0, 16).replace('T', ' ') : toISO(b.d[i])}</span> O ${num(b.o[i], k)} H ${num(b.h[i], k)} L ${num(b.l[i], k)} C <b>${num(b.c[i], k)}</b> <b class="${cls(g)}">${pct(g, 2, true)}</b></div>` + items.map((t) => `<div>${t.rows.map(([nm, a, c, f]) => `${c ? `<i style="background:var(${c})"></i>` : ''}${esc(nm)} ${a[i] == null ? '—' : f ? f(a[i]) : num(a[i])}`).join('&ensp;')}</div>`).join('');
}
function indMenu() {
  const p = $('#indpop'), c = st.set.chart; p.innerHTML = `<div class="indlist">${c.ind.map((q, i) => `<div class="indrow"><span>${IND[q.t][0]}</span>${IND[q.t][1].map(([k, n]) => `<label>${n}<input type="number" min="1" max="500" step="any" data-i="${i}" data-k="${k}" value="${q[k]}"></label>`).join('')}<button data-off="${i}" aria-label="Remove ${IND[q.t][0]}">×</button></div>`).join('') || '<p>No indicators yet</p>'}</div><h3>Add</h3><div class="chips">${Object.entries(IND).map(([k, v]) => `<button data-add="${k}">${v[0]}</button>`).join('')}</div>`;
  p.onclick = (e) => { const a = e.target.dataset.add, o = e.target.dataset.off; if (a) { if (IND[a][2] && c.ind.filter((q) => IND[q.t][2]).length >= 4) return toast('At most 4 lower panes. Remove one first', true); c.ind.push({ t: a, ...Object.fromEntries(IND[a][1].map(([k, , d]) => [k, d])) }); } else if (o != null) c.ind.splice(+o, 1); else return; save('set'); if (a === 'rs' && !cur?.spx && !cur?.intr) load(); else build(a === 'ichi' ? 'ahead' : true); indMenu(); };
  p.onchange = (e) => { const { i, k } = e.target.dataset, v = +e.target.value; if (i == null || !(v > 0)) return; c.ind[i][k] = k === 'k' ? v : Math.round(v); save('set'); build(true); };
}
function setTool(t) { tool = t; if (draw) { draw.draft = null; draw.sel = -1; draw.update(); } $$('.tools [data-tool]').forEach((b) => b.setAttribute('aria-pressed', (b.dataset.tool || null) === t)); $('#lwc').classList.toggle('drawing', !!t); }
function store() { st.draw[cur.sym] = draw.items; if (!draw.items.length) delete st.draw[cur.sym]; save('draw'); }
function removeSel() { if (draw?.sel >= 0) { draw.items.splice(draw.sel, 1); draw.sel = -1; draw.update(); store(); } else if (draw) toast('Click the drawing you want to delete first'); }
function click(e) {
  if (!e.point || (e.paneIndex ?? 0) !== 0) return; const q = draw.at(e.point.x, e.point.y); if (!tool) { const h = draw.hit(e.point.x, e.point.y); draw.sel = h ? h.i : -1; draw.update(); return; } if (!q) return;
  if (draw.draft) draw.draft.p[1] = q; else draw.draft = { k: tool, p: TOOLS[tool][1] === 1 ? [q] : [q, q], n: 0 };
  if (++draw.draft.n >= TOOLS[tool][1]) { const { k, p } = draw.draft; draw.items.push({ k, p }); draw.draft = null; setTool(null); draw.sel = draw.items.length - 1; store(); } draw.update();
}
function drag(box) {
  let g = null; const xy = (e) => { const r = box.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  box.onpointerdown = (e) => { if (tool || !draw || draw.sel < 0) return; const [x, y] = xy(e), h = draw.hit(x, y); if (!h || h.i !== draw.sel) return; g = { h: h.h, from: draw.at(x, y), p: structuredClone(draw.items[h.i].p) }; chart.applyOptions({ handleScroll: false, handleScale: false }); box.setPointerCapture(e.pointerId); };
  box.onpointermove = (e) => { if (!g) return; const q = draw.at(...xy(e)); if (!q) return; const d = draw.items[draw.sel]; if (g.h >= 0) d.p[g.h] = d.k === 'h' ? [d.p[0][0], q[1]] : q; else d.p = g.p.map(([t, p]) => [t + q[0] - g.from[0], p + q[1] - g.from[1]]); draw.update(); };
  box.onpointerup = box.onpointercancel = () => { if (!g) return; g = null; chart.applyOptions({ handleScroll: true, handleScale: true }); store(); };
}
export const _test = { get chart() { return chart; }, get draw() { return draw; }, get items() { return items; }, get bands() { return bands; }, click, setTool };
