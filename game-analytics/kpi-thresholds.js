/**
 * kpi-thresholds.js - the Thresholds page.
 *
 * Choose a page and a KPI, set its limits, save. The lists below show what is
 * monitored, the fixed limits and recent alerts. Everything is for the game
 * picked in the top bar: the page has no game picker of its own. Pages and KPIs
 * all come from the backend (KpiSources.gs), so a KPI added there appears here.
 *
 * Nothing is judged in the browser: KpiMonitor.gs does that on a schedule. The
 * form's rules are repeated in kmValidate_(), and the backend's answer counts.
 */

const DIR = { down: 'Falls', up: 'Rises', both: 'Either way' };
const NUMS = ['warn_pct', 'crit_pct'];
const STATUS_CLASS = { Normal: 'ok', Warning: 'warn', Critical: 'bad' };
const RESOLUTION = { ACTIVE: 'Active', RESOLVED: 'Resolved', ESCALATED: 'Escalated to critical',
  CLOSED_MONITORING_DISABLED: 'Monitoring turned off' };

/* old: the saved configuration behind the form, or null for a new one */
const S = { data: null, error: '', page: '', form: null, old: null, dirty: false, note: null,
  preview: null, previewError: '', busy: '', seq: 0 };
let ctx = null, root = null;

const SPIN = '<span class="km-spin" aria-hidden="true"></span>';
const num = (v) => (v === null || v === undefined || String(v).trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/** Field name -> message. Empty object = valid. `signed`: a KPI that can go below zero. */
export function validateThreshold(f, signed = false) {
  const e = {};
  const w = num(f.warn_pct), c = num(f.crit_pct);
  if (!f.game_id) e.game_id = 'Choose a game';
  if (!f.kpi_id) e.kpi_id = 'Choose a KPI';
  if (!f.compare_to) e.compare_to = 'Choose what to compare with';
  if (w === null) e.warn_pct = 'Enter a number';
  else if (w <= 0) e.warn_pct = 'Must be greater than 0';
  if (c === null) e.crit_pct = 'Enter a number';
  else if (w !== null && c <= w) e.crit_pct = 'Must be greater than the warning percentage';
  else if (c > 1000) e.crit_pct = 'Too large';
  else if (f.direction === 'down' && c > 100 && !signed) e.crit_pct = 'A KPI cannot fall by more than 100%';
  return e;
}

/** The KPI values at which a severity starts. */
export function boundaries(baseline, pct, direction) {
  const b = num(baseline), p = num(pct);
  if (b === null || p === null) return [];
  const out = [];
  if (direction !== 'up') out.push({ side: 'below', value: b * (1 - p / 100) });
  if (direction !== 'down') out.push({ side: 'above', value: b * (1 + p / 100) });
  return out;
}

export function formatKpi(v, unit) {
  v = num(v);
  if (v === null) return '—';
  const f = (max, min = 0) => v.toLocaleString('en-US', { maximumFractionDigits: max, minimumFractionDigits: min });
  switch (unit) {
    case 'pct':    return f(2) + '%';
    case 'pct3':   return f(3) + '%';
    case 'money':  return ('$' + f(2, 2)).replace('$-', '-$');
    case 'money4': return ('$' + f(4, 4)).replace('$-', '-$');
    case 'count':  return f(0);
    case 'sec':    return f(1) + 's';
    default:       return f(2);
  }
}

const esc = (s) => ctx.esc(s);
const signed = (v, dp = 1) => (v > 0 ? '+' : '') + Number(v.toFixed(dp));
const kpiOf = (id) => S.data.kpis.find((k) => k.id === id) || { label: id, unit: 'num' };
const gameOf = (id) => S.data.games.find((x) => x.id === id) || { name: id };
/* The top bar's game, or the first one this person may see. */
const game = () => { const all = S.data.games, id = ctx.game(); return all.some((x) => x.id === id) || !all.length ? id : all[0].id; };
const compareOf = (id) => (S.data.compare.find((x) => x.id === id) || { label: id }).label;
const configOf = (game, kpi) => S.data.configs.find((c) => c.game_id === game && c.kpi_id === kpi) || null;
const limits = (base, pct, dir, unit) => boundaries(base, pct, dir).map((b) => `${b.side} ${formatKpi(b.value, unit)}`).join(' or ');
const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); };
const part = (name) => root.querySelector(name);

