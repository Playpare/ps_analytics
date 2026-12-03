/**
 * ============================================================================
 * test-sidebar-peek.mjs — does hovering a collapsed sidebar give the expanded one?
 * ============================================================================
 *
 *   npm run test:sidebar-peek
 *
 * WHY THIS EXISTS
 *
 * The collapsed sidebar opens when the pointer rests on it. The first attempt
 * built that open state out of its own rules, and it could not be made to
 * match the sidebar you get by clicking the toggle: the labels came back but
 * the group headings did not, the logo stayed cropped to its 40px rail
 * version, and the footer kept its collapsed column.
 *
 * The cause is that the collapsed rail is not one block. It is about thirty
 * declarations in three places in game-analytics.css plus one in
 * pro-theme.css, many of them !important, and several clamped against the
 * viewport height. Anything that re-derives that by hand produces a third
 * appearance that is neither of the two real ones.
 *
 * So the open state is now built by switching the collapsed rules OFF: every
 * one of them is scoped to .sidebar:not(:hover). This test is what keeps that
 * true. It renders one fixture three ways and asserts that HOVERED COLLAPSED
 * and EXPANDED agree on every property the rail changes — so a rule added to
 * the collapsed rail later without the :not(:hover) guard fails here rather
 * than on somebody's screen.
 *
 * It also checks the two things that made the animation feel wrong: that the
 * sidebar does not change `position` on hover (a position change cannot be
 * interpolated, so it jumps), and that opening is delayed while closing is
 * not.
 */

import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const css = ['design/hub/game-analytics.css', 'design/hub/pro-theme.css']
  .map((f) => readFileSync(join(ROOT, f), 'utf8')).join('\n');

/* The sidebar's own markup, kept in step with index.html. The nav is built at
   runtime by buildNav(), so a representative group and item stand in for it. */
const page = `<!DOCTYPE html><html data-theme="dark" class="pro-theme"><head><meta charset="utf-8">
<style>${css}</style><style>html,body{margin:0;padding:0}</style></head>
<body data-scope="game">
<div class="shell">
  <aside class="sidebar">
    <div class="sb-top">
      <div class="sb-logo">
        <img class="sb-wordmark sb-pulse-logo" id="sbMark" alt="Playspare Pulse">
        <div class="sb-game" id="sbGameName">Pulse</div>
      </div>
      <button class="sb-collapse" type="button"><svg width="14" height="14"></svg></button>
    </div>
    <div class="sb-nav" id="sbNav">
      <div class="sb-section">Dashboard</div>
      <div class="nav-item active"><svg width="14" height="14"></svg><span class="nav-lbl">Overview</span></div>
      <div class="nav-item"><svg width="14" height="14"></svg><span class="nav-lbl">Executive</span></div>
    </div>
    <div class="sb-footer">
      <div class="sb-user"><div class="sb-av">M</div>
        <div class="sb-who"><div class="sb-uname">Muhammad Kashif</div><div class="sb-role">Data</div></div></div>
      <button class="theme-btn sb-signout"><svg width="14" height="14"></svg><span>Sign out</span></button>
    </div>
  </aside>
  <div class="main"><div class="topbar"></div><div class="content"></div></div>
</div>
</body></html>`;

/* The properties the collapsed rail actually changes. If hovered-collapsed and
   expanded agree on all of these, the two states are the same sidebar. */
const PROBES = [
  ['.sidebar', 'width'],
  ['.sb-top', 'padding'],
  ['.sb-top', 'alignItems'],
  ['.sb-logo', 'justifyContent'],
  ['.sb-pulse-logo', 'width'],
  ['.sb-pulse-logo', 'objectFit'],
  ['.sb-game', 'display'],
  ['.sb-nav', 'padding'],
  ['.sb-section', 'display'],
  ['.sb-section', 'fontSize'],
  ['.sb-section', 'height'],
  ['.nav-item', 'justifyContent'],
  ['.nav-item', 'padding'],
  ['.nav-lbl', 'display'],
  ['.sb-footer', 'flexDirection'],
  ['.sb-footer', 'padding'],
  ['.sb-who', 'display'],
  ['.sb-user', 'flex'],
  ['.theme-btn', 'justifyContent'],
  ['.theme-btn span', 'display'],
];

