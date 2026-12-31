/* Date filters of every report, clicked in a real browser with dummy data.
 *
 *   node tools/test-date-filters.mjs      (after `npm run build`; uses Edge)
 *
 * Checks single and custom dates, reversed / empty / future dates, changing the
 * filter while a load is running, and that a date chosen on one page never
 * reaches another. DIST=<folder> tests another build.
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { chromium } from 'playwright';

const DIST = process.env.DIST || 'dist', ONLY = process.env.ONLY;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer((req, res) => {
  let file = join(DIST, decodeURIComponent(req.url.split('?')[0]));
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, r));
const base = 'http://localhost:' + server.address().port;

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ago = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return iso(d); };
const days = (from, to) => { const out = [], d = new Date(from + 'T12:00:00'); while (iso(d) <= to) { out.push(iso(d)); d.setDate(d.getDate() + 1); } return out; };
const short = (s) => { const d = new Date(s + 'T00:00:00'); return d.getDate() + ' ' + d.toLocaleDateString('en-US', { month: 'short' }); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const FIRST = ago(400), LAST = ago(1);

/* ---- the dummy backend: api[page](request) returns that page's answer ---- */
const env = { end: LAST, stamp: 's1', delay: () => 0, log: [] };
function negDays(from, to) {
  const d = days(from, to);
  return { days: d, channels: ['Net'], campaigns: [['C1', 0, 'android', 'app', 1, 'all', 1, true, '']], rows: d.map((_, i) => [0, i, 100, 50, 60, 30, 20, 10, 40, 20, 60, 30]) };
}
const PF = { iOS: { W_current: {}, W_prev: {} }, Android: { W_current: {}, W_prev: {} } };
const api = {
  ua: (q) => q.action === 'stamp' ? { ok: true, stamp: env.stamp }
    : { ok: true, datasets: {}, window: q.full ? { start: FIRST, end: env.end } : { start: ago(75), end: env.end }, fullRange: { start: FIRST, end: env.end } },
  aso: (q) => q.action === 'stamp' ? { ok: true, data: { stamp: env.stamp } }
    : { ok: true, android: null, ios: null, today: ago(0), window: { start: q.start || ago(44), end: q.end || env.end }, fullRange: { start: FIRST, end: env.end }, generatedAt: 'x', warnings: [] },
  'negative-spend': (q) => q.action === 'getRangeSlice' ? { ok: true, ...negDays(q.from, q.to) }
    : { ok: true, fingerprint: env.stamp, payload: { meta: { spanStart: FIRST, spanEnd: env.end, detailStart: ago(100), detailDays: 100 }, assumptions: {}, networkJudge: {}, health: {}, settings: [], ...negDays(ago(100), env.end) } },
  weekly: (q) => q.action === 'payload'
    ? { ok: true, data: { meta: { curStart: q.start, curEnd: q.end, prevStart: q.start, prevEnd: q.end, asOf: env.end }, ...PF, benchmark: {}, trend: { labels: [] }, weeklySeries: [{ meta: { curStart: q.start, curEnd: q.end }, ...PF }] } }
    : { ok: true, data: { stamp: q.force ? (env.stamp += 'r') : env.stamp, complete: true, presets: {} } },
  'till-date': (q) => {
    const d = days(q.days ? ago(q.days + 1) : FIRST, env.end), t = {};
    /* the server cuts each tab back from its own newest row, weeks 6 days further */
    const mondays = days(q.days ? ago(q.days + 20) : FIRST, env.end).filter((x) => new Date(x + 'T12:00:00').getDay() === 1), cut = (Date.parse(mondays[mondays.length - 1]) / 864e5) - (q.days || 1e4) - 6;
    for (const n of ['cohort', 'network_rev', 'ltv_combined', 'stickiness_combined', 'whale', 'user_activity_us', 'ios_iap_us', 'android_iap_us',
      'cohort_us', 'retention_us', 'ftp', 'us_ftp_ios', 'us_ftp_android']) t[n] = { headers: ['date'], dataRows: [] };
    t.payer_retention = { headers: ['week', 'plat', 'payers', 'd1', 'd3', 'd7', 'd30', 'ret_d7', 'ret_d30'],
      dataRows: mondays.filter((x) => Date.parse(x) / 864e5 >= cut).map((x) => [x, 'ios', 10, 40, 30, 20, 10, 20, 10]) };
    t.user_activity = { headers: ['Day', 'Application', 'Ad Type', 'DAU', 'Est. Revenue'], dataRows: d.map((x) => [x, 'MSS (iOS)', 'ALL', 1000, 60]) };
    t.ios_iap = { headers: ['date', 'proceeds'], dataRows: d.map((x) => [x, 40]) };
    t.android_iap = { headers: ['date', 'sales'], dataRows: d.map((x) => [x, 20]) };
    return { ok: true, tabs: t };
  },
  creative: (q) => {
    const from = q.startDate || ago((q.days || 45) - 1), to = q.endDate || ago(0);
    return { applovin: { game: 'G', refreshedAt: 'x', rows: days(from > to ? to : from, to).map((x) => ({ Date: x, Network: 'AppLovin', 'Creative ID': 'c1', 'Creative Name': 'One', Spend: 1, spend: 1, Impressions: 10, Clicks: 2, Installs: 1 })) }, google: { rows: [] } };
  },
  exec: (q) => q.action === 'data' ? { data: days(FIRST, env.end).map((x) => ({ Date: x, Game: 'G', Platform: 'iOS', Revenue: 100, Spend: 50 })), roas: [] } : { roas: [], error: undefined },
  game: (q) => q.action === 'fetchAll'
    ? { meta: { from: q.from, to: q.to, dataVersion: 'v1' }, user: { username: 't', name: 'T', role: 'admin', team: 'Data', access: { full: true, pages: {} } }, daily: days(q.from, q.to).map((date) => ({ date, dau: 100, installs: 10 })) }
    : { ok: true, version: 'v1', dataVersion: 'v1' }
};

