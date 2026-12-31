// Creates and runs random paper orders, exported for the independent check in verify_paper.py. Usage: node tests/export_paper.mjs out.json
import fs from 'node:fs'; import * as P from '../public/core/paper.js'; import { parseBars, cutBars } from '../public/core/parse.js';
const L = (s) => parseBars(fs.readFileSync(new URL(`../public/data/${s}.json`, import.meta.url), 'utf8'), s), syms = ['NVDA', 'MSFT', 'GLD', 'JPM', 'XOM', 'AAPL'], B = Object.fromEntries(syms.map((s) => [s, L(s)])), cal = L('SPY'); let seed = 20261230; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const i0 = cal.d.length - 1000, p = P.newPaper(200000, cal.d[i0], 0); Object.assign(p.cfg, { slipBps: 7, feeFixed: 1.5, feeBps: 1 }); const log = []; let r;
for (let i = i0; i < cal.d.length; i++) {
  const day = cal.d[i], bars = Object.fromEntries(syms.map((s) => [s, cutBars(B[s], day)])); r = P.run(p, { cal: cutBars(cal, day), bars, closed: day }); if (rnd() > 0.12) continue;
  const s = syms[Math.floor(rnd() * syms.length)], b = bars[s], px = b.c.at(-1), held = r.rows.find((x) => x.sym === s)?.sh || 0, sell = held > 0 && rnd() < 0.4, type = ['mkt', 'lmt', 'stp'][Math.floor(rnd() * 3)], up = (type === 'lmt') === sell, lv = type === 'mkt' ? null : +(px * (up ? 1.03 : 0.97)).toFixed(2), ref = lv || px, tif = rnd() < 0.3 ? 'day' : 'gtc';
  const inp = { sym: s, side: sell ? 'S' : 'B', type, px: lv, sh: sell ? Math.max(1, Math.floor(held / 2)) : Math.floor(15000 / px), tif, stop: sell ? null : +(ref * 0.93).toFixed(2), take: sell ? null : +(ref * 1.12).toFixed(2) };
  try { P.place(p, inp, { now: 0, clock: day, acct: r, bar: b }); log.push({ day, ...inp }); } catch { /* not enough cash or shares */ }
}
fs.writeFileSync(process.argv[2], JSON.stringify({ capital: p.capital, start: cal.d[i0], cfg: p.cfg, orders: log, fills: p.fills.map((f) => [f.d, f.sym, f.side, f.sh, f.px]), eq: r.eq, days: r.days, cash: r.cash, divs: r.divs.reduce((a, x) => a + x.net, 0) })); console.log(log.length, 'orders', p.fills.length, 'fills');
