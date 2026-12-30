/* Shop level and day count: do the cards show the selected weeks, or a gap?
 *
 *   node tools/test-shop-day-cards.mjs      (npm test runs it last)
 *
 * The Monetization cards said "(14d)" - rewritten to whatever range was picked -
 * over a figure from July. Progress Events printed 0 players, and the Overview
 * kept the previous chart, when there was no data. The shipped functions run
 * here on made-up numbers.
 */
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const WEEKLY = read('reports/weekly/weekly.legacy.js'), GAME = read('game-analytics/game-analytics.legacy.js'), HTML = read('reports/weekly/index.html');

let pass = 0, fail = 0;
const eq = (name, got, want) => { if (JSON.stringify(got) === JSON.stringify(want)) { pass++; console.log('  ok    ' + name); } else { fail++; console.log('  FAIL  ' + name + '\n        got  ' + JSON.stringify(got) + '\n        want ' + JSON.stringify(want)); } };
const fn = (src, name) => { const i = src.indexOf('\nfunction ' + name + '('); if (i < 0) throw new Error('no function ' + name); const one = src.slice(i + 1, src.indexOf('\n', i + 1)); return one.endsWith('}') ? one : src.slice(i + 1, src.indexOf('\n}', i) + 2); };
const attempt = (f) => { try { return f(); } catch (e) { return 'threw: ' + e.message; } };

console.log('\n  Monetization: Reach Shop Lvl 10 / Reach Day 10');
eq('no fixed number of days in the labels', HTML.match(/Reach (Shop Lvl|Day) 10 \(\d+d\)/g), null);
function card(cur, prev, meta = { curStart: '2026-12-07', curEnd: '2026-12-20', prevStart: '2026-11-23', prevEnd: '2026-12-06' }) {
  const l = { textContent: 'Reach Shop Lvl 10' }, seen = {};
  new Function('finite', 'pct', 'shortDate', 'kpiBox', 'setKpi', fn(WEEKLY, 'reachKpi') + '; return reachKpi;')(
    (v) => typeof v === 'number' && isFinite(v), (v) => (v == null ? 'N/A' : v.toFixed(1) + '%'), (d) => +d.slice(8) + ' ' + { 11: 'Nov', 12: 'Dec', '07': 'Jul' }[d.slice(5, 7)],
    () => ({ querySelector: () => l }), (s, label, value, now, before, f, note) => Object.assign(seen, { value, now, before, note }))({}, 'Reach Shop Lvl 10', cur, prev, meta);
  return [seen.value, l.textContent, seen.before, seen.note];
}
const two = { reachAt10: 37.5, windowStart: '2026-12-07', windowEnd: '2026-12-20', weeks: 2, weeksWanted: 2 };
const july = { reachAt10: 99, windowStart: '2026-07-13', windowEnd: '2026-07-19' };
eq('names the weeks it shows', attempt(() => card(two, { reachAt10: 15, windowStart: '2026-11-23', windowEnd: '2026-12-06' })), ['37.5%', 'Reach Shop Lvl 10 · 7 Dec – 20 Dec', 15, 'Share of players in an average week']);
eq('no weeks: a gap with a note', attempt(() => card({ reachAt10: null, windowStart: null, windowEnd: null, weeks: 0, weeksWanted: 2 }, two)), ['N/A', 'Reach Shop Lvl 10', null, 'No weekly data for these dates']);
eq('a window outside the dates is a gap, also from an older backend', attempt(() => card(july, july)), ['N/A', 'Reach Shop Lvl 10', null, 'No weekly data for these dates']);
eq('some weeks missing: says how many', attempt(() => card({ ...two, windowEnd: '2026-12-13', weeks: 1 }, null)[3]), '1 of 2 weeks have data');

console.log('\n  Game dashboard: Progress Events and the Overview charts');
function minis(p) {
  const calls = [];
  new Function('g', 'chartColors', 'currentProgression', 'makeChart', 'wrapEmpty', 'fmtKn', 'CHART_FONT', fn(GAME, 'shopLevelsShown') + fn(GAME, 'renderProgressionMinis') + '; renderProgressionMinis();')(
    () => ({}), () => ({}), () => p, (id, type, data) => calls.push('draw ' + id + ' ' + data.labels.join()), (id) => calls.push('empty ' + id), String, '');
  return calls;
}
eq('no data clears the last chart', attempt(() => minis({ shopLevels: [], dayCounts: [] })), ['empty cvOvShopLevel', 'empty cvOvDayCount']);
eq('data draws both; shop levels start at 2, days at 1', attempt(() => minis({ shopLevels: [1, 2, 3].map((value) => ({ value, users: 1 })), dayCounts: [{ value: 1, users: 1 }] })), ['draw cvOvShopLevel L2,L3', 'draw cvOvDayCount D1']);
function activePlayers(shop) {
  const box = {}, noop = () => {};
  new Function('g', 'chartColors', 'currentProgression', 'progRangeDays', 'weightedMid', 'trimProgressionTail', 'fmtKn', 'fmtPct', 'fmtSec', 'kpiTrendHtml', 'drawSpark', 'getComputedStyle', 'document', 'buildProgressionChart', 'makeChart', 'wrapEmpty', 'CHART_FONT', 'formatRangeDate', fn(GAME, 'shopLevelsShown') + fn(GAME, 'renderEvents') + '; renderEvents();')(
    (id) => (id === 'eventsKpis' ? box : null), () => ({}), () => ({ shopLevels: shop, dayCounts: [] }), 14, () => null, (r) => ({ rows: r }), String, String, String, () => '', noop, () => ({ getPropertyValue: () => '' }), {}, noop, noop, noop, '', String);
  return /Active Players<\/div><div class="kpi-val">([^<]*)</.exec(box.innerHTML)[1];
}
eq('no data is a dash, not 0 players', attempt(() => activePlayers([])), '—');
eq('and a real count still shows', attempt(() => activePlayers([{ value: 2, users: 5, totalActive: 2000 }])), '2000');

console.log(`\n  shop level / day count cards: ${pass}/${pass + fail} passed\n`);
process.exit(fail ? 1 : 0);
