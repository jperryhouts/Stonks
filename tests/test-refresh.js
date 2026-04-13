"use strict";

// Tests for the market-data staleness-refresh feature.
//
// These tests cover:
//
//   1. performRefresh() — the extracted module-scope helper that drives
//      conditional GETs for market, retirement, and trades.
//   2. fetchMarketData() — the module-level helper that fetches and captures ETags.
//   3. The server-side ETag / 304 mechanism via sendCached() (the same code path
//      used by the market.json route in serve.js).

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { sendCached } = require("../app/serve.js");

// ---------------------------------------------------------------------------
// fetchMarketData — ETag capture
//
// fetchMarketData() is a module-level function exported from app.js.
// It calls global.fetch, stores the ETag response header into the module-level
// marketEtag global, sets lastMarketLoadTime, and returns the parsed JSON.
//
// app.js references browser globals at load time (document, Portfolio) so we
// must stub those before requiring the module.
// ---------------------------------------------------------------------------

function loadAppModule() {
  // Provide minimal browser-global stubs so app.js loads without errors.
  // The DOMContentLoaded callback is registered but never fired in Node.
  global.document = { addEventListener: () => {}, getElementById: () => null, querySelectorAll: () => [] };
  global.Portfolio = {
    MONTHS: ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"],
    fmtDollar: () => "",
    fmtShort:  () => "",
    fmtDate:   () => "",
    fmtDateLong: () => "",
    fmtShares: () => "",
    parseConfig: () => ({}),
    validateData: () => [],
  };
  delete require.cache[require.resolve("../app/js/app.js")];
  return require("../app/js/app.js");
}

// ---------------------------------------------------------------------------
// performRefresh
// ---------------------------------------------------------------------------

