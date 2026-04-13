"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

// ---------------------------------------------------------------------------
// Browser global mocks — must be set before static.js is required.
// ---------------------------------------------------------------------------

const store = new Map();

global.window = {};
global.localStorage = {
  getItem:    (k) => store.has(k) ? store.get(k) : null,
  setItem:    (k, v) => { store.set(k, v); },
  removeItem: (k) => { store.delete(k); },
};

let reloadCount = 0;
global.location = { reload: () => { reloadCount++; } };

let lastInserted = null;
global.document = {
  createElement: (tag) => {
    const el = {
      tagName:   tag.toUpperCase(),
      className: "",
      textContent: "",
      _attrs:    {},
      _children: [],
      _listeners: {},
      setAttribute:     (n, v) => { el._attrs[n] = v; },
      appendChild:      (c)    => { el._children.push(c); return c; },
      addEventListener: (e, fn) => { el._listeners[e] = fn; },
      querySelector: (sel) => {
        const cls = sel.startsWith(".") ? sel.slice(1) : null;
        if (!cls) return null;
        return el._children.find(c => c.className === cls) || null;
      },
    };
    return el;
  },
  createTextNode: (t) => ({ nodeType: 3, _text: t }),
  body: {
    firstChild: null,
    insertBefore: (node) => { lastInserted = node; },
  },
};

// Load the module — the IIFE runs once and attaches globals to window.
require("../app/js/static.js");

const {
  DEMO_MODE, demoGet, demoSet, demoGetRaw, demoReset, demoBanner, demoCheckVersion,
} = global.window;

function clearStore() {
  store.clear();
  reloadCount = 0;
  lastInserted = null;
}

// ---------------------------------------------------------------------------
// DEMO_MODE
// ---------------------------------------------------------------------------

describe("DEMO_MODE", () => {
  it("is true", () => {
    assert.equal(DEMO_MODE, true);
  });
});

// ---------------------------------------------------------------------------
// demoGet
// ---------------------------------------------------------------------------

describe("demoGet", () => {
  beforeEach(clearStore);

  it("returns null for market.json (intentionally unmapped)", () => {
    assert.equal(demoGet("data/market.json"), null);
  });

  it("returns null for unknown URL", () => {
    assert.equal(demoGet("data/unknown.json"), null);
    assert.equal(demoGet(""), null);
  });

  it("returns null when key is not yet seeded", () => {
    assert.equal(demoGet("data/trades.json"), null);
  });

  it("returns parsed object after demoSet with an object", () => {
    const trades = [{ date: "2024-01-01", symbol: "VTI", price: "100", quantity: "10" }];
    demoSet("data/trades.json", trades);
    assert.deepEqual(demoGet("data/trades.json"), trades);
  });

  it("returns parsed object after demoSet with a JSON string", () => {
    const obj = { symbolOrder: ["VTI"] };
    demoSet("data/config.json", JSON.stringify(obj));
    assert.deepEqual(demoGet("data/config.json"), obj);
  });

  it("returns null when stored value is corrupt JSON", () => {
    store.set("demo:trades", "not-valid-json{{{");
    assert.equal(demoGet("data/trades.json"), null);
  });

  it("works for all four mapped URLs", () => {
    for (const url of ["data/trades.json", "data/config.json", "data/retirement.json", "data/assets.json"]) {
      demoSet(url, { src: url });
      assert.deepEqual(demoGet(url), { src: url });
    }
  });
});

// ---------------------------------------------------------------------------
// demoSet
// ---------------------------------------------------------------------------

describe("demoSet", () => {
  beforeEach(clearStore);

  it("serialises objects as compact JSON", () => {
    demoSet("data/trades.json", [{ date: "2024-01-01" }]);
    assert.equal(store.get("demo:trades"), '[{"date":"2024-01-01"}]');
  });

  it("stores a string as-is (no double-encoding)", () => {
    const text = '{"symbolOrder":["VTI"]}';
    demoSet("data/config.json", text);
    assert.equal(store.get("demo:config"), text);
  });

  it("silently ignores unmapped URLs", () => {
    demoSet("data/market.json", { should: "be ignored" });
    demoSet("data/unknown.json", {});
    assert.equal(store.size, 0);
  });

  it("silently swallows QuotaExceededError", () => {
    const original = global.localStorage.setItem;
    global.localStorage.setItem = () => {
      const e = new Error("QuotaExceededError");
      e.name = "QuotaExceededError";
      throw e;
    };
    try {
      assert.doesNotThrow(() => demoSet("data/trades.json", []));
    } finally {
      global.localStorage.setItem = original;
    }
  });

  it("silently swallows any storage error", () => {
    const original = global.localStorage.setItem;
    global.localStorage.setItem = () => { throw new Error("NS_ERROR_DOM_QUOTA_REACHED"); };
    try {
      assert.doesNotThrow(() => demoSet("data/config.json", {}));
    } finally {
      global.localStorage.setItem = original;
    }
  });
});

