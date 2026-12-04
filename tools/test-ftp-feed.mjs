/**
 * ============================================================================
 * test-ftp-feed.mjs — the two reasons the first-payer chart was really empty
 * ============================================================================
 *
 *   node tools/test-ftp-feed.mjs
 *
 * WHY THIS EXISTS
 *
 * The card was blank and the obvious theory was a stale tab. It was wrong.
 * diagnoseFTP(), run against the workbook on 2026-12-04, showed the `ftp`
 * tab fully current - 1798 rows, newest 2026-12-03 - and found two different
 * faults instead, in two different tabs:
 *
 *   1. the installs column is headed "New Users", not "installs". There was
 *      no header map for the ftp tab, so the record key stayed "New Users",
 *      `r.installs` was undefined on every row, `b.inst += undefined` made
 *      NaN, and `inst ? fp/inst : null` made the conversion null for every
 *      day. An empty line, no error, no clue.
 *
 *   2. us_ftp_android stores its dates as spreadsheet serial numbers (46359)
 *      because the column was never formatted as a date. The worst part is
 *      that `new Date(46359)` is NOT an error - it is 46 seconds past the
 *      1970 epoch. The rows survived every guard and then sat 57 years
 *      before any selectable window.
 *
 * Both are silent: the data arrives, the code runs, the chart is empty. That
 * is the shape this file exists to stop coming back.
 *
 * The functions are lifted out of the shipped file rather than copied.
 */

import { readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'reports/till-date/till-date.legacy.js'), 'utf8');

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

/* The two maps and the two sets are objects, not functions, so they are
   evaluated out of the file rather than lifted by brace matching. */
function liftConst(name) {
  const start = src.indexOf(`const ${name} =`);
  if (start < 0) throw new Error(`not in the shipped file: ${name}`);
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(start, j + 1) + ';';
  }
  throw new Error(`never closes: ${name}`);
}

let bad = 0, n = 0;
const ok = (label, cond, detail) => {
  n++;
  if (!cond) { bad++; console.log(`  FAIL  ${label}${detail !== undefined ? `\n        ${JSON.stringify(detail)}` : ''}`); }
};

console.log('\n  first-payer feed — the two faults diagnoseFTP found');
console.log('  ' + '-'.repeat(60));

/* ==== 1. the header map ============================================== */

const api = new Function(`
  ${lift('function toISODateString(')}
  ${liftConst('SHEET_HEADER_MAP')}
  return { toISODateString, SHEET_HEADER_MAP };
`)();

const ftpMap = api.SHEET_HEADER_MAP.ftp;
ok('the ftp tab has a header map at all', !!ftpMap, Object.keys(api.SHEET_HEADER_MAP));
ok('"New Users" is read as installs', ftpMap && ftpMap['New Users'] === 'installs', ftpMap);

/* Mapped BOTH ways on purpose. ftp.gs writes this column by position, not by
   header, so nothing will rename it back on its own and nothing stops it
   being renamed again. */
ok('"installs" still works, so renaming it back does not break the card',
  ftpMap && ftpMap['installs'] === 'installs', ftpMap);

/* The real failure reproduced: headerMap[h] || h, exactly as rowsToRecords
   does it, with the header the sheet actually has. */
const key = (h) => (ftpMap && ftpMap[h]) || h;
ok('with the map, the sheet\'s own header resolves to the field renderFTP reads',
  key('New Users') === 'installs');
ok('the other four columns pass through untouched',
  ['date', 'plat', 'first_payers', 'conv'].every(h => key(h) === h));

/* And the arithmetic that broke. A record built under the old behaviour
   gives NaN, which is falsy, so the whole series came out null. */
const sum = (rows, field) => rows.reduce((a, r) => a + r[field], 0);
const asRead = [{ 'New Users': 1200, first_payers: 6 }];
ok('without the map the installs total is NaN, which is why it drew nothing',
  Number.isNaN(sum(asRead, 'installs')));
const mapped = [{ installs: 1200, first_payers: 6 }];
ok('with the map it is a number the chart can divide by',
  sum(mapped, 'installs') === 1200);

/* ==== 2. spreadsheet serial dates ==================================== */

const iso = api.toISODateString;

/* The exact value diagnoseFTP printed for us_ftp_android. */
ok('46359 is read as the day it means, not as 1970',
  iso(46359) === '2026-12-03', iso(46359));
ok('the old behaviour really was a 1970 date, not an error',
  new Date(46359).getUTCFullYear() === 1970);

ok('45292 is 2024-01-01', iso(45292) === '2024-01-01', iso(45292));
/* A fraction is the time of day, so it floors. Rounding - which this did
   at first - pushes anything after midday onto tomorrow, which is a whole
   day of rows filed under the wrong date and nothing on screen to show it. */
ok('a serial with a time fraction still lands on its own day',
  iso(46359.75) === '2026-12-03', iso(46359.75));
ok('and an early-morning fraction lands on the same day too',
  iso(46359.1) === '2026-12-03', iso(46359.1));

/* The guard. A date column is not the only place a number can appear, and
   dressing a count up as a plausible day would be worse than leaving it:
   rowsToRecords drops a row whose date will not parse, which is the correct
   outcome for a value that is not a date. */
ok('an install count is not mistaken for a date', iso(1200) === 1200, iso(1200));
/* Serial 0 is 1899-12-30, which no row here means. Left as-is so the
   isNaN guard in rowsToRecords rejects the row rather than filing it under
   a date from the nineteenth century. */
ok('zero is left alone rather than turned into 1899', iso(0) === 0, iso(0));
ok('a revenue figure is not mistaken for a date', iso(19999) === 19999, iso(19999));
ok('a number past the sane range is left alone', iso(80001) === 80001, iso(80001));

/* Nothing that already worked may change. */
ok('ISO strings are untouched', iso('2026-12-03') === '2026-12-03');
ok('ISO with a time is trimmed to the day', iso('2026-12-03T11:51:00Z') === '2026-12-03');
ok('gviz Date(y,m,d) still parses', iso('Date(2026,11,3)') === '2026-12-03');
ok('a real Date object still parses', iso(new Date(2026, 11, 3)) === '2026-12-03');
ok('blank stays blank', iso('') === '' && iso(null) === '');

/* ==== the diagnosis is not a stale tab ============================== */

/* Worth pinning as a comment-level fact: the theory this replaced said the
   tab had stopped in August. It had not. If the header map and the serial
   handling are ever removed as "not the real fix", this is the note that
   says they were. */
ok('the file records that the tab was current, not stale',
  /never stale/.test(src) || /fully current/.test(src) || /diagnoseFTP/.test(src));

console.log('  ' + '-'.repeat(60));
console.log(`  ${n - bad}/${n} passed${bad ? `  (${bad} FAILED)` : ''}\n`);
process.exit(bad ? 1 : 0);