const PAGES = { ua: 'ua', aso: 'aso', 'negative-spend': 'negative-spend', weekly: 'weekly', 'till-date': 'till-date', exec: 'exec', creative: 'creative', game: '' };
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });
async function newContext() {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  const b64 = Buffer.from(JSON.stringify({ username: 't', expires: Date.now() + 9e7 })).toString('base64url');
  await ctx.addInitScript((t) => {
    sessionStorage.setItem('mss3d_token', t);
    localStorage.setItem('mss3d_auth_v4', JSON.stringify({ token: t, savedAt: Date.now(), expiresAt: Date.now() + 9e7 }));
  }, b64 + '.x');
  /* nothing leaves this computer except the chart library some pages load */
  await ctx.route((u) => !u.href.startsWith(base) && u.host !== 'cdnjs.cloudflare.com', async (route) => {
    const r = route.request(), u = new URL(r.url());
    if (!/script\.google/.test(u.host)) return route.abort();
    const page = u.pathname.split('/')[1], name = api[page] ? page : 'game';
    let q = Object.fromEntries(u.searchParams);
    try { q = { ...q, ...JSON.parse(r.postData() || '{}') }; } catch { /* form or empty */ }
    env.log.push({ page: name, ...q });
    const body = JSON.stringify(api[name](q)), ms = env.delay(name, q);
    if (ms === 'fail') return route.fulfill({ status: 400, body: 'no', headers: { 'Access-Control-Allow-Origin': '*' } }).catch(() => {});
    if (ms) await wait(ms);
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body }).catch(() => {});
  });
  return ctx;
}
async function open(ctx, name) {
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(base + (PAGES[name] ? `/reports/${PAGES[name]}/index.html?api=` + encodeURIComponent(`https://script.google.com/${name}/exec`) : '/index.html'));
  await wait(1800);
  return page;
}

