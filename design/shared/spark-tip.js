/**
 * spark-tip.js - the one pop-up for the small graph in a KPI card, used by the
 * dashboard's own pages (game-analytics.legacy.js drawSpark), the reports
 * (report-pro.js) and Executive (public/reports/exec/js/charts.js, through
 * window.sparkTip, because that file is not a module).
 *
 * It shows the day, the value, the change from the point before it, and where
 * the value sits between the lowest and highest point of the graph. It opens
 * under the graph (over it when there is no room), so the card's own number is
 * never covered.
 */
import './spark-tip.css';

const GAP = 12, EDGE = 8;
/* cards where a rise is bad news, and cards where it is neither */
const LOWER = /crash|anr|^(avg )?cpi|negative|complaint|uninstall/i, NEUTRAL = /spend|cost|reviews|share/i;

/* A sheet's 27 Dec can arrive as 2026-12-26T19:00:00.000Z, midnight in Pakistan
   written in UTC: that is read as the local day, like the charts do. A plain
   date is taken as it is. */
function isoOf(d) {
  const s = String(d || ''), day = (/^\d{4}-\d{2}-\d{2}/.exec(s) || [''])[0];
  const t = day && /T.*(Z|[+-]\d{2}:?\d{2})$/.test(s) ? new Date(s) : null;
  return t && !isNaN(t) ? [t.getFullYear(), String(t.getMonth() + 1).padStart(2, '0'), String(t.getDate()).padStart(2, '0')].join('-') : day;
}
const utc = (iso) => Date.parse(iso + 'T00:00:00Z');
function dayText(d) {
  const iso = isoOf(d);
  if (!iso) return d == null ? '' : String(d);
  return new Date(utc(iso)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace('Sept', 'Sep');
}
/* "vs 8 Dec" for the point before, or "vs previous" when it carries no date */
function beforeText(d) {
  return isoOf(d) ? 'vs ' + dayText(d).replace(/^\w+,?\s*/, '') : 'vs previous';
}

function el(id) {
  let e = document.getElementById(id);
  if (!e) { e = document.createElement('div'); e.id = id; e.setAttribute('aria-hidden', 'true'); document.body.appendChild(e); }
  return e;
}
function node(cls, ...kids) {
  const e = document.createElement(kids[0] === true ? 'b' : 'div');
  if (cls) e.className = cls;
  kids.forEach((k) => { if (k !== true && k != null) e.append(k); });
  return e;
}

/**
 * box     the graph's rectangle on screen
 * x       the point, in screen pixels
 * vals    every value of the graph (null = no data), dates in the same order
 * i       which one the mouse is on
 * fmt     value -> text, in the card's own units
 */
export function showSparkTip({ box, x, color, label, vals, dates, i, fmt }) {
  const v = vals[i];
  if (v == null || !isFinite(v)) { hideSparkTip(); return; }
  const tip = el('sparkTip'), guide = el('sparkGuide'), at = (k) => (dates ? dates[k] : null);
  let p = i - 1;
  while (p >= 0 && (vals[p] == null || !isFinite(vals[p]))) p--;

  tip.style.setProperty('--st-c', color || '#eef2fa');
  const day = dayText(at(i));
  const head = node('st-head', node('', true, day || label || ''));
  if (day && label) head.append(node('', label));
  const parts = [head, node('st-val', String(fmt(v)))];

  if (p >= 0) {
    const d = v - vals[p], size = String(fmt(Math.abs(d)));
    const pct = vals[p] ? Math.abs(d / vals[p]) * 100 : null;
    const same = !d || (pct != null && pct < .05);
    const tone = same || (NEUTRAL.test(label || '') && !LOWER.test(label || '')) ? '' : (d > 0) !== LOWER.test(label || '') ? 'good' : 'bad';
    const text = same ? 'No change' : (d > 0 ? '▲ ' : '▼ ') + (pct == null ? size : pct.toFixed(1) + '%');
    parts.push(node('st-chg', node('st-pill ' + tone, text),
      node('', (same || pct == null ? '' : (d > 0 ? '+' : '−') + size + ' ') + beforeText(at(p)))));
  }

  const nums = vals.filter((n) => n != null && isFinite(n)), lo = Math.min(...nums), hi = Math.max(...nums);
  if (hi > lo) {
    const dot = document.createElement('i');
    dot.style.left = ((v - lo) / (hi - lo)) * 100 + '%';
    parts.push(node('st-range', node('st-track', dot),
      node('st-ends', node('', 'Lowest ', node('', true, String(fmt(lo)))), node('', 'Highest ', node('', true, String(fmt(hi)))))));
  }
  tip.replaceChildren(...parts);

  /* the first time over a card it appears in place; along the graph it glides */
  tip.classList.toggle('jump', !tip.classList.contains('on'));
  const w = tip.offsetWidth, h = tip.offsetHeight;
  const left = Math.max(EDGE, Math.min(x - w / 2, window.innerWidth - w - EDGE));
  const below = box.bottom + GAP + h <= window.innerHeight - EDGE || box.top < h + GAP + EDGE;
  tip.classList.toggle('above', !below);
  tip.style.left = left + 'px';
  tip.style.top = (below ? box.bottom + GAP : box.top - GAP - h) + 'px';
  tip.style.setProperty('--ax', Math.max(18, Math.min(x - left, w - 18)) + 'px');
  tip.classList.add('on');

  guide.style.left = Math.round(x) + 'px';
  guide.style.top = box.top + 'px';
  guide.style.height = box.height + 'px';
  guide.classList.add('on');
}

export function hideSparkTip() {
  ['sparkTip', 'sparkGuide'].forEach((id) => { const e = document.getElementById(id); if (e) e.classList.remove('on'); });
}

window.sparkTip = { show: showSparkTip, hide: hideSparkTip };
/* the page moves under a still mouse: a pop-up left behind would point at nothing */
window.addEventListener('scroll', hideSparkTip, { capture: true, passive: true });
window.addEventListener('blur', hideSparkTip);
