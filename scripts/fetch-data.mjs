// Downloads the prices used by tests and the local preview into public/data (never committed). Usage: npm run data
// Data comes from Yahoo and FRED for your own use only. Do not redistribute or commit it.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const YH = ['^GSPC', '^SOX', '^VIX', '^VIX9D', '^VIX3M', 'DX-Y.NYB', 'SPY', 'QQQ', 'IWM', 'EFA', 'TLT', 'IEF', 'GLD', 'SMH', 'AAPL', 'MSFT', 'GOOGL', 'NVDA', 'AMZN', 'META', 'JPM', 'XOM'];
const FRED = ['BAMLH0A0HYM2', 'T10Y2Y', 'T10Y3M', 'DGS3MO'], raw = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-raw-')), root = path.join(import.meta.dirname, '..'), out = path.join(root, 'public/data');
fs.mkdirSync(out, { recursive: true });
const get = async (u, ua) => { for (let i = 0; ; i++) { try { const r = await fetch(u, { headers: { 'user-agent': ua }, signal: AbortSignal.timeout(90000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.text(); } catch (e) { if (i === 2) throw e; await new Promise((q) => setTimeout(q, 2000)); } } };
await Promise.all(FRED.map(async (id) => fs.writeFileSync(path.join(raw, id + '.csv'), await get(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=1990-01-01`, 'curl/8.5.0'))));
for (const s of YH) { fs.writeFileSync(path.join(raw, s.replace('^', '_') + '.json'), await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?period1=631152000&period2=${Math.floor(Date.now() / 1000)}&interval=1d&includeAdjustedClose=true`, 'Mozilla/5.0 (personal dashboard)')); console.log('ok', s); }
execFileSync(process.execPath, [path.join(root, 'scripts/build-data.mjs'), raw, out], { stdio: 'inherit' });
