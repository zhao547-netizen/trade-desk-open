import test from 'node:test'; import assert from 'node:assert'; import fs from 'node:fs';
import { parseCompact, parseFred, closes } from '../public/core/parse.js'; import { toDay } from '../public/core/util.js';
import { prepare, evaluate, scoreHY, scoreVIX, scoreDXY, scoreCurve, semiFreeze, regimeFor, MACRO_SERIES } from '../public/core/macro.js';
const D = new URL('../public/data/', import.meta.url), rd = (f) => fs.readFileSync(new URL(f, D), 'utf8');
export const data = {}; for (const [k, s] of Object.entries(MACRO_SERIES)) data[k] = s.src === 'fred' ? parseFred(rd(s.id + '.csv')) : closes(parseCompact(JSON.parse(rd(s.id.replace('^', '_') + '.json'))));
const p = prepare(data);
// Regression values, to catch broken scoring logic
// Yahoo later revised some DXY closes slightly (12/21 was 106.14, then 106.16), hence the 0.03 tolerance; scores are unaffected
const saved = {
  '2026-12-14': { total: -3, s: { HY: 0, VIX: -1, DXY: -1, '10Y2Y': 0, '10Y3M': 0, SOX: -1 }, v: { HY: 380, VIX: 1.027, DXY: 105.92, '10Y2Y': 14, '10Y3M': 47, SOX: 1.272 } },
  '2026-12-21': { total: 1, s: { HY: 0, VIX: 1, DXY: -1, '10Y2Y': 0, '10Y3M': 1, SOX: 0 }, v: { HY: 365, VIX: 0.872, DXY: 106.14, '10Y2Y': 16, '10Y3M': 57, SOX: 1.378 } },
  '2026-11-23': { total: -3, s: { HY: 0, VIX: -1, DXY: -1, '10Y2Y': 0, '10Y3M': 1, SOX: -2 }, v: { VIX: 1.043, DXY: 104.32, '10Y2Y': 29, '10Y3M': 55, SOX: 1.325 } },
};
for (const [d, w] of Object.entries(saved)) test(`macro score of ${d} matches the stored result`, () => {
  const e = evaluate(p, toDay(d));
  assert.deepEqual(Object.fromEntries(Object.entries(e.items).map(([k, x]) => [k, x.score])), w.s); assert.equal(e.total, w.total); assert.ok(e.complete);
  for (const [k, v] of Object.entries(w.v)) assert.ok(Math.abs(e.items[k].value - v) <= (Math.abs(v) > 10 && k !== 'DXY' ? 0.5 : k === 'DXY' ? 0.03 : 0.0006), `${k} ${e.items[k].value} vs ${v}`);
});
test('earlier totals (11/16 = -1, 12/07 = -3)', () => { assert.equal(evaluate(p, toDay('2026-11-16')).total, -1); assert.equal(evaluate(p, toDay('2026-12-07')).total, -3); });
test('band edges', () => {
  assert.deepEqual([scoreHY(299, -1), scoreHY(299, 5), scoreHY(349, 0), scoreHY(350, 0), scoreHY(450, 0), scoreHY(451, 0), scoreHY(601, 0), scoreHY(200, 76), scoreHY(200, 75)], [2, 1, 1, 0, 0, -1, -2, -2, 1]);
  assert.deepEqual([0.79, 0.8, 0.9, 1, 1.1, 1.11].map(scoreVIX), [2, 1, 0, -1, -1, -2]);
  assert.deepEqual([scoreDXY(-1, 99, 100), scoreDXY(-1, 101, 100), scoreDXY(0.9, 1, 1), scoreDXY(1, 1, 1), scoreDXY(5.1, 1, 1)], [2, 1, 0, -1, -2]);
  assert.deepEqual([151, 150, 50, 49, 0, -1, -50, -51].map(scoreCurve), [2, 1, 1, 0, 0, -1, -1, -2]);
  assert.deepEqual([8, 7, 3, 2, -2, -3, -7, -8].map((x) => regimeFor(x).key), ['on', 'bull', 'bull', 'neutral', 'neutral', 'bear', 'bear', 'off']);
});
test('no look-ahead: changing data after the cutoff leaves the score unchanged', () => {
  const cut = toDay('2026-12-14'), mut = {}; for (const [k, s] of Object.entries(data)) mut[k] = { d: s.d, v: s.v.map((x, i) => s.d[i] > cut || (k === 'HY' && s.d[i] >= cut) ? x * 3 : x) };
  assert.deepEqual(evaluate(prepare(mut), cut), evaluate(p, cut));
});
test('semiconductor freeze: two closes do not lift it, three do', () => {
  const mk = (v) => ({ d: v.map((_, i) => i + 1), v }); assert.equal(semiFreeze(mk([110, 90, 101, 102]), 100, 3).frozen, true); assert.equal(semiFreeze(mk([110, 90, 101, 102, 103]), 100, 3).frozen, false);
});
