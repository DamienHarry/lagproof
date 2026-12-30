"use strict";
// Exercise the SQL exporter on conflicts with distinct numbers of rows.
const W = require("../src/windows.js"),
  O = require("../src/report.js");
const all = [0, Infinity];
const tests = [];
function push(sets, step = 1) {
  const solution = W.solve(sets, step);
  if (solution.fits) return;
  tests.push([O.proofSQL({ solution, step }), solution.proof.map((p) => p.omitAt)]);
}
push([[], [all]]);
push([[[0, 1]], [[1, Infinity]]]);
push([[[0, 280000000000000]], [[280000000000000, Infinity]]]);
for (let n = 3; n <= 40; n++) {
  const unit = W.steps[n % 4];
  push(
    Array.from({ length: n }, (_, i) =>
      i === 0
        ? [[unit, Infinity]]
        : i === n - 1
          ? [[0, i * unit]]
          : [
              [0, i * unit],
              [(i + 1) * unit, Infinity],
            ],
    ),
    unit,
  );
}
let state = 3321;
const random = (n) => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 9) % n;
while (tests.length < 200) {
  const unit = W.steps[random(4)];
  const rows = Array.from({ length: 2 + random(13) }, () => {
    const out = [];
    let a = 0;
    for (let i = random(4); i >= 0; i--) {
      a += random(11) * unit;
      out.push([a, a + unit * (1 + random(4))]);
      a = out.at(-1)[1] + unit;
    }
    if (random(3) === 0) out.at(-1)[1] = Infinity;
    return out;
  });
  push(rows, unit);
}
process.stdout.write(JSON.stringify(tests));
