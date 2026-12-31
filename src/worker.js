import { authed, configured, login, logout, page } from './auth.js';
import { bars, fred, quotes, search, macroRaw, writeCache, SYM } from './data.js';
import { parseBars, parseFred, closes, cutSeries } from '../public/core/parse.js';
import { MACRO_SERIES, prepare, evaluate } from '../public/core/macro.js';
import { lastClosedDay } from '../public/core/util.js';

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const series = (r, age = 0) => new Response(r.body, { headers: { 'content-type': r.body[0] === '{' || r.body[0] === '[' ? 'application/json' : 'text/csv', 'cache-control': age && !r.stale ? `private, max-age=${age}` : 'no-store', 'x-source': encodeURIComponent(r.source), 'x-at': String(r.at), 'x-stale': r.stale ? '1' : '0' } });
const CSP = "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";
function harden(r) { const x = new Response(r.body, r); x.headers.set('content-security-policy', CSP); x.headers.set('x-content-type-options', 'nosniff'); x.headers.set('referrer-policy', 'same-origin'); x.headers.set('strict-transport-security', 'max-age=31536000'); x.headers.set('x-robots-tag', 'noindex'); return x; }

const ready = new WeakMap(); // tables are created on first use, no separate migration
const schema = (env) => { if (!ready.has(env.DB)) ready.set(env.DB, env.DB.batch(['CREATE TABLE IF NOT EXISTS series(key TEXT PRIMARY KEY, body TEXT NOT NULL, source TEXT, at INTEGER)', 'CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY, body TEXT NOT NULL, ver INTEGER NOT NULL)', 'CREATE TABLE IF NOT EXISTS macro_log(day INTEGER PRIMARY KEY, total INTEGER, complete INTEGER, at INTEGER, body TEXT)', 'CREATE TABLE IF NOT EXISTS fails(ip TEXT, at INTEGER)', 'CREATE INDEX IF NOT EXISTS fails_at ON fails(at)'].map((s) => env.DB.prepare(s))).catch((e) => { ready.delete(env.DB); throw e; })); return ready.get(env.DB); };

/** Score each trading day of the last 35 days and log it. Complete records are never overwritten, so the log keeps what was visible at the time. */
export async function updateMacro(env, now = Date.now()) {
  await schema(env); const last = lastClosedDay(now), data = {}, errs = [];
  await Promise.all(Object.entries(MACRO_SERIES).map(async ([k, s]) => { try { const t = await macroRaw(env, s.id, s.src); data[k] = cutSeries(s.src === 'fred' ? parseFred(t) : closes(parseBars(t, s.id)), last); } catch (e) { errs.push(`${s.id}: ${e.message}`); } }));
  const cal = (data.GSPC || data.DXY)?.d.filter((d) => d > last - 35) || [], p = prepare(data), st = [];
  const done = new Set((await env.DB.prepare('SELECT day FROM macro_log WHERE complete=1 AND day>?').bind(last - 35).all()).results.map((r) => r.day)); // only fill missing days, to save CPU
  for (const d of cal) { if (done.has(d)) continue; const e = evaluate(p, d); st.push(env.DB.prepare('INSERT INTO macro_log(day,total,complete,at,body) VALUES(?,?,?,?,?) ON CONFLICT(day) DO UPDATE SET total=excluded.total,complete=excluded.complete,at=excluded.at,body=excluded.body WHERE macro_log.complete=0').bind(d, e.total, e.complete ? 1 : 0, now, JSON.stringify(e))); }
  if (st.length) await env.DB.batch(st);
  return { days: st.length, errors: errs };
}

