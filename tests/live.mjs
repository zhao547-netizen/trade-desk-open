// Online check: real Worker code + real upstream (Yahoo, FRED) + real front end. Usage: node tests/live.mjs
import w from '../src/worker.js';
import { fakeD1, fakeAssets } from './harness.mjs';
import { open } from './dom.mjs';
const up = globalThis.fetch, pub = new URL('../public', import.meta.url).pathname, U = 'https://desk.example', calls = [];
const env = { APP_PASSWORD: 'local test password', DB: fakeD1(), ASSETS: fakeAssets(pub) };
const lr = await w.fetch(new Request(U + '/api/login', { method: 'POST', body: new URLSearchParams({ password: env.APP_PASSWORD }) }), env);
const ck = lr.headers.get('set-cookie').split(';')[0];
const fetcher = async (u, o = {}) => {
  u = String(u);
  if (/^https?:/.test(u) && !u.startsWith(U)) { const t = Date.now(), r = await up(u, o); calls.push([new URL(u).host + ' ' + r.status, Date.now() - t]); return r; }
  return w.fetch(new Request(new URL(u, U), { ...o, headers: { ...o.headers, cookie: ck, origin: U } }), env);
};
const p = await open(pub, { fetcher }), log = (...a) => console.log(...a);
await p.until(() => p.$('#legend')?.textContent.includes(' C '), 60000);
log(p.$('#mchip').textContent, '|', p.$('#legend').textContent.slice(0, 80));
log(p.$('#csrc').textContent);
log('server log', env.DB.raw.prepare('SELECT day,total,complete FROM macro_log ORDER BY day DESC LIMIT 4').all().map((x) => [new Date(x.day * 864e5).toISOString().slice(0, 10), x.total, x.complete]));
await p.until(() => /\d/.test(p.$('.wt tbody td:nth-child(2)')?.textContent), 30000);
log('quotes', p.$$('.wt tbody tr').slice(0, 5).map((r) => r.textContent).join(' / '));
p.$('[data-tf="60m"]').click(); await p.until(() => /\d\d:\d\d/.test(p.$('#legend').textContent), 30000); log('1h', p.$('#legend').textContent.slice(0, 60));
p.$('[data-tf="D"]').click(); p.$('#sym').value = 'pltr'; p.ev(p.$('.symform'), 'submit'); await p.until(() => p.$('#legend').textContent.startsWith('PLTR'), 30000); log(p.$('#legend').textContent.slice(0, 80));
p.$('#sym').value = 'NOTREAL9'; p.ev(p.$('.symform'), 'submit'); await p.until(() => !p.$('#cmsg').hidden && !/Loading/.test(p.$('#cmsg').textContent), 30000); log('bad ticker:', p.$('#cmsg').textContent);
p.$('#sym').value = 'tesl'; p.ev(p.$('#sym'), 'input'); await p.until(() => p.$('#sugg button'), 15000); log('search', p.$('#sugg button').textContent);
await p.nav('position'); await p.until(() => p.$('#cash')); p.$('#cash').value = '50000'; p.ev(p.$('#cash'), 'change');
p.$('#paste').value = 'MSFT, 20, 400\nBRK-B,10,480'; p.$('#pbtn').click();
await p.until(() => p.$$('.hold tbody tr').length === 2 && !p.$('.hold').textContent.includes('—'), 30000);
log(p.$('.hold tbody').textContent, p.$('#ph h1').textContent); await p.sleep(700);
log('saved', env.DB.raw.prepare("SELECT body,ver FROM state WHERE key='portfolio'").get());
await p.nav('backtest'); await p.until(() => p.$('#eq svg') || p.$('#res .bad'), 40000); log(p.$('#res').textContent.slice(0, 160));
const s = {}; for (const [k, t] of calls) (s[k] ||= []).push(t);
for (const k in s) log(k, s[k].length, 'calls, slowest', Math.max(...s[k]), 'ms');
log('errors', p.errors); process.exit(0);
