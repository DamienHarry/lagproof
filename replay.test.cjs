"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const T = require("./src/tables.js");
const W = require("./src/windows.js");
const R = require("./src/replay.js");
const O = require("./src/report.js");
const parse = T.parse;
const file = (n) => parse(fs.readFileSync(path.join(__dirname, "examples", n + ".csv"), "utf8"));
const demo = (a = "events", b = "history", step = 60000) =>
  R.plan(R.prepare(file(a), file(b), { numeric: true }), step);
const rev = ["event_id", "entity", "decision_at", "used_revision"];
const value = [...rev.slice(0, 3), "used_value"];
const history = ["entity", "effective_at", "available_at", "revision", "value"];
const table = (header, rows) => T.makeTable(header, rows, "comma");
const time = (ms) => new Date(1772442000000 + ms).toISOString();
const e = (delta = 0, observed = "V") => ["E", "item", time(delta), observed];
const v = (eff = 0, known = 0, id = "V", val = "5") => ["item", time(eff), time(known), id, val];
const result = (events, versions, h = rev, opts = {}) =>
  R.prepare(table(h, events), table(history, versions), opts);
const bad = (code) => (err) =>
  err instanceof R.ReplayError && err.code === code && /[\u4e00-\u9fff]/.test(err.local(true));

test("shipping quotes reproduce the two distinct best intervals and shortest band", () => {
  const model = demo();
  const data = model.data,
    p = model.solution;
  assert.deepEqual(p.best, [
    [3600000, 7200000],
    [10800000, 14400000],
  ]);
  assert.deepEqual(p.band, { from: 7140000, to: 10800000, width: 3660000 });
  assert.deepEqual(
    p.proof.map((x) => data.rows[x.index].id),
    ["Q-104", "Q-218"],
  );
  const t0 = R.snapshot(model, 0);
  assert.deepEqual(t0.amounts, { paired: 6, replay: "108", latest: "108", net: "0", gross: "16" });
  assert.deepEqual(
    t0.selected.map((v) => v.id),
    ["S1", "X1", "I1", "L1", "C1", "B1"],
  );
  assert.deepEqual(
    data.rows.map((r) => r.top.id),
    ["S2", "X2", "I2", "L2", "C1", "B1"],
  );
  assert.deepEqual([t0.changed, t0.sameValue, t0.matched, t0.next, t0.previous], [2, 2, 4, 3600000, null]);
  const t2 = R.snapshot(model, 7200000);
  assert.deepEqual(
    [t2.amounts.replay, t2.amounts.net, t2.previous, t2.next],
    ["116", "-8", 7140000, 10800000],
  );
  assert.equal(R.snapshot(model, 7140000).matched, 5);
  assert.equal(R.snapshot(model, 10800000).matched, 5);
  assert.equal(O.check(model, t2, "common"), false);
  assert.equal(O.check(model, R.snapshot(model, 14400000), "stable"), true);
  assert.throws(() => R.snapshot(model, 1), RangeError);
});

test("a single corrected capture changes the answer and explains why 2h fails", () => {
  const model = demo("compatible");
  assert.equal(model.solution.fits, true);
  assert.deepEqual(model.solution.best, [[3600000, 7200000]]);
  assert.equal(O.check(model, R.snapshot(model, 0), "common"), true);
  assert.equal(O.check(model, R.snapshot(model, 3600000), "current"), true);
  assert.equal(O.check(model, R.snapshot(model, 7200000), "current"), false);
  assert.throws(() => O.proofSQL(model), O.ReportError);
});

test("a temporary price reversal requires three invoices to refute the join", () => {
  const model = demo("values", "changes");
  const s = model.solution;
  assert.equal(model.data.mode, "value");
  assert.deepEqual(s.sets[0], [
    [0, 3600000],
    [7200000, Infinity],
  ]);
  assert.equal(s.proof.length, 3);
  assert.deepEqual(s.band, { from: 3540000, to: 3600000, width: 60000 });
  for (const c of s.proof) {
    const snapshot = R.snapshot(model, c.omitAt);
    assert.equal(snapshot.matched, 2);
    assert.notEqual(snapshot.selected[c.index].key, model.data.rows[c.index].key);
  }
});

