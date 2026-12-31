// Single-user password login. The password is the Cloudflare secret APP_PASSWORD; if missing or too short, the whole site refuses access.
const enc = new TextEncoder(), COOKIE = '__Host-desk', DAYS = 30;
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function hmac(env, msg) { const k = await crypto.subtle.importKey('raw', enc.encode('desk-v1|' + env.APP_PASSWORD), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return hex(await crypto.subtle.sign('HMAC', k, enc.encode(msg))); }
/** Compare HMACs of both strings to avoid timing leaks */
async function same(env, a, b) { const [x, y] = await Promise.all([hmac(env, 'cmp|' + a), hmac(env, 'cmp|' + b)]); let d = 0; for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i); return d === 0; }
export const configured = (env) => typeof env.APP_PASSWORD === 'string' && env.APP_PASSWORD.length >= 12;

export async function authed(req, env) {
  const bearer = req.headers.get('authorization');
  if (bearer?.startsWith('Bearer ')) return (await allowed(env, req)) && (await same(env, bearer.slice(7), env.APP_PASSWORD) || (await fail(env, req), false));
  const m = (req.headers.get('cookie') || '').match(new RegExp(COOKIE + '=(\\d+)\\.([0-9a-f]{64})'));
  return !!m && +m[1] > Date.now() && same(env, m[2], await hmac(env, 'session|' + m[1]));
}
const WIN = 15 * 60e3, ipOf = (r) => r.headers.get('cf-connecting-ip') || 'local';
async function allowed(env, req) {
  const r = await env.DB.prepare('SELECT SUM(CASE WHEN ip=? THEN 1 ELSE 0 END) a, COUNT(*) b FROM fails WHERE at>?').bind(ipOf(req), Date.now() - WIN).first();
  return (r?.a || 0) < 8 && (r?.b || 0) < 60;
}
async function fail(env, req) { await env.DB.batch([env.DB.prepare('INSERT INTO fails(ip,at) VALUES(?,?)').bind(ipOf(req), Date.now()), env.DB.prepare('DELETE FROM fails WHERE at<?').bind(Date.now() - 864e5)]); }

export async function login(req, env) {
  if (!(await allowed(env, req))) return page('Too many attempts. Try again in 15 minutes.', 429);
  const pw = (await req.formData()).get('password');
  if (typeof pw !== 'string' || !(await same(env, pw, env.APP_PASSWORD))) { await fail(env, req); return page('Wrong password.', 401); }
  const exp = Date.now() + DAYS * 864e5;
  return new Response(null, { status: 303, headers: { location: '/', 'set-cookie': `${COOKIE}=${exp}.${await hmac(env, 'session|' + exp)}; Path=/; Max-Age=${DAYS * 86400}; HttpOnly; Secure; SameSite=Strict` } });
}
export const logout = () => new Response(null, { status: 303, headers: { location: '/', 'set-cookie': `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict` } });

export function page(msg = '', status = 200, form = true) {
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Trade Desk</title><style>:root{color-scheme:light dark}body{font:16px/1.6 system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;background:light-dark(#fff,#0b1726);color:light-dark(#10223a,#e8eef6)}form{width:min(320px,88vw);display:grid;gap:12px}h1{font-size:26px;margin:0}input,button{font:inherit;padding:11px 12px;border-radius:8px;border:1px solid light-dark(#b9c6d4,#38506c);background:transparent;color:inherit}button{background:#1f6fb8;color:#fff;border:0;font-weight:600}p{margin:0;color:light-dark(#b3261e,#ff9a8f)}</style><form method="post" action="/api/login"><h1>Trade Desk</h1>${msg ? `<p role="alert">${msg}</p>` : ''}${form ? '<label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required autofocus><button>Enter</button>' : ''}</form></html>`, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}
