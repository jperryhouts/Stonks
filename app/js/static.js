(function () {
  "use strict";

  // Always true in the static build — no server detection needed.
  window.DEMO_MODE = true;

  // URL → localStorage key for the four mutable data files.
  // Market data is intentionally absent: it is always fetched fresh from the
  // static server (pre-built JSON) and is read-only.
  var URL_TO_KEY = {
    "data/trades.json":     "demo:trades",
    "data/config.json":     "demo:config",
    "data/retirement.json": "demo:retirement",
    "data/assets.json":     "demo:assets",
  };

  /**
   * Read a mutable demo data value from localStorage.
   * Returns the parsed object/array, or null if not yet seeded.
   */
  window.demoGet = function demoGet(url) {
    var key = URL_TO_KEY[url];
    if (!key) return null;
    var raw = localStorage.getItem(key);
    if (raw === null) return null;
    try { return JSON.parse(raw); } catch (e) { return null; }
  };

  /**
   * Write a mutable demo data value to localStorage.
   * Strings are stored as-is (raw JSON text); objects/arrays are serialised.
   * Silently ignores QuotaExceededError (nothing we can do in a static demo).
   */
  window.demoSet = function demoSet(url, data) {
    var key = URL_TO_KEY[url];
    if (!key) return;
    try {
      localStorage.setItem(key, typeof data === "string" ? data : JSON.stringify(data));
    } catch (e) {
      // Storage quota exceeded — edits won't persist but the demo still functions.
    }
  };

  /**
   * Read the raw localStorage string for a URL without JSON-parsing it.
   * Useful when the exact stored text (including original formatting) is needed.
   * Returns null if the key is unknown or not yet seeded.
   */
  window.demoGetRaw = function demoGetRaw(url) {
    var key = URL_TO_KEY[url];
    if (!key) return null;
    return localStorage.getItem(key);
  };

  /**
   * Clear all demo localStorage keys (including the version token) and reload
   * the page. On reload the app re-seeds from the static server, picking up
   * the latest demo data and storing the current version.
   */
  window.demoReset = function demoReset() {
    Object.values(URL_TO_KEY).forEach(function (key) {
      localStorage.removeItem(key);
    });
    localStorage.removeItem("demo:version");
    location.reload();
  };

  /**
   * Inject the demo mode banner into the DOM as the first child of <body>.
   * Uses class names only (no inline style=) so it works under any CSP policy.
   * Returns the inserted element so callers can pass it to demoCheckVersion.
   */
  window.demoBanner = function demoBanner() {
    var bar = document.createElement("div");
    bar.className = "demo-banner";
    bar.setAttribute("role", "status");

    var msg = document.createElement("span");
    msg.className = "demo-banner-msg";
    msg.textContent = "Demo Mode \u2014 edits are saved in your browser only.";
    bar.appendChild(msg);

    var btn = document.createElement("button");
    btn.className = "demo-reset-btn";
    btn.textContent = "Reset Demo";
    btn.addEventListener("click", window.demoReset);
    bar.appendChild(btn);

    document.body.insertBefore(bar, document.body.firstChild);
    return bar;
  };

  /**
   * Fetch data/demo-version.json from the static server and compare it to the
   * version stored in localStorage.
   *
   * - First visit (no stored version): stores the server version silently.
   * - Versions match: nothing to do.
   * - Versions differ: updates the banner to inform the user that new demo
   *   data is available, without touching their localStorage data.
   *
   * Silently ignores network failures or a missing version file so the demo
   * works even when served locally without a version file.
   */
  window.demoCheckVersion = async function demoCheckVersion(bannerEl) {
    try {
      var res = await fetch("data/demo-version.json");
      if (!res.ok) return;
      var serverVersion = (await res.json()).v;
      if (!serverVersion) return;

      var storedVersion = localStorage.getItem("demo:version");
      if (!storedVersion) {
        // First visit after a reset or ever — record the current version.
        localStorage.setItem("demo:version", serverVersion);
        return;
      }
      if (storedVersion === serverVersion) return;

      // The app has been updated since the user's data was seeded.
      // Notify without auto-resetting — the user's edits are preserved.
      if (bannerEl) {
        bannerEl.className = "demo-banner demo-banner--stale";
        var msgEl = bannerEl.querySelector(".demo-banner-msg");
        if (msgEl) msgEl.textContent = "Demo data has been updated \u2014 Reset to load the latest.";
      }
    } catch (e) {
      // Network unavailable or file absent — silently ignore.
    }
  };

})();
