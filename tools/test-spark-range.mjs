/**
 * ============================================================================
 * test-spark-range.mjs — does a KPI card's graph cover the range it claims?
 * ============================================================================
 *
 *   npm run test:spark-range
 *
 * The function is lifted out of the shipped file rather than copied, for the
 * same reason as every other test here: a copy keeps passing after the
 * original has drifted.
 *
 * WHY THIS EXISTS
 *
 * getWindow() filters the daily rows into the selected window. A day the
 * backend never reported is not a null in that array — it is ABSENT. Chart.js
 * then spreads however many points it was handed across the full width of the
 * card, so a feed that stopped five days ago still drew a curve that ran to
 * the right edge, directly under a heading that said "last 14 days".
 *
 * Installs is the card where this mattered most: Console Installs lands
 * several days late, so the newest days are routinely missing, and the graph
 * was presenting that lag as though it were data. Nothing on the screen said
 * the curve was short, and no test would have caught it, because every value
 * drawn was a real value. The lie was in the x axis.
 *
 * WHAT IS CHECKED
 *
 *   1. a series shorter than the range is placed by DATE, and the unreported
 *      tail is null rather than stretched to the edge
 *   2. a hole in the middle stays a hole
 *   3. a complete series is returned unchanged in length
 *   4. the refusals: no dates, no range, a reversed range, or a rebuild that
 *      would leave fewer than two points — each returns the input untouched,
 *      because padding there replaces a modest drawing with an empty one
 *   5. a text check that spanGaps is off, since bridging a gap redraws an
 *      unreported day as a straight line through it — the same illusion by
 *      another route, and exactly what somebody turns back on
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = readFileSync(join(ROOT, 'game-analytics/game-analytics.legacy.js'), 'utf8');

/* Lift the two functions under test out of the shipped file. */
function lift(name) {
  const at = SRC.indexOf(`function ${name}(`);
  if (at < 0) throw new Error(`${name}() is not in the file any more`);
  let i = SRC.indexOf('{', at), depth = 0, end = -1;
  for (let k = i; k < SRC.length; k++) {
    if (SRC[k] === '{') depth++;
    else if (SRC[k] === '}') { depth--; if (depth === 0) { end = k + 1; break; } }
  }
  return SRC.slice(at, end);
}

const sparkOnRange = new Function(
  lift('isoShift') + '\n' + lift('sparkOnRange') + '\nreturn sparkOnRange;')();

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok    ' + name); }
  else {
    fail++;
    console.log('  FAIL  ' + name + (extra === undefined ? '' : '\n        ' + JSON.stringify(extra)));
  }
};

console.log('\n  a card\'s graph covers the range it claims');
console.log('  ' + '-'.repeat(62));

/* The real shape of the Installs card on 2026-12-01: the range is the last
   14 days, and Console Installs has reported only as far as the 25th. */
const FROM = '2026-11-18', TO = '2026-12-01';
const reported = ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22',
                  '2026-11-23', '2026-11-24', '2026-11-25'];
const lagged = sparkOnRange(reported.map((_, i) => 100 + i), reported.slice(), FROM, TO);

ok('the series spans the whole range, not just the reported days',
  lagged.dates.length === 14 && lagged.vals.length === 14, lagged.dates.length);
ok('it starts on the range\'s first day',
  lagged.dates[0] === FROM, lagged.dates[0]);
ok('and ends on its last',
  lagged.dates[13] === TO, lagged.dates[13]);
ok('each reported value keeps its own date',
  lagged.vals[0] === 100 && lagged.vals[7] === 107, [lagged.vals[0], lagged.vals[7]]);

/* The point of the whole exercise: the days after the feed stopped are null,
   so the line ends at the 25th instead of being stretched to the edge. */
ok('the unreported tail is null, not stretched to the edge',
  lagged.vals.slice(8).every((v) => v === null), lagged.vals.slice(8));
ok('and the tail is as long as the lag really is',
  lagged.vals.filter((v) => v === null).length === 6, lagged.vals);

/* A hole in the middle is a different fault from a lagging tail, and it must
   survive too — averaging across it is how a missing day becomes a real one. */
const holed = sparkOnRange([10, 20, 40], ['2026-11-18', '2026-11-19', '2026-11-21'],
  '2026-11-18', '2026-11-21');
