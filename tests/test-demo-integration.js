"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

// ---------------------------------------------------------------------------
// Minimal DOM element factory — used by settings.js's buildSettingsPanel
// ---------------------------------------------------------------------------

function makeEl(tag) {
  const el = {
    tagName: tag.toUpperCase(),
    className: "",
    textContent: "",
    value: "",
    spellcheck: true,
    innerHTML: "",
    _children: [],
    _listeners: {},
    _attrs: {},
    style: { display: "" },
    classList: {
      _s: new Set(),
      add(c)       { this._s.add(c); },
      remove(c)    { this._s.delete(c); },
      toggle(c, f) { f !== false ? this._s.add(c) : this._s.delete(c); },
      contains(c)  { return this._s.has(c); },
    },
    setAttribute(k, v)       { el._attrs[k] = v; },
    appendChild(child)       { el._children.push(child); return child; },
    insertBefore(child)      { el._children.unshift(child); return child; },
    addEventListener(ev, fn) {
      if (!el._listeners[ev]) el._listeners[ev] = [];
      el._listeners[ev].push(fn);
    },
    get firstChild() { return el._children[0] || null; },
  };
  return el;
}

// ---------------------------------------------------------------------------
// Global stubs — must be set before require() so module-level code sees them.
//
// app.js accesses Portfolio.* at module level (e.g. var parseConfig = Portfolio.parseConfig)
// and calls document.addEventListener("DOMContentLoaded", ...) at module level.
// settings.js accesses nothing at module level beyond its own SUBTABS array.
// ---------------------------------------------------------------------------

global.Portfolio = new Proxy({}, { get: () => () => {} });
global.document  = {
  addEventListener: () => {},
  createElement:    makeEl,
  createTextNode:   (t) => ({ nodeType: 3, _text: t }),
};
global.window = { addEventListener: () => {} };

// ---------------------------------------------------------------------------
// Require after stubs are in place
// ---------------------------------------------------------------------------

// app.js exports isDemo and fetchJSON via a Node.js-only module.exports guard.
const { isDemo, fetchJSON } = require("../app/js/app.js");

// settings.js uses UMD and exports buildSettingsPanel.
// loadPane() is called automatically for the first (config) pane on panel build.
const { buildSettingsPanel } = require("../app/js/settings.js");

// ---------------------------------------------------------------------------
// Cleanup helper — removes demo globals between tests
// ---------------------------------------------------------------------------

function clearDemoGlobals() {
  for (const k of ["DEMO_MODE", "demoGet", "demoSet", "demoGetRaw", "fetch", "isDemo"]) {
    delete global[k];
  }
}

// ---------------------------------------------------------------------------
// isDemo()
//
// isDemo() is the guard used by both fetchJSON and the /api/log tab-switch fetch.
// Verifying its contract proves the guards work correctly.
// ---------------------------------------------------------------------------

describe("isDemo()", () => {
  afterEach(clearDemoGlobals);

  it("returns false when DEMO_MODE is not defined", () => {
    assert.equal(isDemo(), false);
  });

  it("returns true when DEMO_MODE is true", () => {
    global.DEMO_MODE = true;
    assert.equal(isDemo(), true);
  });

  it("returns false when DEMO_MODE is explicitly false", () => {
    global.DEMO_MODE = false;
    assert.equal(isDemo(), false);
  });
});

// ---------------------------------------------------------------------------
// fetchJSON() — demo mode caching
// ---------------------------------------------------------------------------

