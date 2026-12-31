import * as api from './api.js'; import { WATCH } from './seed.js'; import { RULES, summarize } from './core/position.js'; import { regimeFor, REGIMES, semiFreeze } from './core/macro.js'; import { toDay, toISO, weekday } from './core/util.js'; import { toast, debounce } from './ui.js';
export const st = { watch: [], pf: { cash: 0, peak: 0, holdings: [] }, set: {}, draw: {}, bt: { saved: [] }, paper: null, macro: null, log: [], quotes: {} };
const DEF = { rules: {}, macroMode: 'weekly', redUp: false, chart: { sym: 'SPY', tf: 'D', type: 'candle', log: false, macroBg: false, ind: [{ t: 'sma', n: 50 }, { t: 'sma', n: 200 }, { t: 'vol' }] } };
const KEYS = { watch: 'watch', pf: 'portfolio', set: 'settings', draw: 'drawings', bt: 'backtests', paper: 'paper' };
const savers = {}; export const save = (k) => (savers[k] ||= debounce(() => api.saveState(KEYS[k], st[k]).catch((e) => toast(e.message, true)), 500))();
export const rules = () => ({ ...RULES, ...st.set.rules });
export async function boot() {
  const [w, p, s, d, b, m] = await Promise.all(Object.values(KEYS).map((k) => api.loadState(k)));
  st.watch = w || structuredClone(WATCH); if (p) st.pf = p; st.set = { ...structuredClone(DEF), ...s, chart: { ...DEF.chart, ...s?.chart } }; st.draw = d || {}; if (b) st.bt = b; st.paper = m;
}
export async function loadMacro(force) {
  st.log = force ? await api.refreshMacro() : await api.macroLog(); if (!st.log.length) throw new Error('No complete macro reading yet');
  st.latest = st.log[0]; const wk = (x) => Math.floor((x + 3) / 7), first = {}; for (const e of st.log) first[wk(e.day)] = e; // newest to oldest, so the earliest day of each week is kept
  st.weekly = Object.values(first).sort((a, b) => b.day - a.day); st.macro = st.set.macroMode === 'daily' ? st.latest : st.weekly[0];
  dispatchEvent(new Event('macro')); // show the score first, the freeze status follows
  try { st.semi = !rules().semiLine ? null : semiFreeze(await api.soxCloses(), rules().semiLine, rules().semiDays, toDay(rules().semiFrom)); } catch { st.semi = null; }
  return st.macro;
}
export const regime = (e = st.macro) => REGIMES.find((r) => r.key === e.regime);
export async function loadQuotes(extra = []) { const l = [...new Set([...st.watch.map((x) => x.sym), ...st.pf.holdings.map((x) => x.sym), ...extra])]; Object.assign(st.quotes, await api.quotes(l)); }
export const prices = () => Object.fromEntries(Object.entries(st.quotes).map(([k, v]) => [k, v.px]));
export const summary = () => summarize(st.pf, prices(), st.macro, rules());
export { toISO, toDay, weekday, regimeFor };