/** The KPIs a game can have a threshold on: it has the figure, and the limit is not fixed. */
export function kpisFor(kpis, platform) {
  return kpis.filter((k) => !(k.only && platform && k.only !== platform) && !(k.fixed && k.fixed[platform]));
}
const available = () => kpisFor(S.data.kpis, gameOf(S.form.game_id).platform);
/* A weekly figure has four values in 28 days, too few for a Z-Score. */
const isWeekly = () => kpiOf(S.form.kpi_id).every > 1;
const usesZ = () => S.form.use_stat_layer && !isWeekly();

/** Called whenever the Thresholds page is drawn. */
export function renderKpiThresholds(el, helpers) {
  if (!el) return;
  ctx = helpers;
  if (root !== el) {
    root = el;
    root.innerHTML = '<div class="km-set"></div><div class="km-lists"></div>';
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    root.addEventListener('change', onInput);
    document.addEventListener('kpi-alerts-checked', () => { if (!S.busy && root.offsetParent) load(); });
  }
  if (!S.busy) follow();
}

/** Shows the top bar's game. Unsaved typing is asked about first; keeping it puts the old game back. */
async function follow() {
  if (S.data && S.form && S.form.game_id !== game()) {
    if (!(await mayLeave())) { ctx.setGame(S.form.game_id); return; }
    S.note = null;
    openForm(game(), S.form.kpi_id);
    drawLists();
  }
  load();
}

async function load() {
  if (!S.data) ctx.loader(true);
  try { S.data = await ctx.api('kmListConfigs'); S.error = ''; }
  catch (e) {
    S.error = /unknown action/i.test(e.message)
      ? 'KPI monitoring is not on the live backend yet. Deploy a new version of the Apps Script project.' : e.message;
  }
  drawLists();
  ctx.loader(false);
  /* A refresh in the background must not wipe what is being typed. */
  if (!S.data || !S.data.canEdit || S.dirty || S.busy || !S.data.games.length) return;
  openForm(game(), S.form ? S.form.kpi_id : '', true);
}

/* ------------------------------------------------------------------ form */

/** Loads a game and KPI into the form: its saved settings, or an empty form. */
function openForm(game, kpi, keepPreview) {
  S.old = configOf(game, kpi);
  S.form = S.old ? { ...S.old } : { game_id: game, kpi_id: kpi, enabled: true, direction: 'down', compare_to: '',
    use_stat_layer: true, warn_pct: '', crit_pct: '' };
  if (kpi && !available().some((k) => k.id === kpi)) S.form.kpi_id = kpi = '';
  if (kpi) S.page = kpiOf(kpi).group || S.page;
  S.dirty = false;
  drawForm();
  const p = S.preview;
  if (!(keepPreview && p && p.of === previewKey())) loadPreview();
}

/** Before something replaces unsaved typing. */
async function mayLeave() {
  return !S.dirty || !!(await ctx.ask({ title: 'Discard unsaved changes?', message: 'The threshold you are editing has not been saved.', ok: 'Discard', danger: true }));
}

const previewKey = () => [S.form.game_id, S.form.kpi_id, S.form.compare_to].join('|');

/** The latest value, and the baseline and Z-Score for the chosen comparison. The backend calculates them. */
async function loadPreview() {
  const f = S.form, seq = ++S.seq, of = previewKey();
  S.preview = null; S.previewError = '';
  drawPreview();
  if (!f.kpi_id || !f.compare_to) return;
  let p = null, failed = '';
  try { p = await ctx.api('kmPreview', { game_id: f.game_id, kpi_id: f.kpi_id, compare_to: f.compare_to }); }
  catch (e) { failed = e.message; }
  if (seq !== S.seq) return;                         // a newer choice won
  S.preview = p && { ...p, of }; S.previewError = failed;
  drawPreview();
}