describe("fetchJSON() — demo mode caching", () => {
  beforeEach(() => {
    global.DEMO_MODE = true;
    global.demoGet   = () => null;
    global.demoSet   = () => {};
  });
  afterEach(clearDemoGlobals);

  it("returns cached value without calling fetch", async () => {
    const cached = [{ date: "2024-01-01", symbol: "VTI" }];
    global.demoGet = () => cached;
    let fetchCalled = false;
    global.fetch = async () => { fetchCalled = true; return { ok: true, json: async () => [] }; };

    const result = await fetchJSON("data/trades.json");
    assert.deepEqual(result, cached);
    assert.equal(fetchCalled, false, "fetch must not be called on a cache hit");
  });

  it("fetches from the server on cache miss and seeds localStorage", async () => {
    const serverData = [{ date: "2024-01-02", symbol: "VTI" }];
    let storedUrl = null;
    let storedData = null;
    global.demoSet = (url, data) => { storedUrl = url; storedData = data; };
    global.fetch = async () => ({ ok: true, json: async () => serverData });

    const result = await fetchJSON("data/trades.json");
    assert.deepEqual(result, serverData);
    assert.equal(storedUrl, "data/trades.json", "demoSet must be called with the correct URL");
    assert.deepEqual(storedData, serverData, "demoSet must be called with the fetched data");
  });

  it("always fetches market.json from the server (unmapped URL, never cached)", async () => {
    // demoGet returns null for market.json because it has no localStorage key.
    // Fetch must always be called so market data stays current.
    let fetchCalled = false;
    const marketData = [{ timestamp: "2024-01-02 16:00", VTI: "250" }];
    global.fetch = async () => { fetchCalled = true; return { ok: true, json: async () => marketData }; };

    const result = await fetchJSON("data/market.json");
    assert.equal(fetchCalled, true, "fetch must be called for unmapped (market) URLs");
    assert.deepEqual(result, marketData);
  });

  it("throws on a non-ok HTTP response", async () => {
    global.fetch = async () => ({ ok: false, status: 404 });
    await assert.rejects(() => fetchJSON("data/trades.json"), /404/);
  });
});

// ---------------------------------------------------------------------------
// settings.js loadPane() — demo mode localStorage-first
//
// buildSettingsPanel auto-loads the config pane immediately, which calls
// loadPane() synchronously. This lets us verify fetch behaviour without
// simulating any user clicks.
// ---------------------------------------------------------------------------

describe("settings.js loadPane() — demo mode localStorage-first", () => {
  beforeEach(() => {
    global.isDemo     = () => false;
    global.demoGetRaw = () => null;
    global.demoSet    = () => {};
    global.fetch      = () => new Promise(() => {}); // never-resolving default
  });
  afterEach(clearDemoGlobals);

  it("does not call fetch when localStorage returns a cached value", () => {
    global.isDemo     = () => true;
    global.demoGetRaw = (url) => url === "data/config.json" ? '{"symbolOrder":[]}' : null;
    let fetchCalled   = false;
    global.fetch      = () => { fetchCalled = true; return new Promise(() => {}); };

    buildSettingsPanel(makeEl("div"), () => {});

    assert.equal(fetchCalled, false, "fetch must not be called when a localStorage value is present");
  });

  it("calls fetch on a cache miss in demo mode", () => {
    global.isDemo     = () => true;
    global.demoGetRaw = () => null; // no cached value for any URL
    let fetchCalled   = false;
    global.fetch      = () => { fetchCalled = true; return new Promise(() => {}); };

    buildSettingsPanel(makeEl("div"), () => {});

    assert.equal(fetchCalled, true, "fetch must be called when localStorage has no cached value");
  });

  it("calls fetch in non-demo mode regardless of demoGetRaw", () => {
    global.isDemo     = () => false;
    global.demoGetRaw = () => "should be ignored";
    let fetchCalled   = false;
    global.fetch      = () => { fetchCalled = true; return new Promise(() => {}); };

    buildSettingsPanel(makeEl("div"), () => {});

    assert.equal(fetchCalled, true, "fetch must be called in non-demo mode even if localStorage has data");
  });

  it("does not capture ETag in demo mode", async () => {
    // In demo mode there is no server to honour ETags.
    // Verifies that state.etag is never set from the response headers.
    global.isDemo     = () => true;
    global.demoGetRaw = () => null; // cache miss — falls through to fetch

    let etagCaptured = false;
    global.fetch = () => Promise.resolve({
      ok: true,
      headers: { get: (h) => { if (h === "etag") etagCaptured = true; return null; } },
      text: async () => "{}",
    });

    buildSettingsPanel(makeEl("div"), () => {});

    // Give the fetch Promise a tick to resolve
    await new Promise(r => setTimeout(r, 0));

    assert.equal(etagCaptured, false, "ETag must not be read from the response in demo mode");
  });
});
