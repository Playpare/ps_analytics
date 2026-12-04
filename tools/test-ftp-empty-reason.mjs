/**
 * ============================================================================
 * test-ftp-empty-reason.mjs — the FTP card says WHY it is empty
 * ============================================================================
 *
 *   node tools/test-ftp-empty-reason.mjs
 *
 * WHY THIS EXISTS
 *
 * First-Time Payer Conversion was drawing nothing at all, and a blank chart
 * is the worst possible rendering of that: "0.000%" and "no rows arrived"
 * look exactly the same on screen, so a dead feed reads as a real number.
 *
 * There are three ways the card can come out empty and they need three
 * different fixes, so each one now has to be named on the card:
 *
 *   no rows          the tab did not load, or is empty
 *   stale            the tab has rows, but all of them are older than the
 *                    selected window
 *   zero installs    rows inside the window, but nothing to divide by
 *
 * The middle case is the one worth a test. ovPer defaults to '90d' and '90d'
 * is counted back from DATA_MAX_DATE, which is the newest date in ANY tab,
 * not in this one. So when the `ftp` tab stops being written while the rest
 * stay fresh, the window slides off the end of its data, every other card
 * keeps working, and this one silently goes blank. A message that does not
 * distinguish staleness from a missing tab sends you to the wrong place.
 *
 * The functions are lifted out of the shipped file rather than copied, so
 * these tests cannot keep passing once the shipped version drifts.
 */

import { readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPORT = join(ROOT, 'reports/till-date/till-date.legacy.js');
const src = readFileSync(REPORT, 'utf8');
const html = readFileSync(join(ROOT, 'reports/till-date/index.html'), 'utf8');

function lift(decl) {
  const start = src.indexOf(decl);
  if (start < 0) throw new Error(`not in the shipped file: ${decl}`);
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(start, j + 1);
  }
  throw new Error(`never closes: ${decl}`);
}

let bad = 0, n = 0;
const ok = (label, cond, detail) => {
  n++;
  if (!cond) { bad++; console.log(`  FAIL  ${label}${detail ? `\n        ${detail}` : ''}`); }
};

console.log('\n  first-time payer conversion — an empty card names its cause');
console.log('  ' + '-'.repeat(60));

/* Only the two things the file genuinely does not define are supplied:
   DATA_MAX_DATE (built from live data) and ovPer (UI state). maxDateOf and
   fmtDate come out of the file itself, so a rename breaks this test rather
   than letting it pass against a second implementation. */
const lifted = [
  lift('function toISODateString('),   // fmtDate calls it
  lift('function fmtDate('),
  lift('function maxDateOf('),
  lift('function ftpEmptyReason('),
].join('\n');
const build = (ovPer, dataMax) => new Function(`
  const DATA_MAX_DATE = new Date('${dataMax}');
  const ovPer = '${ovPer}';
  ${lifted}
  return { ftpEmptyReason, maxDateOf };
`)();

/* ---- no rows at all --------------------------------------------------- */

const api = build('90d', '2026-12-02');
const none = api.ftpEmptyReason([], 'ftp');
ok('an empty tab is reported as an empty tab', /empty|did not load/i.test(none), none);
ok('and it names the tab', /ftp/.test(none), none);
ok('and it points at the diagnostics object, not at guesswork',
  /__mss3dDiagnostics/.test(none), none);
ok('an empty tab is NOT blamed on staleness', !/stale/i.test(none), none);

/* ---- stale: rows exist, all older than the window -------------------- */

const staleRows = [
  { date: '2026-08-10', plat: 'ios', installs: 900, first_payers: 2 },
  { date: '2026-08-12', plat: 'ios', installs: 950, first_payers: 3 },
];
const stale = api.ftpEmptyReason(staleRows, 'ftp');
ok('a stale tab is called stale', /stale/i.test(stale), stale);
ok('it is not reported as an empty tab', !/empty/i.test(stale), stale);