async function onClick(ev) {
  const b = ev.target.closest('[data-km]');
  if (!b || b.disabled) return;
  const cfg = S.data && S.data.configs.find((c) => c.config_id === b.dataset.id);
  switch (b.dataset.km) {
    case 'save':    save(); break;
    case 'discard': S.note = null; openForm(S.form.game_id, S.form.kpi_id, true); break;
    case 'dir':
      S.form.direction = b.dataset.v;
      root.querySelectorAll('[data-km="dir"]').forEach((x) => x.setAttribute('aria-checked', x === b));
      changed(); break;
    case 'edit':
      if (!cfg || !(await mayLeave())) return;
      S.note = null;
      openForm(cfg.game_id, cfg.kpi_id);
      part('.km-set').scrollIntoView({ block: 'start', behavior: 'smooth' }); break;
    case 'toggle':  if (cfg) toggle(cfg); break;
    case 'run':     runNow(); break;
  }
}

async function onInput(ev) {
  const t = ev.target;
  if (t.dataset.pick) {                               // page or KPI: what is being set
    if (ev.type !== 'change') return;
    const what = t.dataset.pick, f = S.form, v = t.value;
    if (!(await mayLeave())) { drawForm(); return; }
    S.note = null;
    if (what === 'page') { S.page = v; openForm(f.game_id, ''); }
    else openForm(f.game_id, v);
    return;
  }
  const k = t.dataset.f, v = t.type === 'checkbox' ? t.checked : t.value;
  if (!k || S.form[k] === v) return;                 // input and change both arrive
  S.form[k] = v;
  t.dataset.touched = '1';
  changed();
  if (k === 'compare_to') { part('.km-formula').textContent = formulaText(); loadPreview(); }
}

function changed() { S.dirty = true; S.note = null; drawErrors(false); drawPreview(); drawBar(); }

const formErrors = () => validateThreshold(S.form, kpiOf(S.form.kpi_id).signed);

async function save() {
  if (S.busy) return;
  if (Object.keys(formErrors()).length) {
    S.note = { bad: true, text: 'Fix the fields marked in red' };
    drawErrors(true); drawBar();
    return;
  }
  const f = S.form, body = {};
  ['game_id', 'kpi_id', 'enabled', 'direction', 'compare_to'].forEach((k) => { body[k] = f[k]; });
  body.use_stat_layer = usesZ();
  NUMS.forEach((k) => { body[k] = num(f[k]) === null ? '' : num(f[k]); });
  if (S.old) body.base_updated_at = f.updated_at;
  S.busy = 'save'; S.note = null; lock(); drawLists();
  let failed = false;
  try {
    const r = await ctx.api(S.old ? 'kmUpdateConfig' : 'kmCreateConfig', body);
    /* Shown at once from what was sent, rather than reading every sheet again. */
    const saved = { ...(S.old || { status: '', state: null }), ...body, config_id: r.config_id, updated_at: r.updated_at };
    if (!saved.enabled) { saved.status = 'Monitoring Disabled'; saved.state = null; }
    else if (saved.status === 'Monitoring Disabled') saved.status = '';
    S.data.configs = S.data.configs.filter((c) => c.config_id !== saved.config_id).concat(saved);
    S.note = { text: `${kpiOf(f.kpi_id).label} saved` };
    S.busy = '';
    openForm(game(), f.kpi_id, true);                // the top bar may have moved on meanwhile
    if (ctx.checked) ctx.checked();                  // checks the new limits now, in the background
  } catch (e) {
    failed = true;
    S.busy = ''; S.note = { bad: true, text: 'Not saved: ' + e.message };
    lock();
  }
  drawLists();
  if (failed) load();       // someone else may have changed it; the typing stays until Discard
}

