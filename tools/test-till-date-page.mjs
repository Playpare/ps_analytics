/* Does the Life Time (Till Date) page actually draw the first-payer chart?
 *
 *   node tools/test-till-date-page.mjs
 *
 * The unit tests pin the header map and the serial-date conversion. They
 * cannot tell you the card fills, because the failure was never in the
 * arithmetic - it was in the wiring between what the SHEET sends and what
 * renderFTP reads. A test that builds its own tidy records would have passed
 * all through the three months the chart was blank.
 *
 * So the real built page is served, the backend is stubbed with a payload
 * shaped like the actual workbook - the exact oddities diagnoseFTP found on
 * 2026-12-04 - and the page is then asked what it drew:
 *
 *   ftp              the installs column headed "New Users", not "installs"
 *   us_ftp_android   dates as spreadsheet serial numbers, not dates
 *   us_ftp_ios       already fine, as a control: if this one also fails the
 *                    problem is the harness, not the page
 *
 * A chart is only counted as drawn when its dataset holds real numbers. A
 * Chart.js canvas lays out and sizes itself perfectly well with a series of
 * nothing but nulls, which is exactly what shipped.
 */

import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, extname } from 'node:path';
import { chromium } from 'playwright';

const DIST = 'dist';
if (!existsSync(join(DIST, 'reports/till-date/index.html'))) {
  console.error('\n  dist/reports/till-date/index.html is missing - run `npm run build` first.\n');
  process.exit(1);
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon' };

/* Dates run up to yesterday, because the page's default window is 90 days
   back from the newest date in ANY tab. Hard-coded dates would age out and
   the test would start failing on its own one day, for a reason that has
   nothing to do with the code. */
const TODAY = new Date();
const day = (n) => {
  const d = new Date(TODAY);
  d.setDate(d.getDate() - n - 1);
  return d.toISOString().slice(0, 10);
};
/* Sheets counts days from 1899-12-30. */
const serial = (isoDate) =>
  Math.round((Date.parse(isoDate + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000);

const DAYS = 30;
const dates = [...Array(DAYS)].map((_, i) => day(DAYS - 1 - i));

/* One payer in roughly 450 installs: small, like the real figure, so a
   rounding or scale mistake shows up instead of being swallowed. */
const ftpRows = [];
dates.forEach((d, i) => {
  ['ios', 'android'].forEach((plat) => {
    const installs = 1200 + i * 10 + (plat === 'ios' ? 0 : 300);
    const payers = plat === 'ios' ? 3 : 4;
    ftpRows.push([d, plat, installs, payers, (payers / installs) * 100]);
  });
});

const tabs = {
  /* THE HEADER IS "New Users". That one word is the whole bug. */
  ftp: {
    headers: ['date', 'plat', 'New Users', 'first_payers', 'conv'],
    dataRows: ftpRows
  },
  /* Already correct - the control. */
  us_ftp_ios: {
    headers: ['date', 'rate'],
    dataRows: dates.map((d, i) => [d, 0.20 + i * 0.001])
  },
  /* DATES AS SERIAL NUMBERS. */
  us_ftp_android: {
    headers: ['date', 'rate'],
    dataRows: dates.map((d, i) => [serial(d), 0.16 + i * 0.001])
  },
  payer_retention: {
    headers: ['week', 'plat', 'payers', 'd1', 'd3', 'd7', 'd30', 'ret_d7', 'ret_d30'],
    dataRows: dates.filter((_, i) => i % 7 === 0).flatMap((d) =>
      ['ios', 'android'].map((p) => [d, p, 100, 40, 28, 19, 9, 19, 9]))
  }
};
/* Every other tab the loader asks for: present and empty, so a missing tab
   is never what a failure here means. */
for (const name of ['user_activity', 'ios_iap', 'android_iap', 'cohort', 'network_rev',
  'ltv_combined', 'stickiness_combined', 'whale', 'user_activity_us', 'ios_iap_us',
  'android_iap_us', 'cohort_us', 'retention_us']) {
  if (!tabs[name]) tabs[name] = { headers: ['date'], dataRows: [] };
}

const server = createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/stub') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, tabs }));
    return;
  }
  const file = join(DIST, url === '/' ? 'index.html' : decodeURIComponent(url));
  if (!existsSync(file)) { res.writeHead(404); res.end('no'); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok    ' + name); }
  else {
    fail++;
    console.log('  FAIL  ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
  }
};

console.log('\n  Life Time: the first-payer card, against the real sheet shape');
console.log('  ' + '-'.repeat(62));

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
await page.addInitScript(() => {
  try { sessionStorage.setItem('mss3d_token', 'test-token'); } catch (e) { /* ignore */ }
});

const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

const api = encodeURIComponent('http://127.0.0.1:' + port + '/stub');
await page.goto('http://127.0.0.1:' + port
  + '/reports/till-date/index.html?api=' + api, { waitUntil: 'load' });

/* Wait for a chart to exist rather than for a fixed delay. */
await page.waitForFunction(() => {
  const c = document.getElementById('c-ov-ftp');
  return !!(c && c._chart);
}, null, { timeout: 20000 }).catch(() => {});

const look = async () => page.evaluate(() => {
  const c = document.getElementById('c-ov-ftp');
  const note = c && c.parentNode.querySelector('.chart-note');
  const ds = c && c._chart && c._chart.data.datasets[0];
  /* The real series only - withTrendLines appends a fitted one, and a trend
     line drawn through nulls is still a line. */
  const data = ds ? ds.data : [];
  return {
    exists: !!c,
    hidden: c ? c.style.display === 'none' : null,
    noteShown: !!(note && note.style.display !== 'none'),
    noteText: note ? note.textContent.trim() : null,
    points: data.length,
    real: data.filter((v) => typeof v === 'number' && isFinite(v)).length,
    first: data.find((v) => typeof v === 'number' && isFinite(v)),
    label: ds ? ds.label : null,
    labels: c && c._chart ? c._chart.data.labels.slice(0, 2) : []
  };
});

/* ---- iOS, the default pill ------------------------------------------- */

const ios = await look();
ok('the page loaded without a fatal script error', errors.length === 0, errors.slice(0, 3));
ok('the first-payer canvas is on the page', ios.exists);
ok('it is not showing an empty-state note', !ios.noteShown, ios.noteText);
ok('the chart has points', ios.points > 0, ios);
/* THE regression. Before the header map every one of these was null. */
ok('every point is a real number, not null', ios.real === ios.points, ios);
/* 3 payers in ~1200 installs is about 0.25%. A value of 0, or one 100x out,
   means the column was read but scaled wrong. */
ok('the conversion is a plausible percentage', ios.first > 0.1 && ios.first < 1, ios.first);

/* ---- US Android, the serial-date tab --------------------------------- */

await page.evaluate(() => {
  const btn = [...document.querySelectorAll('#ftp-plat-pills .pill')]
    .find((b) => b.textContent.trim() === 'US Android');
  if (btn) btn.click();
});
await page.waitForTimeout(400);
const usAnd = await look();
ok('US Android draws at all', usAnd.points > 0 && !usAnd.noteShown, usAnd);
ok('its serial-number dates became real days, not 1970',
  !String(usAnd.labels[0] || '').includes('1970'), usAnd.labels);
ok('and its rate is not scaled twice', usAnd.first > 0.01 && usAnd.first < 5, usAnd.first);

/* US iOS is the control: it was never broken, and must still work. */
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('#ftp-plat-pills .pill')]
    .find((b) => b.textContent.trim() === 'US iOS');
  if (btn) btn.click();
});
await page.waitForTimeout(400);
const usIos = await look();
ok('US iOS, which was never broken, still draws', usIos.real > 0, usIos);

