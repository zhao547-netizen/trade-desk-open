// Fallback: if Yahoo refuses requests from Cloudflare, fetch on your own computer and push to the dashboard.
// Usage (keep the password in the environment, never in a file):
//   DESK_URL=https://your-address.workers.dev DESK_PASSWORD=your-password node scripts/push-data.mjs SPY AAPL
// Indices needed by the macro score and backtests are always included.
const { DESK_URL, DESK_PASSWORD } = process.env;
if (!DESK_URL?.startsWith('https://') || !DESK_PASSWORD) { console.error('Set DESK_URL (starting with https) and DESK_PASSWORD first'); process.exit(1); }
const syms = [...new Set(['^GSPC', '^SOX', '^VIX', '^VIX9D', '^VIX3M', 'DX-Y.NYB', 'SPY', 'QQQ', ...process.argv.slice(2).map((s) => s.toUpperCase())])];
const push = async (q, body) => { const r = await fetch(new URL('/api/push?' + q, DESK_URL), { method: 'POST', headers: { authorization: 'Bearer ' + DESK_PASSWORD }, body }); if (!r.ok) throw new Error(`dashboard returned ${r.status}`); };
let bad = 0;
for (const s of syms) try {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?period1=631152000&period2=${Math.floor(Date.now() / 1000)}&interval=1d&includeAdjustedClose=true`, { headers: { 'user-agent': 'Mozilla/5.0 (personal dashboard)' } });
  if (!r.ok) throw new Error(`Yahoo returned ${r.status}`); await push('symbol=' + encodeURIComponent(s), await r.text()); console.log('ok', s);
} catch (e) { bad++; console.error('failed', s, e.message); }
for (const id of ['BAMLH0A0HYM2', 'T10Y2Y', 'T10Y3M', 'DGS3MO']) try {
  const r = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=1990-01-01`, { headers: { 'user-agent': 'curl/8.5.0' } }); if (!r.ok) throw new Error(`FRED returned ${r.status}`); await push('fred=' + id, await r.text()); console.log('ok', id);
} catch (e) { bad++; console.error('failed', id, e.message); }
process.exit(bad ? 1 : 0);
