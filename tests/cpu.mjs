// Estimates the CPU of the daily macro score: about 14 months of data as in production, one cold run and several warm runs
import fs from 'node:fs'; import w, { updateMacro } from '../src/worker.js'; import { fakeD1 } from './harness.mjs';
const D = (f) => fs.readFileSync(new URL('../public/data/' + f, import.meta.url), 'utf8'), body = {}, N = 300;
for (const id of ['BAMLH0A0HYM2', 'T10Y2Y', 'T10Y3M']) { const l = D(id + '.csv').trim().split('\n'); body[id] = [l[0], ...l.slice(-N)].join('\n'); }
for (const s of ['^GSPC', '^SOX', 'DX-Y.NYB', '^VIX', '^VIX9D', '^VIX3M']) { const j = JSON.parse(D(s.replace('^', '_') + '.json')); let d = 0; const day = j.d.map((k) => (d += k)).slice(-N), q = {}; for (const [a, b] of [['open', 'o'], ['high', 'h'], ['low', 'l'], ['close', 'c'], ['volume', 'v']]) q[a] = j[b].slice(-N); body[s] = JSON.stringify({ chart: { result: [{ meta: { symbol: s, gmtoffset: -18000, instrumentType: 'INDEX' }, timestamp: day.map((x) => x * 86400 + 52200), indicators: { quote: [q], adjclose: [{ adjclose: q.close }] } }] } }); }
globalThis.fetch = async (u) => { const x = new URL(u); return new Response(body[x.searchParams.get('id') || decodeURIComponent(x.pathname.split('/').pop())]); };
const t = async () => { const env = { DB: fakeD1(), APP_PASSWORD: 'x'.repeat(16) }, a = process.cpuUsage(); await updateMacro(env, Date.parse('2026-12-24T01:10:00Z')); const b = process.cpuUsage(a); return (b.user + b.system) / 1000; };
const cold = await t(), warm = []; for (let i = 0; i < 20; i++) warm.push(await t()); warm.sort((x, y) => x - y);
console.log(`cold ${cold.toFixed(1)} ms, warm median ${warm[10].toFixed(1)} ms (including the in-memory database)`); void w;
