/**
 * data-health.js - the Data Health page.
 *
 * Shows the report data-health.gs prepares every morning at 9: six cards, two
 * charts, then one table with every sheet, those with missing dates or missing values first. The page
 * checks nothing itself, so it opens at once. "Check now" runs the same check
 * on request, after a sheet has been corrected.
 */
import { iconFor } from '../design/shared/pro-icons.js';

const SHOWN = 3;          // problems listed per sheet before "more"
const BEHIND = 8;         // tabs in the "Most behind" chart
const LONGEST = 30;       // days its bars can show; a longer one is cut, its label is not

let report = null, error = '', busy = false, ctx = null, root = null, timer = null;

const n = (v, one, many = one + 's') => `${v.toLocaleString('en-US')} ${v === 1 ? one : many}`;
export const hasProblem = (t) => !!(t.error || t.missing.count || t.blanks.count);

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

/** The problems of one sheet in words: { missing: [], blanks: [] }. */
export function describe(t) {
  const unit = t.every === 'weekly' ? 'week' : 'day', who = (os) => (os ? os + ': ' : '');
  return {
    missing: t.missing.list.map((m) => who(m.os) + (m.stopped
      ? (m.since ? `no data since ${day(m.since)}` : 'no data in this period')
      : span(m.from, m.to) + (m.count > 1 ? ` (${n(m.count, unit)})` : ''))),
    blanks: t.blanks.list.map((b) => (b.dates.length
      ? `${b.what}${b.os ? ' (' + b.os + ')' : ''}: ${b.dates.slice(0, 2).map((g) => span(g[0], g[1])).join(', ')}${b.dates.length > 2 ? ' and earlier' : ''}`
      : `${n(b.count, 'row')} without a date`)),
  };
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
  ? 'Data Health is not on the live backend yet. Add data-health.gs to the Apps Script project, run dhSetup and deploy a new version.' : e.message);

