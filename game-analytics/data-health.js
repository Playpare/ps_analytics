/**
 * data-health.js - the Data Health page.
 *
 * Shows the report data_health.js in the backend prepares every morning at 9: cards,
 * the tabs that need attention, then the others in closed sections, and two charts.
 * The backend gives every tab its state; the page checks nothing itself, so it opens
 * at once. "Check now" runs the same check on request, after a sheet has been corrected.
 */
import { iconFor } from '../design/shared/pro-icons.js';

const SHOWN = 3;          // gaps listed per tab before "more"
const BEHIND = 8;         // tabs in the "Most behind" chart
const LONGEST = 30;       // days its bars can show; a longer one is cut, its label is not

let report = null, error = '', busy = false, ctx = null, root = null, timer = null;

const n = (v, one, many = one + 's') => `${v.toLocaleString('en-US')} ${v === 1 ? one : many}`;
/** Late or empty. The table, the cards and the Overview's badge all count with this. */
export const needsAttention = (t) => t.state === 'late' || t.state === 'empty';
/** The last check could not read it, so nothing is known: not ok, and not late either. */
export const notChecked = (t) => t.state === 'not checked';
/** How many tabs need attention; null when there is no report with states to count. */
export const attentionCount = (r) => (r && r.tabs.some((t) => t.state) ? r.tabs.filter(needsAttention).length : null);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-12-09 as "9 Dec 2026". */
export function day(iso) {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${+d} ${MONTHS[m - 1]} ${y}`;
}
/** "9 Dec 2026", or "9 to 14 Dec 2026". */
export function span(from, to) {
  if (from === to) return day(from);
  const a = day(from).split(' '), b = day(to);
  return (from.slice(0, 7) === to.slice(0, 7) ? a[0] : from.slice(0, 4) === to.slice(0, 4) ? a.slice(0, 2).join(' ') : a.join(' ')) + ' to ' + b;
}

/** The old gaps of one tab in words: days without rows, then empty cells. */
export function gaps(t) {
  const unit = t.every === 'weekly' ? 'week' : 'day', who = (os) => (os ? os + ': ' : '');
  return [...t.missing.list.map((m) => who(m.os) + 'no data ' + span(m.from, m.to) + (m.count > 1 ? ` (${n(m.count, unit)})` : '')),
    ...t.blanks.list.map((b) => (b.dates.length
      ? `${b.what}${b.os ? ' (' + b.os + ')' : ''} empty: ${b.dates.slice(0, 2).map((g) => span(g[0], g[1])).join(', ')}${b.dates.length > 2 ? ' and earlier' : ''}`
      : `${n(b.count, 'row')} without a date`))];
}

/** Reads the saved report. Also used by the Overview's note. */
export async function loadDataHealth(api, action = 'dhReport') {
  const r = await api(action);
  if (!Array.isArray(r.tabs)) throw new Error('The report could not be read.');
  report = r;
  return r;
}

export async function renderDataHealth(el, helpers) {
  if (!el) return;
  ctx = helpers;
  if (root !== el) {
    root = el;
    root.addEventListener('click', (e) => { if (e.target.closest('[data-dh=check]')) checkNow(); });
    root.addEventListener('pointermove', showTip);
    root.addEventListener('pointerleave', hideTip);
  }
  if (busy) return;
  if (report) draw(); else ctx.loader(true);
  try { await loadDataHealth(ctx.api); error = ''; } catch (e) { error = words(e); }
  ctx.loader(false);
  draw();
  follow();
}

/* A check is at work, started here, by someone else or by the trigger: look again until it is done. */
function follow() {
  clearTimeout(timer);
  if (report && report.running) timer = setTimeout(async () => {
    if (!busy) try { await loadDataHealth(ctx.api); draw(); if (!report.running) ctx.changed(); } catch { /* next time */ }
    follow();
  }, 15000);
}

async function checkNow() {
  if (busy) return;
  busy = true; error = ''; draw();
  try { await loadDataHealth(ctx.api, 'dhCheckNow'); } catch (e) { error = words(e); }
  busy = false;
  ctx.changed();
  draw();
  follow();
}

const words = (e) => (/unknown action/i.test(e.message)
  ? 'Data Health is not on the live backend yet. Deploy the backend first.' : e.message);

/** "16 Dec 2026, 9:02 AM" from the sheet's own 2026-12-16T09:02 (Pakistan time). */
function when(stamp) {
  const [h, m] = stamp.slice(11).split(':');
  return `${day(stamp)}, ${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}

const num = (v) => v.toLocaleString('en-US');
const short = (iso) => day(iso).split(' ').slice(0, 2).join(' ');

/** The six cards, drawn like the Overview's: [label, value, good | bad | flat, line below, its grey part, colour, icon]. */
function cards(tabs) {
  const used = tabs.filter((t) => t.state !== 'not used'), bad = used.filter(needsAttention).length, dark = used.filter(notChecked).length, rows = tabs.reduce((a, t) => a + (t.rows || 0), 0);
  const of = (source) => used.filter((t) => t.source === source), sources = [...new Set(tabs.map((t) => t.source))];
  const feed = (label, source, colour, icon) => {
    const all = of(source), good = all.filter((t) => !needsAttention(t) && !notChecked(t)).length, latest = all.map((t) => t.latest).sort().pop();
    return [label, latest ? short(latest) : '—', good === all.length ? 'good' : 'bad', `${good} of ${all.length}`, 'tabs ok', colour, icon];
  };
  const { loaded, revenue } = report.iap || {}, age = loaded ? Math.floor((Date.now() - new Date(loaded + '+05:00')) / 864e5) : 0;
  return [
    ['Tabs Loading', `${used.length - bad - dark} of ${used.length}`, bad || dark ? 'bad' : 'good', bad ? `${bad} late or empty` : dark ? `${dark} not checked` : 'none is late', '', '#2dd4a7', 'level'],
    ['Total Rows', !rows ? '—' : rows >= 1e6 ? (rows / 1e6).toFixed(2) + 'M' : rows >= 1e4 ? (rows / 1e3).toFixed(1) + 'K' : num(rows), 'flat', rows ? n(sources.length, 'source') : 'press Check now', '', '#22d3ee', 'sessions'],
    ['Raw Load', loaded ? short(loaded) : '—', loaded && age < 2 ? 'good' : 'bad', !loaded ? 'no load found' : age < 1 ? 'today' : n(age, 'day') + ' ago', loaded ? when(loaded).split(', ')[1] : '', '#38bdf8', 'playtime'],
    feed('Adjust Load', 'Adjust', '#60a5fa', 'roas'),
    feed('Console Feed', 'Console', '#818cf8', 'install'),
    revenue ? ['Revenue Check', revenue.status, /^ok$/i.test(revenue.status) ? 'good' : 'bad', `${revenue.gap}% gap`, 'raw to console, ' + short(revenue.date), '#a78bfa', 'crash-free']
      : ['Revenue Check', 'pending', 'flat', 'no data yet', '', '#a78bfa', 'crash-free'],
  ];
}

/** The late tabs, longest first: [{ tab, days, why }]. */
export function behind(tabs) {
  return tabs.filter((t) => t.state === 'late').map((t) => ({ tab: t.tab, days: t.days, why: Object.keys(t.by).filter((os) => t.by[os].last).map((os) => `${os ? os + ': ' : ''}last data ${day(t.by[os].last)}`).join(', ') }))
    .sort((a, b) => b.days - a.days);
}

/* The pop-up on the charts, in the look of the one on the Overview's cards. data-tip is
   its title, then its lines, a line as "tone:words". */
const tipOf = (title, ...lines) => ctx.esc([title, ...lines.filter(Boolean)].join('|'));
function hideTip() { const t = document.getElementById('dhTip'); if (t) t.hidden = true; }
function showTip(e) {
  const on = e.target.closest('[data-tip]');
  if (!on) { hideTip(); return; }
  let t = document.getElementById('dhTip');
  if (!t) { t = document.createElement('div'); t.id = 'dhTip'; document.body.append(t); }
  const [title, ...lines] = on.dataset.tip.split('|');
  t.innerHTML = `<b>${ctx.esc(title)}</b>` + lines.map((x) => { const i = x.indexOf(':'); return `<span class="${x.slice(0, i)}">${ctx.esc(x.slice(i + 1))}</span>`; }).join('');
  t.hidden = false;
  const r = t.getBoundingClientRect();
  t.style.left = Math.max(6, Math.min(e.clientX - r.width / 2, innerWidth - r.width - 6)) + 'px';
  t.style.top = (e.clientY - r.height - 14 < 6 ? e.clientY + 20 : e.clientY - r.height - 14) + 'px';
}

const chart = (name, title, sub, body) => `<section class="card dh-chart ${name}"><h2 class="card-title">${title}</h2><p>${sub}</p>${body}</section>`;
const bar = (name, parts, rest, label, tip) => `<div class="dh-bar" data-tip="${tip}"><span>${ctx.esc(name)}</span><div>${
  parts.filter((x) => x[0]).map(([size, tone]) => `<i class="${tone}" style="flex:${size}"></i>`).join('')}<u style="flex:${rest}"></u></div><em>${label}</em></div>`;

function sourceChart(all) {
  const tabs = all.filter((t) => t.state !== 'not used'), rows = [...new Set(tabs.map((t) => t.source))].map((source) => {
    const of = tabs.filter((t) => t.source === source), bad = of.filter(needsAttention).length, wait = of.filter((t) => t.state === 'waiting').length, dark = of.filter(notChecked).length;
    return { source, of: of.length, ok: of.length - bad - wait - dark, wait, bad, dark };
  }).sort((a, b) => b.of - a.of), most = rows.length ? rows[0].of : 1;
  return chart('sources', 'Health by source', 'Tabs in each state', rows.map((s) => bar(s.source, [[s.ok, 'ok'], [s.wait, 'wait'], [s.bad, 'bad'], [s.dark, 'dark']], most - s.of, `${s.ok} of ${s.of} ok`,
    tipOf(s.source, `ok:${s.ok} ok`, s.wait && `off:${s.wait} waiting`, s.bad && `bad:${s.bad} late or empty`, s.dark && `off:${s.dark} not checked`))).join('') + '<div class="dh-key"><i class="ok"></i>ok<i class="wait"></i>waiting<i class="bad"></i>late or empty<i class="dark"></i>not checked</div>');
}

function behindChart(tabs) {
  const all = behind(tabs), scale = Math.min(LONGEST, all.length ? all[0].days : 1);
  if (!all.length) return chart('behind', 'Most behind', 'Days past the normal delay', '<div class="dh-none">No tab is late</div>');
  return chart('behind', 'Most behind', 'Days past the normal delay' + (all[0].days > LONGEST ? `. Bars stop at ${LONGEST} days` : ''), all.slice(0, BEHIND).map((t) => {
    const size = Math.min(t.days, scale);
    return bar(t.tab, t.days > LONGEST ? [[size * .9, 'bad'], [size * .1, 'bad']] : [[size, 'bad']], scale - size, n(t.days, 'day'), tipOf(t.tab, `bad:${n(t.days, 'day')} late`, 'off:' + t.why));
  }).join('') + (all.length > BEHIND ? `<div class="dh-key">and ${all.length - BEHIND} more in the table above</div>` : ''));
}

/** The normal delay of a tab in words. */
const normal = (t) => (t.normal === null || t.normal === undefined ? '—' : t.every === 'weekly' ? `week end + ${n(t.normal, 'day')}` : n(t.normal, 'day'));

/** What the check says about itself: [tone, words]. A check that did not run, or failed, must be visible. */
export function checkNotes(r, now = Date.now()) {
  const { daily, page } = r.runs || {}, at = (stamp) => new Date(stamp + '+05:00').getTime(), out = [];
  const old = !daily || now - at(daily.started) > 26 * 36e5;
  if (old) out.push(['warn', daily ? `The morning check has not run since ${when(daily.started)}.` : 'The morning check has not run yet.']);
  [[daily, 'The morning check'], [page, 'The check asked for']].forEach(([run, name]) => {
    if (!run || (run === page && daily && page.started < daily.started) || (run === daily && page && page.started > daily.started && page.finished)) return;
    if (run.error) out.push(['bad', `${name} of ${when(run.started)} failed: ${run.error}`]);
    else if (!run.finished && !r.running) out.push(['bad', `${name} of ${when(run.started)} started but did not finish.`]);
  });
  if (daily && daily.mail && daily.mail !== 'sent') out.push(['bad', daily.mail]);
  return out;
}

/** The sections under the table, closed: [state, title, what it means]. */
const SECTIONS = [
  ['waiting', 'Waiting', 'Past the normal delay, not yet late.'],
  ['old gap', 'Old gaps', 'Days or cells missing in the past. New data arrives.'],
  ['not used', 'Not used', 'No page reads these tabs.'],
  ['ok', 'Up to date', 'Within the normal delay.'],
];

function draw() {
  const esc = ctx.esc, tabs = report ? report.tabs : [], bad = tabs.filter(needsAttention).sort((a, b) => b.days - a.days), dark = tabs.filter(notChecked);
  const checking = busy || !!(report && report.running), stated = attentionCount(report) !== null;
  const last = tabs.map((t) => t.checked).sort().pop(), open = new Set([...root.querySelectorAll('details[data-state][open]')].map((d) => d.dataset.state));

  hideTip();
  root.innerHTML = `
    <div class="dh-head">
      <div>
        <p>${last ? `Last checked ${when(last)}. ` : ''}Every tab is checked every morning at 9.</p>
        ${report && stated ? checkNotes(report).map(([tone, text]) => `<p class="${tone}">${esc(text)}</p>`).join('') : ''}
        ${error ? `<p class="bad" role="alert">${esc(error)}</p>` : ''}
        ${report && tabs.length && !stated ? '<p class="warn">The live backend is older than this page and gives no states. Deploy the backend, then press Check now.</p>' : ''}
        ${report && !tabs.length && !checking ? '<p class="warn">There is no report yet. Press Check now.</p>' : ''}
      </div>
      ${report ? `<button type="button" class="dh-btn" data-dh="check" ${checking ? 'disabled' : ''}>${checking ? '<i></i>Checking, this takes a few minutes' : 'Check now'}</button>` : ''}
    </div>
    ${stated ? `${dark.length ? `<section class="card dh-dark">
      <h2 class="card-title">Not checked <small>${n(dark.length, 'tab')} the last check could not read. Not counted as ok. The dates are from the last time it could.</small></h2>
      ${table(dark)}
    </section>` : ''}
    <div class="kpi-grid g6">${cards(tabs).map(([label, value, tone, sub, grey, colour, icon]) => `
      <div class="kpi has-spark" data-ico-for="${label}" style="--kc:${colour};--ico:${esc(iconFor(icon))}"><div class="kpi-text">
        <div class="kpi-label">${label}</div><div class="kpi-val">${esc(value)}</div>
        <div class="kpi-trend ${tone}">${esc(sub)}${grey ? ` <span>${esc(grey)}</span>` : ''}</div></div></div>`).join('')}</div>
    <section class="card dh-attention">
      <h2 class="card-title">Needs attention <small data-dh="count">${bad.length ? n(bad.length, 'tab') + ' late or empty' : 'no tab is late or empty'}</small></h2>
      ${bad.length ? table(bad) : ''}
    </section>
    ${SECTIONS.map(([state, title, sub]) => {
      const of = tabs.filter((t) => t.state === state);
      return of.length ? `<details class="card dh-more" data-state="${state}"${open.has(state) ? ' open' : ''}><summary>${title} <small>${n(of.length, 'tab')}. ${sub}</small></summary>${table(of)}</details>` : '';
    }).join('')}
    <div class="dh-charts">${sourceChart(tabs)}${behindChart(tabs)}</div>` : ''}`;
}

const table = (tabs) => `<div class="dh-scroll"><table>
  <thead><tr><th>Tab</th><th>Last data, iOS</th><th>Last data, Android</th><th class="num">Days late</th><th>Normal delay</th><th>Filled</th><th>Pages affected</th></tr></thead>
  <tbody>${tabs.map(row).join('')}</tbody></table></div>`;

/** The last day of one platform. A tab that does not tell them apart has one date for both. */
function lastDay(t, os) {
  const one = t.by[os] || t.by[''];
  if (!one) return '—';
  if (!one.last) return '<span class="dh-pill bad">no data</span>';
  return one.state === 'ok' ? day(one.last) : `<span class="dh-pill ${one.state === 'late' ? 'bad' : 'warn'}">${day(one.last)}</span>`;
}

function row(t) {
  const esc = ctx.esc, lines = gaps(t).map((x) => `<li>${esc(x)}</li>`), more = lines.slice(SHOWN), problem = t.unread || t.error;
  const how = t.how === 'not known' ? 'Not known' : t.how === 'by hand' ? 'By hand' : t.how === 'automatic' ? 'Automatic' : t.how;
  return `<tr data-tab="${esc(t.id)}">
    <td><b>${esc(t.tab)}</b><small>${esc(t.book)}</small>${problem ? `<small class="bad">${esc(problem)}</small>` : ''}${
      lines.length ? `<ul>${lines.slice(0, SHOWN).join('')}</ul>` : ''}${more.length ? `<details><summary>${more.length} more</summary><ul>${more.join('')}</ul></details>` : ''}</td>
    <td>${lastDay(t, 'iOS')}</td><td>${lastDay(t, 'Android')}</td>
    <td class="num">${t.state === 'late' || t.state === 'waiting' ? num(t.days) : '—'}</td><td>${normal(t)}</td>
    <td>${esc(how)}${t.writer !== t.how ? `<small>${esc(t.writer)}</small>` : ''}<small>${t.ran ? `Last success ${when(t.ran)}` : 'Last success is not recorded'}</small></td>
    <td>${t.pages.length ? esc(t.pages.join(', ')) : 'none'}</td></tr>`;
}
