/**
 * Date filters, the parts that need no browser: the shared date check, and that
 * the UA calendar follows the data. UA opens on the browser's saved copy and then
 * loads the server's rows, so initDateFilters() runs twice; the second run must
 * move the last selectable date without undoing a chosen one.
 * The pages themselves are clicked in tools/test-date-filters.mjs.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { checkDates } from '../src/shared/date-check.js';

const LIMITS = ['2026-01-01', '2026-12-27'];
assert.deepEqual(checkDates('2026-12-01', '2026-12-05', ...LIMITS), { from: '2026-12-01', to: '2026-12-05' });
assert.deepEqual(checkDates('2026-12-05', '2026-12-01', ...LIMITS), { from: '2026-12-01', to: '2026-12-05' });
assert.deepEqual(checkDates('2026-12-20', '2027-01-05', ...LIMITS), { from: '2026-12-20', to: '2026-12-27' });
assert.deepEqual(checkDates('2025-12-20', '2026-01-05', ...LIMITS), { from: '2026-01-01', to: '2026-01-05' });
assert.match(checkDates('', '2026-12-05', ...LIMITS).error, /both From and To/);
assert.match(checkDates('', '', ...LIMITS).error, /Choose a date/);
assert.match(checkDates('2026-12-28', '2026-12-28', ...LIMITS).error, /No data after 27 Dec 2026/);
assert.match(checkDates('2025-02-01', '2025-03-01', ...LIMITS).error, /No data before 1 Jan 2026/);
assert.deepEqual(checkDates('2030-01-01', '2030-01-02'), { from: '2030-01-01', to: '2030-01-02' });

const src = fs.readFileSync(new URL('../reports/ua/ua.legacy.js', import.meta.url), 'utf8');
const cut = (a, b) => { const i = src.indexOf(a), j = src.indexOf(b, i); assert.ok(i > 0 && j > i, a + ' not found'); return src.slice(i, j); };
const code = cut('const DRAFT={', 'function syncDateControls') + cut('function initDateFilters()', "document.querySelectorAll('[data-date-range]')") + '}';
const ctx = vm.createContext({
  Date,
  localISO: (d) => d.toISOString().slice(0, 10),
  dataSpanBounds: () => ({ min: null, max: null }),
  lastClosedInstant: () => Date.parse('2026-12-27T12:00Z'),
  weekWindow: () => ({ start: Date.parse('2026-12-14T12:00Z'), end: Date.parse('2026-12-27T12:00Z') }),
  logDateSpans() {}
});
vm.runInContext('var DATA={},FULL_RANGE,GLOBAL_MAX_DATE;' + code, ctx);
const load = (end) => { ctx.FULL_RANGE = { start: '2026-01-01', end }; return JSON.parse(vm.runInContext('initDateFilters();JSON.stringify([DATE_MIN,DATE_MAX,DRAFT.single,DRAFT.start,DRAFT.end])', ctx)); };

assert.deepEqual(load('2026-12-20'), ['2026-01-01', '2026-12-20', '2026-12-20', '2026-12-14', '2026-12-20']);
assert.deepEqual(load('2026-12-27'), ['2026-01-01', '2026-12-27', '2026-12-27', '2026-12-14', '2026-12-27']);
vm.runInContext("DRAFT.touched=true;DRAFT.start='2026-11-02';DRAFT.end='2026-11-08'", ctx);
assert.deepEqual(load('2026-12-28'), ['2026-01-01', '2026-12-28', '2026-12-27', '2026-11-02', '2026-11-08']);
console.log('ok  date checks, and the UA calendar follows the newest data');
