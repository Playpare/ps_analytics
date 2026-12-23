/**
 * kpi-alerts.js - the "Alert !" pop-up: a stack of cards, one per active KPI
 * alert, and the way from a card to that KPI on its page.
 *
 * The alerts come from kmAlerts in KpiMonitor.gs, already limited to the games
 * and pages the person may open. A card that is closed stays closed until
 * the dashboard is opened again, then it is back for as long as it is active.
 *
 * A NEW KPI in KpiSources.gs needs a line in SPOT below, saying which card on
 * its page shows it. tools/test-kpi-alerts.mjs fails if one is missing.
 */
import { formatKpi } from './kpi-thresholds.js';

const EVERY_MS = 15 * 60 * 1000;

/* What to press on a report before its card is on screen. {p} = android | ios. */
const PRESS = {
  negative: ['#platformDropMenu [data-platform="{p}"]'],
  uareport: ['.tabs [data-view="{p}"]'],
  monetization: ['#btn-report', '#weeklyPlatformDropMenu [data-platform="{p}"]'],
  aso: ['.tabs [data-view="{p}"]'],
};
const pill = (box, v) => `#${box} [onclick*="'${v}'"]`;
const life = (section, ...more) => [`.tabs [onclick*="'${section}'"]`, ...more];
const OV = life('overview', pill('ov-plat-pills', '{p}')), IAP = life('iap', pill('iap-plat-pills', '{p}'));
const US_IAP = life('iap', pill('iap-plat-pills', 'us_{p}')), US_ADS = life('ads', pill('ads-plat-pills', 'us_{p}'));
const PAYRET = { t: ['Payer Retention by Cohort Week'], press: life('overview', pill('ret-plat-pills', '{p}')) };
const US_LTV = { t: ['LTV Trend'], press: life('overview', pill('ltv-plat-pills', '{p}'), pill('ltv-country-pills', 'us')) };
const STICKY = (metric) => ({ t: ['Stickiness (DAU / MAU)'], press: life('overview', pill('stick-plat-pills', '{p}'), pill('stick-metric-pills', metric)) });
const FTP = (who) => ({ t: ['First-Time Payer Conversion by Day'], press: life('overview', pill('ftp-plat-pills', who)) });
const LEGACY = (title) => ({ t: [title], press: ['.tabs [data-view="legacy"]'] });
const LTV = ['LTV D0 / D7 / D28'];
const ROW = (title) => ({ row: true, t: [title] });

/* KPI id -> card titles to look for, best first. {P} = Android | iOS, {n} = the
   network or ad type of a "<id>:<name>" KPI.
     row    look for a table row starting with {n} before the titles
     slide  only inside the slide whose heading contains this
     press  instead of the page's own PRESS */
