/**
 * IAP report entry point: three pages over one set of filters.
 *
 * iap.gs sends one platform, worldwide or US, in one answer. Day, network,
 * build and product are then worked out here (calc.js) and drawn (render.js).
 */
import '../../design/shared/motion.css';
import '../../design/reports/iap/iap.css';
/* dashboard-wide fonts, sizes and colours */
import '../../design/shared/report-type.css';
import '../../design/shared/theme-tokens.css';
import '../../design/shared/hub-look.css';

import { API_URLS } from '../../src/shared/config.js';
import { getToken, postJson } from '../../src/shared/session.js';
import { daysOf, nice, valuesOf } from './calc.js';
import { acquisition, day, drawCharts, monetization, payers } from './render.js';

const $ = (id) => document.getElementById(id);
const all = (sel) => [...document.querySelectorAll(sel)];
const url = new URLSearchParams(location.search).get('api') || API_URLS.iap || '';
const S = { day: '', platform: 'android', scope: 'WW', network: '', build: '', shop: '', product: '' };
const kept = {};                                     // platform + scope -> its answer
let asked = 0;

const loading = (on) => $('loader').classList.toggle('show', on);
const notice = (text) => { $('notice').textContent = text; $('notice').hidden = !text; };
const blank = () => { all('.view').forEach((v) => { v.innerHTML = ''; }); drawCharts(); };

/* Refills a filter, keeping the choice when it is still there. */
function fill(select, options, value) {
  select.replaceChildren(...options.map(([v, label]) => new Option(label, v)));
  select.value = options.some(([v]) => v === value) ? value : options[0][0];
  return select.value;
}

function draw() {
  const d = kept[S.platform + S.scope], days = daysOf(d);
  const problems = d.problems.length ? 'Some of the sheet could not be read. ' + d.problems.join('. ') + '.' : '';
  if (!days.length) { blank(); notice(problems || 'The sheet has no finished days for this choice yet.'); return; }
  const ranges = [['last7', 'Last 7 days', 7], ['last28', 'Last 28 days', 28]].filter((r) => days.length >= r[2]);
  const networks = valuesOf(d, 'network').filter((n) => n !== 'UNDEFINED').sort((a, b) => nice(a).localeCompare(nice(b)));
  const builds = valuesOf(d, 'build').sort((a, b) => (a === 'Other') - (b === 'Other') || b.localeCompare(a, 'en', { numeric: true }));
  S.day = fill($('fDay'), [...[...days].reverse().map((x) => [x, day(x)]), ...ranges], S.day);
  S.network = fill($('fNetwork'), [['', 'All networks'], ...networks.map((n) => [n, nice(n)])], S.network);
  S.build = fill($('fBuild'), [['', 'All builds'], ...builds.map((b) => [b, b])], S.build);
  $('acquisition').innerHTML = acquisition(d, S);
  $('monetization').innerHTML = monetization(d, S);
  $('payers').innerHTML = payers(d, S);
  drawCharts();
  notice(problems);
}

async function load(fresh = false) {
  const key = S.platform + S.scope, mine = ++asked;
  if (kept[key] && !fresh) { loading(false); draw(); return; }
  loading(true);
  try {
    if (!url) throw new Error('This page is not connected yet: VITE_API_IAP is not set.');
    const r = await postJson(url, { action: 'iap', token: getToken(), platform: S.platform, scope: S.scope, fresh });
    if (!r.ok) throw new Error(r.error || 'The IAP backend sent no data.');
    if (fresh) Object.keys(kept).forEach((k) => delete kept[k]);
    const today = new Date().toLocaleDateString('en-CA');                       // still running, so not a day to show
    r.data.daily = r.data.daily.filter((x) => x[0] < today);
    kept[key] = r.data;
    if (mine === asked) draw();
  } catch (e) {
    if (mine !== asked) return;
    if (!kept[key]) blank();                                                    // never another platform's figures
    notice('Could not load the IAP data. ' + e.message);
  } finally { if (mine === asked) loading(false); }
}

all('.tabs button').forEach((btn) => btn.addEventListener('click', () => {
  all('.tabs button').forEach((b) => b.classList.toggle('active', b === btn));
  all('.view').forEach((v) => v.classList.toggle('active', v.id === btn.dataset.view));
  all('.filters [data-for]').forEach((f) => { f.hidden = f.dataset.for !== btn.dataset.view; });
  window.scrollTo(0, 0);
}));
Object.entries({ fDay: 'day', fNetwork: 'network', fBuild: 'build' }).forEach(([id, k]) => $(id).addEventListener('change', (e) => { S[k] = e.target.value; draw(); }));
Object.entries({ fPlatform: 'platform', fScope: 'scope' }).forEach(([id, k]) => $(id).addEventListener('change', (e) => { S[k] = e.target.value; load(); }));
$('refreshBtn').addEventListener('click', () => load(true));
/* the shop buttons and the product list are redrawn with the page, so the page listens */
$('monetization').addEventListener('click', (e) => { const b = e.target.closest('[data-shop]'); if (b) { S.shop = b.dataset.shop; draw(); } });
$('monetization').addEventListener('change', (e) => { if (e.target.id === 'fProduct') { S.product = e.target.value; draw(); } });

load();

import '../../src/shared/date-popup.js';
import '../../src/shared/hover-hint.js';
/* the dashboard design, shared by all the reports */
import '../../design/shared/report-pro.js';
/* one loading screen for every page: the Pulse logo + a Loading bar */
import '../../design/shared/ps-loader.css';
import '../shared/ps-open.js';
