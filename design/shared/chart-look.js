/**
 * chart-look.js - the one look of a graph, used by the dashboard's own pages
 * (design/hub/axis.js) and by the reports (design/shared/report-chart.js):
 *
 *   axes     same size and weight, no slanted dates, faint horizontal lines
 *            only, few and round steps (400K, 15m)
 *   legends  equal square boxes, evenly spaced, starting at the left; a dashed
 *            box is a dashed line (trend, target)
 *   bars     same width limit, same gaps, same rounded corners
 *   lines    same thickness
 */
import Chart from '../../src/shared/chart.js';

const COLOUR = '#d3dae8';
const GRID = 'rgba(255,255,255,.06)';
const FONT = { family: "'Segoe UI', 'Segoe UI Variable', system-ui, Arial, sans-serif", size: 13.5, weight: '500' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BOX = 12, LEGEND_GAP = 14;

export const isObj = (v) => !!v && typeof v === 'object';
const sized = (px, k) => Object.assign({}, FONT, { size: +(px / k).toFixed(2) });

/** "12-09" -> "9 Dec". Anything else is left as it is. */
export function dayLabel(l) {
  const m = /^(\d\d)-(\d\d)$/.exec(l);
  return m && MONTHS[+m[1] - 1] ? +m[2] + ' ' + MONTHS[+m[1] - 1] : l;
}

/** "450.0K" -> "450K", "$5.00M" -> "$5M", "8.0Kh" -> "8Kh". */
export const trimZeros = (s) => (typeof s === 'string' ? s.replace(/(\d)\.0+(?=[KMB])/, '$1') : s);

/** A round step, in seconds, giving about four lines up to `max`. */
export function timeStep(max) {
  const steps = [15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  return steps.find((s) => max / s <= 5) || Math.ceil(max / 5 / 3600) * 3600;
}

function axisMax(chart, id) {
  let max = 0;
  ((chart.config.data && chart.config.data.datasets) || []).forEach((d) => {
    if ((d.yAxisID || 'y') !== id) return;
    (d.data || []).forEach((v) => { const n = isObj(v) ? +v.y : +v; if (n > max) max = n; });
  });
  return max;
}

/** k: the page zoom the chart sits in (Monetization), so its text ends up the same size. */
export function styleAxis(chart, id, s, values, k = 1) {
  const t = s.ticks = s.ticks || {};
  if (typeof t.color !== 'function') t.color = COLOUR;
  t.font = sized(13.5, k);
  if (isObj(s.title) && typeof s.title.color !== 'function') s.title.color = COLOUR;
  s.border = Object.assign({}, s.border, { display: false });
  if (!values) {
    s.grid = Object.assign({}, s.grid, { display: false });
    /* dates need air between them; "L1 L2 L3" does not */
    const dates = ((chart.config.data && chart.config.data.labels) || []).some((l) => /^\d+ [A-Z][a-z]{2}( \d\d)?$/.test(l));
    Object.assign(t, { padding: 8, maxRotation: 0, minRotation: 0, autoSkip: true, autoSkipPadding: dates ? 18 : 6 });
    return;
  }
  const second = id !== 'x' && id !== 'y';           // a right-hand axis draws no lines of its own
  s.grid = Object.assign({}, s.grid, { display: !second, color: GRID, drawTicks: false });
  t.padding = 10;
  if (!t.maxTicksLimit) t.maxTicksLimit = 6;
  const cb = t.callback;
  if (typeof cb === 'function' && !cb.$trimmed) {
    /* An axis in seconds is stepped in whole minutes. */
    let probe = '';
    try { probe = String(cb.call({}, 600, 0, [])); } catch (e) { /* not a plain formatter */ }
    if (probe === '10m' && !t.stepSize) t.stepSize = timeStep(axisMax(chart, id));
    const minutes = probe === '10m';
    t.callback = function (...a) { return minutes && a[0] === 0 ? '0m' : trimZeros(cb.apply(this, a)); };
    t.callback.$trimmed = true;
  }
}

export function styleSeries(chart, maxBar = 40) {
  const o = chart.config.options;
  const stacked = Object.values(o.scales || {}).some((s) => s && s.stacked);
  ((chart.config.data && chart.config.data.datasets) || []).forEach((d) => {
    if ((d.type || chart.config.type) === 'bar') {
      if (!Array.isArray(d.borderWidth)) d.borderWidth = 0;
      d.borderRadius = stacked ? 3 : 6;
      d.maxBarThickness = maxBar;
      d.categoryPercentage = 0.74;
      d.barPercentage = 0.9;
    } else if (!(Array.isArray(d.borderDash) && d.borderDash.length)) {
      d.borderWidth = 2.5;
    }
  });
}

export function styleLegend(o, k = 1) {
  const lg = o.plugins && o.plugins.legend;
  if (!lg || lg.display === false) return;
  lg.align = 'start';
  const l = lg.labels = lg.labels || {};
  Object.assign(l, { usePointStyle: false, boxWidth: BOX / k, boxHeight: BOX / k, padding: 20 / k, color: COLOUR,
    font: sized(14, k) });
  if (l.$look) return;
  l.$look = true;
  const base = l.generateLabels || Chart.defaults.plugins.legend.labels.generateLabels;
  l.generateLabels = function (chart) {
    return (base.call(this, chart) || []).map((i) => {
      const line = typeof i.strokeStyle === 'string' && i.strokeStyle !== 'transparent';
      return Object.assign(i, { lineWidth: 1.5, borderRadius: 3, strokeStyle: line ? i.strokeStyle : i.fillStyle,
        lineDash: i.$trend || (i.lineDash || []).length ? [3, 2] : [] });
    });
  };
}

/* Chart.js has no "space under the legend" setting, so the box is made taller. */
export function addLegendGap(chart, k = 1) {
  const lg = chart.legend;
  if (!lg || lg.$gap) return;
  lg.$gap = true;
  const fit = lg.fit;
  lg.fit = function () { fit.call(this); if (this.options.display) this.height += LEGEND_GAP / k; };
}