describe("performRefresh", () => {
  let appModule;

  // Convenience: build a minimal state object.
  function makeState(overrides) {
    return Object.assign({
      market: [{ timestamp: "2024-01-01 16:00", VTI: "100.00" }],
      trades: [{ date: "2024-01-01", symbol: "VTI", price: "100", quantity: "1", type: "buy" }],
      retirement: { accounts: [], contributions: [], values: [] },
      marketEtag: '"market-etag-1"',
      tradesEtag: '"trades-etag-1"',
      retirementEtag: '"ret-etag-1"',
      lastMarketLoadTime: null,
    }, overrides);
  }

  // Convenience: build a fake successful fetch response.
  function makeRes(status, body, etag) {
    return {
      ok: status >= 200 && status < 300,
      status: status,
      headers: { get: (h) => h === "etag" ? etag : null },
      json: async () => body,
    };
  }

  beforeEach(() => {
    appModule = loadAppModule();
  });

  afterEach(() => {
    delete global.document;
    delete global.Portfolio;
  });

  it("returns changed:false immediately when marketEtag is null", async () => {
    let fetchCalled = false;
    const fetchImpl = async () => { fetchCalled = true; return makeRes(200, [], null); };
    const state = makeState({ marketEtag: null });
    const result = await appModule.performRefresh(fetchImpl, Date.now, state, 60000, () => false);
    assert.equal(result.changed, false);
    assert.equal(fetchCalled, false);
  });

  it("returns changed:false and updates lastMarketLoadTime when market returns 304", async () => {
    const state = makeState({ lastMarketLoadTime: null });
    const fetchImpl = async (url) => {
      if (url === "data/market.json") return { ok: true, status: 304, headers: { get: () => null }, json: async () => null };
      return makeRes(304, null, null);
    };
    const before = Date.now();
    const result = await appModule.performRefresh(fetchImpl, Date.now, state, 60000, () => false);
    assert.equal(result.changed, false);
    assert.ok(state.lastMarketLoadTime >= before, "lastMarketLoadTime should be updated even on 304");
    // Market etag and data should be unchanged
    assert.equal(state.marketEtag, '"market-etag-1"');
  });

  it("returns changed:false without fetching when within rate-limit window", async () => {
    let fetchCalled = false;
    const fetchImpl = async () => { fetchCalled = true; return makeRes(200, [], '"new"'); };
    const now = Date.now();
    const state = makeState({ lastMarketLoadTime: now - 1000 }); // 1 s ago
    const result = await appModule.performRefresh(fetchImpl, () => now, state, 60000, () => false);
    assert.equal(result.changed, false);
    assert.equal(fetchCalled, false);
  });

  it("happy path: all three files return 200 and all state is updated", async () => {
    const newMarket = [{ timestamp: "2024-01-02 16:00", VTI: "110.00" }];
    const newRetirement = { accounts: [], contributions: [{ date: "2024-01-02", account: "401k", amount: "500" }], values: [] };
    const newTrades = [{ date: "2024-01-02", symbol: "VTI", price: "110", quantity: "1", type: "buy" }];
    const fetchImpl = async (url) => {
      if (url === "data/market.json")     return makeRes(200, newMarket,     '"market-etag-2"');
      if (url === "data/retirement.json") return makeRes(200, newRetirement, '"ret-etag-2"');
      if (url === "data/trades.json")     return makeRes(200, newTrades,     '"trades-etag-2"');
      throw new Error("unexpected url: " + url);
    };
    const state = makeState();
    const result = await appModule.performRefresh(fetchImpl, Date.now, state, 60000, () => false);
    assert.equal(result.changed, true);
    assert.deepEqual(state.market, newMarket);
    assert.deepEqual(state.retirement, newRetirement);
    assert.deepEqual(state.trades, newTrades);
    assert.equal(state.marketEtag, '"market-etag-2"');
    assert.equal(state.retirementEtag, '"ret-etag-2"');
    assert.equal(state.tradesEtag, '"trades-etag-2"');
  });

  it("dirty-edit guard: market updated but retirement+trades AND their etags are preserved", async () => {
    const origRetirement = { accounts: [], contributions: [], values: [] };
    const origTrades = [{ date: "2024-01-01", symbol: "VTI", price: "100", quantity: "1", type: "buy" }];
    const origRetEtag = '"ret-etag-1"';
    const origTradesEtag = '"trades-etag-1"';
    const state = makeState({
      retirement: origRetirement, trades: origTrades,
      retirementEtag: origRetEtag, tradesEtag: origTradesEtag,
    });

    const newMarket = [{ timestamp: "2024-01-02 16:00", VTI: "110.00" }];
    const fetchImpl = async (url) => {
      if (url === "data/market.json")     return makeRes(200, newMarket, '"market-etag-2"');
      if (url === "data/retirement.json") return makeRes(200, { accounts: [], contributions: [{ date: "2024-01-02", account: "401k", amount: "500" }], values: [] }, '"ret-etag-2"');
      if (url === "data/trades.json")     return makeRes(200, [{ date: "2024-01-02", symbol: "VTI", price: "110", quantity: "5", type: "buy" }], '"trades-etag-2"');
      throw new Error("unexpected url: " + url);
    };
    const result = await appModule.performRefresh(fetchImpl, Date.now, state, 60000, () => true /* dirty */);
    assert.equal(result.changed, true);
    // Market is always committed.
    assert.deepEqual(state.market, newMarket);
    assert.equal(state.marketEtag, '"market-etag-2"');
    // Retirement and trades — data AND etags — must be untouched.
    assert.strictEqual(state.retirement, origRetirement, "retirement object reference must not change");
    assert.strictEqual(state.trades, origTrades,         "trades array reference must not change");
    assert.equal(state.retirementEtag, origRetEtag,      "retirementEtag must not advance when edits are in flight");
    assert.equal(state.tradesEtag,     origTradesEtag,   "tradesEtag must not advance when edits are in flight");
  });

  it("retirement fetch error is best-effort: market still committed, no exception", async () => {
    const newMarket = [{ timestamp: "2024-01-02 16:00", VTI: "110.00" }];
    const origRetirement = { accounts: [], contributions: [], values: [] };
    const state = makeState({ retirement: origRetirement });
    const fetchImpl = async (url) => {
      if (url === "data/market.json")     return makeRes(200, newMarket, '"market-etag-2"');
      if (url === "data/retirement.json") throw new Error("network error");
      if (url === "data/trades.json")     return makeRes(304, null, null);
      throw new Error("unexpected url: " + url);
    };
    const result = await appModule.performRefresh(fetchImpl, Date.now, state, 60000, () => false);
    assert.equal(result.changed, true);
    assert.deepEqual(state.market, newMarket);
    // Retirement unchanged (fetch errored).
    assert.strictEqual(state.retirement, origRetirement);
    assert.equal(state.retirementEtag, '"ret-etag-1"');
  });

  it("retirement 304 is a no-op: only market updated", async () => {
    const newMarket = [{ timestamp: "2024-01-02 16:00", VTI: "110.00" }];
    const origRetirement = { accounts: [], contributions: [], values: [] };
    const origTrades = [{ date: "2024-01-01", symbol: "VTI", price: "100", quantity: "1", type: "buy" }];
    const state = makeState({ retirement: origRetirement, trades: origTrades });
    const fetchImpl = async (url) => {
      if (url === "data/market.json")     return makeRes(200, newMarket, '"market-etag-2"');
      if (url === "data/retirement.json") return makeRes(304, null, '"ret-etag-1"');
      if (url === "data/trades.json")     return makeRes(304, null, '"trades-etag-1"');
      throw new Error("unexpected url: " + url);
    };
    const result = await appModule.performRefresh(fetchImpl, Date.now, state, 60000, () => false);
    assert.equal(result.changed, true);
    assert.deepEqual(state.market, newMarket);
    assert.strictEqual(state.retirement, origRetirement);
    assert.strictEqual(state.trades, origTrades);
    assert.equal(state.retirementEtag, '"ret-etag-1"');
    assert.equal(state.tradesEtag, '"trades-etag-1"');
  });
});

