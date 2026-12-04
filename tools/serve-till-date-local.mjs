/* Open the Life Time page in a real browser, with no backend and no token.
 *
 *   node tools/serve-till-date-local.mjs        then open the URL it prints
 *
 * The page needs an Apps Script endpoint and a signed-in session, so looking
 * at it normally means deploying first. This serves the built site together
 * with a stub that answers the one call it makes, shaped like the ACTUAL
 * workbook as diagnoseFTP found it on 2026-12-04:
 *
 *   ftp              installs column headed "New Users"
 *   us_ftp_android   dates as spreadsheet serial numbers
 *   us_ftp_ios       correct already - the control
 *
 * So what you see is the page reading the sheet's real quirks, not a tidy
 * version of them. The numbers themselves are invented and say so in the
 * console; only their SHAPE is true.
 *
 * Ctrl-C to stop.
 */

import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';

const DIST = 'dist';
const PORT = 4178;

if (!existsSync(join(DIST, 'reports/till-date/index.html'))) {
  console.error('\n  dist is missing - run `npm run build` first.\n');
  process.exit(1);
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

const TODAY = new Date();
const day = (n) => {
  const d = new Date(TODAY);
  d.setDate(d.getDate() - n - 1);
  return d.toISOString().slice(0, 10);
};
const serial = (iso) =>
  Math.round((Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000);

const DAYS = 120;
const dates = [...Array(DAYS)].map((_, i) => day(DAYS - 1 - i));

/* A gentle downward drift with a weekly wobble, so the chart has a shape to
   read rather than a flat line. */
const wobble = (i) => 1 + Math.sin(i / 7 * Math.PI * 2) * 0.12;

const ftpRows = [];
dates.forEach((d, i) => {
  ['ios', 'android'].forEach((plat) => {
    const installs = Math.round((plat === 'ios' ? 1200 : 1600) * wobble(i));
    const payers = Math.max(1, Math.round((plat === 'ios' ? 3.4 : 3.0)
      * wobble(i + 2) * (1 - i / (DAYS * 6))));
    ftpRows.push([d, plat, installs, payers, (payers / installs) * 100]);
  });
});

const tabs = {
  ftp: {
    headers: ['date', 'plat', 'New Users', 'first_payers', 'conv'],
    dataRows: ftpRows
  },
  us_ftp_ios: {
    headers: ['date', 'rate'],
    dataRows: dates.map((d, i) => [d, 0.26 * wobble(i)])
  },
  us_ftp_android: {
    headers: ['date', 'rate'],
    dataRows: dates.map((d, i) => [serial(d), 0.19 * wobble(i + 3)])
  },
  payer_retention: {
    headers: ['week', 'plat', 'payers', 'd1', 'd3', 'd7', 'd30', 'ret_d7', 'ret_d30'],
    dataRows: dates.filter((_, i) => i % 7 === 0).flatMap((d, w) =>
      ['ios', 'android'].map((p) => {
        const b = p === 'ios' ? 1 : 0.92;
        return [d, p, 120, 41 * b, 27 * b, 18 * b, 8.5 * b, Math.round(22 * b), Math.round(10 * b)];
      }))
  },
  stickiness_combined: {
    headers: ['date', 'platform', 'country', 'dau', 'mau'],
    dataRows: dates.flatMap((d, i) => ['ios', 'android'].map((p) =>
      [d, p, 'ALL', Math.round(9000 * wobble(i)), 52000]))
  },

  /* The rest of the Overview, so the page is not a wall of $0 while you
     look at one card on it. ovSeries reads est_revenue and dau off the
     ad_type='ALL' rows of user_activity, and proceeds off the two IAP
     tabs - the app name is what tells the platforms apart, so it has to
     carry "iOS" or not. */
  user_activity: {
    headers: ['Day', 'Application', 'Ad Type', 'DAU', 'DAV', 'ARPDAU',
      'Est. Revenue', 'eCPM', 'Ad Viewer Rate', 'Req/dau', 'Imp/dau'],
    dataRows: dates.flatMap((d, i) => [
      ['MSS3D iOS', 9200, 0.0141], ['MSS3D Android', 23800, 0.0119]
    ].map(([app, dau, arpdau]) => {
      const D = Math.round(dau * wobble(i));
      return [d, app, 'ALL', D, Math.round(D * 0.62), arpdau,
        +(D * arpdau).toFixed(2), 11.4, 0.62, 7.1, 4.4];
    }))
  },
  ios_iap: {
    headers: ['date', 'proceeds', 'paying_users', 'purchases'],
    dataRows: dates.map((d, i) => [d, +(2150 * wobble(i)).toFixed(2), 46, 58])
  },
  /* Android books GROSS sales, under a different heading from iOS. */
  android_iap: {
    headers: ['date', 'sales', 'buyers', 'active_users'],
    dataRows: dates.map((d, i) => [d, +(3380 * wobble(i + 1)).toFixed(2), 71, 93])
  }
};
for (const name of ['cohort', 'network_rev', 'ltv_combined', 'whale',
  'user_activity_us', 'ios_iap_us', 'android_iap_us', 'cohort_us', 'retention_us']) {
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
  if (!existsSync(file)) { res.writeHead(404); res.end('not here'); return; }

  /* SIGN THE BROWSER IN BEFORE THE BUNDLE RUNS.
     API.call refuses to fetch anything without sessionStorage.mss3d_token
     and throws "Not signed in" - so without this the page comes up
     completely blank, which is exactly what it did the first time this
     was handed over. The Playwright test sets the token itself through
     addInitScript, so the test passed while the URL was unusable in a
     real browser. The server has to do it for a human.

     Injected ahead of <script> rather than at the end of <head>, because
     Vite's module script is in the head too and whichever runs first wins. */
  if (extname(file) === '.html') {
    const html = readFileSync(file, 'utf8').replace(
      /<script/i,
      '<script>try{sessionStorage.setItem("mss3d_token","local-preview")}catch(e){}</script>\n<script');
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(html);
    return;
  }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});

server.listen(PORT, () => {
  const api = encodeURIComponent('http://127.0.0.1:' + PORT + '/stub');
  console.log('\n  Life Time, served locally with a stubbed backend.');
  console.log('  Sample numbers; the SHAPE of the sheet is the real one.\n');
  console.log('  http://127.0.0.1:' + PORT
    + '/reports/till-date/index.html?api=' + api + '#overview\n');
  console.log('  The first-payer card is in Overview, under Payer Retention.');
  console.log('  Try all four platform pills - US Android is the serial-date tab.');
  console.log('  Ctrl-C to stop.\n');
});