/** "16 Dec 2026, 9:02 AM" from the sheet's own 2026-12-16T09:02 (Pakistan time). */
function when(stamp) {
  const [h, m] = stamp.slice(11).split(':');
  return `${day(stamp)}, ${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
}

const num = (v) => v.toLocaleString('en-US');
const short = (iso) => day(iso).split(' ').slice(0, 2).join(' ');

/** [word, colour, what is wrong] for the Status column. */
function status(t) {
  if (t.error) return t.rows === 0 ? ['empty', 'warn', t.error] : ['not checked', 'bad', t.error];
  const d = describe(t), what = [...d.missing, ...d.blanks];
  if (!what.length) return ['ok', 'ok', ''];
  return [t.missing.count ? `${n(t.missing.count, t.every === 'weekly' ? 'week' : 'day')} missing` : n(t.blanks.count, 'empty cell'), 'bad', what];
}

/** The six cards, drawn like the Overview's: [label, value, good | bad | flat, line below, its grey part, colour, icon]. */
function cards(tabs) {
  const bad = tabs.filter(hasProblem).length, rows = tabs.reduce((a, t) => a + (t.rows || 0), 0);
  const of = (source) => tabs.filter((t) => t.source === source), sources = [...new Set(tabs.map((t) => t.source))];
  const feed = (label, source, colour, icon) => {
    const all = of(source), good = all.filter((t) => !hasProblem(t)).length, latest = all.map((t) => t.latest).sort().pop();
    return [label, latest ? short(latest) : '—', good === all.length ? 'good' : 'bad', `${good} of ${all.length}`, 'tabs ok', colour, icon];
  };
  const { loaded, revenue } = report.iap || {}, age = loaded ? Math.floor((Date.now() - new Date(loaded + '+05:00')) / 864e5) : 0;
  return [
    ['Tabs Loading', `${tabs.length - bad} of ${tabs.length}`, bad ? 'bad' : 'good', bad ? `${bad} open` : 'all up to date', '', '#2dd4a7', 'level'],
    ['Total Rows', !rows ? '—' : rows >= 1e6 ? (rows / 1e6).toFixed(2) + 'M' : rows >= 1e4 ? (rows / 1e3).toFixed(1) + 'K' : num(rows), 'flat', rows ? n(sources.length, 'source') : 'press Check now', '', '#22d3ee', 'sessions'],
    ['Raw Load', loaded ? short(loaded) : '—', loaded && age < 2 ? 'good' : 'bad', !loaded ? 'no load found' : age < 1 ? 'today' : n(age, 'day') + ' ago', loaded ? when(loaded).split(', ')[1] : '', '#38bdf8', 'playtime'],
    feed('Adjust Load', 'Adjust', '#60a5fa', 'roas'),
    feed('Console Feed', 'Console', '#818cf8', 'install'),
    revenue ? ['Revenue Check', revenue.status, /^ok$/i.test(revenue.status) ? 'good' : 'bad', `${revenue.gap}% gap`, 'raw to console, ' + short(revenue.date), '#a78bfa', 'crash-free']
      : ['Revenue Check', 'pending', 'flat', 'no data yet', '', '#a78bfa', 'crash-free'],
  ];
}

/** The tabs whose data stopped, longest first: [{ tab, days, why }]. */
export function behind(tabs) {
  return tabs.map((t) => {
    const late = t.missing.list.filter((m) => m.stopped && m.since).map((m) => ({ tab: t.tab, days: Math.round((Date.parse(m.to) - Date.parse(m.since)) / 864e5), why: `${m.os ? m.os + ': ' : ''}last data ${day(m.since)}` }));
    return late.sort((a, b) => b.days - a.days)[0];
  }).filter(Boolean).sort((a, b) => b.days - a.days);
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

function sourceChart(tabs) {
  const all = [...new Set(tabs.map((t) => t.source))].map((source) => {
    const of = tabs.filter((t) => t.source === source), ok = of.filter((t) => !hasProblem(t)).length, off = of.filter((t) => t.error && t.rows !== 0).length;
    return { source, of: of.length, ok, off, bad: of.length - ok - off };
  }).sort((a, b) => b.of - a.of), most = all[0].of;
  return chart('sources', 'Health by source', 'Tabs in each state', all.map((s) => bar(s.source, [[s.ok, 'ok'], [s.bad, 'bad'], [s.off, 'off']], most - s.of, `${s.ok} of ${s.of} ok`,
    tipOf(s.source, `ok:${s.ok} ok`, s.bad && `bad:${s.bad} missing data`, s.off && `off:${s.off} not checked`))).join('') + '<div class="dh-key"><i class="ok"></i>ok<i class="bad"></i>missing data<i class="off"></i>not checked</div>');
}

function behindChart(tabs) {
  const all = behind(tabs), scale = Math.min(LONGEST, all.length ? all[0].days : 1);
  if (!all.length) return chart('behind', 'Most behind', 'Days late', '<div class="dh-none">No tab is behind</div>');
  return chart('behind', 'Most behind', 'Days late' + (all[0].days > LONGEST ? `. Bars stop at ${LONGEST} days` : ''), all.slice(0, BEHIND).map((t) => {
    const size = Math.min(t.days, scale);
    return bar(t.tab, t.days > LONGEST ? [[size * .9, 'bad'], [size * .1, 'bad']] : [[size, 'bad']], scale - size, n(t.days, 'day'), tipOf(t.tab, `bad:${n(t.days, 'day')} late`, 'off:' + t.why));
  }).join('') + (all.length > BEHIND ? `<div class="dh-key">and ${all.length - BEHIND} more in the table below</div>` : ''));
}

function draw() {
  const esc = ctx.esc, tabs = report ? report.tabs : [], bad = tabs.filter(hasProblem);
  const checking = busy || !!(report && report.running);
  const last = tabs.map((t) => t.checked).sort().pop();
  const late = last && Date.now() - new Date(last + '+05:00') > 26 * 36e5;

  hideTip();
  root.innerHTML = `
    <div class="dh-head">
      <div>
        <p>${last ? `Last checked ${when(last)}. ` : ''}${report && report.weeks ? `Daily sheets: the last ${report.days} days, checked every morning at 9. Weekly sheets: the last ${report.weeks} weeks, checked on Thursdays.` : 'Daily sheets are checked every morning at 9, weekly sheets on Thursdays.'}</p>
        ${late ? '<p class="warn">The morning check has not run since then.</p>' : ''}
        ${error ? `<p class="bad" role="alert">${esc(error)}</p>` : ''}
        ${report && !last && !checking ? '<p class="warn">There is no report yet. Run dhSetup in Apps Script, or press Check now.</p>' : ''}
      </div>
      ${report ? `<button type="button" class="dh-btn" data-dh="check" ${checking ? 'disabled' : ''}>${checking ? '<i></i>Checking, this takes a few minutes' : 'Check now'}</button>` : ''}
    </div>
    ${last ? `<div class="kpi-grid g6">${cards(tabs).map(([label, value, tone, sub, grey, colour, icon]) => `
      <div class="kpi has-spark" data-ico-for="${label}" style="--kc:${colour};--ico:${esc(iconFor(icon))}"><div class="kpi-text">
        <div class="kpi-label">${label}</div><div class="kpi-val">${esc(value)}</div>
        <div class="kpi-trend ${tone}">${esc(sub)}${grey ? ` <span>${esc(grey)}</span>` : ''}</div></div></div>`).join('')}</div>
    <div class="dh-charts">${sourceChart(tabs)}${behindChart(tabs)}</div>
    <section class="card">
      <h2 class="card-title">Tab freshness <small>${bad.length ? n(bad.length, 'tab needs', 'tabs need') + ' attention, listed first' : 'every tab is up to date'}</small></h2>
      <div class="dh-scroll"><table>
        <thead><tr><th>Tab</th><th class="num">Rows</th><th>Window</th><th>Source</th><th>Cadence</th><th>Status</th></tr></thead>
        <tbody>${[...bad, ...tabs.filter((t) => !hasProblem(t))].map(row).join('')}</tbody>
      </table></div>
    </section>` : ''}`;
}

function row(t) {
  const esc = ctx.esc, [word, tone, what] = status(t);
  const lines = [].concat(what || []).map((x) => `<li>${esc(x)}</li>`), more = lines.slice(SHOWN);
  return `<tr class="${tone}">
    <td><b>${esc(t.tab)}</b><small>${esc(t.book)}</small></td>
    <td class="num">${t.rows === null || t.rows === undefined ? '—' : num(t.rows)}</td>
    <td>${t.latest ? (t.first ? span(t.first, t.latest) : 'to ' + day(t.latest)) : '—'}</td>
    <td>${esc(t.source)}</td><td>${esc(t.every)}</td>
    <td><span class="dh-pill ${tone}">${esc(word)}</span>${lines.length ? `<ul>${lines.slice(0, SHOWN).join('')}</ul>` : ''}${
      more.length ? `<details><summary>${more.length} more</summary><ul>${more.join('')}</ul></details>` : ''}</td></tr>`;
}