/* the native select is hidden behind the styled one, so set it and say so */
const pick = (page, sel, value) => page.evaluate(([s, v]) => { const e = document.querySelector(s); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); }, [sel, value]);
const type = (page, sel, value) => page.evaluate(([s, v]) => { const e = document.querySelector(s); e.value = v; ['input', 'change'].forEach((t) => e.dispatchEvent(new Event(t, { bubbles: true }))); }, [sel, value]);
const click = (page, sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
const val = (page, sel) => page.evaluate((s) => document.querySelector(s).value, sel);
const text = (page, sel) => page.evaluate((s) => (document.querySelector(s)?.textContent || '').trim(), sel);

let pass = 0, fail = 0, group = '';
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? '  ok    ' : '  FAIL  ') + group + ': ' + name + (cond ? '' : '   ' + JSON.stringify(extra))); };
const reset = () => Object.assign(env, { end: LAST, stamp: 's1', delay: () => 0, log: [] });

/* ---- the four reports that share one kind of picker ---- */
async function common(name, c) {
  group = name;
  const box = c.box, S = box + ' .single-date', A = box + ' .range-start', B = box + ' .range-end', GO = box + ' .date-confirm', SEL = box + ' select.date', SPAN = box + ' .date-span';
  const span = async (page) => (await text(page, SPAN)).replace(/\s*[-–]\s*/, ' - ');
  const both = (a, b) => short(a) + ' - ' + short(b);
  const custom = async (page, a, b, ms = 900) => { await pick(page, SEL, c.custom); await type(page, A, a); await type(page, B, b); await click(page, GO); await wait(ms); };
  reset();
  env.end = ago(8);
  const ctx = await newContext();
  let page = await open(ctx, name);
  await page.close();
  env.end = LAST; env.stamp = 's2';                         // newer data than the saved copy
  page = await open(ctx, name);
  const max = await page.evaluate((s) => document.querySelector(s).max, B);
  ok('newest day can be chosen after a saved copy', max >= LAST, max);
  await pick(page, SEL, c.custom);
  const pre = [await val(page, A), await val(page, B)];
  ok('custom opens on recent dates, in order', pre[0] && pre[0] <= pre[1] && pre[1] >= ago(9) && pre[1] <= ago(0), pre);
  const before = await span(page);
  await type(page, A, ago(30));
  ok('typing a date does not relabel the page', (await span(page)) === before, [before, await span(page)]);
  await custom(page, ago(20), ago(11));
  ok('custom range applies', (await span(page)) === both(ago(20), ago(11)), await span(page));
  await custom(page, ago(11), ago(20));
  ok('reversed dates are put in order', (await span(page)) === both(ago(20), ago(11)) && (await val(page, A)) === ago(20), [await span(page), await val(page, A)]);
  await custom(page, '', ago(11));
  ok('an empty date is explained and changes nothing', (await span(page)) === both(ago(20), ago(11)) && /choose/i.test(await text(page, c.status)), [await span(page), await text(page, c.status)]);
  await custom(page, ago(-20), ago(-25));
  ok('future dates are explained and change nothing', (await span(page)) === both(ago(20), ago(11)) && /no data after/i.test(await text(page, c.status)), [await span(page), await text(page, c.status)]);
  if (c.single) {
    await pick(page, SEL, 'single'); await type(page, S, ago(6)); await click(page, GO); await wait(900);
    ok('single date applies', (await span(page)).split(' - ').every((x) => x === short(ago(6))), await span(page));
  }
  await custom(page, ago(200), ago(190), 1500);
  ok('old dates load', (await span(page)) === both(ago(200), ago(190)), await span(page));
  await pick(page, SEL, c.preset); await wait(1000);
  const preset = await span(page);
  ok('back to a preset', preset.endsWith(' - ' + short(c.presetEnd)) && !(await page.evaluate((s) => document.querySelector(s).classList.contains('custom'), box)), preset);
  /* two choices in a hurry, the first answered last */
  if (c.slow) {
    env.delay = c.slow;
    await custom(page, ago(300), ago(290), 150);
    await pick(page, SEL, c.preset2); await wait(3200);
    const s = await span(page);
    ok('the latest choice wins', s !== both(ago(300), ago(290)) && s !== preset && (await val(page, SEL)) === c.preset2, [s, await val(page, SEL)]);
    ok('no loader left on screen', await page.evaluate(() => ![...document.querySelectorAll('#loader.show')].length && !document.body.classList.contains('live-busy')), 'loader');
  }
  env.delay = () => 0;
  if (c.after) await c.after(page, { span, both, custom });
  ok('no script errors', !page.errors.length, page.errors.slice(0, 3));
  await ctx.close();
}
const sunday = (() => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() || 7)); return iso(d); })();