const browser = await chromium.launch();
const p = await browser.newPage({ viewport: { width: 1366, height: 900 } });
await p.setContent(page, { waitUntil: 'domcontentloaded' });

async function read(collapsed, hover) {
  await p.evaluate((c) => {
    document.body.classList.toggle('sb-collapsed', c);
  }, collapsed);
  if (hover) await p.hover('.sidebar');
  else await p.mouse.move(1200, 800);
  /* past the 150ms opening delay and the 180ms width transition */
  await p.waitForTimeout(450);
  return p.evaluate((probes) => {
    const out = {};
    probes.forEach(([sel, prop]) => {
      const el = document.querySelector(sel);
      out[sel + '/' + prop] = el ? getComputedStyle(el)[prop] : 'MISSING';
    });
    return out;
  }, PROBES);
}

const expanded = await read(false, false);
const railed = await read(true, false);
const peeked = await read(true, true);

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok    ' + name); }
  else { fail++; console.log('  FAIL  ' + name + (extra === undefined ? '' : '\n        ' + extra)); }
};

console.log('\n  a hovered collapsed sidebar is the expanded sidebar');
console.log('  ' + '-'.repeat(62));

/* The fixture is only meaningful if the rail actually differs from expanded —
   otherwise every comparison below would pass against nothing. */
const differs = Object.keys(expanded).filter((k) => expanded[k] !== railed[k]);
ok('the collapsed rail really does restyle the sidebar', differs.length >= 6,
  'only ' + differs.length + ' properties differ; the fixture is not exercising the rail');

const mismatched = Object.keys(expanded).filter((k) => expanded[k] !== peeked[k]);
ok('hovered and expanded agree on every property the rail changes',
  mismatched.length === 0,
  mismatched.map((k) => `${k}: expanded=${expanded[k]} hovered=${peeked[k]}`).join('\n        '));

/* Named separately: these are the four that were visibly wrong in the first
   attempt, so a regression in any of them should say which one by name. */
[['.sb-section', 'fontSize', 'the group headings are readable, not zero-height spacers'],
 ['.sb-pulse-logo', 'width', 'the logo is the full wordmark, not the 40px rail crop'],
 ['.sb-footer', 'flexDirection', 'the footer is a row again, not the collapsed column'],
 ['.sb-who', 'display', 'the signed-in name is shown beside the avatar']].forEach(([sel, prop, what]) => {
  const k = sel + '/' + prop;
  ok(what, expanded[k] === peeked[k], `expanded=${expanded[k]} hovered=${peeked[k]}`);
});

/* The animation faults. */
const pos = await p.evaluate(() => {
  const el = document.querySelector('.sidebar');
  const at = getComputedStyle(el).position;
  el.dispatchEvent(new Event('mouseleave'));
  return at;
});
ok('the sidebar is fixed while collapsed, so hover need not change position',
  pos === 'fixed', pos);

const SRC = readFileSync(join(ROOT, 'design/hub/game-analytics.css'), 'utf8');
ok('position is not set inside the :hover rule, which cannot be animated',
  !/\.sidebar:hover\{[^}]*position:/.test(SRC.replace(/\s+/g, '')));
ok('opening is delayed, so crossing the sidebar does not drag it open',
  /transition:width [^;]*\.15s/.test(SRC));
ok('and closing is not delayed',
  /sidebar:not\(:hover\)\{ ?transition-delay: ?0s ?\}/.test(SRC));

/* Touch: :hover latches after a tap, so the peek must be behind a hover query. */
ok('the peek is behind a (hover: hover) query, so a tap cannot latch it open',
  /@media \(hover: hover\) and \(pointer: fine\)\{[\s\S]*?sidebar:hover/.test(SRC));

console.log('  ' + '-'.repeat(62));
console.log(`  ${pass}/${pass + fail} passed\n`);
await browser.close();
process.exit(fail ? 1 : 0);
