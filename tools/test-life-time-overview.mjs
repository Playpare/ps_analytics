/* Life Time Overview: does a source that stopped early take the others with it?
 *
 *   node tools/test-life-time-overview.mjs      (after `npm run build`)
 *
 * The page took its dates from user_activity alone. When that tab stopped on
 * 9 Dec 2026, every IAP day after it was left out of the totals, silently.
 * The built page is served with a stubbed backend and asked what it shows.
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
import { chromium } from 'playwright';

const DIST = process.env.DIST || 'dist';
if (!existsSync(join(DIST, 'reports/till-date/index.html'))) {
  console.error('\n  run `npm run build` first.\n');
  process.exit(1);
}
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const day = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
const short = (iso) => { const d = new Date(iso + 'T00:00:00'); return d.getDate() + ' ' + d.toLocaleDateString('en-US', { month: 'short' }); };

/* 30 days ending yesterday. Per day: iOS IAP $4000 net, Android sales $2000
   (=$1300 net), ads $6000 / $8000, DAU 100k / 400k. */
const DAYS = 30;
const dates = [...Array(DAYS)].map((_, i) => day(DAYS - i));
function tabsFor({ ads = DAYS, ios = DAYS, android = DAYS }) {
  const t = {};
  for (const n of ['cohort', 'network_rev', 'ltv_combined', 'stickiness_combined', 'whale', 'user_activity_us', 'ios_iap_us',
    'android_iap_us', 'cohort_us', 'retention_us', 'payer_retention', 'ftp', 'us_ftp_ios', 'us_ftp_android']) t[n] = { headers: ['date'], dataRows: [] };
  t.user_activity = { headers: ['Day', 'Application', 'Ad Type', 'DAU', 'Est. Revenue'],
    dataRows: dates.slice(0, ads).flatMap((d) => [[d, 'MSS (iOS)', 'ALL', 100000, 6000], [d, 'MSS (Android)', 'ALL', 400000, 8000]]) };
  t.ios_iap = { headers: ['date', 'proceeds'], dataRows: dates.slice(0, ios).map((d) => [d, 4000]) };
  t.android_iap = { headers: ['date', 'sales'], dataRows: dates.slice(0, android).map((d) => [d, 2000]) };
  return t;
}

let tabs;
const server = createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/stub') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, tabs })); return; }
  const file = join(DIST, decodeURIComponent(url));
  if (!existsSync(file) || url === '/') { res.writeHead(404); res.end('no'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, r));
const base = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch();

async function look(scenario, plat, shot) {
  tabs = tabsFor(scenario);
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 980 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => sessionStorage.setItem('mss3d_token', 't'));
  await page.goto(base + '/reports/till-date/index.html?api=' + encodeURIComponent(base + '/stub'));
  await page.waitForFunction(() => { const c = document.getElementById('c-ov-arpdau'); return c && c._chart && c._chart.data.labels.length; }, null, { timeout: 20000 });
  if (plat !== 'iOS') {
    await page.evaluate((p) => [...document.querySelectorAll('#ov-plat-pills .pill')].find((b) => b.textContent.trim() === p).click(), plat);
    await page.waitForTimeout(200);
  }
  const out = await page.evaluate(() => {
    const cards = {};
    document.querySelectorAll('#ov-kpis .kpi-card').forEach((c) => {
      const q = (s) => c.querySelector(s).textContent.replace(/\s+/g, ' ').trim();
      cards[q('.kpi-label')] = { v: q('.kpi-value'), sub: q('.kpi-sub'), spark: (c.dataset.spark || '').split(',').filter(Boolean).map(Number) };
    });
    const ch = document.getElementById('c-ov-arpdau')._chart;
    return { cards, days: ch.data.labels.length, series: ch.data.datasets[0].data.slice() };
  });
  out.errors = errors;
  if (shot && process.env.SHOT) await page.waitForTimeout(4000), await page.screenshot({ path: process.env.SHOT + '-' + plat + '.png' });
  await ctx.close();
  return out;
}

let pass = 0, fail = 0;
const ok = (name, cond, extra) => { if (cond) { pass++; console.log('  ok    ' + name); } else { fail++; console.log('  FAIL  ' + name + '  ' + JSON.stringify(extra)); } };
const K = (v) => '$' + (v / 1000).toFixed(0) + 'K';

console.log('\n  Life Time Overview: sources that end on different days\n');

let r = await look({}, 'iOS');
let c = r.cards;
ok('complete: no script errors', !r.errors.length, r.errors);
ok('complete: totals', c['Total Revenue'].v === K(300000) && c['Total IAP Revenue'].v === K(120000) && c['Total Ad Revenue'].v === K(180000), c);
ok('complete: ARPDAU and shares', c['Avg Blended ARPDAU'].v === '$0.1000' && /40\.0% of total$/.test(c['Total IAP Revenue'].sub) && /60\.0% of total$/.test(c['Total Ad Revenue'].sub), c);
ok('complete: no gap note', c['Total Revenue'].sub === 'IAP + Ad, period', c['Total Revenue'].sub);

const adsEnd = short(dates[10]);
r = await look({ ads: 11 }, 'iOS', true);
c = r.cards;
ok('ads stop early: every IAP day still counts', c['Total IAP Revenue'].v === K(120000), c['Total IAP Revenue']);
ok('ads stop early: total is IAP plus the ads there are', c['Total Revenue'].v === K(120000 + 66000), c['Total Revenue']);
ok('ads stop early: the total and ad cards say so', [c['Total Revenue'], c['Total Ad Revenue']].every((x) => x.sub.startsWith('ads to ' + adsEnd)), c);
ok('ads stop early: ARPDAU is not IAP over DAU', c['Avg Blended ARPDAU'].v === '$0.1000', c['Avg Blended ARPDAU']);
ok('ads stop early: the ARPDAU line is a gap, not zero', r.days === DAYS && r.series.slice(11).every((v) => v === null), r);
ok('ads stop early: shares use days with both', /40\.0% on shared days/.test(c['Total IAP Revenue'].sub), c['Total IAP Revenue']);
ok('ads stop early: no card graph falls to zero', Object.values(c).every((x) => !x.spark.includes(0)), c);

r = await look({ ios: DAYS - 1 }, 'Compare');
c = r.cards;
const iosEnd = short(dates[DAYS - 2]);
ok('iOS a day behind: named on the iOS card and the total', [c['Total Revenue — iOS'], c['Total Revenue']].every((x) => x.sub.includes('IAP to ' + iosEnd)), c);
ok('iOS a day behind: Android card carries no note', !/ to /.test(c['Total Revenue — Android'].sub), c['Total Revenue — Android']);
ok('iOS a day behind: totals add up', c['Total Revenue'].v === K(29 * 4000 + 30 * 1300 + 30 * 14000), c['Total Revenue']);

r = await look({ ads: 11 }, 'Compare', true);
c = r.cards;
ok('Compare, both ads stop: said once, not per platform', c['Total Revenue'].sub === 'ads to ' + adsEnd + ' · iOS + Android, period', c['Total Revenue']);

r = await look({ ads: 11 }, 'Android');
c = r.cards;
ok('Android alone: net of the store cut, all days', c['Total IAP Revenue'].v === K(39000) && c['Total Revenue'].sub.includes('ads to ' + adsEnd), c);

await browser.close();
server.close();
console.log('\n  ' + pass + '/' + (pass + fail) + ' passed\n');
process.exit(fail ? 1 : 0);
