"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { parseCsvLine, csvToJson } = require("../app/csv.js");
const { checkJsFilesSync, JS_FILES } = require("../utils/build-static-demo.js");

// ---------------------------------------------------------------------------
// parseCsvLine
// ---------------------------------------------------------------------------

describe("parseCsvLine", () => {
  it("parses a simple comma-separated line", () => {
    assert.deepEqual(parseCsvLine("a,b,c"), ["a", "b", "c"]);
  });

  it("parses a quoted field containing a comma", () => {
    assert.deepEqual(parseCsvLine('"a,b",c'), ["a,b", "c"]);
  });

  it("parses escaped double-quotes inside a quoted field", () => {
    assert.deepEqual(parseCsvLine('"say ""hi""",x'), ['say "hi"', "x"]);
  });

  it("handles an empty input", () => {
    assert.deepEqual(parseCsvLine(""), [""]);
  });

  it("handles a trailing comma (empty last field)", () => {
    assert.deepEqual(parseCsvLine("a,b,"), ["a", "b", ""]);
  });
});

// ---------------------------------------------------------------------------
// csvToJson (build script)
// ---------------------------------------------------------------------------

describe("csvToJson", () => {
  it("returns empty array for empty string", () => {
    assert.deepEqual(csvToJson(""), []);
  });

  it("returns empty array for header-only CSV", () => {
    assert.deepEqual(csvToJson("timestamp,VTI"), []);
  });

  it("converts rows to objects keyed by header", () => {
    const result = csvToJson("timestamp,VTI\n2024-01-02 16:00,100\n2024-01-03 16:00,105");
    assert.equal(result.length, 2);
    assert.deepEqual(result[0], { timestamp: "2024-01-02 16:00", VTI: "100" });
    assert.deepEqual(result[1], { timestamp: "2024-01-03 16:00", VTI: "105" });
  });

  it("fills missing fields with empty string", () => {
    const result = csvToJson("timestamp,VTI,BND\n2024-01-02 16:00,100");
    assert.equal(result[0].BND, "");
  });

  it("strips Windows carriage returns", () => {
    const result = csvToJson("timestamp,VTI\r\n2024-01-02 16:00,100\r\n");
    assert.equal(result.length, 1);
    assert.equal(result[0].VTI, "100");
  });
});

// ---------------------------------------------------------------------------
// checkJsFilesSync
// ---------------------------------------------------------------------------

// Minimal serve.js source fragment that matches the real JS_FILES regex.
function makeServeSource(files) {
  return `const JS_FILES = [\n${files.map(f => `    "${f}",`).join("\n")}\n];`;
}

// The 12 files that serve.js owns (no static.js).
const SERVE_FILES = JS_FILES.filter(f => f !== "js/static.js");

describe("checkJsFilesSync", () => {
  it("passes when build JS_FILES matches serve.js exactly", () => {
    const src = makeServeSource(SERVE_FILES);
    assert.doesNotThrow(() => checkJsFilesSync(src, JS_FILES));
  });

  it("throws when JS_FILES block is absent from serve.js source", () => {
    assert.throws(
      () => checkJsFilesSync("// no JS_FILES here", JS_FILES),
      /Could not parse JS_FILES/,
    );
  });

  it("throws when a file is missing from the build script", () => {
    // Remove one file from the build list
    const truncated = JS_FILES.filter(f => f !== "js/gains.js");
    const src = makeServeSource(SERVE_FILES);
    assert.throws(
      () => checkJsFilesSync(src, truncated),
      /missing from build script.*gains/,
    );
  });

  it("throws when the build script has an extra file not in serve.js", () => {
    const withExtra = [...JS_FILES, "js/extra.js"];
    const src = makeServeSource(SERVE_FILES);
    assert.throws(
      () => checkJsFilesSync(src, withExtra),
      /extra in build script.*extra/,
    );
  });

  it("throws when serve.js has an extra file not in the build script", () => {
    const serveWithExtra = [...SERVE_FILES, "js/newmodule.js"];
    const src = makeServeSource(serveWithExtra);
    assert.throws(
      () => checkJsFilesSync(src, JS_FILES),
      /missing from build script.*newmodule/,
    );
  });

  it("static.js is excluded from comparison (build-only file)", () => {
    // Even if we pass a build list that only has static.js extra, no throw
    const justStatic = [...JS_FILES]; // includes static.js
    const src = makeServeSource(SERVE_FILES);
    assert.doesNotThrow(() => checkJsFilesSync(src, justStatic));
  });

  it("passes against the real app/serve.js", () => {
    const fs   = require("node:fs");
    const path = require("node:path");
    const serveSource = fs.readFileSync(
      path.join(__dirname, "..", "app", "serve.js"), "utf8",
    );
    assert.doesNotThrow(() => checkJsFilesSync(serveSource, JS_FILES));
  });
});
