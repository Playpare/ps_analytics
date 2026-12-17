/**
 * calc.js - the sums behind the IAP page. No page code, so it can be tested
 * on its own (tools/test-iap.mjs).
 *
 * `d` is what iap.gs returns; the order of each row is written there. Every
 * ratio is made here, from a total divided by a total.
 */
export const div = (a, b) => (a == null || !b ? null : a / b);
export const change = (now, before) => (now == null || !before ? null : now / before - 1);
export const sum = (rows, i) => rows.reduce((t, r) => t + (r[i] || 0), 0);
export const addDays = (iso, n) => {
  const t = new Date(iso + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const uniq = (a) => [...new Set(a)];
const ORGANIC = /organic/i;
const NAMES = { 'TikTok for Business': 'TikTok', 'Google Organic Search': 'Google Organic', UNDEFINED: 'Undefined' };
export const nice = (n) => NAMES[n] || n;

/* ---- days ---------------------------------------------------------------- */

export const daysOf = (d) => uniq(d.daily.filter((r) => r[1] === 'total').map((r) => r[0])).sort();

/** 'YYYY-MM-DD', 'last7' or 'last28' -> the days shown, and the 7 before them. */
export function periodOf(days, choice) {
  const n = { last7: 7, last28: 28 }[choice] || 1, end = n > 1 ? days[days.length - 1] : choice;
  const list = days.filter((x) => x <= end && x > addDays(end, -n));
  const before = days.filter((x) => x < list[0] && x >= addDays(list[0], -7));
  return { n, end, days: list, before: before.length === 7 ? before : [] };
}

/** One slice (type + value) over some days: the daily average of each total, and the ratios. */
export function metrics(d, days, type = 'total', value = 'All') {
  const rows = d.daily.filter((r) => r[1] === type && r[2] === value && days.includes(r[0]));
  if (!rows.length) return null;
  const [dau, installs, payers, fresh, purchases, iap, ads] = [3, 4, 5, 6, 7, 8, 9].map((i) => sum(rows, i) / days.length);
  return { dau, installs, payers, fresh, purchases, iap, ads,
    rate: div(payers, dau), ppp: div(purchases, payers), avg: div(iap, purchases), arppu: div(iap, payers),
    perActive: div(iap, dau), adsPerActive: div(ads, dau), firstRate: div(fresh, installs) };
}
export const valuesOf = (d, type) => uniq(d.daily.filter((r) => r[1] === type).map((r) => r[2]));

/** One metric for every loaded day. */
export const series = (d, key, type, value) => daysOf(d).map((day) => {
  const m = metrics(d, [day], type, value);
  return { day, v: m ? m[key] : null };
});

/** The last 7 days against the first 7. Needs 14. */
export function firstLast(points) {
  const v = points.map((p) => p.v).filter((x) => x != null);
  if (v.length < 14) return { first: null, last: null, change: null };
  const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const first = avg(v.slice(0, 7)), last = avg(v.slice(-7));
  return { first, last, change: change(last, first) };
}

/** The newest week in `rows` that had finished by `end`. */
export const weekAt = (rows, end) => uniq(rows.map((r) => r[0])).sort().filter((w) => addDays(w, 6) <= end).pop() || null;

/* ---- acquisition ---------------------------------------------------------- */

/** Cost and installs from Adjust for the 7 newest days it has, up to `end`. */
export function spend7(d, end, network) {
  const days = uniq(d.adjustDaily.map((r) => r[0])).filter((x) => x <= end).sort().slice(-7), n = days.length;
  const rows = d.adjustDaily.filter((r) => days.includes(r[0]) && (!network || r[1] === network));
  const paid = rows.filter((r) => !ORGANIC.test(r[1])), cost = sum(paid, 2), paidInstalls = sum(paid, 3);
  const loaded = daysOf(d), m = days.every((x) => loaded.includes(x)) ? metrics(d, days, network ? 'network' : 'total', network || 'All') : null;
  return { days, n, cost, paidInstalls, organicInstalls: sum(rows, 3) - paidInstalls, cpi: div(cost, paidInstalls), newPayers: m ? m.fresh * n : null };
}

/**
 * Value per install at day 7 and day 30, and what it returns on the spend, per
 * network, over the install weeks that have reached day 30.
 *
 * ROAS here is value per install / cost per install. Revenue is not divided by
 * cost directly: the raw cohorts leave out some players Adjust counts (about a
 * third on Android), so that would come out too low.
 */
export function cohorts(d, network) {
  const rows = d.cohorts.filter((r) => !network || r[1] === network);
  const out = uniq(rows.map((r) => r[1])).map((name) => {
    const mine = rows.filter((r) => r[1] === name), weeks = mine.filter((r) => r[2] === 30).map((r) => r[0]);
    const at = (day, i) => sum(mine.filter((r) => r[2] === day && weeks.includes(r[0])), i), installs = at(30, 3);
    const ad = d.adjustWeekly.filter((r) => r[1] === name && weeks.includes(r[0])), cost = ORGANIC.test(name) ? 0 : sum(ad, 2);
    const cpi = div(cost, sum(ad, 3)) || null;
    const v = { iap7: div(at(7, 5), installs), iap30: div(at(30, 5), installs), ads7: div(at(7, 6), installs), ads30: div(at(30, 6), installs) };
    const roas = cpi && installs ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x / cpi])) : null;
    return { name, weeks, installs, cost, ...v, total30: v.iap30 + v.ads30, roas };
  }).filter((c) => c.installs > 0).sort((a, b) => b.installs - a.installs);
  const paid = out.filter((c) => c.roas), cost = paid.reduce((t, c) => t + c.cost, 0);
  const total = cost ? Object.fromEntries(['iap7', 'iap30', 'ads7', 'ads30'].map((k) => [k, paid.reduce((t, c) => t + c.roas[k] * c.cost, 0) / cost])) : null;
  return { rows: out, total, weeks: uniq(out.flatMap((c) => c.weeks)).sort() };
}

