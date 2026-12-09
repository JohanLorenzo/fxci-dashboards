// Bars on a time axis that are laid out in rows, so that no two bars of a row overlap, and
// how many of them are going on at each moment. Free of imports, so the unit tests can load it.

const START = (bar) => bar.start;
const END = (bar) => bar.end;

// Each bar goes to the first row that is free when it begins. That takes as many rows as the
// most bars there are at once, and the lowest rows are the fullest. Each row is in the order
// of its bars in time.
export function packRows(bars, {startOf = START, endOf = END} = {}) {
  const rows = [];
  const freeAt = [];
  for (const bar of [...bars].sort((a, b) => startOf(a) - startOf(b))) {
    let index = freeAt.findIndex((free) => free <= startOf(bar));
    if (index === -1) {
      index = rows.length;
      rows.push([]);
      freeAt.push(0);
    }
    rows[index].push(bar);
    freeAt[index] = endOf(bar);
  }
  return rows;
}

// The bar of a row that `time` is in, or the nearest one that is within `reach` of it.
export function barAt(row, time, reach, {startOf = START, endOf = END} = {}) {
  let low = 0;
  let high = row.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (startOf(row[middle]) <= time) low = middle + 1;
    else high = middle;
  }
  const before = row[low - 1];
  const after = row[low];
  const gapBefore = before ? Math.max(0, time - endOf(before)) : Infinity;
  const gapAfter = after ? startOf(after) - time : Infinity;
  if (Math.min(gapBefore, gapAfter) > reach) return null;
  return gapBefore <= gapAfter ? before : after;
}

// How many bars are going on from `from` to `to`, as the points where that number changes. A
// bar that ends when another begins is not going on at the same time as it.
export function countSteps(bars, {from, to, startOf = START, endOf = END}) {
  const changes = bars.flatMap((bar) => [[startOf(bar), 1], [endOf(bar), -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const steps = [];
  let count = 0;
  let before = 0;
  for (const [time, change] of changes) {
    count += change;
    if (time <= from) before = count;
    else if (time < to) {
      if (steps.length && steps.at(-1).time === time) steps.at(-1).count = count;
      else steps.push({time, count});
    }
  }
  return [{time: from, count: before}, ...steps, {time: to, count: steps.length ? steps.at(-1).count : before}];
}
