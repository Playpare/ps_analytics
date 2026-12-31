/**
 * ps-loader.js - every loading screen runs to 100% before the page is seen.
 *
 * Each page still decides when it is loading. When its last loading screen
 * goes, a cover that looks the same takes over in the same frame, runs the
 * count on to 100%, and only then uncovers the page. Two loading screens in a
 * row keep one count, so it never starts again half way.
 */
import './ps-loader.css';

const JOIN_MS = 120;    // another loading screen may follow; wait this long for it
const FILL_MS = 350;    // from wherever the count is to 100% (plDone in ps-loader.css)
const HOLD_MS = 150;    // 100% stays long enough to be read
const covers = new Map();

/** How long a loading screen has been counting, or null when it is not on screen. */
export function runningFor(el) {
  const a = el && el.getAnimations({ subtree: true }).find((x) => x.animationName === 'plFill');
  return a ? Number(a.currentTime) || 0 : null;
}

function uncover(host) {
  const c = covers.get(host);
  if (!c) return;
  clearTimeout(c.timer);
  c.el.remove();
  covers.delete(host);
}

/** Finish the count over `host`, starting `elapsed` ms into it, then show the page. */
export function finishLoading(host, elapsed, then) {
  uncover(host);
  const el = document.createElement('div');
  el.className = 'pl-cover';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-label', 'Loading');
  el.style.setProperty('--pl-delay', -elapsed + 'ms');
  host.appendChild(el);
  const c = { el };
  covers.set(host, c);
  c.timer = setTimeout(() => {
    el.style.setProperty('--pl-from', parseInt(getComputedStyle(el, '::after').getPropertyValue('--pl-pct'), 10) || 0);
    el.classList.add('done');
    c.timer = setTimeout(() => { uncover(host); if (then) then(); }, FILL_MS + HOLD_MS);
  }, JOIN_MS);
}

export const stopFinishing = uncover;

/** The full-screen loading screens that are up now. Read from what the pages
    set, not from what is drawn, so it is right in a report nobody is looking at. */
function up() {
  const id = (x) => document.getElementById(x), b = document.body.classList;
  const loader = id('loader'), weekly = id('uaLoader');
  return [
    id('bootOverlay'), id('loadingOverlay'), id('busyVeil'),
    loader && (loader.classList.contains('show') || loader.classList.contains('on')) ? loader : null,
    weekly && !b.contains('live-error') && (b.contains('live-busy') || !b.contains('live-ready')) ? weekly : null,
  ].filter(Boolean);
}

let started = 0;        // when this count began; 0 = nothing is loading
let shown = [];

function sync() {
  const now = up();
  if (now.length) {
    uncover(document.body);
    if (!started) started = Date.now();
    now.filter((el) => !shown.includes(el)).forEach((el) => el.style.setProperty('--pl-delay', started - Date.now() + 'ms'));
  } else if (started && shown.length) {
    finishLoading(document.body, Date.now() - started, () => { started = 0; });
  }
  shown = now;
}

/** Follow this page's loading screens. `elapsed`: how far a count before this page had come. */
export function watchLoading(elapsed) {
  shown = up();
  if (shown.length) started = Date.now() - (runningFor(shown[0]) || 0);
  if (elapsed) { started = Date.now() - elapsed; shown = []; }
  const seen = new MutationObserver(sync);
  seen.observe(document.body, { childList: true, attributes: true, attributeFilter: ['class'] });
  const loader = document.getElementById('loader');
  if (loader) seen.observe(loader, { attributes: true, attributeFilter: ['class'] });
  sync();
}
