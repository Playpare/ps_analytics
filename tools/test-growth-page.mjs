/**
 * test-growth-page.mjs - the Growth page in a browser, when the Sheet1 numbers come late or not at all.
 *
 * Builds its own copy into dist-growth-test/. page.route answers every request, so nothing is sent
 * anywhere. Made-up numbers.   --shot <folder> also saves screenshots
 */
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), DIST = join(ROOT, 'dist-growth-test');
const shot = process.argv.includes('--shot') ? process.argv[process.argv.indexOf('--shot') + 1] : '';
let pass = 0, fail = 0;
const eq = (name, got, want) => { const a = JSON.stringify(got), b = JSON.stringify(want); if (a === b) pass++; else { fail++; console.log(`  FAIL  ${name}\n        got  ${a}\n        want ${b}`); } };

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

const dates = (from, to) => { const out = []; for (let t = Date.parse(from); t <= Date.parse(to); t += 864e5) out.push(new Date(t).toISOString().slice(0, 10)); return out; };
/* 'short': what December really looked like - installs two days behind, iOS rates only, US columns missing.
   sheet: 'short' | 'late' | 'fails once' | 'fails' | 'empty' */
async function open(sheet) {
  const page = await (await browser.newContext({ viewport: { width: 1500, height: 1000 } })).newPage(), errors = [], asked = {};
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => sessionStorage.setItem('mss3d_token', 'a.b.c'));
  const me = { username: 's', name: 'Sample', role: 'viewer', team: 'UA', access: { full: true, edit: true, team: 'UA' } };
  await page.route('**/macros/s/**', async (route) => {
    const url = new URL(route.request().url()), q = Object.fromEntries(url.searchParams), from = q.from || '2026-12-01', to = q.to || '2026-12-28';
    const send = (body) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    if (q.action === 'spendCards') return send({ totals: { spend: 1, revenue: 1, spendAG: 1 }, previous: null });
    if (q.action === 'spendMatrix') {
      const key = from + to, n = asked[key] = (asked[key] || 0) + 1;
      await new Promise((r) => setTimeout(r, 1500));                       // after everything else has been drawn
      if (sheet === 'fails' || (sheet === 'fails once' && n === 1)) return send({ error: 'Service busy' });
      return send({ days: sheet === 'empty' ? {} : Object.fromEntries(dates(from, to).map((d) => [d, { inappTotal: 100, adTotal: 50, instTotal: 400, spendAG: 30, revAF: 60, revTotal: 150, costTotal: 30 }])), networks: [], meta: {} });
    }
    const short = sheet === 'short', all = dates(from, to);
    return send({ ...me, user: me, meta: { from, to, platform: 'android' }, games: [{ id: 'mss_android', name: 'MSS' }], config: [],
      daily: dates(from, to).map((date) => ({ date, installs: short && all.indexOf(date) >= all.length - 2 ? null : 1000, dau: 5000, activeUsers: 5000, revenue: 150, adRevenue: 50, iapRevenue: 100, iapSales: 100, payers: 10 })),
      ua: { daily: [], campaigns: [], channels: [{ channel: 'Google Ads', spend: 30, installs: 400, cpi: .1, share: 100 }], channelDaily: dates(from, to).map((date) => ({ date, spend: 30, revenue: 60, installs: 400 })) },
      us: short ? { rows: all.map((date) => ({ date, revenueUsd: 50, purchases: 0, buyers: 5, newBuyers: null, activeUsers: 900 })), totals: { revenueUsd: 700, purchases: 0 }, notes: [], buyersVerified: true } : { rows: [], totals: {}, notes: [], buyersVerified: true },
      conversions: short ? [{ source: 'App Store Search', visitors: 0, acquisitions: 0, convRate: 4.2 }] : [] });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.waitForFunction(() => typeof goTab === 'function' && document.querySelector('.nav-item[data-tab=growth]'), null, { timeout: 15000 });
  await page.evaluate(() => goTab('growth'));
  await page.waitForTimeout(sheet.startsWith('fails') ? 11000 : 5000);
  const seen = await page.evaluate(() => {
    const card = (id, name) => { const k = [...document.querySelectorAll('#' + id + ' .kpi')].find((x) => x.querySelector('.kpi-label').textContent === name); return k ? k.querySelector('.kpi-val').textContent : 'no card'; };
    const drawn = (id) => { const c = document.getElementById(id); return !!c && c.style.display !== 'none' && c.width > 0 && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 !== 3 && v > 120); };
    return { iap: card('growthMonKpis2', 'IAP Revenue') !== '—', ads: card('growthMonKpis2', 'Ad Revenue') !== '—', us: card('growthUsKpis', 'US Revenue'), usp: card('growthUsKpis', 'US Purchases'),
      installs: drawn('cvGrowthInstalls'), spend: drawn('cvGrowthCpi'), revenue: drawn('cvGrowthRevenue'),
gaps: document.getElementById('growthGaps')?.textContent || '', note: document.getElementById('spendSrcNote')?.textContent || '', flag: document.getElementById('mxFlag').textContent };
  });
  await page.evaluate(() => { window.__labels = (id) => Chart.getChart(id) ? Chart.getChart(id).data.datasets.map((d) => d.label) : null; });
  const extra = sheet !== 'short' ? {} : await page.evaluate(async () => {
    const val = (root, name) => { const k = [...document.querySelectorAll(root + ' .kpi')].find((x) => x.querySelector('.kpi-label').textContent === name); return k && k.querySelector('.kpi-val').textContent; };
    const out = { cpi: val('#tab-growth', 'Avg CPI'), usp: val('#tab-growth', 'US Purchases'), funnel: __labels('cvGrowthAcqFunnel'), buyers: __labels('cvGrowthUsBuyers'), gaps: document.getElementById('growthGaps').textContent };
    goTab('playtime'); await new Promise((r) => setTimeout(r, 800));
    return { ...out, hours: val('#playKpis', 'Total Playtime'), hoursChart: __labels('cvPlayHours') };
  });
  if (shot) { await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({ path: join(shot, `growth-${sheet.replace(/ /g, "-")}.png`) }); }
  await page.context().close();
  return { ...seen, ...extra, errors, most: Math.max(0, ...Object.values(asked)) };
}
const [short, late, once, never, empty] = await Promise.all(['short', 'late', 'fails once', 'fails', 'empty'].map(open));
eq('Sheet1 comes last: its cards are filled', [late.iap, late.ads], [true, true]);
eq('and its charts are drawn', [late.installs, late.spend, late.revenue], [true, true, true]);
eq('Sheet1 fails once: asked again, then filled', [once.iap, once.ads, once.revenue, once.most], [true, true, true, 2]);
eq('Sheet1 stays away: what the other tabs hold is still drawn', [never.installs, never.spend], [true, true]);
eq('the cards only Sheet1 can fill say nothing, not zero', [never.iap, never.ads], [false, false]);
eq('and it is not asked for ever', never.most, 2);
eq('Sheet1 has no rows: the same', [empty.installs, empty.spend, empty.iap], [true, true, false]);
eq('the spend chart names the tab it used', [late.note.slice(0, 6), never.note.slice(0, 19)], ['Sheet1', 'Channel Performance']);
eq('the top line names what is missing', ['IAP Revenue', 'Revenue trend', 'US Revenue', 'Ad network performance'].map((x) => never.gaps.includes(x)), [true, true, true, true]);
eq('and not what is there', ['Total Installs', 'IAP Revenue', 'Days missing'].map((x) => late.gaps.includes(x)), [false, false, false]);
eq('no US rows: a dash, not $0', [late.us, late.usp], ['—', '—']);
eq('CPI uses only days that have both spend and installs', short.cpi, '$0.030');
eq('the missing install days are named', short.gaps.includes('Installs 12 of 14 days'), true);
eq('no purchases column: a dash, not 0', short.usp, '—');
eq('and no flat first-time buyers line', short.buyers, ['Buyers']);
eq('iOS store listing draws the rate it has', (short.funnel || []).map((x) => x.slice(0, 15)), ['Conversion rate']);
eq('no playtime: a dash and no zero bars', [short.hours, short.hoursChart], ['—', null]);
eq('no script errors', [...short.errors, ...late.errors, ...once.errors, ...never.errors, ...empty.errors], []);
await browser.close(); server.close(); rmSync(DIST, { recursive: true, force: true });
console.log(`  Growth page: ${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
