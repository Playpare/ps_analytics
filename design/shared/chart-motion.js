/**
 * chart-motion.js — one motion policy for every chart on the dashboard.
 *
 * WHAT WAS WRONG
 *
 * Every page had decided this for itself, in the chart config, at hundreds of
 * call sites:
 *
 *   hub Overview            animation: false
 *   Monetization (weekly)   animation: false
 *   hub Thresholds          duration: 300
 *   Negative Spend          duration: 400
 *   ASO                     duration: 420, and 0 past 60 points
 *   UA                      duration: 450, pies 500
 *
 * Six answers to one question. Not one of them names an easing, so they all
 * fall back to Chart.js's easeOutQuart - and the two pages a person looks at
 * most, Overview and Monetization, do not move at all. That is what reads as
 * unfinished: the same action gives a different response depending on which
 * page you are on, and on the main one it gives none.
 *
 * WHAT THIS DOES
 *
 * The same thing chart-type.js does for fonts: a registered plugin rewrites
 * the motion on each chart just before it draws, so no call site changes.
 * Colours, data, scales and tooltips are never touched.
 *
 * THREE KINDS OF MOTION, AND THEY ARE NOT THE SAME
 *
 *   1. the draw            the bars and lines arriving, or changing when a
 *                          filter moves. This is the one worth having: it
 *                          shows WHAT CHANGED. 420ms.
 *   2. hover and highlight 120ms. It answers a pointer, so it has to feel
 *                          immediate; at the draw's 420ms a tooltip lags
 *                          behind the mouse and reads as the page being slow.
 *   3. resize              0. The sidebar already re-measures every chart
 *                          220ms after it collapses. Animating that as well
 *                          animates a layout change nobody asked to see.
 *
 * DENSE SERIES DO NOT ANIMATE
 *
 * Past ~180 points the draw stops being motion and becomes work: a two-year
 * daily series is 700 bars easing at once, and the result is a stutter, not a
 * reveal. ASO already had this rule at 60 points and it was the right
 * instinct; it is here now, for every page, at a threshold measured against
 * these charts rather than guessed.
 *
 * None of this overrides prefers-reduced-motion. That is checked live, not
 * read once at import, so turning it on in the OS takes effect on the next
 * redraw instead of the next reload.
 */
import Chart from '../../src/shared/chart.js';

/* One duration and one curve for the whole dashboard. The curve starts fast
   and settles - motion that decelerates reads as a thing coming to rest,
   where a linear one reads as a thing being moved. */
export const MOTION = {
  draw: 420,
  easing: 'easeOutQuart',
  hover: 120,
  dense: 180,
};

function reducedMotion() {
  try {
    return window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (e) { return false; }
}

/** How many points the chart is about to draw, across every dataset. */
function pointCount(chart) {
  const sets = (chart.config && chart.config.data && chart.config.data.datasets) || [];
  let n = 0;
  for (let i = 0; i < sets.length; i++) {
    const d = sets[i] && sets[i].data;
    if (d && typeof d.length === 'number') n += d.length;
  }
  return n;
}

function applyMotion(chart) {
  const o = chart.config && chart.config.options;
  if (!o) return;

  const still = reducedMotion();
  const dense = pointCount(chart) > MOTION.dense;
  const draw = (still || dense) ? 0 : MOTION.draw;

  /* Replaced outright, not merged. The whole point is that one page's 300 and
     another's 500 stop being different answers - keeping whichever the call
     site passed would leave exactly the inconsistency this exists to end.
     A call site that genuinely needs its own timing can still set
     options.motionOverride, which is honoured below. */
  if (o.motionOverride) return;

  o.animation = draw
    ? { duration: draw, easing: MOTION.easing }
    : false;

  /* Chart.js keeps hover, resize, show and hide as their own transitions, and
     they inherit the draw duration unless they are told otherwise. Spelling
     them out is what stops a hover from taking as long as a redraw. */
  const hover = still ? 0 : MOTION.hover;
  o.transitions = Object.assign({}, o.transitions, {
    active:  { animation: { duration: hover, easing: 'easeOutQuad' } },
    resize:  { animation: { duration: 0 } },
    /* show and hide are the legend being clicked - a person's action on a
       specific series, so they stay visible even on a dense chart where the
       draw does not animate. */
    show:    { animations: { x: { from: 0 }, y: { from: 0 } },
               animation: { duration: still ? 0 : MOTION.draw, easing: MOTION.easing } },
    hide:    { animations: { x: { to: 0 }, y: { to: 0 } },
               animation: { duration: still ? 0 : MOTION.draw, easing: MOTION.easing } },
  });

  /* A tooltip that appears under the pointer rather than jumping to it. Only
     the motion: position, colours, borders and callbacks are left alone. */
  const p = o.plugins = o.plugins || {};
  p.tooltip = p.tooltip || {};
  if (p.tooltip.animation === undefined) {
    p.tooltip.animation = still ? false : { duration: hover, easing: 'easeOutQuad' };
  }
}

Chart.register({
  id: 'dashboardMotion',
  beforeInit: applyMotion,
  beforeUpdate: applyMotion,
});

export default Chart;
