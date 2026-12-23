/**
 * render.js - draws the three IAP pages as HTML, from the sums in calc.js.
 * The KPI cards, cards and charts are the dashboard's own (design/shared/);
 * what only this page has is in design/reports/iap/iap.css.
 */
import Chart from '../../src/shared/chart.js';
import { kpiAccent } from '../../design/shared/kpi-colors.js';
import { change, cohorts, conversion, daysOf, div, firstLast, journey, metrics, nice, panel, periodOf, productOf, productsOf, retention, series, spend7, sum, valuesOf, weekAt } from './calc.js';

/* ---- text ----------------------------------------------------------------- */
const C = { teal: '#00e5c3', blue: '#4d9fff', purple: '#9b72f5', amber: '#ffb800', pink: '#ec0a9b', grey: '#5d6686' };
const NONE = '—';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (v, n = 0) => (v == null ? NONE : v.toLocaleString('en-US', { minimumFractionDigits: n, maximumFractionDigits: n }));
const usd = (v, n = 0) => (v == null ? NONE : '$' + num(v, n));
const pct = (v, n = 1) => (v == null ? NONE : num(v * 100, n) + '%');
const short = (v) => (v >= 1000 ? '$' + num(v / 1000, 1) + 'k' : '$' + num(v));
const big = (v) => (v == null ? NONE : v >= 1e6 ? num(v / 1e6, 2) + 'M' : v >= 1e4 ? num(v / 1e3) + 'k' : num(v));
export const day = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const span = (days) => (days.length > 1 ? day(days[0]) + ' – ' + day(days[days.length - 1]) : day(days[0]));
const label = (b) => ({ '(unknown)': 'Unknown', UNDEFINED: 'Unknown' }[b] || b);
const bare = (b) => esc(b.replace(/^\d /, '').replace(/^=/, ''));            // "3 $5-10" -> "$5-10"

/* ---- pieces --------------------------------------------------------------- */
const dir = (v) => (v == null ? '' : Math.abs(v) < 0.005 ? 'flat' : v > 0 ? 'up' : 'dn');
const ARROW = { up: '▲', dn: '▼', flat: '●' };
const chip = (v) => (v == null ? '' : `<span class="delta ${dir(v)}">${ARROW[dir(v)]} ${pct(Math.abs(v))}</span>`);
const section = (name, sub = '') => `<div class="section-label">${name}${sub ? `<span class="section-sub">${sub}</span>` : ''}</div>`;
const tag = (t) => `<span class="chip">${t}</span>`;
const empty = (why) => `<p class="none">${why}</p>`;
const card = (title, sub, right, body) => `<article class="card"><div class="chd"><div><h2>${title}</h2>${sub ? `<p class="card-sub">${sub}</p>` : ''}</div><div class="cr">${right}</div></div>${body}</article>`;
/* a KPI card. report-pro.js adds its icon, its colour and the graph of `points` ([{ day, v }]) */
const kpi = (name, value, { vs = null, was = '', note = '', points = [] } = {}) => {
  const p = points.filter((x) => x.v != null), d = vs == null ? was : `<b class="pro-dv">${dir(vs) === 'flat' ? '● no change' : `${ARROW[dir(vs)]} ${pct(Math.abs(vs))}`}</b><span class="pro-mut"> vs ${was}</span>`;
  return `<div class="kpi"${p.length > 1 ? ` data-spark="${p.map((x) => x.v)}" data-spark-dates="${p.map((x) => x.day)}"` : ''}><div class="l">${name}</div><div class="v">${value}</div><div class="d ${vs == null ? '' : dir(vs)}">${d}</div>${note ? `<div class="p">${note}</div>` : ''}</div>`;
};
const kpis = (list) => `<div class="kpis">${list.join('')}</div>`;
/* a small figure inside a card; tone up | dn colours its value */
const stat = (name, value, sub, tone = '') => `<div class="stat ${tone}"><div class="stat-lbl">${name}</div><div class="stat-val">${value}</div><div class="stat-sub">${sub}</div></div>`;
const stats = (n, list) => `<div class="stats n${n}">${list.join('')}</div>`;
const bar = (name, value, width, color) => `<div class="br"><div><span>${name}</span><span class="num">${value}</span></div><div class="bar"><i style="width:${(width || 0).toFixed(1)}%;background:${color}"></i></div></div>`;
/* the longest bar is the largest row */
const bars = (rows, name, value, size, color) => {
  const top = Math.max(...rows.map(size));
  return `<div class="brs">${rows.map((r, i) => bar(name(r), value(r), div(size(r), top) * 100, color(r, i))).join('')}</div>`;
};
const dot = (color, text) => `<span class="nm"><i class="dot" style="background:${color}"></i>${text}</span>`;
/* the first `text` columns are words, the rest numbers */
const table = (head, rows, { text = 1, foot = null, dense = false } = {}) => {
  const cell = (t, v, i) => (String(v).startsWith('<td') ? v : `<${t}${i < text ? ' class="l"' : ''}>${v}</${t}>`);
  const line = (t, r) => r.map((v, i) => cell(t, v, i)).join('');
  return `<div class="tw${dense ? ' dense' : ''}"><table><thead><tr>${line('th', head)}</tr></thead><tbody>${rows.map((r) => `<tr>${line('td', r)}</tr>`).join('')}</tbody>${foot ? `<tfoot><tr>${line('td', foot)}</tr></tfoot>` : ''}</table></div>`;
};
/* index of the largest (or smallest) value, -1 when there is nothing to compare */
const best = (v, pick = Math.max) => { const ok = v.filter((x) => x != null); return ok.length > 1 ? v.indexOf(pick(...ok)) : -1; };