test("offset-normalized instants include leap day and reject ambiguous or imprecise timestamps", () => {
  assert.equal(R.timestamp("2024-02-29 23:59:59.1-05:30"), R.timestamp("2024-03-01T05:29:59.100Z"));
  assert.equal(R.timestamp("2024-02-29T23:59:59.12+14:00"), R.timestamp("2024-02-29T09:59:59.120Z"));
  for (const t of [
    "2023-02-29T00:00:00Z",
    "2024-02-30T00:00:00Z",
    "2024-04-31T00:00:00Z",
    "0000-01-01T00:00:00Z",
    "2026-03-02T24:00:00Z",
    "2026-03-02T00:00:60Z",
    "2026-03-02T09:00:00-00:00",
    "2026-03-02T09:00:00+14:01",
    "2026-03-02T09:00:00",
    "2026-03-02T09:00:00.1001Z",
    "45718.50",
    "2026-03-02",
    "yesterday",
    "",
  ])
    assert.throws(() => R.timestamp(t), bad("timestamp"));
  const first = "0001-01-01T00:00:00+14:00",
    last = "9999-12-31T23:59:59.999-14:00";
  const d = result([["e", "k", first, "v"]], [["k", first, last, "v", "x"]]);
  const p = R.plan(d, 3600000);
  assert.equal(R.snapshot(p, p.solution.best[0][0]).matched, 1);
});

test("never select an announced future rate, or an older rate published after a newer one", () => {
  const data = result([e(0, "old")], [v(1, -200, "future"), v(-1, -1, "active"), v(-10, 30, "old")]);
  const row = data.rows[0];
  assert.equal(row.reason, "shadowed");
  assert.equal(row.blocker.id, "active");
  assert.equal(R.winner(row, W.maxLag).id, "active");
  assert.deepEqual(row.windows, []);
  assert.equal(row.top.id, "active");
});
test("impossible saved revisions have distinct explanations and single-row proofs", () => {
  const cases = [
    ["neverBlank", "", [v()]],
    ["unknown", "none", [v()]],
    ["future", "V", [v(1, -20)]],
    ["expired", "V", [v(-1, -3), v(0, 0, "next")]],
    ["shadowed", "V", [v(-1, 0), v(0, 0, "newer")]],
    ["absentValue", "9", [v()]],
  ];
  for (const [reason, requested, versions] of cases) {
    const data = result([e(0, requested)], versions, reason === "absentValue" ? value : rev);
    assert.equal(data.rows[0].reason, reason);
    assert.equal(R.plan(data).solution.proof.length, 1);
    assert.equal(R.plan(data).solution.band, null);
    assert.match(O.proofSQL(R.plan(data)), /SELECT/);
  }
});
test("a subsecond revision can disappear only after projection onto a coarser grid", () => {
  const data = result([e()], [v(0, 1), v(0, 999, "new")]);
  assert.deepEqual(R.plan(data).solution.best, [[1, 999]]);
  const coarse = R.plan(data, 1000);
  assert.equal(coarse.solution.possible, 0);
  const state = R.snapshot(coarse);
  assert.equal(O.detail(coarse, state).records[0].reason, "offGrid");
  assert.equal(state.next, 1000);
  assert.equal(R.snapshot(coarse, 1000).selected[0].id, "new");
});

test("blank is an observed no-match, never a wildcard or a numeric zero", () => {
  const data = result([e(0, ""), ["B", "absent", time(0), ""]], [v(0, 20, "V", "0")], value, {
    numeric: true,
  });
  const m = R.plan(data),
    initial = R.snapshot(m);
  assert.deepEqual(m.solution.sets, [[[0, 20]], [[0, Infinity]]]);
  assert.deepEqual([initial.missing, initial.never, initial.matched, initial.amounts], [2, 1, 2, null]);
  assert.equal(O.check(m, initial, "stable"), false);
  assert.equal(O.check(m, R.snapshot(m, 20), "stable"), true);
  assert.equal(R.snapshot(m, 20).amounts.paired, 1);
});

