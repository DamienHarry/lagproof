"use strict";
const fs = require("node:fs");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
const read = (file) => fs.readFileSync(join(__dirname, file), "utf8").replace(/\r\n/g, "\n").trimEnd();
const digest = (value, encoding = "base64") => createHash("sha256").update(value).digest(encoding);
function build() {
  const xml = read("vendor/xml.js");
  if (digest(xml + "\n", "hex") !== "2d0c5f8d6e34e054f7a9edfaaea1804b5ad3529c0d417fef173a040aaed9048e")
    throw Error("The reviewed XML bundle changed. Check THIRD_PARTY.md.");
  const fixtures = {};
  for (const name of ["events", "history", "values", "changes", "compatible"])
    fixtures[name] = read("examples/" + name + ".csv");
  fixtures.workbook = fs.readFileSync(join(__dirname, "examples/shipping.xlsx")).toString("base64");
  const sources = ["tables", "archive", "workbook", "windows", "replay", "report", "app", "import"];
  const css = "\n" + read("src/style.css") + "\n";
  const script =
    "\n" +
    [
      "/*\n" + read("LICENSE") + "\n*/",
      '"use strict";',
      xml,
      "const fixtures=" + JSON.stringify(fixtures).replaceAll("<", "\\u003c") + ";",
      ...sources.map((s) => read("src/" + s + ".js")),
    ].join("\n") +
    "\n";
  if (/<\/script/i.test(script) || /<\/style/i.test(css)) throw Error("Unexpected closing tag.");
  const tokens = { CSS: css, JS: script, CSSHASH: digest(css), JSHASH: digest(script) };
  const page =
    read("src/index.html").replace(/@@([A-Z]+)@@/g, (_k, name) => {
      if (!Object.hasOwn(tokens, name)) throw Error("Unknown template token.");
      return tokens[name];
    }) + "\n";
  if (Buffer.byteLength(page) > 512 * 1024) throw Error("Keep the portable page within 512 KiB.");
  return page;
}
if (require.main === module) {
  const page = build();
  if (process.argv.length === 2) {
    fs.writeFileSync(join(__dirname, "index.html"), page);
    console.log("Wrote index.html · " + Buffer.byteLength(page) + " bytes");
  } else if (process.argv.length === 3 && process.argv[2] === "--check") {
    if (page !== read("index.html") + "\n") throw Error("Run node build.cjs to refresh index.html.");
    console.log("Verified the offline page and embedded XML reader.");
  } else throw Error("Use node build.cjs [--check].");
}
module.exports = build;
