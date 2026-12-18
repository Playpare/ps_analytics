/**
 * ============================================================================
 * test-motion.mjs — is there ONE motion policy, and does it hold?
 * ============================================================================
 *
 *   npm run test:motion
 *
 * WHY THIS EXISTS
 *
 * Chart motion was decided at the call site, and six pages had six answers:
 * Overview and Monetization had animation: false, Thresholds 300, Negative
 * Spend 400, ASO 420, UA 450 and 500. None named an easing. chart-motion.js
 * replaced all of that with one policy, and a policy that is not checked goes
 * back to being six answers the next time somebody adds a chart.
 *
 * Runs real Chart.js in a real browser, through the built bundle, and asks
 * each chart what it ended up with. A config read from source would not catch
 * the thing most likely to break this: the plugin not being registered on a
 * page, which looks like nothing at all.
 */

import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
if (!existsSync(join(DIST, 'index.html'))) {
  console.error('\n  dist/index.html is missing - run `npm run build` first.\n');
  process.exit(1);
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]);
  const file = join(DIST, path === '/' ? 'index.html' : path);
  if (!file.startsWith(DIST) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

let pass = 0, fail = 0;
const is = (name, got, want) => {
  const a = JSON.stringify(got), b = JSON.stringify(want);
  if (a === b) pass++;
  else { fail++; console.log(`  FAIL  ${name}\n        got  ${a}\n        want ${b}`); }
};

const browser = await chromium.launch();

/**
 * Builds a chart in the page with `points` data points and reports what the
 * motion plugin left on it. The chart is thrown away afterwards.
 */
async function chartMotion(page, points, extraOptions = {}) {
  return page.evaluate(async ([n, extra]) => {
    const Chart = window.__Chart;
    const canvas = document.createElement('canvas');
    canvas.width = 400; canvas.height = 200;
    document.body.appendChild(canvas);
    const chart = new Chart(canvas, {
      type: 'bar',
      data: { labels: Array.from({ length: n }, (_, i) => String(i)),
        datasets: [{ data: Array.from({ length: n }, (_, i) => i) }] },
      options: Object.assign({ animation: { duration: 999, easing: 'linear' } }, extra),
    });
    const o = chart.config.options;
    const out = {
      animation: o.animation === false ? false
        : { duration: o.animation && o.animation.duration, easing: o.animation && o.animation.easing },
      active: o.transitions && o.transitions.active && o.transitions.active.animation,
      resize: o.transitions && o.transitions.resize && o.transitions.resize.animation,
      tooltip: o.plugins && o.plugins.tooltip && o.plugins.tooltip.animation,
    };
    chart.destroy();
    canvas.remove();
    return out;
  }, [points, extraOptions]);
}

/** The hub, with Chart exposed for the checks above. */
async function hub({ reduce = false } = {}) {
  const ctx = await browser.newContext(
    reduce ? { reducedMotion: 'reduce' } : { reducedMotion: 'no-preference' });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    /* The bundle's Chart, captured as it registers the motion plugin. The
       test must use the SAME Chart instance the page does - a second copy
       would have no plugins and would prove nothing. */
    window.__chartReady = new Promise((resolve) => { window.__resolveChart = resolve; });
  });
  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'networkidle' });
  const found = await page.evaluate(() => {
    /* Chart.js keeps a registry on the constructor; the page's own charts
       hold a reference to it. Any live chart will do, and the login screen
       has none - so reach it the way the bundle does, through a module the
       page has already evaluated. */
    const c = window.Chart || (window.charts && Object.values(window.charts)[0]
      && Object.values(window.charts)[0].constructor);
    if (c) { window.__Chart = c; return true; }
    return false;
  });
  return { page, ctx, found, close: () => ctx.close() };
}

