/**
 * ============================================================================
 * test-login-enter.mjs - can you sign in without touching the mouse?
 * ============================================================================
 *
 *   npm run test:login-enter
 *
 * WHY THIS EXISTS
 *
 * The sign-in screen was two inputs and a button with onclick="doLogin()" and
 * no <form> around them. Enter did nothing, so every sign-in needed the
 * mouse. That is invisible in the markup - the fields look right, and
 * autocomplete="current-password" is already on the password - which is how
 * it went unnoticed.
 *
 * It is a form now, and a form brings two faults of its own that are worse
 * than the one it fixes, so both are checked here:
 *
 *   - a submit that is not prevented RELOADS the page, and because the inputs
 *     have names it puts the password in the URL
 *   - a <button> in a form already submits, so an onclick left beside it
 *     signs in TWICE on one click
 *
 * Runs against a real build with the real stylesheets and the real bundle.
 *
 * IT BUILDS ITS OWN, into dist-login-test/, and that is not tidiness. Vite
 * bakes VITE_API_AUTH into the bundle at build time, and a developer build
 * has no secrets - so against the ordinary dist/ the page refuses every
 * attempt with "No sign-in endpoint configured" before it posts anything, and
 * all six of the checks that matter here pass vacuously. The build below sets
 * a stub endpoint, which page.route then intercepts, so nothing is sent
 * anywhere and the test asserts on what the page ASKED for.
 *
 * Its own directory rather than overwriting dist/, because the rest of
 * npm test runs against dist/ and must not be handed a build carrying a
 * made-up auth URL.
 */

import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist-login-test');

/* The endpoint the page will be built to call. A macros/s/ URL because that
   is the shape page.route matches, and the host is never reached. */
const STUB_AUTH = 'https://script.google.com/macros/s/TEST_ONLY_NOT_A_REAL_DEPLOYMENT/exec';

rmSync(DIST, { recursive: true, force: true });
try {
  execFileSync('npx', ['vite', 'build', '--outDir', DIST, '--emptyOutDir'], {
    cwd: ROOT, stdio: 'pipe', shell: process.platform === 'win32',
    env: { ...process.env, VITE_API_AUTH: STUB_AUTH },
  });
} catch (err) {
  console.error('\n  the test build failed:\n' + String(err.stdout || err) + '\n');
  process.exit(1);
}
if (!existsSync(join(DIST, 'index.html'))) {
  console.error('\n  the test build produced no index.html\n');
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
 * Opens the sign-in screen with the auth call stubbed.
 * Returns the page plus the list of sign-in attempts it made.
 */
async function signInScreen({ accept = false, remembered = '' } = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  if (remembered) {
    /* Before any script of the page runs, so the bootstrap reads it. */
    await page.addInitScript((name) => {
      try { localStorage.setItem('mss3d_last_user', name); } catch (e) {}
    }, remembered);
  }
  const tries = [];
  const loads = [];

  page.on('framenavigated', (f) => { if (f === page.mainFrame()) loads.push(f.url()); });

  /* The auth deployment, stubbed. It refuses by default, which keeps the page
     on the sign-in screen where most assertions look; pass accept:true to let
     one through, for the checks about what is remembered afterwards. */
  await page.route('**/macros/s/**', async (route) => {
    const body = route.request().postData() || '';
    tries.push(body);
    let action = '';
    try { action = JSON.parse(body).action || ''; } catch (e) { /* not json */ }
    if (accept && action === 'login') {
      await route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, token: 'test-token',
          username: 'someone@gamedistrict.co',
          expiresAt: Date.now() + 8 * 3600 * 1000 }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: 'Invalid username or password' }) });
  });

  await page.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'networkidle' });
  return { page, tries, loads, ctx, close: () => ctx.close() };
}

/* ---- 1. the markup is a form, wired the one safe way ------------------- */
{
  const { page, close } = await signInScreen();
  is('the fields and the button sit in a form',
    await page.$eval('#loginForm', (f) => f.tagName.toLowerCase()), 'form');
  is('the button submits it', await page.$eval('.loginBtn', (b) => b.type), 'submit');
  is('and carries no onclick, which would sign in twice',
    await page.$eval('.loginBtn', (b) => b.getAttribute('onclick')), null);
  is('both fields are inside it',
    await page.$$eval('#loginForm input', (xs) => xs.map((x) => x.id)), ['lUser', 'lPass']);
  /* The whole reason the form is display:contents. A block here would wrap
     the fields in a second box inside the card. */
  is('the form adds no box of its own',
    await page.$eval('#loginForm', (f) => getComputedStyle(f).display), 'contents');
  await close();
}

/* ---- 2. the caret starts in the username box --------------------------- */
{
  const { page, close } = await signInScreen();
  is('the username field has focus on arrival',
    await page.evaluate(() => document.activeElement && document.activeElement.id), 'lUser');
  await close();
}

/* ---- 3. Enter signs in, from either field ------------------------------- */
for (const field of ['#lUser', '#lPass']) {
  const { page, tries, loads, close } = await signInScreen();
  const before = loads.length;
  await page.fill('#lUser', 'someone@gamedistrict.co');
  await page.fill('#lPass', 'a-password');
  await page.focus(field);
  await page.keyboard.press('Enter');
  await page.waitForFunction(
    () => { const e = document.getElementById('loginErr'); return e && e.style.display === 'block'; },
    { timeout: 5000 }).catch(() => {});

  is(`Enter in ${field} sends exactly one sign-in`, tries.length, 1);
  is(`Enter in ${field} sends what was typed`,
    (() => { try { const b = JSON.parse(tries[0]);
      return [b.action, b.username, b.password]; } catch (e) { return tries[0]; } })(),
    ['login', 'someone@gamedistrict.co', 'a-password']);
  /* The fault a form introduces: an un-prevented submit reloads the page. */
  is(`Enter in ${field} does not reload the page`, loads.length, before);
  await close();
}

