/**
 * test-iap.mjs - the sums of the IAP page (reports/iap/calc.js), on made-up numbers.
 *
 *   node tools/test-iap.mjs
 */
import { addDays, cohorts, firstLast, journey, metrics, periodOf, productOf, productsOf, weekAt } from '../reports/iap/calc.js';

let n = 0, bad = 0;
const is = (label, got, want) => {
  n++;
  const same = typeof want === 'number' ? Math.abs(got - want) < 1e-9 : JSON.stringify(got) === JSON.stringify(want);
  if (!same) { bad++; console.log(`  FAIL  ${label}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); }
};

/* days: a ratio over several days is total / total, not an average of ratios */
const days = Array.from({ length: 14 }, (_, i) => addDays('2030-01-01', i));
const d = {
  daily: days.map((day, i) => [day, 'total', 'All', i ? 100 : 300, 10, i ? 10 : 2, 1, 20, 50, 80]),
  products: [
    ['2030-01-07', 'Pass', 'City', 'A', 4, 4, 60], ['2030-01-07', 'Pass', 'Beach', 'A', 1, 1, 15], ['2030-01-07', 'Coins', 'City', 'B', 5, 5, 25],
    ['2029-12-31', 'Pass', 'City', 'A', 2, 2, 50],
  ],
  splits: [],
  cohorts: [['w1', 'Net', 7, 100, 1, 10, 20], ['w1', 'Net', 30, 100, 2, 20, 30], ['w2', 'Net', 7, 900, 9, 999, 999], ['w1', 'Organic', 30, 50, 1, 5, 5]],
  adjustWeekly: [['w1', 'Net', 100, 200], ['w2', 'Net', 999, 1]],
};
is('rate is total / total', metrics(d, days.slice(0, 2)).rate, 12 / 400);
is('missing slice', metrics(d, days, 'network', 'None'), null);
is('7 days before', periodOf(days, '2030-01-08').before.length, 7);
is('fewer than 7 days before: no comparison', periodOf(days, '2030-01-07').before, []);
is('13 points: no trend', firstLast(days.slice(1).map(() => ({ v: 1 }))).change, null);
is('only a finished week', weekAt(d.products, '2030-01-12'), '2029-12-31');
is('week ending that day', weekAt(d.products, '2030-01-13'), '2030-01-07');

/* products: both shops are one line until a shop is chosen */
const all = productsOf(d, '2030-01-07').rows, beach = productsOf(d, '2030-01-07', 'Beach').rows;
is('one line per product', all.map((r) => [r.name, r.shops, r.revenue]), [['Pass', ['City', 'Beach'], 75], ['Coins', ['City'], 25]]);
is('share of all IAP', all[0].share, 0.75);
is('Beach only', beach.map((r) => [r.name, r.shops, r.revenue, r.share]), [['Pass', ['Beach'], 15, 0.15]]);
is('week before', productOf(d, 'Pass', '2030-01-07').before.revenue, 50);

/* ROAS: value per install / CPI, only weeks that reached day 30 */
const c = cohorts(d), net = c.rows.find((r) => r.name === 'Net');
is('D30 IAP per install', net.iap30, 0.2);
is('D7 leaves out the young week', net.iap7, 0.1);
is('D30 IAP ROAS', net.roas.iap30, 0.4);
is('organic has no ROAS', c.rows.find((r) => r.name === 'Organic').roas, null);

is('journey', journey({ '1 1': { payers: 6 }, '2 2': { payers: 3 }, '3 3-4': { payers: 1 } }).map((r) => [r.n, r.payers]), [[1, 10], [2, 4], [3, 1]]);

console.log(bad ? `\n  ${bad} of ${n} failed` : `  IAP sums: ${n}/${n} OK`);
process.exit(bad ? 1 : 0);