/* ---- charts ---------------------------------------------------------------- */
let waiting = [], drawn = [];

/** Columns, one per label. parts = [{ name, color, v: [...] }] are stacked, the first at the bottom. Drawn by drawCharts(). */
function columns(labels, parts, about) {
  waiting.push({ type: 'bar',
    data: { labels, datasets: parts.map((p) => ({ label: p.name, data: p.v, backgroundColor: p.color, maxBarThickness: 72 })) },
    options: { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      plugins: { legend: { display: false }, tooltip: { itemSort: (a, b) => b.datasetIndex - a.datasetIndex, callbacks: { label: (c) => ` ${c.dataset.label}: ${usd(c.parsed.y)}`, footer: (c) => (c.length > 1 ? 'Total: ' + usd(c.reduce((t, x) => t + x.parsed.y, 0)) : '') } } },
      scales: { x: { stacked: parts.length > 1, grid: { display: false }, ticks: { maxRotation: 0 } }, y: { stacked: parts.length > 1, beginAtZero: true, border: { display: false }, ticks: { maxTicksLimit: 6, callback: short } } } } });
  return `<div class="chartbox"><canvas data-chart="${waiting.length - 1}" role="img" aria-label="${esc(about)}"></canvas></div>`;
}
/** Draws the charts of the HTML just put on the page, in place of the last ones. */
export function drawCharts() {
  drawn.forEach((c) => c.destroy());
  drawn = [...document.querySelectorAll('canvas[data-chart]')].map((el) => new Chart(el, waiting[el.dataset.chart]));
  waiting = [];
}

