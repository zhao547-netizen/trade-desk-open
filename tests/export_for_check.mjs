// Exports engine results for the independent pandas check in verify_backtest.py
import fs from 'node:fs'; import { parseCompact, parseFred, closes } from '../public/core/parse.js'; import { toDay, toISO } from '../public/core/util.js'; import { runBacktest } from '../public/core/backtest.js'; import { TEMPLATES } from '../public/core/strategies.js'; import { weeklyHistory, MACRO_SERIES } from '../public/core/macro.js';
const D = new URL('../public/data/', import.meta.url), rd = (f) => fs.readFileSync(new URL(f, D), 'utf8'), bars = (s) => parseCompact(JSON.parse(rd(s.replace('^', '_') + '.json')));
const T = Object.fromEntries(TEMPLATES.map((t) => [t.id, t.cfg])), syms = [...new Set([...T.rot.symbols, 'SPY'])], market = { bars: Object.fromEntries(syms.map((s) => [s, bars(s)])), benchmark: 'SPY', tbill: parseFred(rd('DGS3MO.csv')) };
const md = {}; for (const [k, s] of Object.entries(MACRO_SERIES)) md[k] = s.src === 'fred' ? parseFred(rd(s.id + '.csv')) : closes(bars(s.id));
market.macro = weeklyHistory(md, market.bars.SPY.d.filter((d) => d >= toDay('2023-12-26')), 'full');
const L = { start: toDay('2010-01-04'), end: toDay('2026-12-18') }, S = { start: toDay('2024-02-05'), end: L.end }, o = {};
for (const [k, c] of Object.entries({ cross: { ...T.cross, ...L }, rot: { ...T.rot, ...L, feeBps: 3 }, ichi: { ...T.ichi, symbols: ['SPY'], weight: 1, maxPos: 1, ...L }, rsitk: { ...T.rsitk, symbols: ['SPY'], weight: 1, maxPos: 1, ...L }, macrosw: { ...T.macrosw, ...S }, cross_macro: { ...T.cross, ...S, macro: { mode: 'scale' } } })) { const r = runBacktest(c, market); o[k] = { days: r.days.map(toISO), eq: r.eq, nfills: r.fills.length, stats: r.stats }; }
o.caps = market.macro.map((e) => [toISO(e.day), e.total]); fs.writeFileSync(process.argv[2], JSON.stringify(o));