// ---------------------------------------------------------------------------
// demoGetRaw
// ---------------------------------------------------------------------------

describe("demoGetRaw", () => {
  beforeEach(clearStore);

  it("returns null for unmapped URL", () => {
    assert.equal(demoGetRaw("data/market.json"), null);
    assert.equal(demoGetRaw(""), null);
  });

  it("returns null when key is not seeded", () => {
    assert.equal(demoGetRaw("data/config.json"), null);
  });

  it("returns the raw string without parsing", () => {
    const text = '{"symbolOrder":["VTI"]}';
    demoSet("data/config.json", text);
    assert.equal(demoGetRaw("data/config.json"), text);
  });

  it("preserves original formatting unlike demoGet", () => {
    const formatted = '{\n  "symbolOrder": [\n    "VTI"\n  ]\n}';
    store.set("demo:config", formatted);
    assert.equal(demoGetRaw("data/config.json"), formatted);
    assert.deepEqual(demoGet("data/config.json"), { symbolOrder: ["VTI"] });
  });

  it("returns compact JSON when an object was stored via demoSet", () => {
    demoSet("data/retirement.json", { accounts: [] });
    assert.equal(demoGetRaw("data/retirement.json"), '{"accounts":[]}');
  });
});

// ---------------------------------------------------------------------------
// demoReset
// ---------------------------------------------------------------------------

describe("demoReset", () => {
  beforeEach(clearStore);

  it("removes all four data keys", () => {
    for (const url of ["data/trades.json", "data/config.json", "data/retirement.json", "data/assets.json"]) {
      demoSet(url, { x: 1 });
    }
    assert.equal(store.size, 4);
    demoReset();
    assert.equal(store.size, 0);
  });

  it("also removes demo:version", () => {
    store.set("demo:version", "2026-01-01T00:00:00.000Z");
    demoSet("data/trades.json", []);
    demoReset();
    assert.equal(store.has("demo:version"), false);
  });

  it("does not affect unrelated localStorage keys", () => {
    store.set("other:key", "preserved");
    demoSet("data/trades.json", []);
    store.set("demo:version", "v1");
    demoReset();
    assert.equal(store.get("other:key"), "preserved");
    assert.equal(store.size, 1);
  });

  it("calls location.reload once", () => {
    reloadCount = 0;
    demoReset();
    assert.equal(reloadCount, 1);
  });

  it("does not throw when keys were never set", () => {
    assert.doesNotThrow(() => demoReset());
    assert.equal(store.size, 0);
  });
});

// ---------------------------------------------------------------------------
// demoBanner
// ---------------------------------------------------------------------------

describe("demoBanner", () => {
  beforeEach(clearStore);

  it("returns the inserted banner element", () => {
    const result = demoBanner();
    assert.ok(result, "should return the banner element");
    assert.equal(result, lastInserted);
  });

  it("sets className to demo-banner", () => {
    demoBanner();
    assert.equal(lastInserted.className, "demo-banner");
  });

  it("sets role=status", () => {
    demoBanner();
    assert.equal(lastInserted._attrs.role, "status");
  });

  it("contains a span.demo-banner-msg with message text", () => {
    demoBanner();
    const msg = lastInserted._children.find(c => c.tagName === "SPAN");
    assert.ok(msg, "expected a SPAN child");
    assert.equal(msg.className, "demo-banner-msg");
    assert.ok(msg.textContent.length > 0);
  });

  it("contains a button with className demo-reset-btn", () => {
    demoBanner();
    const btn = lastInserted._children.find(c => c.tagName === "BUTTON");
    assert.ok(btn, "expected a BUTTON child");
    assert.equal(btn.className, "demo-reset-btn");
  });

  it("button text is 'Reset Demo'", () => {
    demoBanner();
    const btn = lastInserted._children.find(c => c.tagName === "BUTTON");
    assert.equal(btn.textContent, "Reset Demo");
  });

  it("clicking Reset Demo calls location.reload", () => {
    demoBanner();
    const btn = lastInserted._children.find(c => c.tagName === "BUTTON");
    reloadCount = 0;
    btn._listeners["click"]();
    assert.equal(reloadCount, 1);
  });
});

