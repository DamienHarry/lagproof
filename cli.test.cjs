"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parse } = require("./lagproof.cjs");
const cli = (...args) =>
  spawnSync(process.execPath, ["lagproof.cjs", ...args], {
    cwd: __dirname,
    encoding: "utf8",
    timeout: 10000,
  });
const events = "examples/events.csv",
  history = "examples/history.csv",
  book = "examples/shipping.xlsx";
const args = [events, history];
const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lagproof-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return (name, content) => {
    const p = path.join(dir, name);
    fs.writeFileSync(p, content);
    return p;
  };
};

test("shipped CSV, single workbook, two sheets and mixed inputs produce identical counts", () => {
  const expected = cli(...args, "--decimal");
  assert.equal(expected.status, 0);
  assert.deepEqual(JSON.parse(expected.stdout).saved, {
    matched: 4,
    individuallyPossible: 6,
    maximumMatched: 5,
    bestWindows: 2,
    common: false,
    conflictRows: 2,
  });
  for (const source of [
    [book],
    [book, book, "--events-sheet", "Events", "--history-sheet", "History"],
    [events, book, "--history-sheet", "History"],
    [book, history, "--events-sheet", "Events"],
  ]) {
    const out = cli(...source, "--decimal");
    assert.equal(out.status, 0);
    assert.equal(out.stdout, expected.stdout);
    assert.equal(out.stderr, "");
  }
});

test("common, current and stable answer different questions and have separate failure codes", () => {
  const ok = ["examples/compatible.csv", history];
  assert.equal(cli(...args, "--require", "common").status, 1);
  assert.equal(cli(...ok, "--require", "common").status, 0);
  assert.equal(cli(...ok, "--require", "current").status, 1);
  assert.equal(cli(...ok, "--lag", "90m", "--require", "current").status, 0);
  assert.equal(cli(...ok, "--lag", "90m", "--require", "stable").status, 1);
  assert.equal(cli(...args, "--lag", "4h", "--require", "stable").status, 0);
  assert.equal(cli(...args, "--mode", "none", "--require", "current").status, 2);
  assert.equal(cli(...ok, "--format", "proof").status, 2);
  assert.match(cli("--help").stdout, /--require/);
});

test("JSON detail uses source row numbers and exact paired totals. Counts withhold them", () => {
  const flags = ["--decimal", "--lag", "90m", "--step", "m"];
  const c = cli(...args, ...flags);
  const out = cli(...args, ...flags, "--format", "report");
  assert.equal(out.status, 0);
  const saved = JSON.parse(out.stdout);
  assert.deepEqual(saved.counts, JSON.parse(c.stdout));
  assert.equal(saved.records[0].eventRecord, 2);
  assert.equal(saved.records[0].atDelayHistoryRecord, 2);
  assert.equal(saved.records[0].hindsightHistoryRecord, 8);
  assert.deepEqual(saved.records[1].windows, [[10800000, null]]);
  assert.equal(saved.pairedAmounts.gross, "16");
  assert.equal(saved.narrowestInclusiveBandMs.width, 3660000);
  assert.doesNotMatch(c.stdout, /eventRecord|pairedAmounts|othersMatchAtMs|narrowest/);
  assert.doesNotMatch(c.stdout + out.stdout, /Q-104|Standard|S1|2026-03|Q-218|Express/);
});

test("SQL contains relative windows, no input text, and can be redirected on failure", () => {
  const out = cli(
    "examples/values.csv",
    "examples/changes.csv",
    "--format",
    "proof",
    "--require",
    "common",
  );
  assert.equal(out.status, 1);
  assert.equal(out.stderr, "");
  assert.match(out.stdout, /ORDER BY o.alias_id;/);
  assert.doesNotMatch(out.stdout, /INV-|East|North|West|E1|2026-04|13\.00/);
});

test("map nonstandard UTF-8 fields and never include pasted text in diagnostics", (t) => {
  const write = tmp(t);
  const csv = write(
    "private-Q1.csv",
    "流水号\tentity\t时刻\t实际\n敏感信息\tStandard\t2026-03-02T09:00:00Z\tS1\n",
  );
  const mapping = write(
    "columns.json",
    JSON.stringify({ events: { event_id: "流水号", decision_at: "时刻", used_revision: "实际" } }),
  );
  const good = cli(csv, history, "--map", mapping, "--require", "current");
  assert.equal(good.status, 0);
  assert.equal(JSON.parse(good.stdout).saved.maximumMatched, 1);
  const invalid = write("invalid-private.csv", "event_id,entity,decision_at\nsecret,Standard,not-a-date\n");
  for (const options of [
    [csv, history],
    [invalid, history],
    [csv, history, "--map", csv],
    [book, "--events-sheet", "secret"],
    [events, "never-private.csv"],
  ]) {
    const x = cli(...options);
    assert.equal(x.status, 2);
    assert.equal(x.stdout, "");
    assert.doesNotMatch(x.stderr, /敏感|流水|secret|private|Standard|not-a-date/);
  }
});

test("reject invalid inputs before auditing and parse day or minute units without coercion", () => {
  for (const extra of [
    ["--lag", "-1s"],
    ["--lag", "1.2m"],
    ["--lag", "1"],
    ["--lag", "1s", "--step", "m"],
    ["--lag", "999999999999999d"],
    ["--decimal", "--decimal"],
    ["--require", "maybe"],
    ["--step", "constructor"],
    ["--separator", "semicolon", "--separator", "tab"],
    ["--format", "html"],
    ["--out", "file"],
    ["--lag"],
  ])
    assert.throws(() => parse([...args, ...extra]));
  assert.equal(parse([...args, "--lag", "3d"]).opts.delay, 259200000);
  assert.equal(parse([...args, "--lag", "15m"]).opts.delay, 900000);
  assert.throws(() => parse([events]));
  assert.throws(() => parse([book, "--separator", "auto"]));
  assert.equal(cli(...args, "--history-sheet", "Unknown").status, 2);
  assert.equal(cli(events, book).status, 2);
});