async function api(req, env, url) {
  const p = url.pathname, q = url.searchParams, m = req.method;
  if (p === '/api/logout' && m === 'POST') return logout();
  if (p === '/api/bars') { const cl = /^\d{5}$/.test(q.get('closed') || ''); return series(await bars(env, (q.get('symbol') || '').toUpperCase(), q.get('tf') || '1d', cl), cl ? 10800 : 0); } // closed carries the latest closed day, so the URL changes daily and browser caches never cross days
  if (p === '/api/fred') return series(await fred(env, q.get('id') || ''), 3600);
  if (p === '/api/quotes') { const s = (q.get('symbols') || '').split(',').filter((x) => SYM.test(x)).slice(0, 20); return new Response(await quotes(s), { headers: { 'content-type': 'application/json', 'cache-control': 'private, max-age=60' } }); }
  if (p === '/api/search') return json(await search((q.get('q') || '').slice(0, 30)));
  if (p === '/api/macro') {
    const row = await env.DB.prepare('SELECT day,at,complete FROM macro_log ORDER BY day DESC LIMIT 1').first(), last = lastClosedDay(); let up = null;
    if (m === 'POST' || !row || (row.day < last && Date.now() - row.at > 36e5)) up = await updateMacro(env);
    const r = await env.DB.prepare('SELECT day,at,body FROM macro_log ORDER BY day DESC LIMIT 60').all(); return json({ log: r.results.map((x) => ({ ...JSON.parse(x.body), at: x.at })), update: up });
  }
  if (p.startsWith('/api/state/')) {
    const key = decodeURIComponent(p.slice(11)); if (!/^[\w^.\-=:]{1,40}$/.test(key)) return json({ error: 'Invalid key' }, 400);
    const cur = await env.DB.prepare('SELECT body,ver FROM state WHERE key=?').bind(key).first();
    if (m === 'GET') return json({ value: cur ? JSON.parse(cur.body) : null, ver: cur?.ver || 0 });
    if (m === 'PUT') {
      const t = await req.text(); if (t.length > 400000) return json({ error: 'Too large' }, 413); JSON.parse(t); const ver = +(req.headers.get('if-match') || 0);
      const r = cur ? await env.DB.prepare('UPDATE state SET body=?,ver=ver+1 WHERE key=? AND ver=?').bind(t, key, ver).run() : ver ? { meta: { changes: 0 } } : await env.DB.prepare('INSERT OR IGNORE INTO state(key,body,ver) VALUES(?,?,1)').bind(key, t).run();
      return r.meta.changes ? json({ ver: ver + 1 }) : json({ error: 'Changed in another window', value: cur ? JSON.parse(cur.body) : null, ver: cur?.ver || 0 }, 409);
    }
  }
  if (p === '/api/push' && m === 'POST') { // used by the local push script
    const s = q.get('symbol') || '', id = q.get('fred'), t = await req.text(); if (id ? !/^[A-Z0-9]{3,20}$/.test(id) : !SYM.test(s)) return json({ error: 'Invalid symbol' }, 400);
    if (id) parseFred(t); else parseBars(t, s); await writeCache(env, id ? `f|${id}` : `b|${s}|1d`, t, id ? 'FRED (pushed)' : 'Yahoo (pushed)'); return json({ ok: true });
  }
  return json({ error: 'No such endpoint' }, 404);
}

export default {
  async fetch(req, env0, ctx) {
    const env = ctx?.waitUntil ? { ...env0, later: (p) => ctx.waitUntil(p) } : env0; // write the cache after responding
    try {
      if (!configured(env)) return harden(page('No password set. Set APP_PASSWORD (at least 12 characters) first, then refresh.', 503, false));
      const url = new URL(req.url), write = !['GET', 'HEAD'].includes(req.method), origin = req.headers.get('origin');
      if (write && origin && origin !== url.origin) return harden(json({ error: 'Wrong origin' }, 403));
      await schema(env);
      if (url.pathname === '/api/login' && req.method === 'POST') return harden(await login(req, env));
      if (!(await authed(req, env))) return harden(url.pathname.startsWith('/api/') ? json({ error: 'Please log in' }, 401) : page('', 401));
      if (url.pathname.startsWith('/api/')) { try { return harden(await api(req, env, url)); } catch (e) { return harden(json({ error: e.message }, 502)); } }
      return harden(await env.ASSETS.fetch(req));
    } catch (e) { console.error(e); return harden(json({ error: 'Server error' }, 500)); }
  },
  async scheduled(_ev, env, ctx) { ctx.waitUntil(updateMacro(env).then((r) => console.log('macro score updated', JSON.stringify(r)))); },
};
