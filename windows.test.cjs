"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const W = require("./src/windows.js");
const all = [0, Infinity];
const hours = 3600000;
const h = (n) => n * hours;
function random(seed) {
  return (n) => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 7) % n;
}
const fits = (row, x) => row.some(([a, b]) => a <= x && x < b);

test("exclusive end and earliest start at the same instant never overlap", () => {
  const s = W.solve([[[0, h(2)]], [[h(2), Infinity]], [all]], 60000);
  assert.equal(s.fits, false);
  assert.deepEqual(s.best, [all]);
  assert.equal(s.peak, 2);
  assert.deepEqual(s.band, { from: h(2) - 60000, to: h(2), width: 60000 });
  assert.equal(W.pick(s.sets[0], h(2), h(3)), null);
  assert.equal(W.pick(s.sets[1], h(2), h(2)), h(2));
});

test("all maximizers survive, with the shortest possible spread on each grid", () => {
  const rows = [[[0, h(2)]], [[h(3), Infinity]], [[h(1), Infinity]], [[0, h(4)]], [all], [all]];
  for (const step of W.steps) {
    const p = W.solve(rows, step);
    assert.equal(p.peak, 5);
    assert.deepEqual(p.best, [
      [h(1), h(2)],
      [h(3), h(4)],
    ]);
    assert.deepEqual(p.band, { from: h(2) - step, to: h(3), width: h(1) + step });
    assert.deepEqual(p.proof, [
      { index: 0, omitAt: h(3) },
      { index: 1, omitAt: 0 },
    ]);
  }
});

test("three pairwise-compatible receipts can rule out every fixed delay", () => {
  const rows = [
    [
      [0, 1],
      [2, Infinity],
    ],
    [[0, 2]],
    [[1, Infinity]],
    [all],
    [[1, Infinity]],
  ];
  const p = W.solve(rows);
  assert.equal(p.peak, 4);
  assert.deepEqual(p.proof, [
    { index: 0, omitAt: 1 },
    { index: 1, omitAt: 2 },
    { index: 2, omitAt: 0 },
  ]);
  assert.deepEqual(p.best, [[1, Infinity]]); // fifth row duplicates the third one
  assert.deepEqual(W.solve(rows.slice(0, 3)).best, [all]);
});

test("snapping can close a gap or erase a whole row", () => {
  const rows = [
    [[10, 20]],
    [
      [0, 19],
      [30, Infinity],
    ],
  ];
  assert.equal(W.solve(rows).fits, true);
  assert.deepEqual(W.solve(rows, 1000).sets, [[], [all]]);
  assert.equal(W.solve(rows, 1000).band, null);
  assert.deepEqual(W.solve([[], [], []]).best, [all]);
  assert.deepEqual(
    W.solve(
      [
        [
          [999, 1000],
          [1001, 2000],
        ],
      ],
      1000,
    ).sets,
    [[]],
  );
  assert.deepEqual(
    W.solve(
      [
        [
          [999, 1001],
          [2000, 2001],
        ],
      ],
      1000,
    ).sets,
    [[[1000, 3000]]],
  );
});
test("reject arbitrary or unsafe delays and empty collections", () => {
  for (const value of [-1, 1.1, Infinity, NaN, Number.MAX_SAFE_INTEGER, "0", null])
    assert.throws(() => W.checkLag(value), RangeError);
  assert.throws(() => W.checkLag(59999, 60000), RangeError);
  assert.throws(() => W.solve([]), RangeError);
  assert.throws(() => W.solve([[all]], 17), RangeError);
});

test("2,400 generated families checked against every grid point, band, and proof omission", () => {
  const next = random(34119);
  for (let trial = 0; trial < 2400; trial++) {
    const step = W.steps[next(4)],
      n = 1 + next(12),
      len = 2 + next(14);
    const rows = Array.from({ length: n }, () => {
      const input = [];
      let active = false;
      for (let k = 0; k < len; k++) {
        if (next(4) === 0) continue;
        const t = k * step + next(step);
        if (!active) input.push([t, Infinity]);
        else input.at(-1)[1] = t;
        active = !active;
      }
      return input;
    });
    const times = Array.from({ length: len + 1 }, (_, i) => i * step);
    const matrix = times.map((t) => rows.map((r) => fits(r, t)));
    const scores = matrix.map((line) => line.filter(Boolean).length);
    const max = Math.max(...scores);
    const p = W.solve(rows, step);
    assert.equal(p.peak, max);
    assert.equal(p.possible, rows.filter((_, i) => matrix.some((m) => m[i])).length);
    assert.equal(p.fits, p.proof.length === 0);
    assert.equal(p.fits, max === n);
    assert.deepEqual(
      times.map((t) => fits(p.best, t)),
      scores.map((s) => s === max),
    );
    assert.equal(new Set(p.proof.map((c) => c.index)).size, p.proof.length);
    if (!p.fits) {
      for (const line of matrix) assert.ok(p.proof.some(({ index }) => !line[index]));
      for (const c of p.proof) {
        assert.ok(times.includes(c.omitAt));
        for (const x of p.proof) assert.equal(fits(rows[x.index], c.omitAt), c.index !== x.index);
      }
    }
    let expected = null;
    for (let a = 0; a < times.length; a++)
      for (let b = a; b < times.length; b++) {
        const width = times[b] - times[a];
        if (expected && expected.width <= width) break;
        if (rows.every((_, j) => matrix.slice(a, b + 1).some((m) => m[j]))) {
          expected = { from: times[a], to: times[b], width };
          break;
        }
      }
    assert.deepEqual(p.band, expected);
    for (let i = 0; i < rows.length; i++) {
      assert.deepEqual(
        times.map((t) => W.contains(p.sets[i], t)),
        matrix.map((m) => m[i]),
      );
      if (p.band)
        assert.equal(
          W.pick(p.sets[i], p.band.from, p.band.to),
          times.find((t) => p.band.from <= t && t <= p.band.to && fits(rows[i], t)),
        );
    }
  }
});

test("6,000 mutually necessary rows retain all single-removal witnesses", () => {
  const n = 6000;
  const rows = Array.from({ length: n }, (_, i) =>
    i === 0
      ? [[1, Infinity]]
      : i === n - 1
        ? [[0, i]]
        : [
            [0, i],
            [i + 1, Infinity],
          ],
  );
  const p = W.solve(rows);
  assert.equal(p.peak, n - 1);
  assert.deepEqual(p.best, [all]);
  assert.equal(p.proof.length, n);
  assert.ok(p.proof.every(({ index, omitAt }, i) => i === index && index === omitAt));
});
