/**
 * axis.js - the shared graph look (design/shared/chart-look.js) on the
 * dashboard's own pages: Overview, Growth, Retention, Engagement, FTUE Funnel,
 * Progress Events, Stability. Dates read "9 Dec", not "12-09".
 *
 * Runs after chart-type.js. KPI sparklines are skipped (they have no axes).
 * The reports use the same look through design/shared/report-chart.js.
 */
import Chart from '../../src/shared/chart.js';
import { addLegendGap, dayLabel, isObj, styleAxis, styleLegend, styleSeries } from '../shared/chart-look.js';
export { dayLabel, timeStep, trimZeros } from '../shared/chart-look.js';

const PAGES = '#tab-overview, #tab-growth, #tab-retention, #tab-playtime, #tab-ftue, #tab-events, #tab-stability, #tab-rating';

function look(chart) {
  const cv = chart.canvas;
  if (!cv || !cv.closest || !cv.closest(PAGES) || cv.closest('.kpi-spark-box')) return;
  const o = chart.config && chart.config.options;
  if (!o || !o.scales) return;
  const data = chart.config.data;
  if (data && Array.isArray(data.labels) && data.labels.some((l) => dayLabel(l) !== l)) data.labels = data.labels.map(dayLabel);
  const flat = o.indexAxis === 'y';
  Object.keys(o.scales).forEach((k) => { if (isObj(o.scales[k])) styleAxis(chart, k, o.scales[k], (k[0] === 'x') === flat); });
  styleSeries(chart);
  styleLegend(o);
}

function legendGap(chart) {
  const cv = chart.canvas;
  if (cv && cv.closest && cv.closest(PAGES)) addLegendGap(chart);
}

Chart.register({ id: 'hubAxis', beforeInit: look, beforeUpdate: look, beforeLayout: legendGap });
