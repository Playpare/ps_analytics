/**
 * ============================================================================
 * test-sidebar-peek.mjs — does hovering a collapsed sidebar give the expanded one?
 * ============================================================================
 *
 *   npm run test:sidebar-peek
 *
 * WHY THIS EXISTS
 *
 * The fixture compares the hovered sidebar with the manually expanded one.
 * It also checks the dashboard edge, label visibility, and icon alignment.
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
      <div class="sb-group"><div class="sb-section">Overview</div>
      <div class="nav-item active"><svg width="14" height="14"></svg><span class="nav-lbl">Overview</span></div>
      <div class="nav-item"><svg width="14" height="14"></svg><span class="nav-lbl">Executive</span></div></div>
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
  ['.sb-section', 'opacity'],
  ['.sb-section', 'height'],
  ['.nav-item', 'justifyContent'],
  ['.nav-item', 'padding'],
  ['.nav-lbl', 'display'],
  ['.nav-lbl', 'opacity'],
  ['.sb-footer', 'flexDirection'],
  ['.sb-footer', 'padding'],
  ['.sb-who', 'display'],
  ['.sb-user', 'flex'],
  ['.theme-btn', 'justifyContent'],
  ['.theme-btn span', 'display'],
];

const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
const p = await browser.newPage({ viewport: { width: 1366, height: 900 } });
await p.setContent(page, { waitUntil: 'domcontentloaded' });

async function read(collapsed, hover) {
  await p.evaluate((c) => {
    document.body.classList.toggle('sb-collapsed', c);
  }, collapsed);
  if (hover) await p.hover('.sidebar');
  else await p.mouse.move(1200, 800);
  /* Past the opening delay and width transition. */
  await p.waitForTimeout(300);
  return p.evaluate((probes) => {
    const out = {};
    probes.forEach(([sel, prop]) => {
      const el = document.querySelector(sel);
      out[sel + '/' + prop] = el ? getComputedStyle(el)[prop] : 'MISSING';
    });
    const sidebar = document.querySelector('.sidebar');
    const main = document.querySelector('.main');
    const nav = document.querySelector('.sb-nav');
    const rail = sidebar.getBoundingClientRect();
    const tile = document.querySelector('.nav-item.active').getBoundingClientRect();
    const icon = document.querySelector('.nav-item svg').getBoundingClientRect();
    return {
      styles: out,
      sidebarRight: rail.right,
      mainLeft: main.getBoundingClientRect().left,
      mainWidth: main.getBoundingClientRect().width,
      iconY: icon.top,
      railCenter: rail.left + rail.width / 2,
      tileCenter: tile.left + tile.width / 2,
      iconCenter: icon.left + icon.width / 2,
      navScrolls: nav.scrollHeight > nav.clientHeight,
    };
  }, PROBES);
}

const expandedLayout = await read(false, false);
const railedLayout = await read(true, false);
await p.evaluate(() => {
  const main = document.querySelector('.main');
  window.sidebarTestWidths = [main.getBoundingClientRect().width];
  new ResizeObserver(() => {
    const width = main.getBoundingClientRect().width;
    if (width !== window.sidebarTestWidths.at(-1)) window.sidebarTestWidths.push(width);
  }).observe(main);
});
const peekedLayout = await read(true, true);
const closedLayout = await read(true, false);
const observedWidths = await p.evaluate(() => window.sidebarTestWidths);
const { styles: expanded } = expandedLayout;
const { styles: railed } = railedLayout;
const { styles: peeked } = peekedLayout;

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
[['.sb-section', 'opacity', 'the group headings are readable on hover'],
 ['.sb-pulse-logo', 'width', 'the full wordmark is visible on hover'],
 ['.sb-footer', 'flexDirection', 'the footer is a row again, not the collapsed column'],
 ['.sb-who', 'display', 'the signed-in name is shown beside the avatar']].forEach(([sel, prop, what]) => {
  const k = sel + '/' + prop;
  ok(what, expanded[k] === peeked[k], `expanded=${expanded[k]} hovered=${peeked[k]}`);
});

ok('the dashboard starts at the sidebar edge in every state',
  [expandedLayout, railedLayout, peekedLayout, closedLayout].every(({ sidebarRight, mainLeft }) => sidebarRight === mainLeft));
ok('hovering resizes the dashboard to the same width as manually expanding',
  peekedLayout.mainWidth === expandedLayout.mainWidth && peekedLayout.mainWidth < railedLayout.mainWidth);
ok('leaving the sidebar restores the dashboard width', closedLayout.mainWidth === railedLayout.mainWidth);
const expectedWidths = [railedLayout.mainWidth, peekedLayout.mainWidth, closedLayout.mainWidth];
ok('the dashboard width changes once per hover interaction',
  JSON.stringify(observedWidths) === JSON.stringify(expectedWidths),
  `expected ${expectedWidths.join(', ')}; observed ${observedWidths.join(', ')}`);
ok('navigation icons stay on the same row as the sidebar opens', railedLayout.iconY === peekedLayout.iconY);
const activeTileIsCentered = ({ railCenter, tileCenter, iconCenter }) =>
  Math.abs(tileCenter - railCenter) <= 0.5 && Math.abs(iconCenter - tileCenter) <= 0.5;
ok('the collapsed active tile and icon are centered', activeTileIsCentered(railedLayout));
await p.evaluate(() => {
  const nav = document.querySelector('.sb-nav');
  for (let i = 0; i < 40; i++) nav.append(nav.lastElementChild.cloneNode(true));
});
const scrollableRail = await read(true, false);
ok('the active tile stays centered when the navigation scrolls',
  scrollableRail.navScrolls && activeTileIsCentered(scrollableRail));
ok('link and group labels fade in on hover',
  ['.nav-lbl/opacity', '.sb-section/opacity'].every((key) => railed[key] === '0' && peeked[key] === '1'));

await p.emulateMedia({ reducedMotion: 'reduce' });
await p.hover('.sidebar');
ok('reduced motion skips the width and label transitions', await p.evaluate(() =>
  ['.sidebar', '.nav-lbl'].every((selector) => {
    const style = getComputedStyle(document.querySelector(selector));
    return style.transitionDuration === '0s' && style.transitionDelay === '0s';
  })));

const touch = await browser.newPage({ viewport: { width: 1366, height: 900 }, hasTouch: true });
await touch.setContent(page, { waitUntil: 'domcontentloaded' });
await touch.evaluate(() => document.body.classList.add('sb-collapsed'));
await touch.tap('.sidebar');
await touch.waitForTimeout(450);
ok('tapping the rail on a touch device keeps it collapsed', (await touch.locator('.sidebar').boundingBox()).width === railedLayout.sidebarRight);

console.log('  ' + '-'.repeat(62));
console.log(`  ${pass}/${pass + fail} passed\n`);
await browser.close();
process.exit(fail ? 1 : 0);
