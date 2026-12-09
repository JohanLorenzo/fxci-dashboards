import assert from "node:assert/strict";
import {describe, test} from "node:test";
import {barAt, countSteps, packRows} from "../../src/_rows.js";

const bar = (name, start, end) => ({name, start, end});
const names = (rows) => rows.map((row) => row.map(({name}) => name));

describe("packRows", () => {
  test("puts bars that do not overlap in the same row", () => {
    assert.deepEqual(names(packRows([bar("a", 0, 10), bar("b", 20, 30), bar("c", 40, 50)])), [["a", "b", "c"]]);
  });

  test("puts a bar that begins when another ends in its row, as they are not at once", () => {
    assert.deepEqual(names(packRows([bar("a", 0, 10), bar("b", 10, 20)])), [["a", "b"]]);
  });

  test("puts a bar that overlaps another in a row of its own", () => {
    assert.deepEqual(names(packRows([bar("a", 0, 10), bar("b", 5, 15)])), [["a"], ["b"]]);
  });

  test("takes the first row that is free, so the lowest rows are the fullest", () => {
    const rows = packRows([bar("a", 0, 100), bar("b", 1, 5), bar("c", 2, 50), bar("d", 6, 10), bar("e", 60, 70)]);
    assert.deepEqual(names(rows), [["a"], ["b", "d", "e"], ["c"]]);
  });

  test("takes as many rows as the most bars there are at once", () => {
    const bars = [bar("a", 0, 10), bar("b", 2, 4), bar("c", 3, 12), bar("d", 5, 8), bar("e", 11, 20)];
    assert.equal(packRows(bars).length, 3);
  });

  test("does not depend on the order of the bars, nor change them", () => {
    const bars = [bar("c", 30, 40), bar("a", 0, 10), bar("b", 5, 35)];
    assert.deepEqual(names(packRows(bars)), [["a", "c"], ["b"]]);
    assert.deepEqual(bars.map(({name}) => name), ["c", "a", "b"]);
  });

  test("is no rows for no bars", () => {
    assert.deepEqual(packRows([]), []);
  });

  test("reads the times the way it is told to", () => {
    const rows = packRows([{from: 0, to: 10, name: "a"}, {from: 5, to: 9, name: "b"}], {startOf: (item) => item.from, endOf: (item) => item.to});
    assert.deepEqual(names(rows), [["a"], ["b"]]);
  });
});

describe("barAt", () => {
  const row = [bar("a", 10, 20), bar("b", 30, 40), bar("c", 60, 70)];
  const nameAt = (time, reach = 0) => barAt(row, time, reach)?.name ?? null;

  test("finds the bar the time is in, ends included", () => {
    assert.equal(nameAt(10), "a");
    assert.equal(nameAt(15), "a");
    assert.equal(nameAt(20), "a");
    assert.equal(nameAt(35), "b");
    assert.equal(nameAt(70), "c");
  });

  test("finds nothing between bars, nor before the first or after the last", () => {
    assert.equal(nameAt(25), null);
    assert.equal(nameAt(5), null);
    assert.equal(nameAt(80), null);
  });

  test("finds the nearest bar that is within reach of the time", () => {
    assert.equal(nameAt(23, 3), "a");
    assert.equal(nameAt(27, 3), "b");
    assert.equal(nameAt(25, 5), "a");
    assert.equal(nameAt(5, 5), "a");
    assert.equal(nameAt(80, 10), "c");
    assert.equal(nameAt(24, 3), null);
  });

  test("finds nothing in an empty row", () => {
    assert.equal(barAt([], 5, 100), null);
  });
});

describe("countSteps", () => {
  const steps = (bars, from, to) => countSteps(bars, {from, to}).map(({time, count}) => [time, count]);

  test("counts the bars going on, at each moment the number changes", () => {
    assert.deepEqual(steps([bar("a", 10, 30), bar("b", 20, 40)], 0, 50), [[0, 0], [10, 1], [20, 2], [30, 1], [40, 0], [50, 0]]);
  });

  test("does not count a bar that ends when another begins as at once with it", () => {
    assert.deepEqual(steps([bar("a", 10, 20), bar("b", 20, 30)], 0, 40), [[0, 0], [10, 1], [20, 1], [30, 0], [40, 0]]);
  });

  test("starts from what is going on at the beginning of the range", () => {
    assert.deepEqual(steps([bar("a", -10, 15), bar("b", 5, 30), bar("c", -5, 5)], 0, 20), [[0, 2], [5, 2], [15, 1], [20, 1]]);
  });

  test("counts a bar that begins at the start of the range", () => {
    assert.deepEqual(steps([bar("a", 0, 10)], 0, 20), [[0, 1], [10, 0], [20, 0]]);
  });

  test("leaves out what happens after the range", () => {
    assert.deepEqual(steps([bar("a", 10, 100)], 0, 50), [[0, 0], [10, 1], [50, 1]]);
  });

  test("gives one point for each moment, however many bars begin or end then", () => {
    assert.deepEqual(steps([bar("a", 10, 20), bar("b", 10, 20), bar("c", 10, 30)], 0, 40), [[0, 0], [10, 3], [20, 1], [30, 0], [40, 0]]);
  });

  test("is zero throughout for no bars", () => {
    assert.deepEqual(steps([], 0, 10), [[0, 0], [10, 0]]);
  });
});
