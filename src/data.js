// Loading prices: D1 cache -> Yahoo -> Tiingo (optional, needs a key) -> stale cache -> bundled snapshot. Text is passed through and parsed in the browser to save Worker CPU.
import { lastClosedDay } from '../public/core/util.js';
const UA = { 'user-agent': 'Mozilla/5.0 (personal dashboard)' }, TF = { '1d': { iv: '1d', from: 631152000 }, '60m': { iv: '60m', range: '730d' }, '15m': { iv: '15m', range: '60d' } };
export const SYM = /^[A-Z0-9^][A-Z0-9.\-=]{0,14}$/, FRED = new Set(['BAMLH0A0HYM2', 'T10Y2Y', 'T10Y3M', 'DGS3MO', 'DGS10', 'DGS2', 'BAMLC0A0CM', 'NASDAQSOX', 'SP500', 'VIXCLS', 'VXVCLS']);
const inSession = (now) => { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(now)), g = (t) => p.find((x) => x.type === t).value, m = (+g('hour') % 24) * 60 + +g('minute'); return !['Sat', 'Sun'].includes(g('weekday')) && m >= 565 && m < 975; };
/** For closed daily bars, anything fetched after the latest close is good enough; no refetching during the session */
export const closedFresh = (at, now) => lastClosedDay(at) === lastClosedDay(now);
const fredFresh = (at, now) => now - at < 6 * 36e5; // FRED updates once a day and one fetch can take over ten seconds
export const isFresh = (at, now, session = inSession(now)) => now - at < 5 * 60e3 || (!session && lastClosedDay(at) === lastClosedDay(now));

async function get(url, ms, headers = UA) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(ms) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.text();
}
export const readCache = (env, key) => env.DB.prepare('SELECT body,source,at FROM series WHERE key=?').bind(key).first();
export async function writeCache(env, key, body, source, at = Date.now()) {
  if (body.length > 1_900_000) return; // a D1 value is limited to 2 MB
  await env.DB.prepare('INSERT INTO series(key,body,source,at) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET body=excluded.body,source=excluded.source,at=excluded.at').bind(key, body, source, at).run();
}
const yahooURL = (s, t) => `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?interval=${t.iv}&includeAdjustedClose=true&${t.range ? `range=${t.range}` : `period1=${t.from}&period2=${Math.floor(Date.now() / 1000)}`}`;

async function load(env, key, tries, snap, fresh = isFresh, now = Date.now()) {
  const c = await readCache(env, key); if (c && fresh(c.at, now)) return { body: c.body, source: c.source, at: c.at };
  const errs = [];
  for (const [source, f] of tries) { try { const body = await f(), w = writeCache(env, key, body, source, now); if (env.later) env.later(w.catch((e) => console.error('cache write failed', e))); else await w; return { body, source, at: now }; } catch (e) { errs.push(`${source}: ${e.message}`); } }
  if (c) return { body: c.body, source: c.source, at: c.at, stale: true, err: errs.join('; ') };
  if (snap && env.ASSETS) { const r = await env.ASSETS.fetch(new Request('https://assets.local/data/' + snap)); if (r.ok) return { body: await r.text(), source: 'Bundled snapshot', at: 0, stale: true, err: errs.join('; ') }; }
  throw new Error('Could not load data: ' + (errs.join('; ') || 'no source available'));
}
export function bars(env, sym, tf = '1d', closed = false) {
  const t = TF[tf]; if (!t || !SYM.test(sym)) throw new Error('Invalid symbol or timeframe');
  const tries = [['Yahoo', async () => { const b = await get(yahooURL(sym, t), 12000); if (!b.startsWith('{"chart"') || b.includes('"result":null')) throw new Error('no data'); return b; }]];
  if (env.TIINGO_TOKEN && tf === '1d' && !/[\^=]/.test(sym)) tries.push(['Tiingo', async () => { const b = await get(`https://api.tiingo.com/tiingo/daily/${encodeURIComponent(sym.replace('.', '-'))}/prices?startDate=1990-01-01&format=json`, 20000, { authorization: 'Token ' + env.TIINGO_TOKEN }); if (!b.startsWith('[{')) throw new Error('no data'); return b; }]);
  return load(env, `b|${sym}|${tf}`, tries, tf === '1d' ? sym.replace('^', '_') + '.json' : null, closed && tf === '1d' ? closedFresh : isFresh);
}
/** FRED hangs on browser-like user agents, so use a plain one */
export function fred(env, id) {
  if (!FRED.has(id)) throw new Error('Unsupported FRED series');
  return load(env, `f|${id}`, [['FRED', async () => { const b = await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=1990-01-01`, 60000, { 'user-agent': 'curl/8.5.0' }); if (!/^(observation_date|DATE)/.test(b)) throw new Error('response is not CSV'); return b; }]], `${id}.csv`, fredFresh);
}
export async function quotes(syms) { return get(`https://query1.finance.yahoo.com/v7/finance/spark?symbols=${syms.map(encodeURIComponent).join(',')}&range=5d&interval=1d`, 10000); }
export async function search(q) { const j = JSON.parse(await get(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0`, 8000)); return (j.quotes || []).filter((x) => x.symbol && SYM.test(x.symbol)).map((x) => ({ s: x.symbol, n: x.longname || x.shortname || '', t: x.typeDisp || '', e: x.exchDisp || '' })); }
/** The macro score needs about 14 months, so fetch short series: smaller and lighter on CPU */
export async function macroRaw(env, id, src) {
  const from = Math.floor(Date.now() / 1000) - 430 * 86400;
  if (src === 'fred') { try { const b = await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${new Date(from * 1000).toISOString().slice(0, 10)}`, 60000, { 'user-agent': 'curl/8.5.0' }); if (/^(observation_date|DATE)/.test(b)) return b; } catch { /* fall back to the cache */ } return (await fred(env, id)).body; }
  try { return await get(yahooURL(id, { iv: '1d', from }), 12000); } catch { return (await bars(env, id)).body; }
}
