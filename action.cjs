"use strict";
const fs = require("node:fs"),
  path = require("node:path");
const { parse, audit } = require("./lagproof.cjs");
const O = require("./src/report.js");
// Workspace containment adapted from OmitMap. See THIRD_PARTY.md.
// A stable checkout is assumed. Do not accept absolute paths, Windows
// device names, '..', symlinks or special files in workspace input paths.
function within(root, relative) {
  if (!relative || /[:\x00-\x1f\x7f]/.test(relative) || /^[\\/]/.test(relative)) throw Error("PATH");
  let file = root;
  for (const part of relative.split(/[\\/]/)) {
    if (part === ".") continue;
    if (!part || /[. ]$/.test(part) || /^(?:con|aux|prn|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part))
      throw Error("PATH");
    file = path.join(file, part);
    if (fs.lstatSync(file).isSymbolicLink()) throw Error("PATH");
  }
  const link = path.relative(root, fs.realpathSync(file));
  if (!link || path.isAbsolute(link) || link.split(path.sep)[0] === ".." || !fs.statSync(file).isFile())
    throw Error("PATH");
  return file;
}

function markdown(out, c, rule, zh) {
  const t = (en, cn) => (zh ? cn : en);
  const lines = [
    "## LagProof · " + (out.pass ? t("Passed", "通过") : t("Review needed", "需要复核")),
    "",
    t("Rule", "检查") +
      " \u0060" +
      rule +
      "\u0060 · " +
      t("mode", "模式") +
      " \u0060" +
      c.mode +
      "\u0060 · " +
      t("delay", "延迟") +
      " " +
      c.delayMs +
      " ms · " +
      t("grid", "步长") +
      " " +
      c.gridMs +
      " ms",
    "",
    "| " + t("Measure", "指标") + " | " + t("Rows", "行数") + " |",
    "| --- | ---: |",
  ];
  for (const [key, desc] of [
    ["events", t("Events", "事件")],
    ["current_misses", t("Disagree at this delay", "当前延迟不吻合")],
    ["minimum_misses", t("Fewest disagreements at any fixed delay", "统一延迟下最少不吻合")],
    ["unreachable", t("Never reproducible", "单独也无法复现")],
    ["revised", t("Revision or presence differs from hindsight", "与事后版本或匹配状态不同")],
  ])
    if (out[key] !== "") lines.push("| " + desc + " | " + out[key] + " |");
  return lines.join("\n") + "\n";
}

async function run(env) {
  const root = fs.realpathSync(env.GITHUB_WORKSPACE);
  const input = (key) => env["INPUT_" + key] ?? "";
  function flag(key, fallback) {
    const value = env["INPUT_" + key] ?? fallback;
    if (value !== "true" && value !== "false") throw Error("BOOLEAN");
    return value === "true";
  }
  const enforce = flag("ENFORCE", "true");
  const rule = input("REQUIRE") || "common",
    lang = input("LANGUAGE") || "en";
  if (!["en", "zh-CN"].includes(lang) || !env.GITHUB_OUTPUT || !env.GITHUB_STEP_SUMMARY)
    throw Error("INPUTS");
  const args = [within(root, input("EVENTS"))];
  if (input("HISTORY")) args.push(within(root, input("HISTORY")));
  if (input("MAP")) args.push("--map", within(root, input("MAP")));
  for (const key of ["EVENTS_SHEET", "HISTORY_SHEET", "STEP", "LAG", "MODE"]) {
    if (input(key)) args.push("--" + key.toLowerCase().replace("_", "-"), input(key));
  }
  if (flag("DECIMAL", "false")) args.push("--decimal");
  args.push("--require", rule);
  const { files, opts } = parse(args);
  const { model, state } = await audit(files, opts);
  const c = O.counts(model, state);
  const v = {
    pass: O.check(model, state, rule),
    events: c.events,
    current_misses: c.saved ? c.events - c.saved.matched : "",
    minimum_misses: c.saved ? c.events - c.saved.maximumMatched : "",
    unreachable: c.saved ? c.events - c.saved.individuallyPossible : "",
    revised: c.hindsight.valueChanged + c.hindsight.revisionOnly + c.hindsight.lateFirstMatch,
  };
  fs.appendFileSync(env.GITHUB_STEP_SUMMARY, markdown(v, c, rule, lang === "zh-CN"), "utf8");
  fs.appendFileSync(
    env.GITHUB_OUTPUT,
    Object.entries(v)
      .map(([k, x]) => k + "=" + x + "\n")
      .join(""),
    "utf8",
  );
  if (!v.pass) {
    console.log(
      "::" + (enforce ? "error" : "warning") + "::LagProof condition failed. See the step summary.",
    );
    if (enforce) return 1;
  }
  return 0;
}
if (require.main === module)
  run(process.env)
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.error(
        "::error::LagProof could not audit these inputs. Check local paths, columns, timestamps and options.",
      );
      process.exitCode = 2;
    });
module.exports = { within, run };
