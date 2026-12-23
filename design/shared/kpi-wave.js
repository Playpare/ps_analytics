/**
 * kpi-wave.js - the one graph along the bottom of a KPI card, on every page:
 * the dashboard's own pages (game-analytics.legacy.js drawSpark), the reports
 * (report-pro.js) and Executive (public/reports/exec/js/charts.js, through
 * window.kpiWave, because that file is not a module).
 *
 * The card itself is kpi-card.css, the pop-up over the graph spark-tip.js.
 */
import './kpi-card.css';
import { showSparkTip, hideSparkTip } from './spark-tip.js';

const W = 100, H = 40;
/* card -> what its graph shows, for the hover */
const SHOWN = new WeakMap();

/* Catmull-Rom -> cubic Bezier: one smooth curve through the points */
function curve(pts) {
  let d = `M${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const c = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6].map((x) => x.toFixed(2));
    d += ` C${c[0]},${c[1]} ${c[2]},${c[3]} ${p2[0].toFixed(2)},${p2[1].toFixed(2)}`;
  }
  return d;
}

/**
 * vals   one value per day; null = the day has no figure. It keeps its place
 *        and leaves a gap: joining across it would draw a day nobody reported.
 * The line rises from the bottom-left corner into the first value.
 */
function draw(vals) {
  const nums = vals.filter((v) => v != null);
  const lo = Math.min(...nums), hi = Math.max(...nums), span = (hi - lo) || Math.abs(hi) * 0.1 || 1;
  const yMin = lo - span * 0.12, yMax = hi + span * 0.2, n = vals.length;
  const pts = vals.map((v, i) => (v == null ? null : [((i + 1) / n) * W, H - ((v - yMin) / (yMax - yMin)) * H]));
  const runs = [];
  let run = pts[0] ? [[0, H]] : [];
  [...pts, null].forEach((p) => { if (p) run.push(p); else { if (run.length > 1) runs.push(run); run = []; } });
  const id = 'pg' + Math.random().toString(36).slice(2, 8);
  const svg = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="${H}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="var(--kc)" stop-opacity=".42"/><stop offset="1" stop-color="var(--kc)" stop-opacity="0"/></linearGradient></defs>
    ${runs.map((r) => { const d = curve(r); return `<path d="${d} L${r[r.length - 1][0].toFixed(2)},${H} L${r[0][0].toFixed(2)},${H} Z" fill="url(#${id})"/><path d="${d}" fill="none" stroke="var(--kc)" stroke-width="1.8" vector-effect="non-scaling-stroke"/>`; }).join('')}</svg>
    <i class="pro-dot"></i>`;
  return { svg, pts };
}

function onMove(e) {
  const box = e.currentTarget, card = box.parentElement, s = SHOWN.get(card);
  if (!s) return;
  const r = box.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * W;
  let i = -1, best = Infinity;
  s.pts.forEach((p, k) => { const far = p ? Math.abs(p[0] - x) : Infinity; if (far < best) { best = far; i = k; } });
  if (i < 0) return;
  const [px, py] = s.pts[i], dot = box.querySelector('.pro-dot');
  dot.style.left = (px / W) * 100 + '%';
  dot.style.top = (py / H) * 100 + '%';
  dot.style.opacity = '1';
  const label = card.querySelector('.l, .kpi-label, .hd');
  showSparkTip({
    box: r, x: r.left + (px / W) * r.width, i, vals: s.vals, dates: s.dates, fmt: s.fmt,
    color: getComputedStyle(card).getPropertyValue('--kc').trim(), label: label ? label.textContent.trim() : '',
  });
}
function onLeave(e) {
  const dot = e.currentTarget.querySelector('.pro-dot');
  if (dot) dot.style.opacity = '0';
  hideSparkTip();
}

/** Draws the graph on a card, or takes it away when there are not two values. */
export function setWave(card, vals, dates, fmt) {
  if (!card) return;
  const list = (vals || []).map((v) => (v == null || v === '' || !isFinite(v) ? null : +v));
  let box = card.querySelector(':scope > .pro-spark');
  const on = list.filter((v) => v != null).length > 1;
  card.classList.toggle('pro-spark-on', on);
  if (!on) { if (box) box.remove(); SHOWN.delete(card); return; }
  if (!box) {
    box = document.createElement('div');
    box.className = 'pro-spark';
    box.addEventListener('mousemove', onMove);
    box.addEventListener('mouseleave', onLeave);
    card.appendChild(box);
  }
  const { svg, pts } = draw(list);
  box.innerHTML = svg;
  SHOWN.set(card, { pts, vals: list, dates: dates || null, fmt: fmt || String });
}
window.kpiWave = { set: setWave };

/** "15m 55s": marks the letters of a time, so kpi-card.css can draw the minutes as a capital M. */
export function markUnits(card) {
  const v = card.querySelector('.v, .kpi-val, .kpi-value, .amt');
  if (!v || v.children.length || !/^[\d.,]+ ?[hmsd]( [\d.,]+ ?[hms])*$/.test(v.textContent.trim())) return;
  v.innerHTML = v.textContent.trim().replace(/[hmsd]/g, '<span class="unit $&">$&</span>');
}

/* A card shows one line under its number. Anything more a page wrote there
   (what is counted, the daily average, the target) is read by resting the
   mouse on the card's name, number or line. */
const NOTE = '.p, .sub2, .kpi-bottom, .kpiFoot, .d ~ .d';
document.addEventListener('mouseover', (e) => {
  const card = e.target.closest && e.target.closest('.kpi, .kpi-card, .act');
  if (!card || e.target.closest('.pro-spark')) return;
  const line = card.querySelector('.d, .kpi-trend, .kpi-sub, .g-why');
  const text = (x) => x.textContent.replace(/\s+/g, ' ').trim();
  const cut = [...card.querySelectorAll('.l, .kpi-label, .hd, .v, .kpi-val, .kpi-value, .amt, .d, .kpi-trend, .g-why')].filter((x) => x.scrollWidth > x.clientWidth + 1).map(text);
  const more = [...new Set([...cut, line && line.dataset.more, ...[...card.querySelectorAll(NOTE)].map((n) => [...(n.children.length > 1 ? n.children : [n])].map(text).join(': '))])].filter((t) => t && !(line && !line.matches(NOTE) && !cut.includes(t) && text(line) === t));
  [...card.querySelectorAll('.l, .kpi-label, .hd, .v, .kpi-val, .kpi-value, .amt, .d, .kpi-trend, .kpi-sub, .g-why')].forEach((x) => { x.title = more.join('\n'); });
});
