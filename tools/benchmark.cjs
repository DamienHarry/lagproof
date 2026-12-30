/* Offline stress case. One hundred thousand decisions see the same long
   revision history. A full pairwise join would have ten billion candidates. */
"use strict";
const { performance } = require("node:perf_hooks");
const assert = require("node:assert/strict");
const R = require("../src/replay.js");
const T = require("../src/tables.js");
const n = 100000,
  instant = Date.UTC(2026, 0, 1),
  at = new Date(instant).toISOString();
const events = ["event_id,entity,decision_at,used_revision"];
const history = ["entity,effective_at,available_at,revision,value"];
for (let i = 0; i < n; i++) {
  const rev = "R" + i;
  events.push("E" + i + ",K," + at + "," + rev);
  history.push("K," + at + "," + new Date(instant + i).toISOString() + "," + rev + "," + i);
}
const files = [events.join("\n"), history.join("\n")];
const t = performance.now();
const data = R.prepare(T.parse(files[0]), T.parse(files[1]), { numeric: true });
const indexed = performance.now();
const plan = R.plan(data);
const solved = performance.now();
const snap = R.snapshot(plan, 43123);
const ready = performance.now();
assert.equal(plan.solution.peak, 1);
assert.equal(plan.solution.possible, n);
assert.deepEqual(plan.solution.best, [[0, Infinity]]);
assert.deepEqual(plan.solution.band, { from: 0, to: 99999, width: 99999 });
assert.equal(snap.matched, 1);
assert.equal(snap.amounts.net, "5687600000");
console.log(
  JSON.stringify(
    {
      node: process.version,
      events: n,
      revisions: n,
      sourceBytes: files.map((x) => Buffer.byteLength(x)),
      parseAndIndexMs: Math.round(indexed - t),
      solveMs: Math.round(solved - indexed),
      snapshotMs: Math.round(ready - solved),
      peakRssKiB: process.resourceUsage().maxRSS,
    },
    null,
    2,
  ),
);