export const SPOT = {
  /* Overview */
  installs: ['Installs'], dau: ['Active Users'], active_users: ['Active Users'], revenue: ['Revenue'], arpdau: ['ARPDAU'],
  arppu: ['ARPPU'], payer_conversion: ['Payer Conv.'], iap_share: ['Ad / IAP Share'],
  /* Growth */
  ua_spend: ['UA Spend'], ua_roi: ['ROI'], blended_cpi: ['Avg CPI'], cpi: ['Avg CPI'], d0_roas: ['ROAS'], d7_roas: ['ROAS maturity', 'ROAS'],
  ltv_cpi: ['LTV : CPI'], ltv_d0: LTV, ltv_d7: LTV, ltv_d28: LTV, iap_revenue: ['IAP Revenue'], ad_revenue: ['Ad Revenue'], arpu: ['ARPU'],
  us_revenue: ['US Revenue'], us_purchases: ['US Purchases'], us_arppu: ['US ARPPU'], us_buyer_rate: ['US Buyer Rate'],
  /* Retention */
  d1_retention: ['D1 Retention'], d3_retention: ['Retention decay curve'], d4_retention: ['D4 Retention'],
  d7_retention: ['D7 Retention'], d14_retention: ['D14 Retention'], cohort_size: ['Cohort Size'],
  /* Engagement */
  d0_playtime: ['D0 Playtime'], avg_playtime: ['Avg Playtime'], d0_session_length: ['Session Len D0'], session_length: ['Avg Session Len'],
  sessions_per_user: ['Sessions / User'], total_playtime: ['Total Playtime'], total_sessions: ['Total Sessions'],
  /* FTUE Funnel */
  ftue_base: ['Funnel Base'], ftue_complete: ['Completion'], ftue_biggest_drop: ['Biggest Drop'], ftue_10min: ['10-min Milestone'],
  ftue_10min_playtime: ['10-min Milestone'],
  /* Progress Events */
  prog_active: ['Active Players'], prog_median_level: ['Median Shop Lvl'], prog_median_day: ['Median Day'], prog_deepest: ['Deepest Level'],
  /* Stability */
  crash_rate: ['Crash Rate'], crash_free: ['Crash-Free Users'], anr_rate: ['ANR Rate'],
  /* Executive */
  exec_revenue: ['Revenue'], exec_spend: ['Spend'], exec_profit: ['Profit'], exec_roi: ['Blended ROI'],
  exec_net_spend: ROW('Spend'), exec_net_installs: ROW('Daily Overview'), exec_net_cpi: ROW('Spend'),
  /* Negative Spend */
  neg_spend: ['Total spend'], neg_revenue: ['Total revenue'], neg_profit: ['Total gross profit'],
  neg_roas_d0: ['Performance'], neg_roas_d7: ['Performance'], neg_roas_d28: ['Performance'],
  neg_net_spend: ROW('Performance'), neg_net_revenue: ROW('Performance'), neg_net_roas_d7: ROW('Performance'),
  /* UA Report */
  uar_spend: ['Cost'], uar_revenue: ['Revenue'], uar_profit: ['Profit'], uar_roi: ['ROI'],
  uar_installs: { t: ['Installs'], press: ['.tabs [data-view="overview"]'] }, ua_net_roas_d0: ROW('Spend Share'),
  leg_spend: LEGACY('{P} Cost'), leg_revenue: LEGACY('{P} Revenue'), leg_profit: LEGACY('{P} Profit'), leg_roi: LEGACY('{P} ROI'),
  /* Monetization */
  mon_ad_revenue: ['Total Ad Revenue'], ecpm: ['Ad Revenue by Format'], ad_viewer_rate: ['Ad Viewer Rate'], imp_per_dau: ['Imp / DAU'],
  iap_sales: ['IAP Sales'], paying_users: ['Paying Users', 'Paying Buyers'], imm_revenue: ['Total Immersive Rev'],
  imm_ecpm: ['Blended eCPM'], imm_fill: ['Blended Fill Rate'],
  fail_revenue: ['AdMob Failover', 'Ad Revenue by Format'], fail_share: ['AdMob Failover', 'Ad Revenue by Format'],
  ad_type_revenue: { slide: '{n} Ads', t: ['Revenue', 'Ad Revenue by Format'] }, ad_type_ecpm: { slide: '{n} Ads', t: ['eCPM', 'Ad Revenue by Format'] },
  ad_type_viewers: { slide: '{n} Ads', t: ['Viewer Rate', 'Ad Viewer Rate'] }, ad_type_imp: { slide: '{n} Ads', t: ['Imp / DAU'] },
  ad_net_revenue: ROW('Network Revenue'), ad_net_ecpm: ROW('Network Revenue'), ad_net_fill: ROW('Network Revenue'),
  /* Life Time */
  lt_revenue: { t: ['Total Revenue'], press: OV }, lt_iap: { t: ['Total IAP Revenue'], press: OV }, lt_arpdau: { t: ['Avg Blended ARPDAU'], press: OV },
  lt_payers: { t: ['Daily Paying Users'], press: IAP }, lt_purchases: { t: ['{P} Total Purchases', 'Daily Paying Users'], press: IAP },
  lt_arppu: { t: ['{P} Avg ARPPU', 'Daily ARPPU'], press: IAP }, lt_purchase_rate: { t: ['Purchase Rate (Conversion Rate)'], press: IAP },
  mau: STICKY('mau'), stickiness: STICKY('stickiness'), ftp_conversion: FTP('{p}'),
  payer_ret_d1: PAYRET, payer_ret_d3: PAYRET, payer_ret_d7: PAYRET, payer_ret_d30: PAYRET,
  lt_us_iap: { t: ['Daily Revenue'], press: US_IAP }, lt_us_arppu: { t: ['Daily ARPPU'], press: US_IAP },
  lt_us_purchase_rate: { t: ['Purchase Rate (Conversion Rate)'], press: US_IAP },
  lt_us_ad_revenue: { t: ['Total Ad Revenue'], press: US_ADS }, lt_us_ecpm: { t: ['Avg eCPM'], press: US_ADS },
  lt_us_viewers: { t: ['Avg Ad Viewer Rate'], press: US_ADS }, lt_us_imp: { t: ['Avg Imp / DAU'], press: US_ADS },
  lt_us_ftp: FTP('us_{p}'), lt_us_ltv_d0: US_LTV, lt_us_ltv_d7: US_LTV, lt_us_ltv_d28: US_LTV,
  /* ASO */
  store_visitors: ['Store Visitors', 'Conversion Rate'], store_installs: ['Acquisitions', 'Conversion Rate'], store_cvr: ['Conversion Rate'],
  store_impressions: ['Impressions', 'Conversion Rate'], store_imp_cvr: ['Conversion Rate'], store_rating: ['Average Rating'], ios_crashes: ['Total Crashes'],
};

