#!/usr/bin/env node
"use strict";

/**
 * Build a self-contained static demo site from app/ + demo-data/.
 * Output goes to out/ (gitignored). No npm dependencies.
 *
 * Usage: node utils/build-static-demo.js
 */

const fs   = require("fs");
const path = require("path");
const { parseCsvLine, csvToJson } = require("../app/csv.js");

const ROOT     = path.join(__dirname, "..");
const APP_DIR  = path.join(ROOT, "app");
const DEMO_DIR = path.join(ROOT, "demo-data");
const OUT_DIR  = path.join(ROOT, "out");

// ---------------------------------------------------------------------------
// JS_FILES sync check
// ---------------------------------------------------------------------------

/**
 * Verify that buildFiles (minus "js/static.js") matches the JS_FILES list
 * extracted from the given serve.js source text.
 * Throws an Error describing any mismatch; returns normally when in sync.
 *
 * @param {string} serveSource  Full text of app/serve.js
 * @param {string[]} buildFiles JS_FILES array from this build script
 */
function checkJsFilesSync(serveSource, buildFiles) {
  const m = serveSource.match(/const JS_FILES = \[([\s\S]*?)\];/);
  if (!m) throw new Error("Could not parse JS_FILES from app/serve.js");
  const serveFiles = (m[1].match(/"js\/[^"]+"/g) || []).map(s => s.slice(1, -1));
  const files = buildFiles.filter(f => f !== "js/static.js");
  const missing = serveFiles.filter(f => !files.includes(f));
  const extra   = files.filter(f => !serveFiles.includes(f));
  if (missing.length || extra.length) {
    const parts = [];
    if (missing.length) parts.push("missing from build script: " + missing.join(", "));
    if (extra.length)   parts.push("extra in build script: " + extra.join(", "));
    throw new Error("JS_FILES out of sync — " + parts.join("; "));
  }
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

// JS files in bundle order — static.js must be first.
// Keep in sync with JS_FILES in app/serve.js (minus static.js which is new).
const JS_FILES = [
  "js/static.js",
  "js/config.js",
  "js/fmt.js",
  "js/data.js",
  "js/retirement.js",
  "js/assets.js",
  "js/gains.js",
  "js/returns.js",
  "js/validate.js",
  "js/ui-utils.js",
  "js/allocation.js",
  "js/settings.js",
  "js/app.js",
];

if (require.main === module) {
  // Abort if JS_FILES has drifted out of sync with serve.js
  try {
    const serveSource = fs.readFileSync(path.join(APP_DIR, "serve.js"), "utf8");
    checkJsFilesSync(serveSource, JS_FILES);
  } catch (e) {
    console.error("ERROR:", e.message);
    process.exit(1);
  }

  // Clean and recreate output directory
  if (fs.existsSync(OUT_DIR)) fs.rmSync(OUT_DIR, { recursive: true });
  for (const dir of [OUT_DIR, path.join(OUT_DIR, "data"), path.join(OUT_DIR, "js")]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // 1. Convert demo-data/market.csv → out/data/market.json
  const csvText    = fs.readFileSync(path.join(DEMO_DIR, "market.csv"), "utf8");
  const marketJson = JSON.stringify(csvToJson(csvText));
  fs.writeFileSync(path.join(OUT_DIR, "data", "market.json"), marketJson);
  console.log(`  data/market.json  ${(marketJson.length / 1024).toFixed(1)} KB`);

  // 2. Concatenate JS files → out/js/app-bundle.js
  const bundleText = JS_FILES.map(f => fs.readFileSync(path.join(APP_DIR, f), "utf8")).join("\n");
  fs.writeFileSync(path.join(OUT_DIR, "js", "app-bundle.js"), bundleText);
  console.log(`  js/app-bundle.js  ${(bundleText.length / 1024).toFixed(1)} KB  (${JS_FILES.length} files)`);

  // 3. Copy static assets
  for (const file of ["index.html", "style.css"]) {
    fs.copyFileSync(path.join(APP_DIR, file), path.join(OUT_DIR, file));
    const size = fs.statSync(path.join(OUT_DIR, file)).size;
    console.log(`  ${file.padEnd(18)}${(size / 1024).toFixed(1)} KB`);
  }

  // 4. Copy demo data JSON files
  for (const file of ["trades.json", "config.json", "retirement.json", "assets.json"]) {
    fs.copyFileSync(path.join(DEMO_DIR, file), path.join(OUT_DIR, "data", file));
    const size = fs.statSync(path.join(OUT_DIR, "data", file)).size;
    console.log(`  data/${file.padEnd(14)}${(size / 1024).toFixed(1)} KB`);
  }

  // 5. Write demo-version.json — lets the client detect when demo data has
  //    been updated and notify the user to reset if they have stale localStorage.
  const buildVersion = new Date().toISOString();
  fs.writeFileSync(path.join(OUT_DIR, "data", "demo-version.json"), JSON.stringify({ v: buildVersion }));
  console.log(`  data/demo-version.json  (${buildVersion})`);

  console.log("\nBuild complete → out/");
}

module.exports = { checkJsFilesSync, JS_FILES };
