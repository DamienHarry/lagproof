"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { createHash } = require("node:crypto");
const build = require("./build.cjs");
const page = readFileSync(join(__dirname, "index.html"), "utf8").replace(/\r\n/g, "\n");

test("offline document matches all source, fits 512 KiB and hashes both inline blocks", () => {
  assert.equal(page, build());
  assert.ok(Buffer.byteLength(page) < 512 * 1024);
  const tags = page.split("<title>")[0];
  assert.match(tags, /default-src 'none'/);
  assert.match(tags, /connect-src 'none'/);
  assert.doesNotMatch(tags, /unsafe-inline|unsafe-eval/);
  for (const kind of ["script", "style"]) {
    const blocks = [...page.matchAll(new RegExp("<" + kind + ">([\\s\\S]*?)</" + kind + ">", "g"))];
    assert.equal(blocks.length, 1);
    const hash = createHash("sha256").update(blocks[0][1]).digest("base64");
    assert.ok(tags.includes(kind + "-src 'sha256-" + hash + "'"));
  }
  assert.doesNotMatch(
    page,
    /<script [^>]*src=|<link [^>]*rel="stylesheet"|<iframe|<(?:img|audio|video)[^>]*src="https?:/i,
  );
  for (const token of [
    "saxes 6.0.0",
    "xmlchars 2.2.0",
    "Isaac Z. Schlueter and Contributors",
    "2026 DamienHarry",
  ])
    assert.ok(page.includes(token));
});

test("all static controls and icon symbols have distinct IDs", () => {
  const markup = page.split("</head>")[1].split("<script>")[0];
  const ids = [...markup.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, id] of markup.matchAll(/\bhref="#([^"]+)"/g)) assert.ok(ids.includes(id));
});