/** Everything needed to find one alert's KPI on its page. */
export function spotFor(a) {
  const id = String(a.kpi_id), cut = id.indexOf(':'), name = cut < 0 ? '' : id.slice(cut + 1);
  const s = SPOT[cut < 0 ? id : id.slice(0, cut)] || [], o = Array.isArray(s) ? { t: s } : s;
  const p = /ios/.test(a.game_id) ? 'ios' : 'android';
  const fill = (x) => x.replace('{p}', p).replace('{P}', p === 'ios' ? 'iOS' : 'Android').replace('{n}', name);
  return { platform: p, titles: o.t.map(fill), slide: o.slide ? fill(o.slide) : '', row: o.row ? name : '',
    press: (o.press || PRESS[a.page] || []).map(fill) };
}

/* ---------------------------------------------------------- finding a card */

const TITLES = '.kpi-label, .kpiLbl, .kpi .l, .act .hd, .card-title, .cardHead, h2';
const CARD = '.kpi, .kpi-card, .act, .card, article';
const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const shown = (el) => el.getClientRects().length > 0;

/** The card (or table row) showing the KPI, or null while it is not on screen. */
function findSpot(root, spot) {
  if (spot.row) {
    const want = plain(spot.row);
    const row = [...root.querySelectorAll('tbody tr')].find((r) => shown(r)
      && [...r.cells].slice(0, 2).some((c) => plain(c.textContent).startsWith(want)));    // some tables start with a rank
    if (row) return row;
  }
  let scopes = [root];
  if (spot.slide) {
    const want = plain(spot.slide);
    scopes = [...root.querySelectorAll('.slide')].filter((s) => shown(s) && plain((s.querySelector('.h1') || {}).textContent).includes(want)).concat(root);
  }
  for (const scope of scopes) {
    const all = [...scope.querySelectorAll(TITLES)].filter(shown).map((el) => ({ el, text: plain(el.textContent) }));
    for (const t of spot.titles.map(plain)) {
      const hit = all.find((x) => x.text === t) || all.find((x) => x.text.startsWith(t));
      if (hit) return hit.el.closest(CARD) || hit.el;
    }
  }
  return null;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let trip = 0, flash = null;

/** Opens the alert's page, waits for it to draw, scrolls to the KPI and flashes it. */
async function goToKpi(a) {
  const me = ++trip, spot = spotFor(a), pane = await ctx.open(a.page, a.game_id);
  const here = () => me === trip && pane && pane.classList.contains('on');
  const frame = pane && pane.querySelector('iframe.report-frame');
  const root = () => {
    if (!frame) return pane;
    const doc = frame.contentDocument;
    /* a frame opened for the first time holds an empty page before the report */
    return doc && doc.URL !== 'about:blank' && doc.readyState === 'complete' && doc.body && !doc.getElementById('bootOverlay') && !ctx.loading(doc) ? doc.body : null;
  };
  const until = Date.now() + 60000;
  while (here() && !root() && Date.now() < until) await wait(300);
  if (frame && here()) {
    for (const sel of spot.press) {
      const el = frame.contentDocument.querySelector(sel);
      if (!el) continue;
      if (el.tagName !== 'SELECT') el.click();
      else if (el.value !== spot.platform) { el.value = spot.platform; el.dispatchEvent(new Event('change', { bubbles: true })); }
    }
  }
  /* Cards are redrawn when data lands, so keep hold of the KPI for a few seconds. */
  let last = null, end = until;
  while (here() && Date.now() < end) {
    await wait(300);
    const el = here() && root() && findSpot(root(), spot);
    if (!el || el === last) continue;
    if (!last) end = Date.now() + 6000;
    last = el;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (flash) flash.cancel();
    flash = el.animate([{ outline: '3px solid rgba(255, 77, 109, 1)', outlineOffset: '2px' }, { outline: '3px solid rgba(255, 77, 109, .15)', outlineOffset: '2px' }],
      { duration: 700, iterations: 8, direction: 'alternate', id: 'kpi-alert' });
  }
}

/* ---------------------------------------------------------------- the stack */

/* small: shrunk to a button in the corner, so the page behind can be used */
let ctx = null, timer = null, list = [], at = 0, small = false;

const closed = new Set();                                  // until the page is reloaded
function close(id) {
  closed.add(id);
  list = list.filter((a) => a.id !== id);
  at = Math.min(at, Math.max(0, list.length - 1));
  draw();
}

/** Called once the dashboard is on screen. */
export function startKpiAlerts(helpers) {
  ctx = helpers;
  clearInterval(timer);
  timer = setInterval(() => { if (!document.hidden) refreshKpiAlerts(false); }, EVERY_MS);
  document.addEventListener('keydown', onKey);
  return refreshKpiAlerts();
}

export function stopKpiAlerts() { clearInterval(timer); document.removeEventListener('keydown', onKey); ctx = null; list = []; closed.clear(); trip++; say(''); draw(); }

let running = false, again = false;

/**
 * Reads the alerts and says so. When a check is due (new or changed threshold, or
 * the last one is over an hour old) runs it and reads again. check = false only
 * reads: the quiet refresh of a dashboard left open.
 */
export async function refreshKpiAlerts(check = true) {
  const who = ctx;
  if (!who) return;
  if (running) { again = true; return; }
  running = true;
  let checking = false;
  try {
    if (check) say('Checking alerts…', 'spin');
    let due = await readAlerts(who);
    for (let i = 0; check && due && ctx === who && i < 15; i++) {
      checking = true;
      const done = (await who.api('kmCheckDue')).summary;
      if (done.error) throw new Error(done.error);
      if (done.skipped) await wait(20000);                 // someone else's check is running: wait for it
      due = await readAlerts(who);
    }
    if (check && ctx === who) say(due ? 'Still checking some KPIs. Come back in a few minutes.' : list.length ? '✓ Alerts checked' : '✓ Alerts checked: nothing to report', 'done');
  } catch (e) {
    /* The dashboard works without alerts, so a failure never interrupts anyone. */
    console.warn('[alerts]', e.message);
    if (check && ctx === who) say('Could not check alerts: ' + e.message, 'done');
  }
  running = false;
  if (checking) document.dispatchEvent(new Event('kpi-alerts-checked'));
  if (again) { again = false; refreshKpiAlerts(); }
}

/** Puts the active alerts on screen. Returns whether a check is due. */
async function readAlerts(who) {
  const r = await who.api('kmAlerts'), got = r.alerts || [];
  if (ctx !== who) return false;
  const showing = list[at] && list[at].id, had = list.map((a) => a.id), before = JSON.stringify(list);
  list = got.filter((a) => !closed.has(a.id) && SPOT[a.kpi_id.split(':')[0]] && who.allowed(a.page, spotFor(a).titles[0]));
  at = Math.max(0, list.findIndex((a) => a.id === showing));
  if (list.some((a) => !had.includes(a.id))) small = false;             // something new: show it
  if (JSON.stringify(list) !== before) draw();              // also when an alert has a newer day
  return !!r.due;
}

/** The small line where the alerts appear: "Checking alerts…", then the result for a few seconds. */
let hush = null;
function say(text, kind) {
  clearTimeout(hush);
  let el = document.getElementById('kpiAlertsNote');
  if (!text) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'kpiAlertsNote'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.innerHTML = (kind === 'spin' ? '<i></i>' : '') + ctx.esc(text);
  if (kind === 'done') hush = setTimeout(() => say(''), 6000);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-12-14 -> 14th Dec 2026 */
export function alertDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return String(iso ?? '');
  const day = +m[3], suffix = day >= 11 && day <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[day % 10] || 'th');
  return `${day}${suffix} ${MONTHS[m[2] - 1]} ${m[1]}`;
}
const signed = (v) => (v > 0 ? '+' : '') + Number(v.toFixed(1)) + '%';
const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const WARN = icon('M12 3.5 22 20.5H2zM12 10v4.5M12 17.4v.1');
const shrink = (on) => { small = on; draw(); };
function onKey(ev) { if (ev.key === 'Escape' && list.length && !small) shrink(true); }