/* ---- the whale card is gone ------------------------------------------ */

const whale = await page.evaluate(() => ({
  canvas: !!document.getElementById('c-ov-whale'),
  heading: [...document.querySelectorAll('h2')].some((h) => /Whale/i.test(h.textContent))
}));
ok('the Whale Revenue Share card is not on the page', !whale.canvas && !whale.heading, whale);

/* ---- and nothing else lost its chart --------------------------------- */

const retention = await page.evaluate(() => {
  const c = document.getElementById('c-ov-ret');
  const ds = c && c._chart && c._chart.data.datasets[0];
  return ds ? ds.data.filter((v) => typeof v === 'number').length : 0;
});
ok('payer retention, the card next to it, still draws', retention > 0, retention);

mkdirSync('tmp', { recursive: true });
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('#ftp-plat-pills .pill')]
    .find((b) => b.textContent.trim() === 'iOS');
  if (btn) btn.click();
});
await page.waitForTimeout(400);
const card = await page.$('#c-ov-ftp');
if (card) {
  const box = await card.evaluateHandle((el) => el.closest('.card') || el.parentNode);
  await box.asElement().screenshot({ path: 'tmp/ftp-card.png' });
  console.log('\n  screenshot: tmp/ftp-card.png');
}

await browser.close();
server.close();

console.log('  ' + '-'.repeat(62));
console.log('  ' + pass + '/' + (pass + fail) + ' passed'
  + (fail ? '  (' + fail + ' FAILED)' : '') + '\n');
process.exit(fail ? 1 : 0);
