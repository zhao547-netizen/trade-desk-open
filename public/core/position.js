// Position sizing: turns sizing rules into checkable maths. It computes limits only, gives no advice and places no orders.
// The defaults are examples; change them all in Settings.
import { REGIMES } from './macro.js';

export const BANDS = [ // [minimum score, name, lower weight, upper weight], applied to the macro-adjusted score
  [85, 'Top rated', 0.05, 0.10], [70, 'Strong', 0.02, 0.05], [55, 'Starter position', 0.01, 0.02], [40, 'Neutral', 0, 0], [-99, 'Avoid', 0, 0],
];
export const bandFor = (s) => BANDS.find((b) => s >= b[0]);

export const RULES = { // all editable in Settings
  nameCap: 0.15, sectorCap: 0.40, minCash: 0.20, firstTranche: 0.40, lossReview: 0.15, ddPause: 0.20,
  neutralCap: 0.70, strongMin: 70, semiLine: null, semiDays: 3, semiFrom: '2020-01-01', macroMaxAge: 7, factorCap: null, scoreMaxAge: 100,
};

/** Portfolio overview. holdings: [{sym, sh, cost, sector, factor, semi}], prices: {sym: px} */
export function summarize(pf, prices, macro, rules) {
  const R = { ...RULES, ...rules }, reg = REGIMES.find((r) => r.key === macro.regime);
  const rows = pf.holdings.map((h) => { const px = prices[h.sym] ?? null, val = px == null ? null : h.sh * px; return { ...h, px, val, pnl: px == null || !h.cost ? null : px / h.cost - 1 }; });
  const missing = rows.filter((r) => r.val == null).map((r) => r.sym), inv = rows.reduce((a, r) => a + (r.val || 0), 0), total = inv + (+pf.cash || 0);
  for (const r of rows) r.w = r.val == null || !total ? null : r.val / total;
  const group = (k) => { const m = {}; for (const r of rows) if (r[k] && r.w != null) m[r[k]] = (m[r[k]] || 0) + r.w; return Object.entries(m).sort((a, b) => b[1] - a[1]); };
  const macroCap = reg.key === 'neutral' ? R.neutralCap : reg.cap, cap = Math.min(macroCap, 1 - R.minCash);
  const peak = Math.max(+pf.peak || 0, total), dd = peak ? total / peak - 1 : 0;
  return { rows, missing, inv, total, exposure: total ? inv / total : 0, reg, macroCap, cap, capBy: macroCap <= 1 - R.minCash ? 'macro regime' : `keep at least ${Math.round(R.minCash * 100)}% cash`, room: Math.max(0, cap * total - inv), peak, dd, ddPause: dd <= -R.ddPause, sectors: group('sector'), factors: group('factor') };
}

const pct = (x, k = 0) => (x < 0 ? '−' : '') + Math.abs(x * 100).toFixed(k) + '%';
/**
 * How large one position may get. inp: {sym, score (raw), sector, factor, semi, reeval (re-rating triggered), stop, riskPct, scoreDay}
 * Returns checks (rule by rule), max weight, amount and shares that can be added, and first (first tranche)
 */