/* ---- 4. the password never reaches the URL ------------------------------ */
{
  const { page, close } = await signInScreen();
  await page.fill('#lUser', 'someone@gamedistrict.co');
  await page.fill('#lPass', 'a-password');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  is('no password in the address bar', /a-password/.test(page.url()), false);
  is('still on the sign-in screen', new URL(page.url()).search, '');
  await close();
}

/* ---- 5. one click is still one sign-in ---------------------------------- */
{
  const { page, tries, close } = await signInScreen();
  await page.fill('#lUser', 'someone@gamedistrict.co');
  await page.fill('#lPass', 'a-password');
  await page.click('.loginBtn');
  await page.waitForTimeout(500);
  is('clicking Sign In sends exactly one', tries.length, 1);
  await close();
}

/* ---- 6. Enter with an empty field asks, it does not post ---------------- */
{
  const { page, tries, close } = await signInScreen();
  await page.fill('#lUser', 'someone@gamedistrict.co');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  is('no password typed: nothing is sent', tries.length, 0);
  is('and the page says what is missing',
    (await page.$eval('#loginErr', (e) => e.textContent)).trim(),
    'Enter your username and password.');
  await close();
}

/* ---- 7. the server's own words survive ---------------------------------- */
{
  const { page, close } = await signInScreen();
  await page.fill('#lUser', 'someone@gamedistrict.co');
  await page.fill('#lPass', 'wrong');
  await page.keyboard.press('Enter');
  await page.waitForFunction(
    () => { const e = document.getElementById('loginErr'); return e && e.textContent.trim(); },
    { timeout: 5000 });
  is('a refusal is shown in the server\'s words',
    (await page.$eval('#loginErr', (e) => e.textContent)).trim(),
    'Invalid username or password');
  is('the button goes back to Sign In, not stuck on Signing in',
    (await page.$eval('.loginBtn', (b) => b.textContent)).trim(), 'Sign In');
  is('the password box is cleared and focused for another go',
    await page.evaluate(() => [document.getElementById('lPass').value,
      document.activeElement && document.activeElement.id]), ['', 'lPass']);
  await close();
}

/* ---- 8. the name is remembered, the password never is ------------------ */
{
  /* Sign in for real against the accepting stub, then read what was kept. */
  const first = await signInScreen({ accept: true });
  await first.page.fill('#lUser', 'someone@gamedistrict.co');
  await first.page.fill('#lPass', 'a-password');
  await first.page.keyboard.press('Enter');
  await first.page.waitForFunction(
    () => { const s = document.getElementById('loginScreen');
      return s && s.style.display === 'none'; }, { timeout: 8000 });

  const kept = await first.page.evaluate(() => Object.fromEntries(
    Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])));
  is('the username is kept', kept.mss3d_last_user, 'someone@gamedistrict.co');
  is('the password is NOT in storage, under any key',
    Object.values(kept).some((v) => String(v).includes('a-password')), false);

  await first.close();

  /* Coming back AFTER the session has ended, which is the case the name is
     for. Only the remembered name is put back - not the token - so the page
     shows the sign-in screen and has to fill the box from storage. A full
     storageState round-trip would carry the session too and open the app. */
  const back = await signInScreen({ remembered: 'someone@gamedistrict.co' });
  is('the username box comes back filled in',
    await back.page.inputValue('#lUser'), 'someone@gamedistrict.co');
  is('the password box does not', await back.page.inputValue('#lPass'), '');
  is('and the caret starts in the password box - the first empty field',
    await back.page.evaluate(() => document.activeElement && document.activeElement.id), 'lPass');

  /* Password + Enter, with nothing typed into the username box. */
  await back.page.fill('#lPass', 'a-password');
  await back.page.keyboard.press('Enter');
  await back.page.waitForTimeout(600);
  is('password and Enter alone sign in, carrying the remembered name',
    (() => { try { const b = JSON.parse(back.tries[0]);
      return [b.username, b.password]; } catch (e) { return back.tries[0]; } })(),
    ['someone@gamedistrict.co', 'a-password']);
  await back.close();
}

/* ---- 9. a refused name is not remembered ------------------------------- */
{
  const { page, close } = await signInScreen();
  await page.fill('#lUser', 'typo@gamedistrict.co');
  await page.fill('#lPass', 'nope');
  await page.keyboard.press('Enter');
  await page.waitForFunction(
    () => { const e = document.getElementById('loginErr'); return e && e.textContent.trim(); },
    { timeout: 5000 });
  is('a name the server refused is not kept - it would fill the box with one that does not work',
    await page.evaluate(() => localStorage.getItem('mss3d_last_user')), null);
  await close();
}

await browser.close();
server.close();
rmSync(DIST, { recursive: true, force: true });

console.log(fail ? `\n  ${fail} of ${pass + fail} failed` : `\n  login by keyboard: ${pass}/${pass} passed`);
process.exit(fail ? 1 : 0);