// ---------------------------------------------------------------------------

describe("fetchMarketData", () => {
  let originalFetch;
  let appModule;

  beforeEach(() => {
    originalFetch = global.fetch;
    appModule = loadAppModule();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    delete global.document;
    delete global.Portfolio;
  });

  it("resolves with the parsed JSON body", async () => {
    const marketJson = [{ timestamp: "2024-01-02 16:00", VTI: "250.00" }];
    global.fetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: (h) => h === "etag" ? '"1706000000000"' : null },
      json: async () => marketJson,
    });

    const result = await appModule.fetchMarketData();
    assert.deepEqual(result, marketJson);
  });

  it("throws when the server returns a non-OK status", async () => {
    global.fetch = async () => ({
      ok: false,
      status: 404,
      headers: { get: () => null },
      json: async () => null,
    });

    await assert.rejects(
      () => appModule.fetchMarketData(),
      /404/,
    );
  });

  it("sends the correct URL", async () => {
    let capturedUrl = null;
    global.fetch = async (url) => {
      capturedUrl = url;
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => [],
      };
    };

    await appModule.fetchMarketData();
    assert.equal(capturedUrl, "data/market.json");
  });
});

// ---------------------------------------------------------------------------
// server-side conditional GET (ETag / 304) for market.json
//
// refreshMarketData() sends  GET /data/market.json  with  If-None-Match.
// These tests confirm the server-side sendCached() helper handles that header
// correctly — the same function used by the market.json route in serve.js.
// ---------------------------------------------------------------------------

describe("market.json conditional GET via sendCached", () => {
  function makeRes() {
    const headers = {};
    let statusCode = null;
    let body = null;
    return {
      writeHead(code, hdrs) { statusCode = code; Object.assign(headers, hdrs); },
      end(data) { body = data; },
      _statusCode() { return statusCode; },
      _headers() { return headers; },
      _body() { return body; },
    };
  }

  it("returns 304 with no body when If-None-Match matches the file ETag", () => {
    const res = makeRes();
    const req = { headers: { "if-none-match": '"1706000000000"' } };
    sendCached(res, "application/json", {
      mtime: 1706000000000,
      data: Buffer.from('[{"timestamp":"2024-01-02 16:00"}]'),
      gz: null,
    }, req);
    assert.equal(res._statusCode(), 304);
    assert.equal(res._headers()["etag"], '"1706000000000"');
    assert.equal(res._body(), undefined); // no body on 304
  });

  it("returns 200 with body when If-None-Match is stale", () => {
    const body = Buffer.from('[{"timestamp":"2024-01-02 16:00"}]');
    const res = makeRes();
    const req = { headers: { "if-none-match": '"0"' } }; // stale ETag
    sendCached(res, "application/json", {
      mtime: 1706000000000,
      data: body,
      gz: null,
    }, req);
    assert.equal(res._statusCode(), 200);
    assert.deepEqual(res._body(), body);
    assert.equal(res._headers()["etag"], '"1706000000000"');
  });

  it("returns 200 with body when no If-None-Match header is sent", () => {
    const body = Buffer.from('[{"timestamp":"2024-01-02 16:00"}]');
    const res = makeRes();
    const req = { headers: {} };
    sendCached(res, "application/json", {
      mtime: 1706000000000,
      data: body,
      gz: null,
    }, req);
    assert.equal(res._statusCode(), 200);
    assert.deepEqual(res._body(), body);
  });

  it("returns 200 with updated body after ETag changes (simulating new CSV data)", () => {
    // Simulates: first load → ETag A; CSV updated → ETag B; conditional GET
    // with ETag A should return 200 because B ≠ A.
    const newBody = Buffer.from('[{"timestamp":"2024-01-03 16:00"}]');
    const res = makeRes();
    const req = { headers: { "if-none-match": '"1706000000000"' } }; // old ETag
    sendCached(res, "application/json", {
      mtime: 1706100000000, // newer mtime after CSV update
      data: newBody,
      gz: null,
    }, req);
    assert.equal(res._statusCode(), 200);
    assert.deepEqual(res._body(), newBody);
    assert.equal(res._headers()["etag"], '"1706100000000"');
  });
});