async function toggle(cfg) {
  S.busy = 'toggle'; lock(); drawLists();
  try {
    const r = await ctx.api('kmSetEnabled', { game_id: cfg.game_id, kpi_id: cfg.kpi_id, enabled: !cfg.enabled });
    cfg.enabled = r.enabled; cfg.updated_at = r.updated_at; cfg.state = null;
    cfg.status = r.enabled ? '' : 'Monitoring Disabled';
    if (ctx.checked) ctx.checked();
    if (S.old && S.old.config_id === cfg.config_id) {
      S.form.enabled = r.enabled; S.form.updated_at = r.updated_at;
      part('[data-f="enabled"]').checked = r.enabled;
    }
  } catch (e) { ctx.alert('Could not change monitoring', e.message); }
  S.busy = ''; lock(); drawLists();
}

async function runNow() {
  S.busy = 'run'; lock(); drawLists();
  let done = null, failed = '';
  try { done = (await ctx.api('kmRunNow')).summary; } catch (e) { failed = e.message; }
  S.busy = ''; lock();
  if (ctx.checked) ctx.checked();                    // new alerts pop up straight away
  await load();
  if (failed) ctx.alert('Could not run the check', failed);
  else if (done.skipped) ctx.alert('Already running', 'Another check is in progress. Try again in a minute.');
  else if (done.error) ctx.alert('The check did not finish', done.error);
  else ctx.alert('Check finished', `${done.evaluated} KPI(s) checked: ${done.normal} normal, ${done.warning} warning, `
    + `${done.critical} critical, ${done.insufficient} without enough data. ${done.new_alerts} new alert(s).`
    + (done.left_for_next_run ? ` ${done.left_for_next_run} left for the next check.` : ''));
}

/** Holds the form still while something is being written. */
function lock() {
  root.querySelectorAll('.km-set :is(input, select, button)').forEach((x) => { x.disabled = !!S.busy; });
  drawBar();
}

/* --------------------------------------------------------------- drawing */

function formulaText() {
  const c = S.data.compare.find((x) => x.id === S.form.compare_to) || { label: 'median', days: 7 }, z = S.data.zLimits || {};
  if (!(c.days > 1)) return 'Not possible with the previous day: one value has no spread. Only the change is checked.';
  return `z = (today’s value − ${c.label}) ÷ (1.4826 × MAD). An alert then needs the change and a Z-Score past ${z.warning} for Warning, ${z.critical} for Critical.`;
}

