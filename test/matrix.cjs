// Test-only adapter. The SQL oracle supplies raw times, values and cutoffs.
"use strict";
const { readFileSync } = require("node:fs");
const T = require("../src/tables.js");
const R = require("../src/replay.js");
const { events, history, ticks } = JSON.parse(readFileSync(0, "utf8"));
function table(rows) {
  return T.makeTable(rows[0], rows.slice(1), "comma");
}
const e = table(events),
  h = table(history);
function model(mode) {
  return R.plan(R.prepare(e, h, { mode, numeric: true }));
}
const r = model("revision"),
  v = model("value");
const result = ticks.map((lag) => {
  const a = R.snapshot(r, lag),
    b = R.snapshot(v, lag);
  const rows = a.selected.map((rev, i) => {
    const matches = (m) => m.solution.sets[i].some(([x, y]) => x <= lag && lag < y);
    return [rev?.id ?? "", Number(matches(r)), Number(matches(v))];
  });
  return { rows, revision: a.matched, value: b.matched, amounts: a.amounts };
});
process.stdout.write(JSON.stringify(result));
