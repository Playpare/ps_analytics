/**
 * report-chart.js - the shared graph look (chart-look.js) on the reports:
 * Negative Spend, UA Report, IAP, Monetization, Life Time and ASO. Loaded by
 * report-pro.js after chart-pro.js, which does the colours and the tooltip.
 * The dashboard's own pages get the same look from design/hub/axis.js.
 * Not for Creative, and not for Executive (it draws with its own Chart.js).
 */
import Chart from '../../src/shared/chart.js';
import { addLegendGap, isObj, styleAxis, styleLegend, styleSeries } from './chart-look.js';

const YEARLY = /^(\d+ [A-Z][a-z]{2}) \d\d$/;       // "9 Dec 26"

/* the report's own label writer, not the one Chart.js fills in */
const own = (t) => !!t && typeof t.callback === 'function' && t.callback !== Chart.defaults.scales.category.ticks.callback;

const skip = (chart) => {
  const o = chart.config && chart.config.options;
  return !chart.canvas || chart.$proSkip || !o || !o.scales || !Object.values(o.scales).some((s) => isObj(s) && s.display !== false);
};
/* Monetization enlarges its whole page; the text in its graphs is made
   smaller by the same amount, so it matches the other reports. */
const zoomOf = (chart) => parseFloat(getComputedStyle(chart.canvas).getPropertyValue('--mon-zoom')) || 1;

/* "9 Dec 26" -> "9 Dec" along the axis, while the graph covers under a year */
function shortDates(chart, s) {
  const t = s.ticks = s.ticks || {};
  if (own(t)) return;
  t.callback = function (v) {
    const all = this.chart.data.labels || [], label = this.getLabelForValue(v);
    const day = (l) => Date.parse(String(l).replace(/(\d\d)$/, '20$1'));
    const m = YEARLY.exec(label);
    return m && day(all[all.length - 1]) - day(all[0]) < 330 * 864e5 ? m[1] : label;
  };
  t.callback.$short = true;
}

function look(chart) {
  if (skip(chart)) return;
  const o = chart.config.options, k = zoomOf(chart), flat = o.indexAxis === 'y';
  const labels = (chart.config.data && chart.config.data.labels) || [];
  Object.keys(o.scales).forEach((id) => {
    const s = o.scales[id];
    if (!isObj(s)) return;
    const values = (id[0] === 'x') === flat, auto = s.ticks && s.ticks.autoSkip;
    styleAxis(chart, id, s, values, k);
    if (values) s.ticks.includeBounds = false;                       // no "1.31x" squeezed against "1.20x"
    else {
      if (flat || (auto === false && own(s.ticks))) s.ticks.autoSkip = auto !== false && !flat;   // every name, every Monday
      if (!flat && labels.some((l) => YEARLY.test(l))) shortDates(chart, s);
    }
  });
  styleSeries(chart, labels.length <= 4 ? 72 : 40);
  styleLegend(o, k);
}

function gap(chart) {
  const lg = chart.legend;
  /* ASO and UA already leave this space themselves */
  if (lg && !lg._axisGapApplied && !lg._uaAxisGapApplied && !skip(chart)) addLegendGap(chart, zoomOf(chart));
}

Chart.register({ id: 'reportChart', beforeInit: look, beforeUpdate: look, beforeLayout: gap });