function drawForm() {
  const f = S.form, d = S.data, list = available(), pages = [...new Set(list.map((k) => k.group))];
  if (!pages.includes(S.page)) S.page = '';
  const option = ([id, text], value) => `<option value="${esc(id)}"${id === value ? ' selected' : ''}>${esc(text)}</option>`;
  const pick = (what, label, hint, options, value) => `<div class="form-group"><label class="form-lbl" for="km-${what}">${label}</label>
    <select class="form-ctrl" id="km-${what}" data-pick="${what}">${hint ? `<option value="">${hint}</option>` : ''}${
      options.map((o) => option(o, value)).join('')}</select></div>`;
  /* The greyed-out numbers only show the format. They are never saved as values. */
  const number = (k, label, eg) => `<div class="form-group"><label class="form-lbl" for="km-${k}">${label}</label>
    <input class="form-ctrl" id="km-${k}" autocomplete="off" data-f="${k}" type="number" min="0" step="any" value="${
    esc(f[k] === null || f[k] === undefined ? '' : f[k])}" placeholder="e.g. ${eg}"/><div class="km-err" data-err="${k}" role="alert"></div></div>`;
  const zBox = (k) => `<div class="form-group"><span class="form-lbl">Z-Score</span><output class="km-zbox" for="km-${k}" data-z="${k}"></output></div>`;
  const check = (k, title, text) => `<label class="km-check"><input type="checkbox" data-f="${k}"${f[k] ? ' checked' : ''}/><span><b>${title}</b>${
    text ? `<small class="km-formula">${text}</small>` : ''}</span></label>`;

  const rule = () => `<div class="km-rule">
      <div class="km-preview" aria-live="polite"></div>
      <div class="km-grid">
        <div class="form-group"><span class="form-lbl">Alert when it</span><div class="km-seg" role="radiogroup" aria-label="Alert when it">${
          d.directions.map((x) => `<button type="button" role="radio" aria-checked="${x === f.direction}" data-km="dir" data-v="${x}">${DIR[x]}</button>`).join('')}</div></div>
        <div class="form-group"><label class="form-lbl" for="km-compare_to">Compared with</label><select class="form-ctrl" id="km-compare_to" data-f="compare_to"><option value="">Choose an option</option>${
          d.compare.map((x) => option([x.id, x.label], f.compare_to)).join('')}</select><div class="km-err" data-err="compare_to" role="alert"></div></div>
      </div>
      <div class="km-grid">
        <fieldset class="km-side warn"><legend>Warning</legend>${number('warn_pct', 'Change (%)', 10)}${zBox('warn_pct')}</fieldset>
        <fieldset class="km-side bad"><legend>Critical</legend>${number('crit_pct', 'Change (%)', 25)}${zBox('crit_pct')}</fieldset>
      </div>
      <div class="km-checks">
        ${isWeekly() ? '<div class="km-note">Weekly KPI: only the percentage is checked. Four values in 28 days are too few for a Z-Score.</div>'
          : check('use_stat_layer', 'Also check the Z-Score', formulaText())}
        ${check('enabled', 'Monitor this KPI', '')}
      </div></div>`;

  part('.km-set').innerHTML = `<div class="card km-card">
    <div class="card-hd"><span class="card-title">Set a threshold</span></div>
    <div class="km-grid">
      ${pick('page', 'Page', 'Choose a page', pages.map((p) => [p, p]), S.page)}
      ${pick('kpi', 'KPI', S.page ? 'Choose a KPI' : 'Choose a page first', list.filter((k) => k.group === S.page)
        .map((k) => [k.id, k.label + (configOf(f.game_id, k.id) ? ' (set)' : '')]), f.kpi_id)}
    </div>
    ${f.kpi_id ? rule() : '<div class="km-empty">Choose a page and a KPI to set when it should alert.</div>'}
    <div class="km-bar"></div></div>`;
  drawPreview(); drawBar();
}

/** The line at the foot of the form: what state it is in, and Save. */
function drawBar() {
  const bar = part('.km-bar');
  if (!bar) return;
  const saving = S.busy === 'save', n = S.note;
  const text = saving ? 'Saving threshold…' : n ? n.text : S.dirty ? 'Unsaved changes' : S.old ? 'All changes saved' : '';
  const cls = saving ? '' : n ? (n.bad ? 'bad' : 'ok') : S.dirty ? 'warn' : '';
  bar.innerHTML = `<span class="km-state ${cls}" role="status">${saving ? SPIN : cls === 'ok' ? '✓ ' : ''}${esc(text)}</span>
    ${S.dirty ? `<button type="button" class="km-btn" data-km="discard"${S.busy ? ' disabled' : ''}>Discard</button>` : ''}
    <button type="button" class="btn-primary" data-km="save"${S.busy || !S.dirty ? ' disabled' : ''}>${saving ? 'Saving…' : 'Save threshold'}</button>`;
}

/** Errors show once a field has been touched, or everywhere after Save. */
function drawErrors(all) {
  const e = formErrors();
  root.querySelectorAll('[data-err]').forEach((el) => {
    const k = el.dataset.err, input = part(`[data-f="${k}"]`);
    if (all) input.dataset.touched = '1';
    const text = (input.dataset.touched && e[k]) || '';
    el.textContent = text;
    input.setAttribute('aria-invalid', text ? 'true' : 'false');
  });
}

/** Beside each change: the latest day's Z-Score, and how far it must go to alert. */
function drawZ() {
  const f = S.form, p = S.preview, cut = S.data.zLimits || {}, sign = { down: '−', up: '+', both: '±' }[f.direction];
  const has = p && p.z !== null && p.z !== undefined;
  const none = !f.compare_to ? 'Choose a comparison' : !p && !S.previewError ? 'Calculating…' : 'Not available';
  root.querySelectorAll('[data-z]').forEach((el) => {
    const limit = el.dataset.z === 'warn_pct' ? cut.warning : cut.critical;
    el.innerHTML = has ? `<b>${signed(p.z, 2)}</b>${usesZ() ? `<small>alerts past ${sign}${limit}</small>` : ''}` : `<span>${none}</span>`;
  });
}