test("without saved evidence, report hindsight changes without a common-delay verdict", () => {
  const data = result([e().slice(0, 3)], [v(0, 10)], rev.slice(0, 3));
  const model = R.plan(data),
    state = R.snapshot(model);
  assert.equal(model.solution, null);
  assert.equal(state.matched, null);
  assert.equal(O.counts(model, state).saved, null);
  assert.equal(O.detail(model, state).conflict, null);
  assert.throws(() => O.check(model, state, "common"), O.ReportError);
  assert.throws(() => O.check(model, state, "current"), O.ReportError);
});

test("decimal mode distinguishes the twelfth place beyond a 30-digit integer", () => {
  const large = "9".repeat(30);
  const data = result(
    [e(0, "+" + large + ".123456789010")],
    [v(0, -2, "V", large + ".12345678901"), v(0, 1, "T", large + ".123456789011")],
    value,
    { numeric: true },
  );
  const m = R.plan(data),
    s = R.snapshot(m);
  assert.equal(s.matched, 1);
  assert.equal(s.amounts.net, "0.000000000001");
  assert.equal(s.amounts.gross, "0.000000000001");
  assert.equal(R.format(R.decimal("-000.00")), "0");
  assert.equal(R.format(R.decimal("-1.20")), "-1.2");
  for (const x of ["NaN", "1e-3", ".1", "2.", "0.1234567890123", "0x1", "1,000", large + "9", " 4"])
    assert.throws(() => R.decimal(x), bad("decimal"));
  assert.equal(R.plan(result([e(0, "5.0")], [v()], value)).solution.possible, 0);
});

test("validation rejects ambiguous identities, ties and malformed headers without echoing values", () => {
  assert.throws(() => result([], []), bad("none"));
  assert.throws(() => result([e(), e(1)], []), bad("duplicate"));
  assert.throws(() => result([e()], [v(), v(1)]), bad("revision"));
  assert.throws(() => result([e()], [v(), v(0, 0, "other")]), bad("tie"));
  assert.throws(() => result([e()], [v(0, 0, "V", "")]), bad("value"));
  assert.throws(() => result([e(0, "A\u202e")], []), bad("identifier"));
  assert.throws(() => result([e(0, "a".repeat(129))], []), bad("identifier"));
  assert.throws(() => result([e()], [], rev, { mode: "bad" }), bad("options"));
  assert.throws(() => result([e()], [], [...rev, "used_value"]), bad("both"));
  assert.throws(
    () => R.prepare(parse("secret,decision_at\nprivate,0"), file("history")),
    (err) => bad("missing")(err) && !/private|secret/.test(err.message),
  );
  const other = v(0, 0, "other");
  other[2] = "2026-03-02T14:30:00+05:30";
  assert.throws(() => result([e()], [v(), other]), bad("tie"));
});

test("custom column names and reserved object keys stay ordinary data", () => {
  const a = parse("ID,key,time,paid\nconstructor,__proto__," + time(0) + ",5");
  const b = parse(
    "key,effective_at,available_at,revision,value\n__proto__," +
      time(0) +
      "," +
      time(0) +
      ",hasOwnProperty,5",
  );
  const map = {
    events: { event_id: "ID", entity: "key", decision_at: "time", used_value: "paid" },
    history: { entity: "key" },
  };
  const data = R.prepare(a, b, { map });
  assert.equal(data.mode, "value");
  assert.equal(data.rows[0].top.id, "hasOwnProperty");
  assert.equal(R.plan(data).solution.fits, true);
  assert.throws(
    () => R.prepare(a, b, { map: { ...map, events: { ...map.events, used_value: "other" } } }),
    bad("missing"),
  );
  assert.throws(
    () => R.prepare(a, b, { map: { ...map, events: { ...map.events, entity: "ID" } } }),
    bad("mapping"),
  );
  assert.throws(() => R.prepare(a, b, { map: JSON.parse('{"__proto__":{}}') }), bad("mapping"));
});
test("quoted UTF-8, tabs and embedded separators retain exact cells", () => {
  assert.deepEqual(parse('\ufeffid\tvalue\r\n01\t"two\t""columns"""\r\n').rows, [["01", 'two\t"columns"']]);
  assert.deepEqual(parse("a|b\n1|A, B").rows, [["1", "A, B"]]);
  assert.throws(() => T.decode(new Uint8Array([255])), T.DataError);
  for (const text of ["", "A,A", "A,B\n1", "a,b|c\n1|2", 'a,b\n2,"broken', "a\0b"])
    assert.throws(() => parse(text), T.DataError);
});

