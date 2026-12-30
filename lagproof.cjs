#!/usr/bin/env node
/* LagProof • MIT, Node 22+. No network or package installation. */
"use strict";
const fs = require("node:fs");
const T = require("./src/tables.js");
const Book = require("./src/workbook.js");
const R = require("./src/replay.js");
const W = require("./src/windows.js");
const Out = require("./src/report.js");
const help = `LagProof   |   Replay a saved time-based join

  node lagproof.cjs events.csv history.csv [options]
  node lagproof.cjs shipping.xlsx [--events-sheet Events --history-sheet History]

Options
  --mode auto|revision|value|none   Choose evidence. Default detects the saved column
  --decimal                         Compare exact decimals and total paired amounts
  --map file.json                   Map canonical fields to existing headers
  --separator auto|comma|tab|semicolon|pipe
  --events-sheet name               Select the events sheet in an XLSX file
  --history-sheet name              Select the history sheet in an XLSX file
  --lag 90m                         Delay at replay (0 or an integer with ms, s, m, h, d)
  --step ms|s|m|h                   Allowed grid. Default ms, no rounding of inputs
  --format counts|report|proof      JSON counts, detailed JSON or conflict SQL
  --require common|current|stable    Exit 1 when the chosen condition fails
  --help                            Show usage

common    Some grid delay reproduces every saved entry
current   The selected delay reproduces every saved entry
stable    The selected revision equals hindsight on every row, including blanks

Default exit 0 on a valid audit, even with conflicts. Invalid input exits 2.
Counts omit row identifiers, amounts and source dates. Review exports before sharing.
`;
const unit = Object.freeze({ ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 });
class Usage extends Error {}
function need(ok, message) {
  if (!ok) throw new Usage(message);
}
function parse(args) {
  const files = [],
    opts = Object.create(null);
  const known = [
    "mode",
    "map",
    "separator",
    "events-sheet",
    "history-sheet",
    "lag",
    "step",
    "format",
    "require",
  ];
  let positional = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (positional || !arg.startsWith("-")) {
      files.push(arg);
      continue;
    }
    if (arg === "--") {
      positional = true;
      continue;
    }
    need(arg.startsWith("--"), "Unknown option. Try --help.");
    const key = arg.slice(2);
    need(!Object.hasOwn(opts, key), "Repeated option.");
    if (key === "decimal") {
      opts.decimal = true;
      continue;
    }
    need(known.includes(key), "Unknown option. Try --help.");
    need(args[i + 1] && !args[i + 1].startsWith("--"), "Missing option value.");
    opts[key] = args[++i];
  }
  need(files.length === 1 || files.length === 2, "Use two files or one XLSX workbook.");
  const one = files.length === 1;
  if (one) {
    need(/\.xlsx$/i.test(files[0]), "A single input must be an XLSX workbook.");
    opts["events-sheet"] ??= "Events";
    opts["history-sheet"] ??= "History";
    need(opts["events-sheet"] !== opts["history-sheet"], "Use two different sheets.");
  }
  const step = opts.step ?? "ms";
  need(["ms", "s", "m", "h"].includes(step), "Use --step ms, s, m or h.");
  opts.grid = unit[step];
  const lag = opts.lag ?? "0";
  const m = /^(\d{1,15})(ms|s|m|h|d)$/.exec(lag);
  need(m || lag === "0", "Use an integer delay with units such as 30m or 1h.");
  opts.delay = m ? Number(m[1]) * unit[m[2]] : 0;
  try {
    W.checkLag(opts.delay, opts.grid);
  } catch {
    throw new Usage("Delay out of range or off the selected grid.");
  }
  opts.format ??= "counts";
  need(["counts", "report", "proof"].includes(opts.format), "Use counts, report or proof.");
  need(!opts.require || ["common", "current", "stable"].includes(opts.require), "Unknown condition.");
  need(
    !opts.separator || opts.separator === "auto" || Object.hasOwn(T.separators, opts.separator),
    "Unknown separator.",
  );
  if (files.every((path) => /\.xlsx$/i.test(path))) need(!opts.separator, "Separators apply only to text.");
  return { files, opts };
}
function bytes(path, limit = T.limits.bytes) {
  try {
    const info = fs.statSync(path);
    need(info.isFile() && info.size <= limit, "Expected a regular file within the size limit.");
    const data = fs.readFileSync(path);
    need(data.length <= limit, "Input exceeds its size limit.");
    return data;
  } catch (e) {
    if (e instanceof Usage) throw e;
    throw new Usage("Could not read a local input file.");
  }
}
function mapping(path) {
  if (!path) return {};
  try {
    return JSON.parse(T.decode(bytes(path, 64 * 1024)));
  } catch {
    throw new Usage("Use a UTF-8 JSON column map up to 64 KiB.");
  }
}
async function load(files, opts) {
  const books = new Map();
  const output = [];
  for (const [i, side] of ["events", "history"].entries()) {
    const path = files[i] ?? files[0],
      sheet = opts[side + "-sheet"];
    try {
      if (/\.xlsx$/i.test(path)) {
        if (!books.has(path)) books.set(path, await Book.open(bytes(path)));
        const book = books.get(path);
        const read = await book.read(sheet);
        if (read.hidden)
          process.stderr.write("Hidden rows or columns participate in the " + side + " table.\n");
        if (book.hiddenSheets)
          process.stderr.write("Hidden sheets excluded from the " + side + " workbook.\n");
        output.push(read.table);
      } else {
        need(!sheet, "Sheet selection applies only to XLSX files.");
        output.push(T.parse(T.decode(bytes(path)), opts.separator));
      }
    } catch (e) {
      if (e instanceof T.DataError || e instanceof Book.BookError || e instanceof Usage)
        throw new Usage(side + " input · " + e.message);
      throw e;
    }
  }
  return output;
}
async function audit(files, opts) {
  const map = mapping(opts.map);
  const [events, history] = await load(files, opts);
  const data = R.prepare(events, history, { numeric: !!opts.decimal, mode: opts.mode, map });
  const model = R.plan(data, opts.grid);
  return { model, state: R.snapshot(model, opts.delay) };
}
async function run(args) {
  if (args.length === 1 && ["-h", "--help"].includes(args[0])) {
    process.stdout.write(help);
    return 0;
  }
  const { files, opts } = parse(args);
  const { model, state } = await audit(files, opts);
  const pass = !opts.require || Out.check(model, state, opts.require);
  const result =
    opts.format === "proof"
      ? Out.proofSQL(model)
      : JSON.stringify(
          opts.format === "report" ? Out.detail(model, state) : Out.counts(model, state),
          null,
          2,
        ) + "\n";
  process.stdout.write(result);
  return pass ? 0 : 1;
}
if (require.main === module) {
  run(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((e) => {
      const safe = e instanceof Usage || e instanceof R.ReplayError || e instanceof Out.ReportError;
      process.stderr.write(
        "LagProof · " + (safe ? e.message : "Audit failed. Check the inputs and Node version.") + "\n",
      );
      process.exitCode = 2;
    });
}
module.exports = { parse, run, audit };
