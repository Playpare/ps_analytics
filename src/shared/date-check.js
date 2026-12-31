/**
 * date-check.js - is this pair of dates usable? One answer for every report.
 *
 * It holds no state. Each page keeps its own filter; this only checks the two
 * dates a page hands it, so a date chosen on one page never reaches another.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const say = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

/** Today on this computer, as yyyy-mm-dd. */
export function todayISO() {
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

/**
 * @returns {{from:string,to:string}|{error:string}} the range to use. Reversed
 * dates are put in order, and an end past the data is brought back to it.
 */
export function checkDates(from, to, min = '', max = '') {
  if (!from || !to) return { error: from || to ? 'Choose both From and To dates' : 'Choose a date first' };
  if (from > to) [from, to] = [to, from];
  if (max && from > max) return { error: `No data after ${say(max)}. Choose an earlier date.` };
  if (min && to < min) return { error: `No data before ${say(min)}. Choose a later date.` };
  return { from: min && from < min ? min : from, to: max && to > max ? max : to };
}