ok('a missing day in the middle stays missing',
  holed.vals.length === 4 && holed.vals[2] === null, holed.vals);

/* A complete series must come back the same length, or the fix would be
   shortening the common case to repair the rare one. */
const full = ['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21'];
const whole = sparkOnRange([1, 2, 3, 4], full.slice(), '2026-11-18', '2026-11-21');
ok('a complete series is unchanged',
  whole.vals.length === 4 && whole.vals.every((v) => v !== null), whole.vals);

/* An explicit null already in the data means "reported nothing", and it must
   not be quietly promoted to a value by the rebuild. */
const withNull = sparkOnRange([1, null, 3], ['2026-11-18', '2026-11-19', '2026-11-20'],
  '2026-11-18', '2026-11-20');
ok('an explicit null is preserved, not filled in',
  withNull.vals[1] === null, withNull.vals);

/* The refusals. In each of these, padding would make the card worse. */
ok('without dates it returns the series untouched',
  sparkOnRange([1, 2, 3], null, FROM, TO).vals.length === 3);
ok('without a range it returns the series untouched',
  sparkOnRange([1, 2, 3], full.slice(0, 3), '', '').vals.length === 3);
ok('a reversed range is refused rather than looped over',
  sparkOnRange([1, 2, 3], full.slice(0, 3), TO, FROM).vals.length === 3);
ok('a rebuild leaving fewer than two points is refused',
  sparkOnRange([5], ['2026-11-18'], FROM, TO).vals.length === 1);
ok('a range that no reported day falls inside is refused',
  sparkOnRange([1, 2, 3], full.slice(0, 3), '2027-01-01', '2027-01-14').vals.length === 3);

/* A nonsense range must not spin. */
const guarded = sparkOnRange([1, 2], ['2020-01-01', '2020-01-02'], '2020-01-01', '2029-01-01');
ok('a nonsense range is guarded rather than looped forever',
  guarded.dates.length <= 400, guarded.dates.length);

/* Text checks: the two settings that would reinstate the illusion. */
/* Scoped to drawSpark's own body. The file holds ~20 other charts that still
   set spanGaps:true, and several of them are right to: a retention curve is
   indexed by day-since-install and a funnel by step, not by calendar date, so
   there is no "unreported day" to misdraw. Only the date series are at risk,
   and they are audited separately. */
ok('spanGaps is off inside drawSpark, so a gap is not bridged',
  /spanGaps:\s*false/.test(lift('drawSpark')) && !/spanGaps:\s*true/.test(lift('drawSpark')));
ok('the newest point is held off the card\'s right edge',
  /layout:\s*\{\s*padding:\s*\{[^}]*right:\s*[1-9]/.test(SRC));
ok('and the oldest gets the same clearance, so neither end reads as cut off',
  /layout:\s*\{\s*padding:\s*\{[^}]*left:\s*6[^}]*right:\s*6/.test(SRC));

/* The synthetic zero point used to be prepended so the curve rose out of the
   bottom-left corner. On a category scale it took a WHOLE SLOT - about 18px of
   a 14-day card, spent on a value nobody measured - which is what made the
   left margin wide and the right margin nothing. */
ok('no synthetic zero point is prepended to the series',
  /const off = 0;/.test(SRC) && !/\[proMin\]\.concat\(vals\)/.test(SRC));

/* The bug that survived the first fix. drawSpark used to read dateFrom and
   dateTo straight, and a payload restored from the local cache is drawn before
   either is set — so the card fell back to a count of rows and stretched them
   across the full width, which is exactly the fault that was reported as still
   present after the fix shipped. It must derive a window instead of giving up. */
ok('an unset range falls back to a derived window rather than being skipped',
  /dateTo \|\| dataThrough\(\)/.test(SRC)
  && /dateFrom \|\|[\s\S]{0,80}isoShift\(sparkTo/.test(SRC));
ok('and sparkOnRange is called with the derived window, not the raw globals',
  /sparkOnRange\(vals, dates, sparkFrom, sparkTo\)/.test(SRC));

console.log('  ' + '-'.repeat(62));
console.log(`  ${pass}/${pass + fail} passed\n`);
process.exit(fail ? 1 : 0);