export function sizeOne(inp, sum, macro, px, rules, ctx = {}) {
  const R = { ...RULES, ...rules }, reg = sum.reg, checks = [], T = sum.total, held = sum.rows.find((r) => r.sym === inp.sym), heldV = held?.val || 0;
  const add = (ok, name, detail, src, level) => checks.push({ ok, name, detail, src, level: level || (ok ? 'ok' : 'block') });
  const eff = reg.mod == null ? null : inp.score + reg.mod, band = eff == null ? null : bandFor(eff);
  const caps = []; const lim = (v, name) => caps.push({ v: Math.max(0, v), name });

  add(!reg.pause, 'Macro regime', reg.pause ? `Score ${macro.total}, ${reg.name}: no new positions` : `Score ${macro.total >= 0 ? '+' : ''}${macro.total}, ${reg.name}, max invested ${pct(sum.macroCap)}`, 'Macro rule');
  if (ctx.macroAge != null) add(ctx.macroAge <= R.macroMaxAge, 'Macro reading age', `Reading is ${ctx.macroAge} days old, the rule asks for ${R.macroMaxAge} days or less`, 'Macro rule', ctx.macroAge <= R.macroMaxAge ? 'ok' : 'warn');
  if (!(inp.score >= 0)) add(false, 'Stock rating', 'No rating entered, so no limit can be computed', 'Rating bands');
  else if (eff != null) {
    add(band[3] > 0, 'Adjusted rating', `${inp.score} ${reg.mod ? `− ${-reg.mod}` : '+ 0'} = ${+eff.toFixed(1)}, ${band[1]}, weight ${band[3] ? `${pct(band[2])}–${pct(band[3])}` : '0%'}`, 'Rating bands');
    lim(band[3] * T, `Rating band limit ${pct(band[3])}`);
    if (reg.strongOnly) add(eff >= R.strongMin, 'Top-rated names only', `${reg.name} needs an adjusted rating of at least ${R.strongMin} (raw ${R.strongMin - reg.mod})`, 'Macro rule');
  }
  if (ctx.scoreAge != null && ctx.scoreAge > R.scoreMaxAge) add(false, 'Rating age', `Rated ${ctx.scoreAge} days ago, with at least one earnings report since`, 'Reminder', 'warn');
  if (inp.semi && R.semiLine) add(!ctx.semi?.frozen, 'Semiconductor freeze', ctx.semi?.frozen ? `SOX ${ctx.semi.last.toFixed(0)}, needs ${R.semiDays} closes in a row at or above ${R.semiLine}, ${pct(R.semiLine / ctx.semi.last - 1, 1)} away` : 'Not frozen', 'Semiconductor freeze rule');
  add(!inp.reeval, 'Re-rating', inp.reeval ? 'A re-rating is due. Finish it first; price triggers do not apply' : 'No re-rating pending', 'Re-rating rule');
  add(!sum.ddPause, 'Account drawdown', `${pct(sum.dd, 1)} from the high, buying pauses at −${pct(R.ddPause)}`, 'Risk rule');
  lim(R.nameCap * T, `Single-stock limit ${pct(R.nameCap)}`); add(heldV <= R.nameCap * T + 1e-6, 'Single-stock limit', `Now ${pct(T ? heldV / T : 0, 1)}, limit ${pct(R.nameCap)}`, 'Risk rule');
  if (inp.sector) { const s = sum.sectors.find((x) => x[0] === inp.sector)?.[1] || 0; add(s < R.sectorCap, 'Same sector', `${inp.sector} is ${pct(s, 1)}, limit ${pct(R.sectorCap)}`, 'Risk rule'); lim((R.sectorCap - s) * T + heldV, `Room left in the sector`); }
  if (inp.factor) { const f = sum.factors.find((x) => x[0] === inp.factor)?.[1] || 0; if (R.factorCap) { add(f < R.factorCap, 'Risk factor concentration', `${inp.factor} is ${pct(f, 1)}, your limit ${pct(R.factorCap)}`, 'Set in Settings'); lim((R.factorCap - f) * T + heldV, 'Room left in the factor'); } else add(true, 'Risk factor concentration', `${inp.factor} is ${pct(f, 1)}. No limit set`, 'Can be set in Settings', 'info'); }
  if (held?.pnl != null && held.pnl <= -R.lossReview) add(false, 'Position loss', `Down ${pct(-held.pnl, 1)}, a review is due at ${pct(R.lossReview)}`, 'Risk rule');
  if (!T) add(true, 'Total room', `No cash or holdings entered; the limit is ${pct(sum.cap)} of total assets (${sum.capBy})`, 'Macro and risk rules', 'info');
  else add(sum.room > 0, 'Total room', sum.room > 0 ? `Now ${pct(sum.exposure, 1)}, limit ${pct(sum.cap)} (${sum.capBy})` : `Now ${pct(sum.exposure, 1)}, at the ${pct(sum.cap)} limit (${sum.capBy})`, 'Macro and risk rules');
  lim(heldV + sum.room, 'Total room left');
  if (sum.missing.length) add(false, 'Holding prices', `No price for ${sum.missing.join(', ')}, so total assets are understated`, 'Reminder', 'warn');
  if (px && inp.stop && inp.riskPct) { if (inp.stop < px) { const v = inp.riskPct * T / (px - inp.stop) * px; lim(v, `By stop: falling to ${inp.stop} loses at most ${pct(inp.riskPct, 1)} of total assets`); } else add(false, 'Stop price', 'The stop must be below the current price', 'Your input'); }

  const blocked = checks.filter((c) => !c.ok && c.level === 'block'), bind = caps.reduce((a, b) => (b.v < a.v ? b : a), { v: Infinity, name: '' });
  const maxV = blocked.length ? heldV : Math.max(heldV, bind.v), addV = blocked.length ? 0 : Math.max(0, bind.v - heldV), fl = (v) => (px ? Math.floor(v / px + 1e-9) : null);
  return { eff, band, checks, blocked, caps: caps.sort((a, b) => a.v - b.v), bind: blocked.length ? null : bind, heldV, maxW: T ? maxV / T : 0, addV, addSh: fl(addV), first: Math.min(addV, bind.v * R.firstTranche), firstSh: fl(Math.min(addV, bind.v * R.firstTranche)), review: px ? px * (1 - R.lossReview) : null };
}
