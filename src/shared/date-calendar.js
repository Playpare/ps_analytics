/**
 * date-calendar.js - the calendar that opens from every date box, in the
 * dashboard's own look. The browser's calendar cannot be styled, so it is kept
 * from opening and this one opens instead, for every <input type="date"> on
 * the page, also those added later. Loaded by date-popup.js, so each page with
 * the date-filter menu has it.
 *
 * The input stays the source of truth: choosing a day sets its value and fires
 * its own `input` and `change` events, so each page's date logic is untouched.
 * Typing a date into the box still works, and so do min and max.
 */
import '../../design/shared/date-calendar.css';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (y, m, d) => { const t = new Date(Date.UTC(y, m, d)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
const parts = (iso) => iso.split('-').map(Number);
const move = (iso, days) => { const [y, m, d] = parts(iso); return isoOf(y, m - 1, d + days); };
const moveMonth = (iso, n) => { const [y, m, d] = parts(iso), last = new Date(Date.UTC(y, m + n, 0)).getUTCDate(); return isoOf(y, m - 1 + n, Math.min(d, last)); };
const today = () => { const t = new Date(); return isoOf(t.getFullYear(), t.getMonth(), t.getDate()); };

let box = null;      // the open calendar
let input = null;    // the date box it belongs to
let at = '';         // the day the keyboard is on; its month is the one shown
let months = false;  // choosing a month instead of a day

const allowed = (iso) => !(input.min && iso < input.min) && !(input.max && iso > input.max);
const icon = (d) => `<svg viewBox="0 0 12 12" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/* a From / To pair: the other date box beside this one, to show the range */
function range() {
  for (let p = input.parentElement, i = 0; p && i < 3; p = p.parentElement, i++) {
    const all = [...p.querySelectorAll('input[type=date]')].filter((x) => x.offsetParent);
    if (all.length > 2) break;
    if (all.length === 2) { const [a, b] = all.map((x) => x.value); return a && b && a <= b ? [a, b] : null; }
  }
  return null;
}

function draw(focus) {
  const [y, m] = parts(at), now = today(), pair = range();
  let grid;
  if (months) {
    const cur = input.value.slice(0, 7);
    grid = `<div class="dc-months">${MONTHS.map((name, i) => {
      const key = `${y}-${pad(i + 1)}`, off = (input.min && key < input.min.slice(0, 7)) || (input.max && key > input.max.slice(0, 7));
      return `<button type="button" data-month="${i}" class="dc-m${key === cur ? ' on' : ''}${key === now.slice(0, 7) ? ' now' : ''}" tabindex="${i === m - 1 ? 0 : -1}"${off ? ' disabled' : ''}>${name.slice(0, 3)}</button>`;
    }).join('')}</div>`;
  } else {
    const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;   // weeks start on Monday
    grid = `<div class="dc-week" aria-hidden="true">${['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'].map((d) => `<span>${d}</span>`).join('')}</div><div class="dc-days">${
      Array.from({ length: 42 }, (_, i) => isoOf(y, m - 1, 1 - lead + i)).map((iso) => {
        const [dy, dm, dd] = parts(iso), cls = ['dc-d'];
        if (dm !== m) cls.push('out');
        if (iso === now) cls.push('now');
        if (pair && iso >= pair[0] && iso <= pair[1]) cls.push('in', iso === pair[0] ? 'from' : '', iso === pair[1] ? 'to' : '');
        if (iso === input.value) cls.push('on');
        return `<button type="button" data-day="${iso}" class="${cls.filter(Boolean).join(' ')}" tabindex="${iso === at ? 0 : -1}" aria-label="${dd} ${MONTHS[dm - 1]} ${dy}"${iso === input.value ? ' aria-pressed="true"' : ''}${allowed(iso) ? '' : ' disabled'}><i>${dd}</i></button>`;
      }).join('')}</div>`;
  }
  box.innerHTML = `<div class="dc-head">
      <button type="button" class="dc-nav" data-step="-1" aria-label="${months ? 'Previous year' : 'Previous month'}">${icon('M7.5 2.5 4 6l3.5 3.5')}</button>
      <button type="button" class="dc-title" data-title aria-label="${months ? 'Back to the days' : 'Choose a month'}">${months ? y : `${MONTHS[m - 1]} ${y}`}${icon(months ? 'M2.5 7.5 6 4l3.5 3.5' : 'M2.5 4.5 6 8l3.5-3.5')}</button>
      <button type="button" class="dc-nav" data-step="1" aria-label="${months ? 'Next year' : 'Next month'}">${icon('M4.5 2.5 8 6l-3.5 3.5')}</button>
    </div>${grid}<div class="dc-foot">${input.required ? '<span></span>' : '<button type="button" data-clear>Clear</button>'}<button type="button" data-day="${now}"${allowed(now) ? '' : ' disabled'}>Today</button></div>`;
  if (focus) box.querySelector('.dc-days [tabindex="0"], .dc-months [tabindex="0"]')?.focus();
}

/* under the date box, over it when there is no room, never off the screen */
function place() {
  const r = input.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight, vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const under = r.bottom + 10, over = r.top - 10 - h;
  box.style.left = Math.max(8, Math.min(r.left, vw - w - 8)) + 'px';
  box.style.top = Math.max(8, under + h <= vh - 8 || over < 8 ? Math.min(under, vh - h - 8) : over) + 'px';
}

function close(back) {
  if (!box) return;
  const from = input;
  box.remove();
  box = input = null;
  from.removeAttribute('data-calendar');
  if (back) from.focus();
}

function open(el, focus) {
  close();
  document.querySelectorAll('.dd.open').forEach((d) => d.classList.remove('open'));
  input = el;
  months = false;
  at = el.value || (el.max && el.max < today() ? el.max : today());
  el.setAttribute('data-calendar', 'open');
  box = document.createElement('div');
  box.className = 'date-cal';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Choose a date');
  /* a click in here is not a click outside the panel the date box sits in */
  ['pointerdown', 'mousedown', 'click'].forEach((t) => box.addEventListener(t, (e) => e.stopPropagation()));
  box.addEventListener('click', onClick);
  box.addEventListener('keydown', onKey);
  (el.closest('dialog[open]') || document.body).appendChild(box);
  draw(focus);
  place();
}

function choose(iso) {
  const el = input, changed = el.value !== iso;
  close(true);
  if (!changed) return;
  el.value = iso;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function onClick(e) {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.step) { at = moveMonth(at, b.dataset.step * (months ? 12 : 1)); draw(); box.querySelector(`[data-step="${b.dataset.step}"]`).focus(); }
  else if ('title' in b.dataset) { months = !months; draw(true); }
  else if (b.dataset.month) { at = moveMonth(at, b.dataset.month - (parts(at)[1] - 1)); months = false; draw(true); }
  else if ('clear' in b.dataset) choose('');
  else if (b.dataset.day) choose(b.dataset.day);
}

function onKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); return; }
  if (!e.target.closest('.dc-days, .dc-months')) return;
  const step = months ? { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3, PageUp: -12, PageDown: 12 }[e.key]
    : { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
  if (step) at = months ? moveMonth(at, step) : move(at, step);
  else if (!months && (e.key === 'PageUp' || e.key === 'PageDown')) at = moveMonth(at, e.key === 'PageUp' ? -1 : 1);
  else return;
  e.preventDefault();
  draw(true);
}

const dateBox = (t) => (t instanceof HTMLInputElement && t.type === 'date' && !t.disabled && !t.readOnly ? t : null);

/* capture: before the browser opens its own calendar */
document.addEventListener('click', (e) => {
  const el = dateBox(e.target);
  if (!el) return;
  e.preventDefault();
  if (input !== el) open(el);
}, true);
document.addEventListener('pointerdown', (e) => {
  if (box && !box.contains(e.target) && e.target !== input) close();
}, true);
document.addEventListener('keydown', (e) => {
  if (box && e.key === 'Escape' && !box.contains(e.target)) { e.preventDefault(); e.stopPropagation(); close(true); return; }
  const el = dateBox(e.target);
  if (!el) return;
  if (e.key === 'F4' || e.key === ' ' || (e.altKey && e.key === 'ArrowDown')) { e.preventDefault(); open(el, true); }
  else if (e.key === 'Tab' && box) close();
}, true);
/* a date typed into the box moves the calendar along */
document.addEventListener('input', (e) => { if (box && e.target === input && input.value) { at = input.value; months = false; draw(); } }, true);
window.addEventListener('resize', () => close());
document.addEventListener('scroll', (e) => { if (box && !box.contains(e.target)) { if (input.isConnected && input.offsetParent) place(); else close(); } }, true);
window.addEventListener('blur', () => { if (document.activeElement?.tagName === 'IFRAME') close(); });