// ---------------------------------------------------------------------------
// demoCheckVersion
// ---------------------------------------------------------------------------

// Helper: create a minimal banner element compatible with demoCheckVersion.
function makeBannerEl(initialClass) {
  const msgEl = { className: "demo-banner-msg", textContent: "Demo Mode — edits are saved in your browser only." };
  return {
    className: initialClass || "demo-banner",
    querySelector: (sel) => sel === ".demo-banner-msg" ? msgEl : null,
    _msg: msgEl,
  };
}

describe("demoCheckVersion", () => {
  beforeEach(() => {
    clearStore();
    global.fetch = undefined;
  });
  afterEach(() => {
    global.fetch = undefined;
  });

  it("stores server version on first visit (no stored version)", async () => {
    global.fetch = async () => ({ ok: true, json: async () => ({ v: "2026-01-01T00:00:00.000Z" }) });
    await demoCheckVersion(makeBannerEl());
    assert.equal(store.get("demo:version"), "2026-01-01T00:00:00.000Z");
  });

  it("does not change the banner on first visit", async () => {
    global.fetch = async () => ({ ok: true, json: async () => ({ v: "v1" }) });
    const el = makeBannerEl();
    await demoCheckVersion(el);
    assert.equal(el.className, "demo-banner");
  });

  it("does nothing when stored version matches server version", async () => {
    store.set("demo:version", "v1");
    global.fetch = async () => ({ ok: true, json: async () => ({ v: "v1" }) });
    const el = makeBannerEl();
    await demoCheckVersion(el);
    assert.equal(el.className, "demo-banner");
    assert.equal(el._msg.textContent, "Demo Mode — edits are saved in your browser only.");
  });

  it("adds demo-banner--stale class when version differs", async () => {
    store.set("demo:version", "v1");
    global.fetch = async () => ({ ok: true, json: async () => ({ v: "v2" }) });
    const el = makeBannerEl();
    await demoCheckVersion(el);
    assert.ok(el.className.includes("demo-banner--stale"), `className was: ${el.className}`);
  });

  it("updates message text when version differs", async () => {
    store.set("demo:version", "v1");
    global.fetch = async () => ({ ok: true, json: async () => ({ v: "v2" }) });
    const el = makeBannerEl();
    await demoCheckVersion(el);
    assert.ok(el._msg.textContent.toLowerCase().includes("updated"), `message was: ${el._msg.textContent}`);
    assert.ok(el._msg.textContent.toLowerCase().includes("reset"), `message was: ${el._msg.textContent}`);
  });

  it("does not modify localStorage data keys when version differs", async () => {
    store.set("demo:version", "v1");
    demoSet("data/trades.json", [{ date: "2024-01-01" }]);
    global.fetch = async () => ({ ok: true, json: async () => ({ v: "v2" }) });
    await demoCheckVersion(makeBannerEl());
    // User's trades are untouched
    assert.deepEqual(demoGet("data/trades.json"), [{ date: "2024-01-01" }]);
  });

  it("silently ignores a network error", async () => {
    global.fetch = async () => { throw new Error("Network failure"); };
    await assert.doesNotReject(() => demoCheckVersion(makeBannerEl()));
  });

  it("silently ignores a non-ok HTTP response", async () => {
    global.fetch = async () => ({ ok: false });
    const el = makeBannerEl();
    await demoCheckVersion(el);
    assert.equal(el.className, "demo-banner");
  });

  it("silently ignores a missing v field in the response", async () => {
    global.fetch = async () => ({ ok: true, json: async () => ({}) });
    const el = makeBannerEl();
    await demoCheckVersion(el);
    assert.equal(el.className, "demo-banner");
  });

  it("does not throw when bannerEl is null", async () => {
    store.set("demo:version", "v1");
    global.fetch = async () => ({ ok: true, json: async () => ({ v: "v2" }) });
    await assert.doesNotReject(() => demoCheckVersion(null));
  });

  it("after demoReset, re-running check stores the new version cleanly", async () => {
    store.set("demo:version", "v1");
    demoReset(); // clears demo:version and calls reload
    // Simulate reload: version key is gone, new app runs
    assert.equal(store.has("demo:version"), false);
    global.fetch = async () => ({ ok: true, json: async () => ({ v: "v2" }) });
    const el = makeBannerEl();
    await demoCheckVersion(el);
    // Should store v2 silently — no stale banner
    assert.equal(store.get("demo:version"), "v2");
    assert.equal(el.className, "demo-banner");
  });
});
