// Online check of the paper account: real Worker code + real Yahoo + real front end. Usage: node tests/live_paper.mjs
import w from '../src/worker.js'; import { fakeD1, fakeAssets } from './harness.mjs'; import { open } from './dom.mjs'; import { session } from '../public/core/paper.js';
const up = globalThis.fetch, pub = new URL('../public', import.meta.url).pathname, U = 'https://desk.example', env = { APP_PASSWORD: 'local test password', DB: fakeD1(), ASSETS: fakeAssets(pub) };
const ck = (await w.fetch(new Request(U + '/api/login', { method: 'POST', body: new URLSearchParams({ password: env.APP_PASSWORD }) }), env)).headers.get('set-cookie').split(';')[0];
const fetcher = async (u, o = {}) => { u = String(u); if (/^https?:/.test(u) && !u.startsWith(U)) return up(u, o); return w.fetch(new Request(new URL(u, U), { ...o, headers: { ...o.headers, cookie: ck, origin: U } }), env); };
const p = await open(pub, { fetcher, hash: 'paper' }), log = (...a) => console.log(...a), S = session(Date.now()); log('New York', Math.floor(S.min / 60) + ':' + String(S.min % 60).padStart(2, '0'), S.on ? 'market open' : 'market closed');
await p.until(() => p.$('#pcap'), 60000); p.ev(p.$('#pn'), 'submit'); await p.until(() => p.$('#pph h1'), 40000); log(p.$('#pph').textContent);
const set = (k, v, t = 'input') => { const e = p.$('#ptk').elements[k]; e.value = v; p.ev(e, t); };
const send = async (s, n, o = {}) => { set('sym', s, 'change'); await p.until(() => p.$('#pest').textContent.includes(s + ' last'), 20000); for (const [k, v] of Object.entries(o)) set(k, v); set('sh', n); for (let i = 0; i < 2 && p.$('#ptk').elements.sh.value; i++) { p.ev(p.$('#ptk'), 'submit'); await p.sleep(2500); } log(s, p.$('#toast').textContent, '|', p.$('#pgate h3')?.textContent); };
await send('MSFT', '10', { stop: '300' }); await send('JPM', '20', { type: 'lmt', px: '60' });
log('holdings', p.$('#ppos').textContent); log('open orders', p.$('#pord').textContent); await p.sleep(900);
const b = JSON.parse(env.DB.raw.prepare("SELECT body FROM state WHERE key='paper'").get().body); log('saved', b.orders.length, 'orders', b.fills.length, 'fills', JSON.stringify(b.fills[0] || b.orders[0])); log('errors', p.errors); process.exit(0);