/** Share of installs that have paid by day n. The same install weeks at every point, so the curve only climbs. */
export function conversion(d) {
  const mature = new Set(d.cohorts.filter((r) => r[2] === 30).map((r) => r[0] + r[1]));
  return [0, 1, 3, 7, 14, 30].map((day) => {
    const rows = d.cohorts.filter((r) => r[2] === day && mature.has(r[0] + r[1]));
    return { day, rate: div(sum(rows, 4), sum(rows, 3)) };
  });
}

/* ---- monetization ---------------------------------------------------------- */

/**
 * A week's products, biggest first. With no shop chosen, a product sold in both
 * shops is one line and `shops` names both. `total` is every shop, so a share is
 * always of all IAP.
 */
export function productsOf(d, week, shop) {
  const all = d.products.filter((r) => r[0] === week), total = sum(all, 6);
  const picked = all.filter((r) => !shop || r[2] === shop);
  const rows = uniq(picked.map((r) => r[1])).map((name) => {
    const mine = picked.filter((r) => r[1] === name).sort((a, b) => b[6] - a[6]), purchases = sum(mine, 4), revenue = sum(mine, 6);
    return { name, shops: uniq(mine.map((r) => r[2])).filter(Boolean), category: mine[0][3],
      purchases, payers: sum(mine, 5), revenue, share: div(revenue, total), avg: div(revenue, purchases) };
  }).sort((a, b) => b.revenue - a.revenue);
  return { rows, total };
}

/** One product: this week, the week before, every week so far, and who bought it. */
export function productOf(d, name, week) {
  const weeks = uniq(d.products.map((r) => r[0])).filter((w) => w <= week).sort();
  const at = (w) => productsOf(d, w).rows.find((r) => r.name === name) || null;
  const splits = (type) => {
    const rows = d.splits.filter((r) => r[0] === week && r[1] === name && r[2] === type), total = sum(rows, 5);
    return rows.map((r) => ({ bucket: r[3], payers: r[4], share: div(r[5], total) })).sort((a, b) => a.bucket.localeCompare(b.bucket));
  };
  return { now: at(week), before: at(addDays(week, -7)), history: weeks.map((w) => ({ week: w, v: (at(w) || { revenue: 0 }).revenue })),
    kind: splits('payer_kind'), level: splits('shop_level'), tier: splits('tier') };
}

/* ---- payers ---------------------------------------------------------------- */

/** One Payer_Weekly panel as bucket -> { payers, revenue, value }, in the sheet's bucket order. */
export function panel(d, week, name) {
  const rows = d.payers.filter((r) => r[0] === week && r[1] === name).sort((a, b) => a[2].localeCompare(b[2]));
  return Object.fromEntries(rows.map((r) => [r[2], { payers: r[3], revenue: r[4], value: r[5] }]));
}

/** How many of the week's payers have reached their 1st, 2nd, 3rd... lifetime purchase. */
export function journey(lifetime) {
  const rows = Object.entries(lifetime), from = (i) => rows.slice(i).reduce((t, [, v]) => t + v.payers, 0);
  return rows.map(([bucket], i) => ({ n: Number(/\d+/.exec(bucket.slice(2))[0]), payers: from(i), share: div(from(i), from(0)) }));   // "3 3-4" -> 3
}

/** Per first-pay week: how many payers came back to pay 1 to 4 weeks later. */
export function retention(d, end) {
  return uniq(d.retention.map((r) => r[0])).sort().filter((w) => w <= end).map((week) => {
    const rows = d.retention.filter((r) => r[0] === week);
    return { week, payers: rows[0][2], back: [1, 2, 3, 4].map((n) => { const r = rows.find((x) => x[1] === n); return r ? div(r[3], r[2]) : null; }) };
  });
}
