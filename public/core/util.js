// Dates are always days since 1970-01-01 (exchange-local date), which avoids time zone shifts.
export const DAY = 86400;
export const toDay = (iso) => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5);
export const toISO = (d) => new Date(d * 864e5).toISOString().slice(0, 10);
export const weekday = (d) => (((d + 4) % 7) + 7) % 7; // 0 = Sunday
export const md = (d) => { const s = toISO(d); return `${+s.slice(5, 7)}/${s.slice(8)}`; };

/** Last index in ascending array a with a value <= x, or -1 */
export function idxLE(a, x) {
  let lo = 0, hi = a.length - 1, r = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (a[m] <= x) { r = m; lo = m + 1; } else hi = m - 1; }
  return r;
}

export function nyParts(ms) {
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms))) p[x.type] = x.value;
  return { day: toDay(`${p.year}-${p.month}-${p.day}`), min: (+p.hour % 24) * 60 + +p.minute };
}
/** Latest closed weekday (today counts only after 16:15 New York time). Holidays are handled by each series taking its latest value on or before the cutoff. */
export function lastClosedDay(ms = Date.now()) {
  const { day, min } = nyParts(ms);
  let d = day;
  const w = weekday(d);
  if (w === 0 || w === 6 || min < 16 * 60 + 15) d -= 1;
  while (weekday(d) === 0 || weekday(d) === 6) d -= 1;
  return d;
}
export const nyToday = (ms = Date.now()) => nyParts(ms).day;
