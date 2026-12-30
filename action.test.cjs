"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { within } = require("./action.cjs");

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lp-action-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const work = path.join(tmp, "directory with spaces");
  fs.mkdirSync(work);
  for (const file of ["events.csv", "history.csv", "compatible.csv", "shipping.xlsx"])
    fs.copyFileSync(path.join(__dirname, "examples", file), path.join(work, file));
  const step = path.join(tmp, "step.md"),
    out = path.join(tmp, "outputs");
  const invoke = (options = {}) => {
    fs.writeFileSync(step, "");
    fs.writeFileSync(out, "");
    const input = {
      EVENTS: "events.csv",
      HISTORY: "history.csv",
      ...options,
    };
    const env = { GITHUB_WORKSPACE: work, GITHUB_STEP_SUMMARY: step, GITHUB_OUTPUT: out };
    if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
    for (const [k, v] of Object.entries(input)) env["INPUT_" + k] = v;
    const p = spawnSync(process.execPath, ["action.cjs"], {
      cwd: __dirname,
      env,
      encoding: "utf8",
      timeout: 10000,
    });
    const summary = fs.readFileSync(step, "utf8"),
      entries = fs.readFileSync(out, "utf8");
    assert.doesNotMatch(
      summary + entries + p.stderr + p.stdout,
      /Q-104|Q-218|Standard|Express|events\.csv|2026-03|private-field|workbook-name|private-file/,
    );
    for (const item of entries.trim().split("\n").filter(Boolean))
      assert.match(item, /^[a-z_]+=(?:true|false|\d*)$/);
    return { code: p.status, summary, entries, console: p.stdout + p.stderr };
  };
  return { work, invoke };
}
test("Action emits number-only counts, fails the default rule, and can warn without blocking", (t) => {
  const { invoke } = fixture(t);
  const run = invoke();
  assert.equal(run.code, 1);
  assert.equal(
    run.entries,
    "pass=false\nevents=6\ncurrent_misses=2\nminimum_misses=1\nunreachable=0\nrevised=4\n",
  );
  assert.match(run.summary, /Fewest disagreements/);
  const soft = invoke({ ENFORCE: "false", LANGUAGE: "zh-CN", STEP: "m", LAG: "60m", DECIMAL: "true" });
  assert.equal(soft.code, 0);
  assert.match(soft.console, /::warning::/);
  assert.match(soft.summary, /需要复核/);
  assert.match(soft.entries, /current_misses=1/);
});

test("Action supports Excel, non-default mappings, compatible captures and hindsight checks", (t) => {
  const { invoke, work } = fixture(t);
  assert.equal(invoke({ EVENTS: "shipping.xlsx", HISTORY: "", REQUIRE: "stable", LAG: "4h" }).code, 0);
  assert.equal(invoke({ EVENTS: "compatible.csv", REQUIRE: "current", LAG: "60m" }).code, 0);
  const direct = invoke({ MODE: "none", REQUIRE: "stable", LAG: "5h" });
  assert.equal(direct.code, 0);
  assert.match(direct.entries, /minimum_misses=\n/);
  fs.writeFileSync(
    path.join(work, "field map.json"),
    JSON.stringify({ events: { event_id: "private-field" } }),
  );
  const renamed = fs
    .readFileSync(path.join(work, "compatible.csv"), "utf8")
    .replace("event_id", "private-field");
  fs.writeFileSync(path.join(work, "renamed.csv"), renamed);
  assert.equal(invoke({ EVENTS: "renamed.csv", MAP: "field map.json" }).code, 0);
});

test("invalid inputs fail even when enforcement is off, with no partial outputs", (t) => {
  const { invoke } = fixture(t);
  for (const options of [
    { EVENTS: "../private-file" },
    { EVENTS: "" },
    { HISTORY: "missing-private-file" },
    { EVENTS: "shipping.xlsx", HISTORY: "", EVENTS_SHEET: "workbook-name" },
    { REQUIRE: "common\nprivate-field" },
    { STEP: "days" },
    { LANGUAGE: "private-field" },
    { DECIMAL: "yes" },
    { MODE: "none" },
  ]) {
    const r = invoke({ ...options, ENFORCE: "false" });
    assert.equal(r.code, 2);
    assert.equal(r.entries + r.summary, "");
    assert.match(r.console, /::error::/);
  }
});
test("only regular workspace files without parent components are accepted", (t) => {
  const { work } = fixture(t);
  const root = fs.realpathSync(work);
  assert.equal(within(root, "./events.csv"), path.join(root, "events.csv"));
  for (const key of [
    "..",
    "../events.csv",
    "C:/events.csv",
    "/events.csv",
    "events.csv.",
    "aux.csv",
    "..\\history.csv",
    ".",
    "events.csv:other",
    "/",
  ])
    assert.throws(() => within(root, key));
  if (process.platform !== "win32") {
    fs.symlinkSync("events.csv", path.join(work, "shortcut.csv"));
    assert.throws(() => within(root, "shortcut.csv"));
  }
});