function draw() {
  let box = document.getElementById('kpiAlerts');
  if (!list.length) { if (box) box.remove(); return; }
  if (!box) {
    box = document.createElement('section');
    box.id = 'kpiAlerts';
    box.setAttribute('aria-label', 'KPI alerts');
    box.tabIndex = -1;
    box.addEventListener('click', onClick);
    document.body.appendChild(box);
  }
  box.classList.toggle('small', small);
  if (small) { box.innerHTML = `<button type="button" class="ka-mini" data-ka="show">${WARN}Alert ! <b>${list.length}</b></button>`; return; }
  const a = list[at], e = ctx.esc, n = list.length, crit = a.severity === 'critical';
  const against = a.fixed ? `At or above the fixed limit of ${formatKpi(a.baseline, a.unit)}`
    : `${a.deviation === null ? '' : `<em>${signed(a.deviation)}</em> `}vs ${e(a.compare.toLowerCase())} ${formatKpi(a.baseline, a.unit)}`;
  box.innerHTML = `<div class="ka-stack">${'<i class="ka-under"></i>'.repeat(Math.min(2, n - 1))}
    <div class="ka-card" role="alert">
      <header>${WARN}<b>Alert !</b>
        <button type="button" data-ka="close" aria-label="Close this alert">${icon('M6 6l12 12M18 6 6 18')}</button></header>
      <button type="button" class="ka-open" data-ka="open">
        <span class="ka-kpi">${e(a.kpi)}</span>
        <span class="ka-where">${e(a.game)} · ${e(alertDate(a.date))}</span>
        <span class="ka-value"><strong>${formatKpi(a.current, a.unit)}</strong><span class="ka-sev ${crit ? 'crit' : 'warn'}">${crit ? 'Critical' : 'Warning'}</span></span>
        <span class="ka-change">${against}</span>
        <span class="ka-go">Open in ${e(a.page_name)} ${icon('M5 12h14M13 6l6 6-6 6')}</span>
      </button>
      ${n > 1 ? `<footer><button type="button" data-ka="prev" aria-label="Previous alert">${icon('M15 5l-7 7 7 7')}</button>
        <span>${at + 1} of ${n}</span><button type="button" data-ka="next" aria-label="Next alert">${icon('M9 5l7 7-7 7')}</button></footer>` : ''}
    </div></div>`;
  if (document.activeElement === document.body) box.focus({ preventScroll: true });
}

function onClick(ev) {
  const b = ev.target.closest('[data-ka]');
  if (!b) { if (ev.target.id === 'kpiAlerts') shrink(true); return; }       // a click beside the card
  const what = b.dataset.ka;
  if (what === 'show') { shrink(false); return; }
  if (what === 'open') { const a = list[at]; shrink(true); goToKpi(a); return; }
  if (what === 'close') close(list[at].id);
  else { at = (at + (what === 'next' ? 1 : -1) + list.length) % list.length; draw(); }
  const again = document.querySelector(`#kpiAlerts [data-ka="${what}"]`);      // redrawn: keep the keyboard where it was
  if (again) again.focus({ preventScroll: true });
}
