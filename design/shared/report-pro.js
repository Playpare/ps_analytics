/**
 * report-pro.js - the dashboard design for the reports (Negative Spend, UA
 * Report, Monetization, Life Time, ASO, and the Executive page through
 * reports/exec/exec-pro.js), matching the hub so the whole dashboard reads as
 * one. Its rules are scoped under html.report-pro, which this file adds.
 *
 * What it adds:
 *   - an icon on every KPI card, chosen from the card's label
 *   - the hub's wave graph along the bottom of KPI cards, from REAL data:
 *       1. a card's own data-spark="v1,v2,..." when a report provides one
 *       2. otherwise the chart on the same page whose series has the same
 *          name as the card ("Revenue" card <- "Revenue" series, "Overall
 *          Spend" <- "Cost"). No match, no wave - nothing is invented.
 *   - the delta line under a value split like the hub's: coloured arrow and
 *     percentage, the rest in quiet grey
 *   - the report's header on one line (tabs, date, status, Refresh)
 */
import './report-pro.css';
import './page-fit.css';     // every report fills the window, at any size
import Chart from '../../src/shared/chart.js';
import './chart-type.js';   // one chart typeface on every report (Life Time and Negative Spend lacked it)
import './chart-motion.js';   // one duration and one curve for every chart (see the file)
import './chart-pro.js';    // every chart drawn the way the hub's Overview draws them
import './report-chart.js'; // ... with the hub's axes, square legends, bars and dates
import './report-polish.css'; // one spacing and one type scale; last, so it wins
import { iconFor } from './pro-icons.js';
import { kpiAccent } from './kpi-colors.js';
import { setWave, markUnits } from './kpi-wave.js'; // the card itself (kpi-card.css), its graph and the pop-up over it


const CARD = '.kpi, .kpi-card, .act';
const LABEL = ':scope > .l, :scope > .kpi-label, :scope > .hd';

/* ---- names -> the same word set, so a card can find its chart series ---- */
const STOP = new Set(['total', 'avg', 'average', 'overall', 'the', 'of', 'per', 'period', 'usd',
  'daily', 'weekly', 'monthly', 'sum', 'all', 'selected', 'combined', 'in', 'and', '']);