function drawPreview() {
  const box = part('.km-preview');
  if (!box) return;
  drawZ();
  const f = S.form, p = S.preview;
  if (!f.compare_to) { box.innerHTML = '<div class="km-calc">Choose what to compare with to see the latest value and its Z-Score.</div>'; return; }
  if (S.previewError) { box.textContent = 'Latest value not available: ' + S.previewError; return; }
  if (!p) {
    const what = isWeekly() ? 'change' : 'Z-Score';
    box.innerHTML = `<div class="km-calc"><span>Calculating the ${what} against the ${esc(compareOf(f.compare_to).toLowerCase())}…</span>
      <div class="km-progress" role="progressbar" aria-label="Calculating"></div></div>`;
    return;
  }
  if (p.reason) { box.textContent = p.reason + '. You can still save; it is checked once data arrives.'; return; }

  const k = kpiOf(f.kpi_id), base = p.baseline;
  const item = (label, value, sub, cls = '') => `<div class="${cls}"><span>${label}</span><b>${value}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const limit = (pct) => (base === null ? '' : esc(limits(base, pct, f.direction, k.unit))) || '—';
  const dev = base === null ? '' : signed((p.current - base) / base * 100) + '% change'
    + (/^pct/.test(k.unit) ? ` (${signed(p.current - base, 2)} points)` : '');
  const z = isWeekly() ? '' : p.z === null ? item('Z-Score today', '—', 'Not available: ' + esc(p.zReason))
    : item('Z-Score today', signed(p.z, 2), 'MAD ' + formatKpi(p.mad, k.unit));
  box.innerHTML = item('Latest, ' + esc(p.date), formatKpi(p.current, k.unit), dev)
    + item(esc(compareOf(f.compare_to)), formatKpi(base, k.unit), esc(p.baselineReason)) + z
    + item('Warning', limit(f.warn_pct), '', 'warn') + item('Critical', limit(f.crit_pct), '', 'bad');
}

function drawLists() {
  const box = part('.km-lists'), d = S.data;
  if (!d) {
    box.innerHTML = `<div class="card km-card"><div class="card-hd"><span class="card-title">Thresholds</span></div>
      <div class="km-empty">${esc(S.error)}</div></div>`;
    return;
  }
  const id = game(), here = (x) => x.game_id === id;
  const rows = d.configs.filter(here), fixed = (d.fixed || []).filter(here);
  /* An alert carries its game's name, not its id. */
  const others = d.games.filter((x) => x.id !== id).map((x) => x.name), alerts = d.alerts.filter((a) => !others.includes(a.game));
  const table = (heads, body) => `<div class="km-scroll"><table class="km-table"><thead><tr>${
    heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${body.join('')}</tbody></table></div>`;
  box.innerHTML = `${S.error ? `<div class="card km-card"><div class="km-empty">${esc(S.error)}</div></div>` : ''}
    <div class="card km-card">
      <div class="card-hd"><span class="card-title">Monitored KPIs</span>
        <div class="km-actions">
          ${d.canEdit ? `<button type="button" class="km-btn" data-km="run"${S.busy ? ' disabled' : ''}>${S.busy === 'run' ? SPIN + 'Checking…' : 'Check now'}</button>` : ''}
        </div></div>
      <div class="km-note">Checked daily at about ${d.hours.map((h) => String(h).padStart(2, '0') + ':00').join(' and ')}. ${
        d.lastRun ? 'Last check ' + esc(when(d.lastRun.started_at)) + (d.lastRun.errors ? ', with errors' : '') + '.' : 'No check has run yet.'}</div>
      ${rows.length ? table(['KPI', 'Status', 'Latest', 'Warning', 'Critical', 'Compared with', 'Monitoring'], rows.map(rowHtml))
        : `<div class="km-empty">No thresholds for ${esc(gameOf(id).name)} yet.</div>`}
    </div>
    ${fixed.length ? `<div class="card km-card"><div class="card-hd"><span class="card-title">Fixed limits</span></div>
      <div class="km-note">Google Play’s own limits. Always monitored, and cannot be changed here.</div>
      <div class="km-grid">${fixed.map(fixedHtml).join('')}</div></div>` : ''}
    <div class="card km-card"><div class="card-hd"><span class="card-title">Recent alerts</span></div>
      ${alerts.length ? table(['Date', 'KPI', 'Severity', 'Value', 'Change', 'State'], alerts.map(alertHtml)) : `<div class="km-empty">No alerts for ${esc(gameOf(id).name)} yet.</div>`}
    </div>`;
}

const pill = (status) => `<span class="km-pill ${STATUS_CLASS[status] || ''}">${esc(status || 'Not checked yet')}</span>`;

function rowHtml(c) {
  const k = kpiOf(c.kpi_id), s = c.state, off = S.busy ? ' disabled' : '';
  const sign = { down: '−', up: '+', both: '±' }[c.direction] || '';
  const z = S.data.zLimits || {};
  const side = (pct, limit) => `<b>${sign}${esc(pct)}%</b>${c.use_stat_layer ? `<small>and Z-Score ${sign}${esc(limit)}</small>` : ''}`;
  const latest = !s || s.current === null ? '—' : `<b>${formatKpi(s.current, k.unit)}</b>${
    s.deviation === null ? '' : `<small>${signed(s.deviation)}% vs ${formatKpi(s.baseline, k.unit)}</small>`}<small>${esc(s.date)}</small>`;
  return `<tr class="${c.enabled ? '' : 'off'}">
    <td><b>${esc(k.label)}</b><small>${esc(gameOf(c.game_id).name)}${k.group ? ' · ' + esc(k.group) : ''}</small></td>
    <td>${pill(c.status)}${s && s.reason ? `<small>${esc(s.reason)}</small>` : ''}</td>
    <td>${latest}</td>
    <td>${side(c.warn_pct, z.warning)}</td>
    <td>${side(c.crit_pct, z.critical)}</td>
    <td>${esc(compareOf(c.compare_to))}</td>
    <td>${S.data.canEdit ? `<button type="button" role="switch" aria-checked="${c.enabled}" aria-label="Monitoring for ${esc(k.label)}, ${
      esc(gameOf(c.game_id).name)}" class="km-switch" data-km="toggle" data-id="${esc(c.config_id)}"${off}></button>
      <button type="button" class="km-btn small" data-km="edit" data-id="${esc(c.config_id)}"${off}>Edit</button>` : c.enabled ? 'On' : 'Off'}</td></tr>`;
}

function fixedHtml(x) {
  const k = kpiOf(x.kpi_id);
  return `<div class="km-lock"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
    <div><b>${esc(k.label)}</b><small>${esc(gameOf(x.game_id).name)}</small></div>
    <div><small>Alerts at</small><b>${formatKpi(x.limit, k.unit)}</b></div>
    <div><small>Latest${x.date ? ', ' + esc(x.date) : ''}</small><b>${formatKpi(x.current, k.unit)}</b></div>
    ${pill(x.status)}</div>`;
}

function alertHtml(a) {
  const k = kpiOf(a.kpi_id), crit = a.severity === 'critical';
  return `<tr><td>${esc(a.date)}</td><td><b>${esc(a.kpi)}</b><small>${esc(a.game)}</small></td>
    <td><span class="km-pill ${crit ? 'bad' : 'warn'}">${crit ? 'Critical' : 'Warning'}</span></td>
    <td><b>${formatKpi(a.current, k.unit)}</b><small>against ${formatKpi(a.baseline, k.unit)}</small></td>
    <td><b>${a.deviation === null ? '—' : signed(a.deviation) + '%'}</b>${a.z === null ? '' : `<small>Z-Score ${signed(a.z, 2)}</small>`}</td>
    <td>${esc(RESOLUTION[a.resolution] || a.resolution)}</td></tr>`;
}