test("indexed historical snapshots agree with brute force after out-of-order backfills", () => {
  let seed = 3081;
  const next = (n) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
  for (let trial = 0; trial < 170; trial++) {
    const versions = [],
      seen = new Set();
    for (let i = 0; i < 24; i++) {
      const eff = next(16) - 5,
        known = next(18) - 6;
      if (seen.has(eff + "," + known)) continue;
      seen.add(eff + "," + known);
      versions.push({ id: "v" + i, eff, known, amount: String(next(4)) });
    }
    const events = Array.from({ length: 14 }, (_, i) => ({
      id: "e" + i,
      at: next(16) - 6,
      ver: next(8) ? "v" + next(24) : "",
      amount: next(7) ? String(next(4)) : "",
    }));
    for (const useValue of [true, false]) {
      const input = events.map((m) => [m.id, "item", time(m.at), useValue ? m.amount : m.ver]);
      const data = result(
        input,
        versions.map((m) => v(m.eff, m.known, m.id, m.amount)),
        useValue ? value : rev,
      );
      const model = R.plan(data);
      for (const [i, row] of data.rows.entries()) {
        const event = events[i];
        const ordered = versions
          .filter((v) => v.eff <= event.at)
          .sort((a, b) => b.eff - a.eff || b.known - a.known);
        const expected = [];
        for (let lag = 0; lag <= 18; lag++) {
          const hit = ordered.find((v) => v.known <= event.at + lag);
          const saved = useValue ? event.amount : event.ver;
          assert.equal(R.winner(row, lag)?.id, hit?.id);
          assert.equal(
            W.contains(model.solution.sets[i], lag),
            saved === ((useValue ? hit?.amount : hit?.id) ?? ""),
          );
          if (hit && expected.at(-1) !== hit.id) expected.push(hit.id);
        }
        assert.deepEqual(
          R.trail(row).list.map((v) => v.id),
          expected.reverse(),
        );
      }
    }
  }
});
test("rare repeated values are bounded before an unbounded join can be materialized", () => {
  const changes = Array.from({ length: 2000 }, (_, i) => v(-10, i, "V" + i, String(i % 2)));
  const events = Array.from({ length: 351 }, (_, i) => ["e" + i, "item", time(0), "0"]);
  assert.throws(() => result(events, changes, value), bad("limit"));
  for (const row of changes) row[4] = "0";
  assert.deepEqual(result(events, changes, value).rows.at(-1).windows, [[0, Infinity]]);
});
test("a long single-entity revision chain supports old, middle and final cutoffs", () => {
  const versions = Array.from({ length: 16000 }, (_, i) => v(-1, i, "ID" + i, String(i)));
  const events = Array.from({ length: 16000 }, (_, i) => ["e" + i, "item", time(-1), "ID8000"]);
  const data = result(events, versions);
  const model = R.plan(data);
  assert.deepEqual(model.solution.best, [[8001, 8002]]);
  assert.equal(R.snapshot(model, 8001).matched, 16000);
  assert.equal(R.snapshot(model, 0).missing, 16000);
  assert.equal(R.snapshot(model, 16000).selected[5000].id, "ID15999");
  assert.equal(R.trail(data.rows[5], 5, 100).list[0].id, "ID15899");
});
