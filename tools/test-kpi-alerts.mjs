/**
 * test-kpi-alerts.mjs - every KPI that can alert must have somewhere to land:
 * a line in SPOT (game-analytics/kpi-alerts.js) whose title and tabs exist in
 * that page's own code. A renamed card fails here instead of in front of a user.
 *
 *   node tools/test-kpi-alerts.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';
import { SPOT, alertDate, spotFor } from '../game-analytics/kpi-alerts.js';

const BACK = new URL('../../backend/projects/game-dashboard/thresholds/', import.meta.url);
if (!existsSync(new URL('KpiSources.js', BACK))) { console.log('  KPI alerts: skipped, the backend repo is not next to this one'); process.exit(0); }
const ctx = vm.createContext({ console });
vm.runInContext(readFileSync(new URL('KpiSources.js', BACK), 'utf8'), ctx);
vm.runInContext(readFileSync(new URL('KpiMonitor.js', BACK), 'utf8').match(/var KM_PAGE_IDS = \{[\s\S]*?\};/)[0], ctx);

const read = (...f) => f.map((x) => readFileSync(new URL('../' + x, import.meta.url), 'utf8')).join('\n');
const hub = read('index.html', 'game-analytics/game-analytics.legacy.js');
const CODE = { exec: read('reports/exec/index.html'), negative: read('reports/negative-spend/index.html', 'reports/negative-spend/glance.js'),
  uareport: read('reports/ua/index.html'),
  monetization: read('reports/weekly/index.html', 'reports/weekly/weekly.legacy.js'),
  tilldate: read('reports/till-date/index.html', 'reports/till-date/till-date.legacy.js'), aso: read('reports/aso/index.html', 'reports/aso/aso.legacy.js') };

let n = 0, bad = 0;
const ok = (label, c) => { n++; if (!c) { bad++; console.log('  FAIL  ' + label); } };
const known = new Set();
for (const [group, kpis] of Object.entries(ctx.KM_PAGES)) {
  const page = ctx.KM_PAGE_IDS[group], code = CODE[page] || hub;
  ok(`${group} has a page id`, page && new RegExp(`\\n  ${page}: `).test(hub));
  for (const k of kpis) {
    known.add(k.id);
    if (!SPOT[k.id]) { ok(`${group}: ${k.id} has a place`, false); continue; }
    for (const p of ['android', 'ios']) {
      if (k.only && k.only !== p) continue;
      const s = spotFor({ kpi_id: k.id + (k.per ? ':Rewarded' : ''), game_id: 'mss_' + p, page });
      /* Life Time writes the platform in front of some titles while drawing. */
      const has = (t) => code.includes(t) || code.includes(t.replace(/^(Android|iOS) /, '${lbl} '));
      ok(`${group}: ${k.id} title "${s.titles[0]}"`, s.titles.some(has));
      for (const sel of s.press) {
        const bits = [...sel.matchAll(/#([\w-]+)|="('?[\w-]+'?)"/g)].map((m) => m[1] || m[2]);
        ok(`${group}: ${k.id} button ${sel}`, bits.length && bits.every((b) => code.includes(b)));
      }
    }
  }
}
for (const [iso, said] of [['2026-12-14', '14th Dec 2026'], ['2026-12-01', '1st Dec 2026'], ['2026-11-22', '22nd Nov 2026'], ['2026-03-03', '3rd Mar 2026'], ['2026-12-11', '11th Dec 2026'], ['', '']]) ok(`date ${iso}`, alertDate(iso) === said);
Object.keys(SPOT).forEach((id) => ok(`${id} is still a KPI`, known.has(id)));
console.log(`  KPI alerts: ${n - bad} of ${n} passed`);
process.exit(bad ? 1 : 0);
