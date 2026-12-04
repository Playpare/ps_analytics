/* Android books gross sales; iOS books net proceeds.
 *
 *   node tools/test-android-proceeds.mjs
 *
 * Total IAP Revenue read $0K on Android while Total Ad Revenue carried the
 * whole of Total Revenue. iap_automation.js writes both IAP tabs BY POSITION,
 * and its own column list says column B is `proceeds` on ios_iap and `sales`
 * on android_iap. Every reader on the page asks for r.proceeds, so on Android
 * it was undefined on every row and `+ (r.proceeds||0)` added nothing.
 *
 * Renaming sales to proceeds would have been wrong in the other direction:
 * Apple's figure is already net of the store's cut and Google's is not, so
 * the two columns are not the same measure. The cut is applied once, in
 * deriveRecords, and this pins both halves of that.
 *
 * The functions are lifted out of the shipped file rather than copied.
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(ROOT, 'reports/till-date/till-date.legacy.js'), 'utf8');

const brace = (start) => {
  const open = src.indexOf('{', start);
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(start, j + 1);
  }
  throw new Error('never closes at ' + start);
};
const lift = (decl) => {
  const i = src.indexOf(decl);
  if (i < 0) throw new Error('not in the shipped file: ' + decl);
  return brace(i);
};
const liftConst = (name) => {
  const i = src.indexOf(`const ${name} =`);
  if (i < 0) throw new Error('not in the shipped file: ' + name);
  return brace(i) + ';';
};
const cutLine = /const ANDROID_STORE_CUT\s*=\s*([0-9.]+)\s*;/.exec(src);

const api = new Function(`
  ${cutLine[0]}
  ${liftConst('SHEET_HEADER_MAP')}
  ${lift('function deriveRecords(')}
  return { ANDROID_STORE_CUT, SHEET_HEADER_MAP, deriveRecords };
`)();

let bad = 0, n = 0;
const ok = (label, cond, detail) => {
  n++;
  if (!cond) { bad++; console.log(`  FAIL  ${label}${detail !== undefined ? '\n        ' + JSON.stringify(detail) : ''}`); }
};

console.log('\n  android IAP revenue — gross sales, net of the store cut');
console.log('  ' + '-'.repeat(60));

/* ---- the heading ---------------------------------------------------- */

const m = api.SHEET_HEADER_MAP.android_iap;
ok('android_iap has a header map at all', !!m, Object.keys(api.SHEET_HEADER_MAP));
ok('"sales" is kept as its own field, not renamed to proceeds',
  m && m['sales'] === 'sales', m);
ok('a capitalised heading works too', m && m['Sales'] === 'sales', m);
ok('and the US tab is mapped the same way',
  JSON.stringify(api.SHEET_HEADER_MAP.android_iap_us) === JSON.stringify(m));

/* The failure as it shipped: the key follows the heading, so the field the
   page reads is simply absent. */
const asRead = [{ date: '2026-12-03', sales: 1000 }];
ok('without the derivation the page adds nothing at all',
  asRead.reduce((s, r) => s + (r.proceeds || 0), 0) === 0);

/* ---- the cut -------------------------------------------------------- */

ok('the cut is 35%', api.ANDROID_STORE_CUT === 0.35, api.ANDROID_STORE_CUT);

const and = api.deriveRecords('android_iap', [{ date: '2026-12-03', sales: 1000 }]);
ok('gross sales become proceeds net of the cut', and[0].proceeds === 650, and[0]);
ok('and the gross figure is still there to check against', and[0].sales === 1000, and[0]);
ok('the US tab is derived too',
  api.deriveRecords('android_iap_us', [{ sales: 200 }])[0].proceeds === 130);

/* iOS is already net. Deriving there would take the cut a second time. */
const ios = api.deriveRecords('ios_iap', [{ date: '2026-12-03', proceeds: 1000 }]);
ok('ios_iap is left exactly as the sheet sends it', ios[0].proceeds === 1000, ios[0]);
ok('no other tab is touched',
  api.deriveRecords('ftp', [{ installs: 1200 }])[0].proceeds === undefined);

/* If a proceeds column is ever added to the Android tab, the sheet wins:
   overwriting a real figure with an estimate would be silent and worse. */
const both = api.deriveRecords('android_iap', [{ sales: 1000, proceeds: 702 }]);
ok('a real proceeds column is not overwritten by the estimate',
  both[0].proceeds === 702, both[0]);

/* A day with no sales is 0, not NaN: NaN propagates through every total on
   the page and prints as $NaN, which at least shows - but the sum of a
   period containing one such day would be wrong everywhere. */
ok('a blank sales cell gives 0, not NaN',
  api.deriveRecords('android_iap', [{ date: '2026-12-03' }])[0].proceeds === 0);

/* ---- it is loaded, not just defined --------------------------------- */

ok('deriveRecords runs on every tab as it is built',
  /deriveRecords\(sheetName,\s*rowsToRecords\(/.test(src));
ok('sales is a numeric field, so the sheet\'s text is turned into a number',
  /NUMERIC_FIELDS[\s\S]{0,400}'sales'/.test(src));

console.log('  ' + '-'.repeat(60));
console.log(`  ${n - bad}/${n} passed${bad ? `  (${bad} FAILED)` : ''}\n`);
process.exit(bad ? 1 : 0);