const SYN = { spend: 'cost', spent: 'cost', costs: 'cost', revenues: 'revenue', installs: 'install' };
const key = (s) => String(s || '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9%]+/g, ' ')
  .split(' ').map((w) => SYN[w] || w).filter((w) => !STOP.has(w)).sort().join(' ');

/* values are shown in the card's own units: $ / % / plain, read off its value.
   top is the graph's largest value: it sets the decimals, so every number in
   one pop-up is written the same way */
function fmtLike(card, v, top) {
  const txt = ((card.querySelector(':scope > .v, :scope > .kpi-value, :scope > .amt') || {}).textContent || '').trim();
  const a = Math.abs(v), t = Math.max(a, top || 0);
  if (/%\s*$/.test(txt)) return v.toFixed(t >= 10 ? 1 : t >= 1 ? 2 : 4) + '%';
  const compact = a >= 1e6 ? (a / 1e6).toFixed(2) + 'M' : a >= 1e4 ? (a / 1e3).toFixed(1) + 'K'
    : t >= 100 ? Math.round(a).toLocaleString('en-US') : a.toFixed(t >= 1 ? 2 : 4);
  return (v < 0 ? '−' : '') + (/\$/.test(txt) ? '$' : '') + compact + (/\ds$/.test(txt) ? 's' : '');   /* seconds: "1,487s" */
}
/* every chart on the page as { canvas, key, n, data, labels } per dataset */
function chartSeries() {
  const out = [];
  const all = Chart && Chart.instances ? Object.values(Chart.instances) : [];
  all.forEach((ch) => {
    const labels = (ch.data && ch.data.labels) || [];
    if (labels.length < 4) return;
    const canvas = ch.canvas;
    (ch.data.datasets || []).forEach((ds) => {
      const data = (ds.data || []).map((v) => (v && typeof v === 'object' ? v.y : v))
        .map((v) => (v == null || v === '' ? null : +v));
      if (data.filter((v) => v != null && isFinite(v)).length < 2) return;
      out.push({ canvas, key: key(ds.label), n: labels.length, data, labels: labels.map(String) });
    });
  });
  return out;
}

/* { vals, dates }: the card's own data-spark (+ data-spark-dates), or the
   same-named series of a chart on the same page */
function seriesFor(card, label, all) {
  const own = card.getAttribute('data-spark');
  if (own) {
    const dd = card.getAttribute('data-spark-dates');
    return { vals: own.split(',').map(Number), dates: dd ? dd.split(',') : null };
  }
  /* Monetization (the only report with #tabnav) names its own series card by
     card (weekly.legacy.js setSpark): "Revenue" there means a different
     figure on every slide, so nothing is matched by name */
  if (document.getElementById('tabnav')) return null;
  const k = key(label);
  if (!k) return null;
  const scope = card.closest('.view, main, .slide, section') || document.body;
  const hits = all.filter((s) => s.key === k && scope.contains(s.canvas));
  if (!hits.length) return null;
  hits.sort((a, b) => b.n - a.n);                // most points: the daily chart
  return { vals: hits[0].data, dates: hits[0].labels };
}

/* "▼ 0.8% vs previous period (prev: $314.9K)" -> coloured part + grey rest */
function splitDelta(d) {
  if (d.dataset.proText === d.textContent) return;
  const m = /^\s*([▲▼•↑↓]\s*[+\-−]?[\d.,]+%)(.*)$/s.exec(d.textContent);
  if (!m) { d.dataset.proText = d.textContent; return; }
  d.innerHTML = '<b class="pro-dv"></b><span class="pro-mut"></span>';
  d.firstChild.textContent = m[1];
  d.lastChild.textContent = m[2];
  d.dataset.proText = d.textContent;
}

function paint() {
  const series = chartSeries();
  document.querySelectorAll(CARD).forEach((card) => {
    const lbl = card.querySelector(LABEL);
    if (!lbl) return;
    const text = lbl.textContent.trim();
    if (!text) return;
    if (card.dataset.icoFor !== text) {
      card.dataset.icoFor = text;
      card.style.setProperty('--ico', iconFor(text));
      card.style.setProperty('--kc', kpiAccent(text));
    }
    markUnits(card);
    const ser = seriesFor(card, text, series);
    const vals = ser && ser.vals;
    const sig = vals ? vals.length + ':' + vals.slice(0, 3).join('|') + ':' + vals.slice(-3).join('|') : '';
    if (card.dataset.proSpark !== sig) {
      card.dataset.proSpark = sig;
      const pairs = vals ? vals.map((v, i) => ({ v, d: ser.dates ? ser.dates[i] : null })).filter((p) => p.v != null && isFinite(p.v)) : [];
      const top = Math.max(0, ...pairs.map((p) => Math.abs(p.v)));
      setWave(card, pairs.map((p) => p.v), pairs.map((p) => p.d), (v) => fmtLike(card, v, top));
    }
    const d = card.querySelector(':scope > .d');
    /* UA: delta-up/down/flat; Monetization: up/down ("▲ +1.2% WoW vs ...") */
    if (d && /\b(delta-(up|down|flat)|up|down|dn)\b/.test(d.className)) splitDelta(d);
  });

  oneLineHeader();
}

/* ---- one-line header ------------------------------------------------------
   Every report has a top bar (tabs and/or status + Refresh) and, under it, a
   second row (date filter; ASO's tabs; Life Time's toggles). The second row
   is marked .pro-row and lifted onto the top bar's line by the CSS; this
   measures the room the top bar's own left (tabs) and right (status +
   Refresh) groups need, so the lifted row sits between them. */
function oneLineHeader() {
  const root = document.documentElement;
  const top = document.querySelector('body > .top, body > #tabnav, .top');
  if (!top) return;
  if (!top.classList.contains('pro-top')) top.classList.add('pro-top');
  /* in priority order: Monetization's bar sits in different parents in live
     and error mode, so it is found by id wherever it is */
  const row = ['#weeklyFilterBar', '.view.active > .slide > .sh', 'body > .subtop', '.subtop', 'body > .sh']
    .map((s) => document.querySelector(s)).find(Boolean);
  document.querySelectorAll('.pro-row').forEach((r) => { if (r !== row) r.classList.remove('pro-row'); });
  if (!row) return;
  if (!row.classList.contains('pro-row')) row.classList.add('pro-row');
  root.classList.remove('pro-stack');
  const tb = top.getBoundingClientRect(), mid = tb.left + tb.width / 2;
  let leftEdge = tb.left, rightEdge = tb.right;
  [...top.children].forEach((ch) => {
    const r = ch.getBoundingClientRect();
    if (!r.width || getComputedStyle(ch).display === 'none') return;
    if (r.left < mid) leftEdge = Math.max(leftEdge, r.right);
    else rightEdge = Math.min(rightEdge, r.left);
  });
  root.style.setProperty('--pro-th', Math.round(tb.height) + 'px');
  root.style.setProperty('--pro-lw', Math.max(0, Math.ceil(leftEdge - tb.left)) + 'px');
  root.style.setProperty('--pro-cw', Math.max(0, Math.ceil(tb.right - rightEdge)) + 'px');
  /* not enough room for one line: page-fit.css puts the row under the top bar */
  const at = [...row.children].map((c) => c.getBoundingClientRect()).filter((r) => r.width);
  const need = at.length ? Math.max(...at.map((r) => r.right)) - Math.min(...at.map((r) => r.left)) : 0;
  root.classList.toggle('pro-stack', top.scrollWidth > top.clientWidth + 1 || (leftEdge - tb.left) + (tb.right - rightEdge) + need + 48 > tb.width + 1);
}

{
  document.documentElement.classList.add('report-pro');
  let queued = false;
  const run = () => { queued = false; paint(); };
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(run); } };
  /* charts draw after data arrives: repaint the waves whenever one updates */
  try { Chart.register({ id: 'reportProSpark', afterUpdate: later }); } catch (e) { /* already registered */ }
  const start = () => {
    run();
    new MutationObserver(later).observe(document.body, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ['data-spark', 'data-spark-dates', 'class'] });
    window.addEventListener('resize', later);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}