const tests = {
  ua: () => common('ua', { box: '.date-controls', custom: 'custom', single: true, status: '#status', preset: 'w4', preset2: 'w6', presetEnd: sunday, slow: (p, q) => (q.full ? 1500 : 0) }),
  aso: () => common('aso', { box: '.date-controls', custom: 'custom', single: true, status: '#status', preset: 'd14', preset2: 'd30', presetEnd: sunday, slow: (p, q) => (q.start === ago(300) ? 1500 : 0) }),
  'negative-spend': () => common('negative-spend', { box: '.date-controls', custom: 'custom', status: '#status', preset: 'w4', preset2: 'w6', presetEnd: sunday, slow: (p, q) => (q.action === 'getRangeSlice' ? 1500 : 0),
    after: async (page, h) => {
      const shown = () => page.evaluate(() => [...document.querySelectorAll('.kpi,.g-kpi,.kpi-card,table')].map((e) => e.innerText).join('|'));
      await h.custom(page, ago(200), ago(190), 1500);
      const was = await shown();
      /* coming back to the browser tab loads the recent days again */
      await page.evaluate(() => { const t = Date.now; Date.now = () => t() + 20000; document.dispatchEvent(new Event('visibilitychange')); });
      await wait(1200);
      ok('old dates stay on screen after a refresh', was.length > 20 && (await shown()) === was && (await h.span(page)) === h.both(ago(200), ago(190)), [was.slice(0, 200), (await shown()).slice(0, 200)]);
    } }),
  weekly: () => common('weekly', { box: '#weeklyLiveControls', custom: 'range', single: true, status: '#weeklyLiveStatus', preset: 'w4', preset2: 'w6', presetEnd: sunday, slow: (p, q) => (q.action === 'payload' ? 1000 : 0),
    after: async (page, h) => {
      await h.custom(page, ago(20), ago(11));
      await type(page, '#weeklyStart', ago(60));               // half way through choosing
      await click(page, '#weeklyRefresh'); await wait(12500);
      ok('a refresh keeps the range on screen', (await h.span(page)) === h.both(ago(20), ago(11)), await h.span(page));
    } }),

  'till-date': async () => {
    group = 'till-date'; reset();
    const ctx = await newContext(), page = await open(ctx, 'till-date');
    const O = '.date-controls[data-scope="ov"]', I = '.date-controls[data-scope="iap"]';
    const len = (id) => page.evaluate((i) => document.getElementById(i)?._chart?.data.labels.length || 0, id);
    const custom = async (box, a, b, ms = 1200) => { await pick(page, box + ' select', 'custom'); await type(page, box + ' .range-start', a); await type(page, box + ' .range-end', b); await click(page, box + ' .date-confirm'); await wait(ms); };
    await custom(O, ago(20), ago(11)); ok('custom range applies', (await len('c-ov-arpdau')) === 10, await len('c-ov-arpdau'));
    await custom(O, ago(11), ago(20)); ok('reversed dates are put in order', (await len('c-ov-arpdau')) === 10 && (await val(page, O + ' .range-start')) === ago(20), await val(page, O + ' .range-start'));
    await custom(O, '', ago(11)); ok('an empty date is explained', /choose/i.test(await text(page, '#dataStatus')), await text(page, '#dataStatus'));
    await pick(page, O + ' select', 'single'); await type(page, O + ' .single-date', ago(6)); await click(page, O + ' .date-confirm'); await wait(900);
    ok('single date applies', (await len('c-ov-arpdau')) === 1, await len('c-ov-arpdau'));
    const other = [await val(page, I + ' select'), await val(page, I + ' .range-start'), await val(page, I + ' .range-end'), await text(page, I + ' .date-span')], ret = await len('c-ov-ret');
    await custom(O, ago(200), ago(181), 1800); ok('dates older than 90 days load', (await len('c-ov-arpdau')) === 20, await len('c-ov-arpdau'));
    ok('the other section keeps its own dates', JSON.stringify([await val(page, I + ' select'), await val(page, I + ' .range-start'), await val(page, I + ' .range-end'), await text(page, I + ' .date-span')]) === JSON.stringify(other), other);
    ok('a chart without a picker keeps its period', ret > 5 && (await len('c-ov-ret')) === ret, [ret, await len('c-ov-ret')]);
    await pick(page, O + ' select', 'all'); await wait(1800); ok('"All dates" is all of it', (await len('c-ov-arpdau')) === 400, await len('c-ov-arpdau'));
    await pick(page, O + ' select', '30'); await wait(900); ok('back to a preset', [29, 30].includes(await len('c-ov-arpdau')), await len('c-ov-arpdau'));
    ok('no script errors', !page.errors.length, page.errors.slice(0, 3));
    await ctx.close();
  },

  exec: async () => {
    group = 'exec'; reset();
    const ctx = await newContext(), page = await open(ctx, 'exec');
    const n = () => page.evaluate('filteredData.length'), get = async () => [await val(page, '#fFrom'), await val(page, '#fTo')];
    ok('data loaded', (await page.evaluate('rawData.length')) === 400, await page.evaluate('rawData.length'));
    await type(page, '#fTo', ago(11)); await type(page, '#fFrom', ago(20)); ok('custom range applies', (await n()) === 10, [await n(), await get()]);
    await type(page, '#fFrom', ago(5)); ok('From after To never empties the page', (await n()) > 0, [await n(), await get()]);
    await type(page, '#fTo', ago(5)); ok('one day works', (await n()) === 1, [await n(), await get()]);
    await type(page, '#fFrom', ''); ok('a cleared date keeps the dates on screen', (await n()) === 1 && (await val(page, '#fFrom')) === ago(5), [await n(), await get()]);
    await type(page, '#fTo', ago(-10)); ok('a future date stops at the newest day', (await val(page, '#fTo')) === LAST && (await n()) === 5, [await n(), await get()]);
    ok('the calendar has limits', (await page.evaluate(() => document.querySelector('#fTo').max)) === LAST, 'max');
    await page.evaluate('rawData=[];loadData()'); await wait(700); ok('a refresh keeps custom dates and redraws them', (await n()) === 5 && (await val(page, '#fFrom')) === ago(5), [await n(), await get()]);
    ok('no script errors', !page.errors.length, page.errors.slice(0, 3));
    await ctx.close();
  },

  creative: async () => {
    group = 'creative'; reset();
    const ctx = await newContext(), page = await open(ctx, 'creative');
    /* days of spend drawn: every dummy day has a spend of 1 */
    const n = () => page.evaluate('(_aggCache.rows||[]).reduce((t,r)=>t+r.spend,0)'), get = async () => [await val(page, '#customStart'), await val(page, '#customEnd')];
    ok('opened', (await n()) === 45, await n());
    await pick(page, '#dateRange', 'custom'); await wait(400);
    await type(page, '#customEnd', ago(11)); await type(page, '#customStart', ago(20)); await wait(500);
    ok('custom range applies', (await n()) === 10, [await n(), await get()]);
    await type(page, '#customStart', ago(5)); await wait(600); ok('From after To never empties the page', (await n()) === 1 && (await val(page, '#customEnd')) === ago(5), [await n(), await get()]);
    await type(page, '#customEnd', ago(2)); await wait(500); ok('then To can be moved on', (await n()) === 4, [await n(), await get()]);
    await type(page, '#customEnd', ago(9)); await wait(600); ok('To before From never empties the page', (await n()) === 1 && (await val(page, '#customStart')) === ago(9), [await n(), await get()]);
    await type(page, '#customStart', ''); await type(page, '#search', 'one'); await wait(600);
    ok('a cleared date keeps the dates on screen', (await n()) === 1 && (await val(page, '#customStart')) === ago(9), [await n(), await get()]);
    await type(page, '#search', ''); await type(page, '#customEnd', ago(-10)); await wait(600); ok('a future date stops at today', (await val(page, '#customEnd')) === ago(0) && (await n()) === 10, [await n(), await get()]);
    ok('the calendar has limits', (await page.evaluate(() => document.querySelector('#customEnd').max)) === ago(0), 'max');
    await pick(page, '#dateRange', 'single'); await type(page, '#singleDate', ago(6)); await click(page, '#singleDateConfirm'); await wait(500);
    ok('single date applies', (await n()) === 1, await n());
    await type(page, '#singleDate', ago(-6)); await click(page, '#singleDateConfirm'); await wait(500);
    ok('a future single date becomes today', (await val(page, '#singleDate')) === ago(0) && (await n()) === 1, [await val(page, '#singleDate'), await n()]);
    await pick(page, '#dateRange', 'custom'); await type(page, '#customStart', ago(200)); await wait(900); await type(page, '#customEnd', ago(191)); await wait(900);
    ok('old dates load', (await n()) === 10, [await n(), await get()]);
    await pick(page, '#dateRange', '45'); await wait(600); ok('back to a preset', (await n()) === 45, await n());
    env.delay = (p, q) => (q.startDate ? 1500 : 0);
    await type(page, '#customStart', ago(300)); await pick(page, '#dateRange', 'custom'); await wait(200); await pick(page, '#dateRange', '45'); await wait(2800);
    ok('the latest choice wins', (await n()) === 45, await n());
    ok('no script errors', !page.errors.length, page.errors.slice(0, 3));
    await ctx.close();
  },

  game: async () => {
    group = 'game'; reset();
    const ctx = await newContext(), page = await open(ctx, 'game');
    await wait(1500);
    const label = () => text(page, '#rangeLabel');
    const asked = (a, b) => env.log.some((x) => x.action === 'fetchAll' && x.from === a && x.to === b);
    const custom = async (a, b) => { await pick(page, '#rangePreset', 'custom'); await type(page, '#rangeFrom', a); await type(page, '#rangeTo', b); await click(page, '#applyDateBtn'); await wait(900); };
    const stale = async () => /Stale data|Could not load/.test(await text(page, '#freshBanner'));
    ok('opened', env.log.some((x) => x.action === 'fetchAll'), env.log.slice(0, 3));
    let was = await label();
    await custom(ago(20), ago(11)); ok('custom range applies', asked(ago(20), ago(11)) && (await label()) !== was && !(await stale()), await label());
    was = await label();
    await custom(ago(11), ago(20)); ok('reversed dates are put in order', (await val(page, '#rangeFrom')) === ago(20) && (await label()) === was, [await val(page, '#rangeFrom'), await label()]);
    await custom('', ago(3)); ok('an empty date changes nothing', (await label()) === was, await label());
    await custom(ago(5), ago(-9)); ok('a future date changes nothing', (await label()) === was, await label());
    await custom(ago(450), ago(3)); ok('a range over 400 days is refused, not broken', (await label()) === was && !(await stale()), await label());
    await custom(ago(43), ago(30)); ok('an older 14 days applies', asked(ago(43), ago(30)) && (await label()) !== was, await label());
    await pick(page, '#rangePreset', 'single'); await type(page, '#rangeTo', ago(6)); await click(page, '#applyDateBtn'); await wait(900);
    ok('single date applies', asked(ago(6), ago(6)) && !(await stale()), await label());
    await pick(page, '#rangePreset', '30'); await wait(900); ok('back to a preset', (await val(page, '#rangePreset')) === '30' && (await val(page, '#rangeFrom')) === ago(30), [await val(page, '#rangePreset'), await val(page, '#rangeFrom')]);
    /* the other game must open on the dates now chosen, not on the ones it was last seen with */
    const ids = await page.evaluate(() => { const s = [...document.querySelectorAll('select')].find((e) => [...e.options].some((o) => /_ios$/.test(o.value))); return s ? [s.id, [...s.options].map((o) => o.value)] : null; });
    if (ids) {
      const sel = '#' + ids[0], now = await val(page, sel), other = ids[1].find((v) => v !== now);
      await pick(page, sel, other); await wait(900); await pick(page, sel, now); await wait(900);
      await custom(ago(17), ago(9)); await pick(page, sel, other); await wait(900);
      ok('the other game follows the chosen dates', !(await stale()), await text(page, '#freshBanner'));
    } else ok('game picker found', false, 'none');
    ok('no script errors', !page.errors.length, page.errors.slice(0, 3));
    await ctx.close();
  },

  /* every page open in one browser: change each in turn, look at all the others */
  separate: async () => {
    group = 'separate pages'; reset();
    const ctx = await newContext(), names = Object.keys(PAGES), pages = {};
    for (const n of names) pages[n] = await open(ctx, n);
    await wait(1200);
    const dates = async (n) => JSON.stringify(await pages[n].evaluate(() => [...document.querySelectorAll('input[type="date"],.date-controls select.date,.date-controls[data-scope] select,#rangePreset,#dateRange')].map((e) => e.value)
      .concat([...document.querySelectorAll('.date-span')].map((e) => e.textContent))));
    const change = {
      exec: async (p) => { await type(p, '#fTo', ago(33)); await type(p, '#fFrom', ago(44)); },
      creative: async (p) => { await pick(p, '#dateRange', 'custom'); await type(p, '#customStart', ago(44)); await type(p, '#customEnd', ago(33)); },
      game: async (p) => { await pick(p, '#rangePreset', 'custom'); await type(p, '#rangeFrom', ago(44)); await type(p, '#rangeTo', ago(33)); await click(p, '#applyDateBtn'); }
    };
    for (const n of names) {
      const was = {}; for (const m of names) was[m] = await dates(m);
      await (change[n] || (async (p) => {
        const b = n === 'till-date' ? '.date-controls[data-scope="ov"]' : '.date-controls';
        await pick(p, b + ' select', n === 'weekly' ? 'range' : 'custom'); await type(p, b + ' .range-start', ago(44)); await type(p, b + ' .range-end', ago(33)); await click(p, b + ' .date-confirm');
      }))(pages[n]);
      await wait(1100);
      const moved = []; for (const m of names) if ((await dates(m)) !== was[m]) moved.push(m);
      ok(`changing ${n} changes only ${n}`, moved.length === 1 && moved[0] === n, moved);
    }
    for (const n of names) { const p = await open(ctx, n), was = await dates(n); pages[n] = p; const now = await dates(n); ok(`a new ${n} tab opens on its own usual dates`, now !== was && !now.includes(ago(44)), now); }
    await ctx.close();
  }
};

for (const [name, run] of Object.entries(tests)) {
  if (ONLY && !ONLY.split(',').includes(name)) continue;
  try { await run(); } catch (e) { ok('ran to the end', false, e.message.slice(0, 300)); }
}
await browser.close();
server.close();
console.log('\n  ' + pass + '/' + (pass + fail) + ' passed\n');
process.exit(fail ? 1 : 0);
