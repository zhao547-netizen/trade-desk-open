// Compacts raw Yahoo / FRED files into the snapshots in public/data (for tests, the preview and offline fallback)
import fs from 'node:fs'; import path from 'node:path';
import { parseYahoo, parseFred, cutBars } from '../public/core/parse.js';
import { lastClosedDay, toDay, toISO } from '../public/core/util.js';
const [raw, out] = process.argv.slice(2), last = lastClosedDay(), from = toDay('2003-01-01'), idx = {};
const r = (x) => +(x >= 1000 ? x.toFixed(2) : x >= 10 ? x.toFixed(3) : x.toFixed(4));
for (const f of fs.readdirSync(raw)) {
  const p = path.join(raw, f), t = fs.readFileSync(p, 'utf8');
  if (f.endsWith('.csv')) { const s = parseFred(t), i = s.d.findIndex((d) => d >= from); fs.writeFileSync(path.join(out, f), 'observation_date,v\n' + s.d.slice(i).map((d, k) => `${toISO(d)},${s.v[i + k]}`).join('\n') + '\n'); idx[f.slice(0, -4)] = { kind: 'fred', last: toISO(s.d.at(-1)) }; continue; }
  const b = cutBars(parseYahoo(JSON.parse(t)), last), i = Math.max(0, b.d.findIndex((d) => d >= from)), d = b.d.slice(i);
  const o = { symbol: b.symbol, source: 'Yahoo snapshot', meta: b.meta, d: d.map((x, k) => k ? x - d[k - 1] : x) };
  for (const k of ['o', 'h', 'l', 'c']) o[k] = b[k].slice(i).map(r);
  const ra = b.adj.slice(i).map((x, k) => +(x / b.c[i + k]).toFixed(6)); if (ra.some((x) => x !== 1)) o.r = ra;
  o.v = b.v.slice(i);
  fs.writeFileSync(path.join(out, f), JSON.stringify(o)); idx[b.symbol] = { kind: 'bars', name: b.meta.name, first: toISO(d[0]), last: toISO(d.at(-1)), n: d.length };
}
fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify({ asof: toISO(last), series: idx }, null, 1));
console.log('as of', toISO(last)); for (const [k, v] of Object.entries(idx)) process.stdout.write(`${k} ${v.first || ''} to ${v.last} | `);