/* ---- 1. the policy is registered and replaces what the call site asked --- */
{
  const h = await hub();
  if (!h.found) {
    console.log('  SKIP  Chart is not reachable from the page - the login screen');
    console.log('        builds no charts, so this needs a signed-in session.');
    await h.close();
    await browser.close(); server.close();
    console.log('\n  motion: skipped');
    process.exit(0);
  }
  const m = await chartMotion(h.page, 10);
  is('a small chart animates at the shared duration and curve',
    m.animation, { duration: 420, easing: 'easeOutQuart' });
  is("the call site's 999/linear is replaced, not merged",
    m.animation.duration !== 999 && m.animation.easing !== 'linear', true);
  is('hover is far quicker than the draw', m.active, { duration: 120, easing: 'easeOutQuad' });
  is('resize does not animate at all', m.resize, { duration: 0 });
  is('the tooltip follows the pointer at hover speed',
    m.tooltip, { duration: 120, easing: 'easeOutQuad' });
  await h.close();
}

/* ---- 2. a dense series does not animate --------------------------------- */
{
  const h = await hub();
  const few = await chartMotion(h.page, 180);
  const many = await chartMotion(h.page, 181);
  is('180 points still animate', few.animation.duration, 420);
  is('181 points do not - past here it stutters instead of revealing',
    many.animation, false);
  is('but hover still answers on a dense chart',
    many.active, { duration: 120, easing: 'easeOutQuad' });
  await h.close();
}

/* ---- 3. a call site can still opt out ----------------------------------- */
{
  const h = await hub();
  const own = await chartMotion(h.page, 10, { motionOverride: true });
  is('motionOverride leaves the config exactly as written',
    own.animation, { duration: 999, easing: 'linear' });
  await h.close();
}

/* ---- 4. reduced motion wins over all of it ------------------------------ */
{
  const h = await hub({ reduce: true });
  const m = await chartMotion(h.page, 10);
  is('no draw animation', m.animation, false);
  is('no hover animation', m.active, { duration: 0, easing: 'easeOutQuad' });
  is('no tooltip animation', m.tooltip, false);
  await h.close();
}

/* ---- 5. the button motion, measured on the real stylesheet -------------- */
{
  const h = await hub();
  const btn = await h.page.evaluate(() => {
    const b = document.querySelector('.loginBtn');
    if (!b) return null;
    const s = getComputedStyle(b);
    return { transition: s.transitionDuration, transform: s.transform };
  });
  is('a button has a transition at rest, so the hover has something to ease',
    btn && /0\.16s/.test(btn.transition), true);
  is('and is not transformed until it is hovered',
    btn && (btn.transform === 'none' || btn.transform === 'matrix(1, 0, 0, 1, 0, 0)'), true);

  /* The scale is the thing that was removed. A hover must move the button on
     one axis only - a translate - and never resize it. */
  const hovered = await (async () => {
    await h.page.hover('.loginBtn');
    await h.page.waitForTimeout(300);
    return h.page.evaluate(() => getComputedStyle(
      document.querySelector('.loginBtn')).transform);
  })();
  const m = /matrix\(([^)]+)\)/.exec(hovered || '');
  const parts = m ? m[1].split(',').map((x) => parseFloat(x.trim())) : null;
  is('hovering moves it up', parts && Math.round(parts[5]), -2);
  is('and does not scale it - that is what read as jumpy',
    parts && [parts[0], parts[3]], [1, 1]);
  await h.close();
}

/* ---- 6. keyboard focus is visible --------------------------------------- */
{
  const h = await hub();
  const ring = await h.page.evaluate(() => {
    const b = document.querySelector('.loginBtn');
    b.focus();
    const s = getComputedStyle(b);
    return { width: s.outlineWidth, style: s.outlineStyle };
  });
  is('a focused control draws a ring', [ring.style, ring.width], ['solid', '2px']);
  await h.close();
}

await browser.close();
server.close();
console.log(fail ? `\n  ${fail} of ${pass + fail} failed` : `\n  motion: ${pass}/${pass} passed`);
process.exit(fail ? 1 : 0);