/* Both dates have to be on the card. One of them alone does not answer the
   question "how far behind is it". */
ok('it gives the newest row the tab actually has', /Aug/.test(stale), stale);
ok('it gives the start of the window as well', /window starts/.test(stale), stale);
ok('it names the window length so the two dates can be compared',
  /90d/.test(stale), stale);

/* The reason other cards look fine is the single most confusing part of this
   failure, so it is explained rather than left to be rediscovered. */
ok('it explains why other cards are unaffected',
  /any<\/em> tab|any tab/.test(stale), stale);
ok('it says where the tab is written from',
  /syncAllFTP/.test(stale), stale);
ok('it offers the one action that shows the data now',
  /[Ww]iden the period/.test(stale), stale);

/* ---- the window really is measured from DATA_MAX_DATE ---------------- */

/* Same rows, same period, a DATA_MAX_DATE only days after them: now they are
   inside the window, so the quoted start date must move with it. Without
   this, the test above would pass on a hard-coded sentence. */
const near = build('90d', '2026-08-20').ftpEmptyReason(staleRows, 'ftp');
ok('the quoted window start follows DATA_MAX_DATE rather than being fixed',
  near !== stale, `${stale}\n        ${near}`);

/* ---- a custom range must not claim a 30/90-day window ---------------- */

const custom = new Function(`
  const DATA_MAX_DATE = new Date('2026-12-02');
  const ovPer = { start: '2026-11-01', end: '2026-12-01' };
  ${lifted}
  return ftpEmptyReason;
`)()(staleRows, 'ftp');
ok('a custom range is described as the selected period, not as 30d or 90d',
  /selected period/.test(custom) && !/90d|30d/.test(custom), custom);

/* ---- maxDateOf ------------------------------------------------------- */

ok('maxDateOf takes the latest date, not the last row',
  api.maxDateOf([{ date: '2026-08-12' }, { date: '2026-07-01' }]) === '2026-08-12');
ok('maxDateOf on nothing returns nothing rather than throwing',
  api.maxDateOf([]) === '' && api.maxDateOf(undefined) === '');

/* ---- renderFTP wires the reasons up --------------------------------- */

const render = lift('function renderFTP(');
ok('renderFTP reports a reason instead of drawing an empty chart',
  (render.match(/chartNote\(/g) || []).length >= 3, render.match(/chartNote\(/g) || []);
ok('and it clears the note once there is something to draw',
  /chartNoteClear\(/.test(render));
ok('the zero-installs case is separate from the no-rows case',
  /zero install/i.test(render));

/* ---- the US scale bug ------------------------------------------------ */

/* ftp.js writes apiConvRate * 100 into the sheet, so `rate` arrives already
   on the percentage scale. The frontend multiplied by 100 a second time and
   drew 0.21% as 21%. */
ok('the US series does not multiply an already-percentage rate by 100 again',
  !/r\.rate\s*\*\s*100/.test(render),
  (render.match(/.*r\.rate.*/) || [])[0]);
ok('the US series still reads the rate column',
  /r\.rate\b/.test(render));

/* ---- the whale card is gone ----------------------------------------- */

ok('the Whale Revenue Share card is out of the markup',
  !/Whale Revenue Share/.test(html) && !/c-ov-whale/.test(html));
ok('nothing is left calling a whale renderer',
  !/renderWhale\(/.test(src), (src.match(/.*renderWhale\(.*/) || [])[0]);
ok('whaleFilter is no longer exported to the inline handlers',
  !/whaleFilter/.test(src), (src.match(/.*whaleFilter.*/) || [])[0]);
ok('no markup still calls whaleFilter, which would now be undefined',
  !/whaleFilter/.test(html));

console.log(`  ${n - bad}/${n} passed${bad ? `  (${bad} FAILED)` : ''}\n`);
process.exit(bad ? 1 : 0);
