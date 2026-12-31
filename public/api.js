import { DEMO } from './config.js';
import { parseBars, parseFred, cutBars, closes, cutSeries } from './core/parse.js';
import { MACRO_SERIES, prepare, evaluate } from './core/macro.js';
import { lastClosedDay, toDay } from './core/util.js';

const memo = new Map(), born = new Map(), once = (k, f) => { if (!memo.has(k)) born.set(k, Date.now()); if (!memo.has(k)) { const p = f().catch((e) => { memo.delete(k); throw e; }); memo.set(k, p); } return memo.get(k); };
let slots = 5; const wait = [];
async function limit(f) { if (!slots) await new Promise((r) => wait.push(r)); else slots--; try { return await f(); } finally { const n = wait.shift(); if (n) n(); else slots++; } }
async function get(u) { const r = await limit(() => fetch(u)); if (r.status === 401) { location.reload(); throw new Error('Session expired'); } if (!r.ok) { let m = `HTTP ${r.status}`; try { m = (await r.json()).error || m; } catch { /* not JSON */ } throw new Error(m); } return r; }

export const demoIndex = () => once('idx', async () => (await get('data/index.json')).json());
export const lastDay = async () => (DEMO ? toDay((await demoIndex()).asof) : lastClosedDay());

/** Prices. Bars carry info: {source, at, stale} */
export const bars = (sym, tf = '1d', closed = 0) => once(`b|${sym}|${tf}|${closed}`, async () => {
  if (DEMO) {
    if (tf !== '1d') throw new Error('The preview only has daily bars. Intraday bars work once deployed');
    const ix = await demoIndex(); if (!ix.series[sym]) throw new Error(`The preview has no data for ${sym}. A deployed copy can load any US ticker`);
    const b = parseBars(await (await get(`data/${sym.replace('^', '_')}.json`)).text(), sym); return { ...b, info: { source: 'Yahoo snapshot', at: 0, stale: false } };
  }
  const r = await get(`/api/bars?symbol=${encodeURIComponent(sym)}&tf=${tf}${closed ? `&closed=${closed}` : ''}`), b = parseBars(await r.text(), sym, tf !== '1d');
  return { ...b, symbol: sym, info: { source: decodeURIComponent(r.headers.get('x-source') || ''), at: +r.headers.get('x-at'), stale: r.headers.get('x-stale') === '1' } };
});
/** Paper trading needs fresh prices: drop page cache older than 5 minutes */
export const renew = (sym, tf = '1d') => { const k = `b|${sym}|${tf}|0`; if (Date.now() - (born.get(k) || 0) > 5 * 60e3) memo.delete(k); };
/** Closed daily bars only, for sizing and backtests */
export const closedBars = async (sym) => { const d = await lastDay(); return cutBars(await bars(sym, '1d', DEMO ? 0 : d), d); };
export const fred = (id) => once(`f|${id}`, async () => parseFred(await (await get(DEMO ? `data/${id}.csv` : `/api/fred?id=${id}`)).text()));
export const macroSeries = () => once('ms', async () => { const o = {}, d = await lastDay(); await Promise.all(Object.entries(MACRO_SERIES).map(async ([k, s]) => { o[k] = cutSeries(s.src === 'fred' ? await fred(s.id) : closes(await bars(s.id, '1d', DEMO ? 0 : d)), d); })); return o; });

/** The semiconductor freeze only needs SOX, no need to wait for all six items */
export const soxCloses = async () => closes(await closedBars('^SOX'));

/** Recent macro readings, newest first. Deployed: the daily log kept by the server. Preview: computed on the spot. */
export const macroLog = () => once('ml', async () => {
  if (!DEMO) try { const j = await (await get('/api/macro')).json(), l = j.log.filter((e) => e.complete); if (l.length) return l; } catch { /* the server could not compute it (free-plan CPU limit, for example), so compute in the browser */ }
  const s = await macroSeries(), p = prepare(s), d = s.GSPC.d.slice(-60); return d.map((x) => evaluate(p, x)).filter((e) => e.complete).reverse();
});
export async function refreshMacro() { memo.delete('ml'); if (!DEMO) { const r = await fetch('/api/macro', { method: 'POST' }); if (!r.ok) throw new Error('Update failed'); const j = await r.json(); if (j.update?.errors?.length) throw new Error('Some data could not be loaded: ' + j.update.errors.join('; ')); } return macroLog(); }

/** Quotes: {sym:{px, prev, chg}}. Fast endpoint first, daily bars fill the gaps */
export async function quotes(syms) {
  const o = {};
  const parts = []; for (let i = 0; i < syms.length; i += 20) parts.push(syms.slice(i, i + 20)); // upstream takes at most 20 at a time
  if (!DEMO) for (const part of parts) try { const j = await (await get('/api/quotes?symbols=' + part.map(encodeURIComponent).join(','))).json(); for (const r of j.spark?.result || []) { const x = r.response?.[0], c = (x?.indicators?.quote?.[0]?.close || []), px = x?.meta?.regularMarketPrice; if (px == null) continue; const day = (t) => Math.floor((t + x.meta.gmtoffset) / 86400), last = day(x.meta.regularMarketTime), pv = c.filter((v, i) => v != null && day(x.timestamp[i]) < last).at(-1); o[r.symbol] = { px, prev: pv, chg: pv ? px / pv - 1 : null, at: x.meta.regularMarketTime }; } } catch { /* fall back to daily bars */ }
  await Promise.all(syms.filter((s) => !o[s]).map(async (s) => { try { const b = await bars(s), n = b.c.length - 1; o[s] = { px: b.c[n], prev: b.c[n - 1], chg: b.c[n] / b.c[n - 1] - 1, day: b.d[n] }; } catch { /* leave empty */ } }));
  return o;
}
export async function search(q) {
  if (!DEMO) return (await get('/api/search?q=' + encodeURIComponent(q))).json();
  const ix = await demoIndex(), u = q.toUpperCase(); return Object.entries(ix.series).filter(([s, v]) => v.kind === 'bars' && (s.includes(u) || v.name.toUpperCase().includes(u))).slice(0, 8).map(([s, v]) => ({ s, n: v.name, t: '', e: '' }));
}

// ---- user state: D1 when deployed (versioned to avoid overwrites), browser storage in the preview
const vers = {};
export async function loadState(key) { if (DEMO) { try { return JSON.parse(localStorage.getItem('desk:' + key)); } catch { return null; } } const j = await (await get('/api/state/' + encodeURIComponent(key))).json(); vers[key] = j.ver; return j.value; }
export async function saveState(key, v) {
  if (DEMO) { try { localStorage.setItem('desk:' + key, JSON.stringify(v)); } catch { /* browser storage blocked */ } return; }
  const r = await fetch('/api/state/' + encodeURIComponent(key), { method: 'PUT', headers: { 'if-match': String(vers[key] || 0) }, body: JSON.stringify(v) });
  const j = await r.json(); if (r.status === 409) { vers[key] = j.ver; throw new Error('These settings were changed in another window. Refresh the page and try again'); } if (!r.ok) throw new Error(j.error || 'Save failed'); vers[key] = j.ver;
}
