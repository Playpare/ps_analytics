/**
 * test-data-health-page.mjs - the Data Health page and the Overview's badge.
 *
 *   npm run test:data-health
 *
 * Builds its own copy into dist-health-test/, with stub endpoints that page.route
 * answers, so nothing is sent anywhere. Made-up tabs, one or more in every state.
 *   --shot <folder>  also saves screenshots;  --report <file>  shows that report
 */
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { needsAttention, notChecked, attentionCount, gaps, behind, checkNotes } from '../game-analytics/data-health.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), DIST = join(ROOT, 'dist-health-test');
const arg = (name) => { const i = process.argv.indexOf(name); return i < 0 ? '' : process.argv[i + 1]; };
let pass = 0, fail = 0;
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${a}\n        want ${b}`); } };

/* ── The report, as the backend sends it ── */
const one = (last, state, days = 0) => ({ last, state, days });
const tab = (name, state, by, o = {}) => ({ id: 'dashboard|' + name + '|', source: 'Adjust', book: 'Book', tab: name, every: 'daily', checked: '2026-12-30T09:01', rows: 10, first: '2026-01-01', latest: '2026-12-29', error: '', state, by, last: {},
  days: Math.max(0, ...Object.values(by).map((x) => x.days)), normal: 1, how: 'by hand', writer: 'pasted from Adjust', pages: ['Growth'], ran: '', unread: '', missing: { count: 0, list: [] }, blanks: { count: 0, list: [] }, ...o });
const TABS = [
  tab('fine', 'ok', { Android: one('2026-12-29', 'ok'), iOS: one('2026-12-29', 'ok') }),
  tab('ios_late', 'late', { Android: one('2026-12-29', 'ok'), iOS: one('2026-12-20', 'late', 9) }, { how: 'automatic', writer: 'sync.js', ran: '2026-12-20T07:00', pages: ['Growth', 'Overview'] }),
  tab('long_late', 'late', { Android: one('2026-08-16', 'late', 135) }, { source: 'Console', normal: 2 }),
  tab('no_rows', 'empty', {}, { rows: 0, latest: '', error: 'This sheet is empty.' }),
  tab('soon', 'waiting', { '': one('2026-12-14', 'waiting', 1) }, { every: 'weekly', normal: 2 }),
  tab('holes', 'old gap', { Android: one('2026-12-29', 'ok'), iOS: one('2026-12-29', 'ok') }, { missing: { count: 2, list: [{ os: 'iOS', from: '2026-11-03', to: '2026-11-04', count: 2 }] }, blanks: { count: 1, list: [{ what: 'Spend', os: '', count: 1, dates: [['2026-10-01', '2026-10-01', 1]] }] } }),
  tab('Build_Log', 'not used', {}, { how: 'not known', writer: 'no writer found', pages: [], error: 'Only the example row is here, no data yet.' }),
];
const now = new Date(Date.now() + 5 * 36e5).toISOString().slice(0, 16), run = (o = {}) => ({ started: now, finished: now, error: '', unread: [], ...o });
const REPORT = { tabs: TABS, history_days: 90, running: false, runs: { daily: run(), page: null }, iap: null };

/* ── The parts ── */
eq('only late and empty need attention', TABS.filter(needsAttention).map((t) => t.tab), ['ios_late', 'long_late', 'no_rows']);
eq('an old backend without states gives no count, not a wrong one', attentionCount({ tabs: TABS.map(({ state, ...t }) => t) }), null);
eq('gaps in words', gaps(TABS[5]), ['iOS: no data 3 to 4 Nov 2026 (2 days)', 'Spend empty: 1 Oct 2026']);
eq('most behind: late tabs, longest first', behind(TABS).map((t) => [t.tab, t.days]), [['long_late', 135], ['ios_late', 9]]);
const T0 = Date.parse('2026-12-30T10:00:00+05:00'), notes = (daily, page = null, running = false) => checkNotes({ runs: { daily, page }, running }, T0).map((x) => x[1]);
const at = (started, o = {}) => ({ started, finished: started, error: '', unread: [], ...o });
eq('a check that ran says nothing', notes(at('2026-12-30T09:00')), []);
eq('never ran', notes(null), ['The morning check has not run yet.']);
eq('did not run today', notes(at('2026-12-28T09:00')), ['The morning check has not run since 28 Dec 2026, 9:00 AM.']);
eq('failed', notes(at('2026-12-30T09:00', { finished: '', error: 'Service error' })), ['The morning check of 30 Dec 2026, 9:00 AM failed: Service error']);
eq('cut off', notes(at('2026-12-30T09:00', { finished: '' })), ['The morning check of 30 Dec 2026, 9:00 AM started but did not finish.']);
eq('at work now: not called cut off', notes(at('2026-12-30T09:00', { finished: '' }), null, true), []);
eq('an email it could not send; a tab it could not read has its own section instead', notes(at('2026-12-30T09:00', { unread: [['a', 'RAW', 'No permission']], mail: 'The email could not be sent: x' })), ['The email could not be sent: x']);

/* ── The page ── */
const STUB = 'https://script.google.com/macros/s/TEST_ONLY_NOT_A_REAL_DEPLOYMENT/exec', names = [...new Set(['AUTH', 'GAME', ...(readFileSync(join(ROOT, 'src/shared/config.js'), 'utf8').match(/VITE_API_[A-Z_]+/g) || []).map((x) => x.slice(9))])];
rmSync(DIST, { recursive: true, force: true });
try {
  execFileSync('npx', ['vite', 'build', '--outDir', DIST, '--emptyOutDir'], { cwd: ROOT, stdio: 'pipe', shell: process.platform === 'win32', env: { ...process.env, ...Object.fromEntries(names.map((x) => ['VITE_API_' + x, STUB])) } });
} catch (err) { console.error('\n  the test build failed:\n' + String(err.stdout || err) + '\n'); process.exit(1); }
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]), file = join(DIST, path === '/' ? 'index.html' : path);
  if (!file.startsWith(DIST) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' }); res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch();

async function open(report) {
  const page = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => sessionStorage.setItem('mss3d_token', 'a.b.c'));
  const me = { username: 's', name: 'Sample', role: 'viewer', team: 'Data', access: { full: true, edit: true, team: 'Data' } };
  await page.route('**/macros/s/**', (route) => {
    const asked = decodeURIComponent(route.request().url()) + (route.request().postData() || '');
    const body = /dhReport|dhCheckNow/.test(asked) ? report : { ...me, user: me, meta: { from: '2026-12-16', to: '2026-12-29' }, daily: [], games: [{ id: 'mss_android', name: 'MSS' }] };
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.waitForFunction(() => typeof goTab === 'function' && document.querySelector('.nav-item[data-tab=datahealth]'), null, { timeout: 15000 });
  await page.waitForTimeout(1500);
  const badge = await page.evaluate(() => { const b = document.getElementById('overviewDataStatus'); return b.hidden ? null : document.getElementById('overviewDataStatusLabel').textContent.trim(); });
  if (arg('--shot')) await page.locator('#overviewDataStatus').screenshot({ path: join(arg('--shot'), 'data-health-badge.png') }).catch(() => {});
  await page.evaluate(() => goTab('datahealth'));
  await page.waitForSelector('#dhRoot .dh-head', { timeout: 15000 }); await page.waitForTimeout(400);
  return { page, badge, errors };
}
{
  const { page, badge, errors } = await open(REPORT);
  const seen = await page.evaluate(() => {
    const text = (e) => e.innerText.replace(/\s+/g, ' ').trim(), root = document.getElementById('dhRoot');
    return { count: text(root.querySelector('[data-dh=count]')), rows: [...root.querySelectorAll('.dh-attention tbody tr')].map((r) => [...r.cells].map(text)), heads: [...root.querySelectorAll('.dh-attention th')].map((h) => h.textContent),
      more: [...root.querySelectorAll('details[data-state]')].map((d) => [d.dataset.state, d.open, d.querySelectorAll('tbody tr').length]), firstCard: root.querySelector('.kpi-val').textContent, all: root.textContent };
  });
  eq('the badge has the same number as the page', [badge, seen.count, seen.rows.length], ['3 sheets need attention', '3 tabs late or empty', 3]);
  eq('the columns', seen.heads, ['Tab', 'Last data, iOS', 'Last data, Android', 'Days late', 'Normal delay', 'Filled', 'Pages affected']);
  eq('late first, longest first, then empty', seen.rows.map((r) => r[0].split(' ')[0]), ['long_late', 'ios_late', 'no_rows']);
  eq('iOS late while Android is fine: both dates are there', seen.rows[1].slice(1), ['20 Dec 2026', '29 Dec 2026', '9', '1 day', 'Automatic sync.js Last success 20 Dec 2026, 7:00 AM', 'Growth, Overview']);
  eq('a writer that records nothing: said', seen.rows[0][5], 'By hand pasted from Adjust Last success is not recorded');
  eq('the other states are in closed sections', seen.more, [['waiting', false, 1], ['old gap', false, 1], ['not used', false, 1], ['ok', false, 1]]);
  eq('tabs no page uses are not in the total', seen.firstCard, '3 of 6');
  eq('no whale', /whale/i.test(seen.all), false);
  eq('no script errors', errors, []);
  await page.click('details[data-state="old gap"] > summary');
  eq('a section opens', await page.evaluate(() => document.querySelector('details[data-state="old gap"] li').innerText), 'iOS: no data 3 to 4 Nov 2026 (2 days)');
}
{
  const { badge, page } = await open({ ...REPORT, tabs: TABS.filter((t) => !needsAttention(t)) });
  eq('nothing late: the badge and the page agree', [badge, await page.locator('[data-dh=count]').innerText()], ['No sheet needs attention', 'no tab is late or empty']);
}
{
  const { badge, page } = await open({ tabs: TABS.map(({ state, by, ...t }) => t), days: 2, weeks: 2, running: false });
  eq('an older backend: no number on the badge, and the page says why', [badge, (await page.locator('#dhRoot').innerText()).includes('Deploy the backend')], [null, true]);
}
{
  const dark = tab('unread_one', 'not checked', { Android: one('2026-12-29', 'ok'), iOS: one('2026-12-29', 'ok') }, { unread: 'No permission' });
  eq('not checked is not late or empty', [needsAttention(dark), notChecked(dark)], [false, true]);
  const { badge, page } = await open({ ...REPORT, tabs: [...TABS, dark] });
  const seen = await page.evaluate(() => {
    const root = document.getElementById('dhRoot'), text = (e) => e.innerText.replace(/\s+/g, ' ').trim(), parts = [...root.children].map((e) => e.className);
    return { above: parts.findIndex((c) => c.includes('dh-dark')) < parts.findIndex((c) => c.includes('kpi-grid')) && parts.some((c) => c.includes('dh-dark')), row: text(root.querySelector('.dh-dark tbody tr td')),
      loading: text(root.querySelector('.kpi-text')), adjust: text(root.querySelector('[data-ico-for="Adjust Load"] .kpi-trend')), source: text(root.querySelector('.sources .dh-bar em')), okRows: root.querySelectorAll('details[data-state=ok] tbody tr').length };
  });
  eq('not checked: at the top of the page, with the reason', [seen.above, seen.row], [true, 'unread_one Book No permission']);
  eq('and in no ok count: the cards, the chart, the closed section', [seen.loading, seen.adjust, seen.source, seen.okRows], ['Tabs Loading 3 of 7 3 late or empty', '3 of 6 tabs ok', '2 of 6 ok', 1]);
  eq('the badge still counts late and empty only', badge, '3 sheets need attention');
  if (arg('--shot')) { await page.screenshot({ path: join(arg('--shot'), 'data-health-not-checked-sample.png') }); }
  const only = await open({ ...REPORT, tabs: [TABS[0], dark] });
  eq('nothing late but one tab unknown: the badge does not say all is well', [only.badge, await only.page.evaluate(() => document.getElementById('overviewDataStatus').classList.contains('is-ok'))], ['1 sheet not checked', false]);
  const none = await open({ ...REPORT, tabs: [{ ...dark, checked: '', last: {}, by: {} }] });
  eq('no tab could be read at all: shown, not "no report yet"', await none.page.evaluate(() => [document.querySelectorAll('.dh-dark tbody tr').length, document.getElementById('dhRoot').innerText.includes('no report yet')]), [1, false]);
}
if (arg('--shot') && arg('--report')) {
  const { page } = await open(JSON.parse(readFileSync(arg('--report'), 'utf8')));
  await page.screenshot({ path: join(arg('--shot'), 'data-health-page-top.png') });
  await page.locator('#dhRoot').screenshot({ path: join(arg('--shot'), 'data-health-page.png') });
  await page.evaluate(() => document.querySelectorAll('details[data-state]').forEach((d) => { d.open = d.dataset.state !== 'ok'; }));
  await page.locator('#dhRoot').screenshot({ path: join(arg('--shot'), 'data-health-page-sections-open.png') });
  await page.evaluate(() => goTab('overview')); await page.waitForTimeout(500);
  await page.screenshot({ path: join(arg('--shot'), 'data-health-overview-badge.png'), clip: { x: 0, y: 0, width: 1500, height: 420 } });
}
await browser.close(); server.close(); rmSync(DIST, { recursive: true, force: true });
console.log(`  Data Health page: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