function spark(points, color, about) {
  const v = points.map((p) => p.v).filter((x) => x != null);
  if (v.length < 2) return '<div class="spark"></div>';
  const lo = Math.min(...v), hi = Math.max(...v);
  const line = v.map((x, i) => `${((i / (v.length - 1)) * 272).toFixed(1)},${(54 - ((x - lo) / (hi - lo || 1)) * 52).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 272 56" preserveAspectRatio="none" role="img" aria-label="${esc(about)}"><polygon points="0,56 ${line} 272,56" fill="${color}" fill-opacity=".12"/><polyline points="${line}" fill="none" stroke="${color}" stroke-width="1.8" vector-effect="non-scaling-stroke"/></svg>`;
}

/* ---- shared by the pages --------------------------------------------------- */
const NO_WEEK = 'No finished week in the sheet for this choice.';

function frame(d, S, type, value) {
  const period = periodOf(daysOf(d), S.day), slice = value ? [type, value] : ['total', 'All'];
  const now = metrics(d, period.days, ...slice), was = metrics(d, period.before, ...slice);
  /* a KPI card for one metric: f writes it, `scale` 100 is for a share */
  const k = (name, key, f, note = '', scale = 1) => {
    const vs = now && was ? change(now[key], was[key]) : null;
    return kpi(name, f(now ? now[key] : null), { vs, was: vs == null ? 'no earlier week' : f(was[key]), note,
      points: series(d, key, ...slice).filter((p) => p.day <= period.end).map((p) => ({ day: p.day, v: p.v == null ? null : +(p.v * scale).toPrecision(6) })) });
  };
  return { period, slice, now: now || {}, k, avg: period.n > 1 ? ' · daily average' : '' };
}
const rate4 = (v) => pct(v, 4), usd2 = (v) => usd(v, 2), usd4 = (v) => usd(v, 4);
function heading(name, S, period, more = '') {
  return section(name, `${S.platform === 'ios' ? 'iOS' : 'Android'} · ${S.scope === 'US' ? 'United States' : 'all countries'} · ${span(period.days)}${period.n > 1 ? ' · daily average' : ''}${more} · ${period.before.length ? 'vs prior 7-day average' : 'the sheet has no 7 earlier days to compare with'}`);
}
const footer = (tags) => `<p class="foot">${tags} · verified purchases only · China and untrusted devices excluded</p>`;

/* ---- Acquisition ----------------------------------------------------------- */
export function acquisition(d, S) {
  const { period, now, k, avg } = frame(d, S, 'network', S.network);
  const only = S.network ? tag('all networks') : '';
  let h = heading('Acquisition', S, period, S.network ? ' · ' + esc(nice(S.network)) : '');

  /* 1. revenue: active users x payer rate x purchases per payer x average purchase */
  h += kpis([k('IAP revenue', 'iap', usd, now.iap == null ? '' : `${usd(now.iap + now.ads)} with ads`), k('Ad revenue', 'ads', usd), k('Active users', 'dau', num),
    k('Payer rate', 'rate', rate4, 'of active users', 100), k('Purchases / payer', 'ppp', (v) => num(v, 2)), k('Avg purchase', 'avg', usd2)]);

  /* 2. install age */
  const AGE = { d0: 'd0', '1-7': '1–7', '8-30': '8–30', '31+': '31+' };
  const ages = Object.keys(AGE).map((a) => ({ a, now: metrics(d, period.days, 'install_age', a), was: metrics(d, period.before, 'install_age', a) })).filter((x) => x.now);
  const ageIap = ages.reduce((t, x) => t + x.now.iap, 0), ageVs = ages.map((x) => change(x.now.iap, x.was && x.was.iap));
  h += card('Revenue by payer install age', '', only + tag('RAW'), ages.length ? table(
    ['Installed, days ago', 'Active', 'Payers', 'Payer rate', 'Revenue', 'Share', 'IAP / active', 'Ads', 'Ads / active', 'vs 7d'],
    ages.map((x, i) => [dot([C.teal, C.blue, C.purple, C.grey][i], AGE[x.a]), num(x.now.dau), num(x.now.payers), pct(x.now.rate, 4), usd(x.now.iap), pct(div(x.now.iap, ageIap)), usd(x.now.perActive, 4),
      usd(x.now.ads), usd(x.now.adsPerActive, 4), chip(ageVs[i]) || NONE])) : empty('No install-age rows for this choice.'));

  /* 3. payback */
  const s = spend7(d, period.end, S.network), co = cohorts(d, S.network), t = co.total, w = co.weeks;
  const tone = (v) => (v == null ? '' : v >= 1 ? 'up' : 'dn'), d7 = t && t.iap7 + t.ads7, d30 = t && t.iap30 + t.ads30, none = 'no spend in mature cohorts';
  const parts = (a, b) => (t ? `IAP ${pct(t[a])} · ads ${pct(t[b])}` : none);
  h += section('Payback') + card('UA economics', '', tag('ADJUST'), s.n ? stats(4, [
    stat(`Spend · ${s.n}d`, usd(s.cost), `${usd(s.cost / s.n)}/day · ${span(s.days)}`), stat(`Paid installs · ${s.n}d`, num(s.paidInstalls), S.network ? 'this network' : `organic ${num(s.organicInstalls)}`),
    stat('CPI', usd(s.cpi, 3), 'spend ÷ paid installs'), stat('Cost / new payer', usd2(div(s.cost, s.newPayers)), s.newPayers == null ? 'those days are not in Activity_Daily' : num(s.newPayers) + ' new payers'),
    stat('D7 ROAS · total', pct(d7), parts('iap7', 'ads7'), tone(d7)), stat('D30 ROAS · total', pct(d30), parts('iap30', 'ads30'), tone(d30)),
    stat('D30 IAP only', pct(t && t.iap30), t ? (t.iap30 >= 1 ? 'IAP pays back alone' : 'IAP does not pay back alone') : none, tone(t && t.iap30)), stat('Ads share of payback', pct(t && div(t.ads30, d30)), 'of D30 return')])
    + `<p class="note">ROAS is value per install ÷ cost per install, over ${w.length ? `the ${w.length} install weeks from ${day(w[0])} to ${day(w[w.length - 1])} that have reached day 30` : 'install weeks that have reached day 30 (none yet)'}.</p>` : empty('No Adjust rows for this choice.'));

  /* 4. channels */
  const ch = valuesOf(d, 'network').filter((n) => !S.network || n === S.network)
    .map((n) => ({ n, m: metrics(d, period.days, 'network', n), s: spend7(d, period.end, n), ro: (co.rows.find((c) => c.name === n) || {}).roas }))
    .filter((x) => x.m).sort((a, b) => b.m.iap - a.m.iap);
  const r30 = ch.map((x) => (x.ro ? x.ro.iap30 + x.ro.ads30 : null));
  h += section('Channels') + card(`Channels · ${span(period.days)}${avg}`, '', tag('RAW') + tag('ADJUST'), ch.length ? table(
    ['Channel', 'Active', 'Payers', 'Payer rate', 'Purch / payer', 'Avg purchase', 'Rev / active', 'IAP', 'Ads', 'Installs / day', 'Spend / day', 'CPI', 'D30 IAP', 'D30 ads', 'D30 total'],
    ch.map((x, i) => {
      const installs = x.s.paidInstalls + x.s.organicInstalls;
      return [esc(nice(x.n)), num(x.m.dau), num(x.m.payers), pct(x.m.rate, 4), num(x.m.ppp, 2), usd(x.m.avg, 2), usd(x.m.perActive, 4), usd(x.m.iap), usd(x.m.ads),
        installs ? num(installs / x.s.n) : NONE, x.s.cost ? usd(x.s.cost / x.s.n) : NONE, x.s.cost ? usd(x.s.cpi, 3) : NONE,
        pct(x.ro && x.ro.iap30), pct(x.ro && x.ro.ads30), r30[i] >= 1 ? `<b class="good">${pct(r30[i])}</b>` : pct(r30[i])];
    }), { dense: true })
    + (s.n ? `<p class="note">Installs, spend and CPI: Adjust, daily average of ${span(s.days)}. D30 columns: install weeks that have reached day 30.</p>` : '') : empty('No network rows for this choice.'));

  h += card('Cohort value per install', 'Install weeks that have reached day 30', tag('COHORT'), co.rows.length ? table(['Channel', 'Installs', 'IAP D7', 'IAP D30', 'Ads D7', 'Ads D30', 'Total D30'],
    co.rows.map((c) => [esc(nice(c.name)), num(c.installs), ...['iap7', 'iap30', 'ads7', 'ads30', 'total30'].map((k) => usd(c[k], 4))])) : empty('No install week has reached day 30 for this choice.'));

  /* daily by channel: the four biggest, the rest together */
  const days = daysOf(d), daily = (list) => days.map((x) => sum(d.daily.filter((r) => r[0] === x && r[1] === 'network' && list.includes(r[2])), 8));
  const ranked = ch.map((x) => ({ n: x.n, iap: metrics(d, days, 'network', x.n).iap })).sort((a, b) => b.iap - a.iap).map((x) => x.n);
  const stack = ranked.slice(0, 4).map((n, i) => ({ name: nice(n), color: [C.blue, C.teal, C.amber, C.pink][i], v: daily([n]) }));
  if (ranked.length > 4) stack.push({ name: 'Other', color: C.grey, v: daily(ranked.slice(4)) });
  h += card(`Daily IAP by channel · ${days.length} days`, '', stack.map((p) => `<span class="key"><i style="background:${p.color}"></i>${esc(p.name)}</span>`).join('') + tag('RAW'),
    stack.length ? columns(days.map(day), stack, 'Daily IAP revenue by channel') : empty('No network rows for this choice.'));

  /* 5. markets */
  const week = weekAt(d.countries, period.end), rows = d.countries.filter((r) => r[0] === week).sort((a, b) => b[4] - a[4]).slice(0, 10);
  const rates = rows.map((r) => div(r[3], r[2])), hi = best(rates), lo = best(rates, Math.min);
  h += section('Markets') + card(`Countries${week ? ' · week of ' + day(week) : ''}`, '', only + tag('RAW'), rows.length ? table(['Country', 'Weekly active', 'Payer rate', 'IAP', 'Rev / active'],
    rows.map((r, i) => [esc(r[1]), num(r[2]), `<span class="${i === hi ? 'good' : i === lo ? 'bad' : ''}">${pct(rates[i], 3)}</span>`, usd(r[4]), usd(div(r[4], r[2]), 4)])) : empty(NO_WEEK));
  return h + footer(`${tag('RAW')} raw events · ${tag('ADJUST')} spend, installs, CPI · ${tag('COHORT')} blank until mature`);
}

/* ---- Monetization ----------------------------------------------------------- */
export function monetization(d, S) {
  const { period, slice, now, k } = frame(d, S, 'build', S.build), only = S.build ? tag('all builds') : '';
  let h = heading('Monetization', S, period, S.build ? ' · build ' + esc(S.build) : '');

  /* 1. revenue */
  h += kpis([k('IAP revenue', 'iap', usd), k('Payers', 'payers', num), k('ARPPU', 'arppu', usd2, 'revenue ÷ payers'), k('Conversion', 'rate', rate4, `of ${big(now.dau)} active`, 100),
    k('New payers', 'fresh', num), k('Purchases', 'purchases', num, `${num(now.ppp, 2)} / payer`), k('Avg purchase value', 'avg', usd2, 'revenue ÷ purchases'), k('IAP / active user', 'perActive', usd4, `${big(now.dau)} active`)]);
  const days = daysOf(d), trend = (name, key, f) => {
    const pts = series(d, key, ...slice), fl = firstLast(pts);
    return `<div class="stat"><div class="stat-lbl">${name}</div><div class="tl"><b class="stat-val">${f(pts[pts.length - 1].v)}</b>${chip(fl.change)}</div>${spark(pts, kpiAccent(name), name + ' by day')}<div class="ends"><span>${f(fl.first)} avg</span><span>${f(fl.last)} avg</span></div></div>`;
  };
  h += card(`Trends · ${days.length} days to ${day(days[days.length - 1])}`, 'Last 7 days against the first 7', tag('RAW'),
    stats(5, [trend('IAP revenue', 'iap', usd), trend('Payers', 'payers', num), trend('Conversion', 'rate', rate4), trend('First-time conversion', 'firstRate', rate4), trend('ARPPU', 'arppu', usd2)]));
  h += card(`Daily IAP · ${days.length} days`, '', tag('RAW'), columns(days.map(day), [{ name: 'IAP', color: C.blue, v: series(d, 'iap', ...slice).map((p) => p.v) }], 'Daily IAP revenue'));

  /* 2. products */
  const week = weekAt(d.products, period.end);
  h += section('Products') + (week ? catalogue(d, S, week, only) + product(d, S, week) : card('Products', '', tag('RAW'), empty(NO_WEEK)));
  const bw = weekAt(d.bands, period.end), bands = d.bands.filter((r) => r[0] === bw).sort((a, b) => a[1].localeCompare(b[1])), bt = sum(bands, 2), br = sum(bands, 3);
  h += card(`Price bands${bw ? ' · week of ' + day(bw) : ''}`, '', only + tag('RAW'), bands.length ? table(['Band', 'Purch', 'Of purch', 'Revenue', 'Of rev', 'Avg'],
    bands.map((r) => [bare(r[1]), num(r[2]), pct(div(r[2], bt)), usd(r[3]), pct(div(r[3], br)), usd(div(r[3], r[2]), 2)])) : empty(NO_WEEK));

  /* 3. builds */
  const builds = valuesOf(d, 'build8').filter((b) => !S.build || b === S.build).map((b) => ({ b, m: metrics(d, period.days, 'build8', b) })).filter((x) => x.m && x.m.dau).sort((a, b) => b.m.dau - a.m.dau);
  const top = best(builds.map((x) => (x.m.dau >= 1000 ? x.m.rate : null)));                       // a handful of players is not a best build
  h += section('Builds') + card('Builds', 'Players who installed 8 or more days ago', tag('RAW'), builds.length ? table(['Build', 'DAU', 'Conversion', 'IAP / DAU', 'ARPPU'],
    builds.map((x, i) => [esc(x.b), num(x.m.dau), `<span class="${i === top ? 'good' : ''}">${pct(x.m.rate, 4)}</span>`, usd(x.m.perActive, 4), usd(x.m.arppu, 2)])) : empty('No build rows for this choice.'));
  return h + footer(`${tag('RAW')} raw events`);
}

function catalogue(d, S, week, only) {
  const { rows, total } = productsOf(d, week, S.shop), top = rows.slice(0, 14), revenue = rows.reduce((t, r) => t + r.revenue, 0);
  const pills = ['', 'City', 'Beach'].map((s) => `<button class="pill${s === S.shop ? ' active' : ''}" type="button" data-shop="${s}" aria-pressed="${s === S.shop}">${s || 'All shops'}</button>`).join('');
  return card(`Products · week of ${day(week)} · ${rows.length} products${rows.length > top.length ? ', top ' + top.length : ''}`, '', pills + only + tag('RAW'), rows.length ? table(
    ['Product', 'Shop', 'Category', 'Revenue', 'Share', 'Purch', 'Payers', 'Avg purchase'],
    top.map((r) => [esc(r.name), r.shops.map((s) => tag(esc(s))).join(' ') || NONE, /no product/.test(r.category) ? NONE : esc(r.category), usd(r.revenue), pct(r.share), num(r.purchases), num(r.payers), usd(r.avg, 2)]),
    { text: 3, foot: [`All ${rows.length} products`, '', '', usd(revenue), pct(div(revenue, total)), '', '', ''] }) : empty('Nothing sold in this shop that week.'));
}

function product(d, S, week) {
  const { rows: list, total } = productsOf(d, week), name = list.some((r) => r.name === S.product) ? S.product : (list[0] || {}).name;
  if (!name) return '';
  const p = productOf(d, name, week), n = p.now, v = (k) => change(n[k], p.before && p.before[k]), first = p.history[0].v, whole = change(n.revenue, first);
  const prior = (k, f) => (p.before ? `${chip(v(k))} prior wk ${f(p.before[k])}` : 'not sold the week before');
  const group = (head, rows, nameOf) => `<div><div class="stat-lbl">${head}</div>${rows.length ? bars(rows, (r) => `${nameOf(r.bucket)} · ${num(r.payers)}`, (r) => pct(r.share), (r) => r.share, () => C.teal) : empty('Not in the sheet for this product.')}</div>`;
  const choose = `<select data-popup id="fProduct" aria-label="Product">${list.map((r) => `<option${r.name === name ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`;
  return card(`Single product · ${esc(name)}`, '', choose + n.shops.map((s) => tag(esc(s))).join('') + (/no product/.test(n.category) ? '' : tag(esc(n.category))) + tag('RAW'),
    stats(6, [stat('Revenue', usd(n.revenue), prior('revenue', usd)), stat('Share of IAP', pct(n.share), 'of ' + usd(total)), stat('Payers', num(n.payers), prior('payers', num)), stat('Purchases', num(n.purchases), num(div(n.purchases, n.payers), 2) + ' / payer'), stat('Avg purchase', usd2(n.avg), prior('avg', usd2)),
      stat(`${p.history.length}-week change`, whole == null ? NONE : (whole > 0 ? '+' : '') + num(whole * 100) + '%', first ? `${usd(first)} → ${usd(n.revenue)}` : 'not sold in the first week', dir(whole))])
    + `<div class="stat-lbl gap">Revenue by week</div>${columns(p.history.map((x) => day(x.week)), [{ name, color: C.blue, v: p.history.map((x) => x.v) }], `Weekly revenue of ${name}`)}
    <div class="split">${group('Buyer type · share of revenue', p.kind, label)}${group('Shop level at purchase', p.level, label)}${group('Country tier', p.tier, (x) => (/^\d$/.test(x) ? 'Tier ' + x : label(x)))}</div>`);
}

/* ---- Payer Analytics --------------------------------------------------------- */
export function payers(d, S) {
  const { period, now, k } = frame(d, S), week = weekAt(d.payers, period.end), wk = week ? `week of ${day(week)}` : 'no finished week';
  const P = (name) => (week ? panel(d, week, name) : {}), all = (o, k) => Object.values(o).reduce((t, v) => t + v[k], 0);
  /* these four are measured once a week: their graph has one point per finished week, up to 12 */
  const weekList = [...new Set(d.payers.map((r) => r[0]))].sort().filter((w) => week && w <= week).slice(-12);
  const weekly = (f) => weekList.map((w) => ({ day: w, v: f(w) })).map((p) => ({ day: p.day, v: p.v == null || !isFinite(p.v) ? null : +p.v.toPrecision(6) }));
  const atWeek = (x, scale = 1) => weekly((w) => { const o = panel(d, w, 'percentile')[x]; return o && o.value != null ? o.value * scale : null; });
  const repeat = weekly((w) => { const m = panel(d, w, 'composition'), t = all(m, 'payers'); return m.new && t ? (t - m.new.payers) / t * 100 : null; });
  const pc = P('percentile'), at = (x) => (pc[x] ? pc[x].value : null), mix = P('composition'), mixAll = all(mix, 'payers'), mixRev = all(mix, 'revenue');

  /* 1. payers */
  let h = heading('Payer Analytics', S, period, ' · behaviour, cohorts and lifetime');
  h += kpis([k('Payers', 'payers', num), k('Payer rate', 'rate', rate4, `of ${big(now.dau)} DAU`, 100), k('New payers', 'fresh', num), k('ARPPU', 'arppu', usd2, 'revenue ÷ payers'),
    kpi('Median spend', usd2(at('median')), { was: `P90 ${usd2(at('p90'))}`, note: wk, points: atWeek('median') }), kpi('Time to 1st purchase', at('ttf_days') == null ? NONE : num(at('ttf_days')) + ' d', { was: 'median, install → first pay', note: wk, points: atWeek('ttf_days') }),
    kpi('Top 1% share', pct(at('top1_share')), { was: 'top 10% ' + pct(at('top10_share')), note: wk, points: atWeek('top1_share', 100) }), kpi('Repeat rate', mix.new ? pct(div(mixAll - mix.new.payers, mixAll)) : NONE, { was: 'paid before this week', note: wk, points: repeat })]);

  /* 2. composition */
  const kinds = [['new', 'New', C.teal], ['returning', 'Returning', C.blue], ['reactivated', 'Reactivated', C.purple]].filter(([k]) => mix[k]);
  const strip = kinds.map(([k, n, c]) => { const s = mix[k].payers / mixAll; return `<div style="flex:${s} 1 0;background:${c}" title="${n} ${pct(s)}">${s > 0.2 ? n + ' ' : ''}${s > 0.06 ? pct(s) : ''}</div>`; }).join('');
  const days = P('active_days'), tiers = P('spend_tier'), NO_PAYERS = 'No payer rows for a finished week.';
  h += `<div class="pair fill"><div class="stack">${card('Buyers composition · ' + wk, '', tag('RAW'), kinds.length ? `<div class="mix">${strip}</div>` + table(['Buyer', 'Payers', 'Share', 'Revenue', 'Of rev', 'ARPPU'],
    kinds.map(([k, n, c]) => [dot(c, n), num(mix[k].payers), pct(mix[k].payers / mixAll), usd(mix[k].revenue), pct(div(mix[k].revenue, mixRev)), usd(div(mix[k].revenue, mix[k].payers), 2)])) : empty(NO_PAYERS))}
    ${card('Payer spend tiers · ' + wk, 'Share of revenue by what a payer spent', tag('RAW'), Object.keys(tiers).length
    ? bars(Object.entries(tiers), ([k, v]) => `${bare(k)} · ${num(v.payers)} payers`, ([, v]) => pct(div(v.revenue, all(tiers, 'revenue'))), ([, v]) => v.revenue, () => C.blue) : empty(NO_PAYERS))}</div>
    ${card('Paid user stickiness · ' + wk, '', tag('RAW'), Object.keys(days).length ? stats(2, [stat('Payer share of MAU', pct(at('payer_mau'), 3), 'of monthly active users'), stat('Weekly payers', num(mixAll || null), 'unique')]) + `<div class="stat-lbl gap">Active days in the paying week</div>`
    + bars(Object.entries(days), ([k]) => `${k} ${k === '1' ? 'day' : 'days'}`, ([, v]) => pct(div(v.payers, all(days, 'payers'))), ([, v]) => v.payers, () => C.blue) : empty(NO_PAYERS))}</div>`;

  /* 3. journey */
  const life = P('lifetime'), steps = journey(life), lifeRows = Object.entries(life), nth = (n) => n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n] || 'th');
  const mostP = best(lifeRows.map(([, v]) => v.payers)), mostR = best(lifeRows.map(([, v]) => v.revenue));
  h += section('Repeat purchase') + `<div class="pair fill">${card('Payer journey · ' + wk, 'How many of the week\'s payers reached each lifetime purchase', tag('RAW'), steps.length ? bars(steps, (s) => `${nth(s.n)} purchase`, (s) => `${num(s.payers)} · ${pct(s.share)}`, (s) => s.payers, () => C.teal) : empty(NO_PAYERS))}
    ${card('Where payers stop · ' + wk, 'By lifetime purchases so far', tag('RAW'), lifeRows.length ? table(['Lifetime purchases', 'Payers', 'Share', 'Week rev', 'Of rev'], lifeRows.map(([k, v], i) => [bare(k), num(v.payers), `<span class="${i === mostP ? 'bad' : ''}">${pct(div(v.payers, all(life, 'payers')))}</span>`, usd(v.revenue), `<span class="${i === mostR ? 'good' : ''}">${pct(div(v.revenue, all(life, 'revenue')))}</span>`])) : empty(NO_PAYERS))}</div>`;

  const ret = retention(d, period.end), curve = conversion(d).filter((c) => c.rate != null);
  const heat = (v) => (v == null ? `<td class="blank">${NONE}</td>` : `<td style="background:rgba(0,229,195,${Math.min(0.5, 0.05 + v * 2).toFixed(2)})">${pct(v)}</td>`);
  h += `<div class="pair fill">${card('Payer retention', 'Payers who paid again 1 to 4 weeks later', tag('COHORT'), ret.length ? table(['First-pay week', 'Payers', 'W+1', 'W+2', 'W+3', 'W+4'], ret.map((r) => [day(r.week), num(r.payers), ...r.back.map(heat)])) : empty('No cohorts for this choice.'))}
    ${card('Conversion curve', 'Share of installs that have paid by each day', tag('COHORT'), curve.length ? bars(curve, (c) => 'D' + c.day, (c) => pct(c.rate, 3), (c) => c.rate, () => C.blue) + '<p class="note">Only install weeks that have reached day 30.</p>' : empty('No install week has reached day 30 for this choice.'))}</div>`;

  return h + footer(`${tag('RAW')} raw events · ${tag('COHORT')} blank until mature`);
}
