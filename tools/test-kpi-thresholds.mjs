/**
 * test-kpi-thresholds.mjs - the rules and previews on the Thresholds form.
 * The monitoring engine itself is tested in the backend repo
 * (tools/test-kpi-monitor.mjs).
 *
 *   node tools/test-kpi-thresholds.mjs
 */
import { validateThreshold, boundaries, formatKpi, kpisFor } from '../game-analytics/kpi-thresholds.js';

let n = 0, bad = 0;
const eq = (label, got, want) => {
  n++;
  if (JSON.stringify(got) !== JSON.stringify(want)) { bad++; console.log(`  FAIL  ${label}\n        got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
};
const OK = { game_id: 'g', kpi_id: 'k', direction: 'down', compare_to: 'median_7d', use_stat_layer: true,
  warn_pct: '10', crit_pct: '25' };
const fields = (p) => Object.keys(validateThreshold({ ...OK, ...p }));

eq('valid', fields({}), []);
const K = [{ id: 'dau' }, { id: 'anr', only: 'android', fixed: { android: 0.47 } }, { id: 'crash', fixed: { android: 1.09 } }, { id: 'visitors', only: 'android' }];
eq('fixed and other-platform KPIs are not offered', ['android', 'ios'].map((p) => kpisFor(K, p).map((k) => k.id)), [['dau', 'visitors'], ['dau', 'crash']]);
eq('critical must exceed warning', fields({ crit_pct: '10' }), ['crit_pct']);
eq('comparison must be chosen', fields({ compare_to: '' }), ['compare_to']);
eq('blank', fields({ warn_pct: '' }), ['warn_pct']);
eq('zero and negative', [fields({ warn_pct: '0' }), fields({ warn_pct: '-1' })], [['warn_pct'], ['warn_pct']]);
eq('cannot fall over 100%, can rise', [fields({ crit_pct: '150' }), fields({ crit_pct: '150', direction: 'up' })], [['crit_pct'], []]);

eq('profit can fall over 100%', Object.keys(validateThreshold({ ...OK, crit_pct: '150' }, true)), []);

eq('down', boundaries(40, 25, 'down'), [{ side: 'below', value: 30 }]);
eq('up', boundaries(40, 25, 'up'), [{ side: 'above', value: 50 }]);
eq('both', boundaries(40, 25, 'both').map((b) => b.value), [30, 50]);
eq('no baseline, no limit', boundaries(null, 25, 'down'), []);
eq('a loss', formatKpi(-208.68, 'money'), '-$208.68');
eq('format', [formatKpi(30, 'pct'), formatKpi(1234.5, 'money'), formatKpi(null, 'pct')], ['30%', '$1,234.50', '—']);

console.log(`  KPI threshold form: ${n - bad} of ${n} passed`);
process.exit(bad ? 1 : 0);
