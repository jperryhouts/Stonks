/**
 * Tests for the request-level security controls:
 *   - cross-origin write rejection (Content-Type / Sec-Fetch-Site)
 *   - AUTH_RATE lockout and map bounding
 *
 * The HTTP tests run against a real server instance with auth disabled, which
 * is the configuration the other integration tests use. That is deliberate:
 * the write-origin check runs after authentication, so it has to hold on its
 * own rather than relying on a credential being required.
 */
const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");

// DATA_DIR must be set BEFORE requiring serve.js (it is read at module load).
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "portfolio-sec-test-"));
process.env.DATA_DIR = DATA_DIR;

const { server, AUTH_RATE, AUTH_CACHE } = require("../app/serve.js");

let PORT;

/** POST a raw body with caller-controlled headers. */
function rawPost(urlPath, body, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: PORT,
        path: urlPath,
        method: "POST",
        headers: { "Content-Length": Buffer.byteLength(body), ...headers },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const buf = Buffer.concat(chunks).toString();
          try { resolve({ status: res.statusCode, body: JSON.parse(buf) }); }
          catch { resolve({ status: res.statusCode, body: buf }); }
        });
      }
    );
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

describe("cross-origin write protection", () => {
  before(async () => {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    PORT = server.address().port;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  });

  it("rejects a text/plain body with 415", async () => {
    // The CSRF shape: enctype="text/plain" is a CORS-simple request, so a
    // cross-site form post needs no preflight and carries cached credentials.
    // The body below is what such a form produces and is valid JSON.
    const forged = '[{"date":"2020-01-01","symbol":"EVIL","shares":1,"price":1,"x":"=") ';
    const r = await rawPost("/api/trades", forged, { "Content-Type": "text/plain" });
    assert.equal(r.status, 415);
  });

  it("rejects a form-urlencoded body with 415", async () => {
    const r = await rawPost("/api/log", "tab=x", {
      "Content-Type": "application/x-www-form-urlencoded",
    });
    assert.equal(r.status, 415);
  });

  it("rejects a body with no Content-Type at all with 415", async () => {
    const r = await rawPost("/api/log", JSON.stringify({ tab: "x" }), {});
    assert.equal(r.status, 415);
  });

  it("rejects a cross-site request even when it declares JSON", async () => {
    const r = await rawPost("/api/log", JSON.stringify({ tab: "x" }), {
      "Content-Type": "application/json",
      "Sec-Fetch-Site": "cross-site",
    });
    assert.equal(r.status, 403);
  });

  it("rejects same-site (sibling subdomain) requests", async () => {
    const r = await rawPost("/api/log", JSON.stringify({ tab: "x" }), {
      "Content-Type": "application/json",
      "Sec-Fetch-Site": "same-site",
    });
    assert.equal(r.status, 403);
  });

  it("accepts a same-origin JSON request", async () => {
    const r = await rawPost("/api/log", JSON.stringify({ tab: "holdings" }), {
      "Content-Type": "application/json",
      "Sec-Fetch-Site": "same-origin",
    });
    assert.equal(r.status, 200);
  });

  it("accepts a JSON request from a client that sends no Sec-Fetch-Site", async () => {
    // Non-browser clients (curl, the fetcher) send no such header; requiring it
    // would break them, and they are not subject to the CSRF shape anyway.
    const r = await rawPost("/api/log", JSON.stringify({ tab: "holdings" }), {
      "Content-Type": "application/json",
    });
    assert.equal(r.status, 200);
  });

  it("ignores parameters on the Content-Type header", async () => {
    const r = await rawPost("/api/log", JSON.stringify({ tab: "holdings" }), {
      "Content-Type": "application/json; charset=utf-8",
    });
    assert.equal(r.status, 200);
  });

  it("still serves GET requests without a Content-Type", async () => {
    const r = await new Promise((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port: PORT, path: "/health", method: "GET" },
        (res) => { res.resume(); res.on("end", () => resolve({ status: res.statusCode })); }
      );
      req.on("error", reject);
      req.end();
    });
    assert.equal(r.status, 200);
  });
});

describe("AUTH_RATE lockout", () => {
  let _n = 0;
  const freshIP = () => `10.88.88.${_n++}`;

  it("does not block an IP below the failure threshold", () => {
    const ip = freshIP();
    for (let i = 0; i < AUTH_RATE.MAX_FAILURES - 1; i++) AUTH_RATE.record(ip);
    assert.equal(AUTH_RATE.blocked(ip), false);
    AUTH_RATE.reset(ip);
  });

  it("blocks an IP once it reaches the failure threshold", () => {
    const ip = freshIP();
    for (let i = 0; i < AUTH_RATE.MAX_FAILURES; i++) AUTH_RATE.record(ip);
    assert.equal(AUTH_RATE.blocked(ip), true);
    AUTH_RATE.reset(ip);
  });

  it("does not block an unknown IP", () => {
    assert.equal(AUTH_RATE.blocked(freshIP()), false);
  });

  it("lets a lockout lapse once LOCKOUT_MS has passed since the last attempt", () => {
    const ip = freshIP();
    for (let i = 0; i < AUTH_RATE.MAX_FAILURES; i++) AUTH_RATE.record(ip);
    // Backdate the last failure past the lockout window.
    AUTH_RATE._map.get(ip).ts = Date.now() - AUTH_RATE.LOCKOUT_MS - 1;
    assert.equal(AUTH_RATE.blocked(ip), false);
    AUTH_RATE.reset(ip);
  });

  it("clears the lockout on reset", () => {
    const ip = freshIP();
    for (let i = 0; i < AUTH_RATE.MAX_FAILURES; i++) AUTH_RATE.record(ip);
    AUTH_RATE.reset(ip);
    assert.equal(AUTH_RATE.blocked(ip), false);
  });
});

describe("AUTH_RATE map bounding", () => {
  it("keeps the tracked-IP map at or under MAX_ENTRIES", () => {
    const saved = AUTH_RATE._map;
    AUTH_RATE._map = new Map();
    try {
      for (let i = 0; i < AUTH_RATE.MAX_ENTRIES + 500; i++) AUTH_RATE.record(`10.77.${i >> 8}.${i & 255}`);
      assert.ok(
        AUTH_RATE._map.size <= AUTH_RATE.MAX_ENTRIES,
        `map grew to ${AUTH_RATE._map.size}, over MAX_ENTRIES ${AUTH_RATE.MAX_ENTRIES}`
      );
    } finally {
      AUTH_RATE._map = saved;
    }
  });

  it("evicts stale entries before recently active ones", () => {
    const saved = AUTH_RATE._map;
    AUTH_RATE._map = new Map();
    try {
      // One IP that is actively failing, recorded first so it is the oldest
      // insertion, then filled up with stale one-shot addresses.
      const attacker = "10.66.0.1";
      for (let i = 0; i < AUTH_RATE.MAX_FAILURES; i++) AUTH_RATE.record(attacker);

      for (let i = 0; i < AUTH_RATE.MAX_ENTRIES + 100; i++) {
        const ip = `10.55.${i >> 8}.${i & 255}`;
        AUTH_RATE.record(ip);
        // Age each filler entry so the attacker is the most recently active.
        AUTH_RATE._map.get(ip).ts = Date.now() - AUTH_RATE.EXPIRY_MS - 1;
      }

      assert.equal(
        AUTH_RATE.blocked(attacker), true,
        "an established lockout must survive a flood of one-shot addresses"
      );
    } finally {
      AUTH_RATE._map = saved;
    }
  });
});

describe("AUTH_RATE credential fingerprinting", () => {
  let _n = 0;
  const freshIP = () => `10.44.44.${_n++}`;

  it("counts one wrong password replayed across a page load as a single failure", () => {
    // A browser with a stale cached password reissues it for every subresource.
    // That is one wrong guess, and must not consume the whole failure budget.
    const ip = freshIP();
    for (let i = 0; i < AUTH_RATE.MAX_FAILURES * 2; i++) AUTH_RATE.record(ip, "same-cred");
    assert.equal(AUTH_RATE._map.get(ip).n, 1);
    assert.equal(AUTH_RATE.blocked(ip), false);
    AUTH_RATE.reset(ip);
  });

  it("counts each distinct wrong password", () => {
    const ip = freshIP();
    for (let i = 0; i < AUTH_RATE.MAX_FAILURES; i++) AUTH_RATE.record(ip, `cred-${i}`);
    assert.equal(AUTH_RATE._map.get(ip).n, AUTH_RATE.MAX_FAILURES);
    assert.equal(AUTH_RATE.blocked(ip), true);
    AUTH_RATE.reset(ip);
  });

  it("counts alternating wrong passwords rather than collapsing them", () => {
    // Only consecutive repeats collapse, so alternating guesses still count.
    const ip = freshIP();
    for (let i = 0; i < AUTH_RATE.MAX_FAILURES; i++) AUTH_RATE.record(ip, i % 2 ? "a" : "b");
    assert.equal(AUTH_RATE.blocked(ip), true);
    AUTH_RATE.reset(ip);
  });

  it("counts every attempt when called without a fingerprint", () => {
    const ip = freshIP();
    AUTH_RATE.record(ip);
    AUTH_RATE.record(ip);
    AUTH_RATE.record(ip);
    assert.equal(AUTH_RATE._map.get(ip).n, 3);
    AUTH_RATE.reset(ip);
  });
});

// ---------------------------------------------------------------------------
// Authenticated concurrency
//
// Basic Auth resends the password on every request, so each one reaches the
// scrypt verification. A page load is a dozen parallel requests carrying the
// same credential; they must all succeed. Regression test for those being
// refused with 503 by the concurrency cap.
// ---------------------------------------------------------------------------

const crypto = require("crypto");
const { spawn } = require("child_process");

const PASSWORD = "correct-horse-battery-staple";

function scryptAuthPass(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return "scrypt:" + salt.toString("base64") + ":" + hash.toString("base64");
}

// serve.js takes its port as argv[2], and listens on a fixed port rather than
// reporting an OS-assigned one, so each spawned server needs a distinct port
// picked up front. Randomised base to avoid colliding with anything local.
let nextPort = 20000 + Math.floor(Math.random() * 20000);

/** Start serve.js as a child process with auth enabled; resolve with its port. */
function startAuthedServer(env) {
  const port = nextPort++;
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [path.join(__dirname, "..", "app", "serve.js"), String(port)],
      {
        env: {
          ...process.env,
          DATA_DIR: path.join(__dirname, "..", "demo-data"),
          AUTH_PASS: scryptAuthPass(PASSWORD),
          ...env,
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    let out = "";
    let err = "";
    const timer = setTimeout(
      () => reject(new Error(`server did not start on ${port}\nstdout: ${out}\nstderr: ${err}`)),
      20000
    );
    child.stderr.on("data", (c) => { err += c.toString(); });
    child.stdout.on("data", (c) => {
      out += c.toString();
      if (out.includes(`Serving on http://localhost:${port}`)) {
        clearTimeout(timer);
        resolve({ child, port });
      }
    });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
  });
}

/** GET with Basic credentials; resolves with the status code. */
function authGet(port, urlPath, password, extraHeaders) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1", port, path: urlPath, method: "GET",
        headers: {
          Authorization: "Basic " + Buffer.from("x:" + password).toString("base64"),
          ...extraHeaders,
        },
      },
      (res) => { res.resume(); res.on("end", () => resolve(res.statusCode)); }
    );
    req.on("error", reject);
    req.end();
  });
}

describe("authenticated request concurrency", () => {
  let child, port;

  before(async () => { ({ child, port } = await startAuthedServer()); });
  after(() => { if (child) child.kill(); });

  it("serves a cold burst of parallel requests with the same credential", async () => {
    // Cold cache: every request arrives before any verification has finished,
    // so they must share one derivation rather than each starting their own.
    const paths = [
      "/", "/js/app-bundle.js", "/data/config.json", "/data/trades.json",
      "/data/market.json", "/data/retirement.json", "/data/assets.json",
      "/data/config.json", "/data/trades.json", "/data/market.json",
      "/data/retirement.json", "/data/assets.json",
    ];
    const codes = await Promise.all(paths.map((p) => authGet(port, p, PASSWORD)));
    assert.deepEqual(
      codes.filter((c) => c !== 200), [],
      "every authenticated request in a cold parallel burst should succeed"
    );
  });

  it("serves a warm burst of parallel requests", async () => {
    const codes = await Promise.all(
      Array.from({ length: 12 }, () => authGet(port, "/data/assets.json", PASSWORD))
    );
    assert.deepEqual(codes.filter((c) => c !== 200), []);
  });

  it("still rejects a wrong password", async () => {
    assert.equal(await authGet(port, "/data/assets.json", "wrong-password"), 401);
  });

  it("does not lock out after one wrong password replayed in parallel", async () => {
    // A browser holding a stale credential replays it across a page load. That
    // is one wrong guess and must not consume the failure budget.
    const { child: c2, port: p2 } = await startAuthedServer();
    try {
      await Promise.all(
        Array.from({ length: 12 }, () => authGet(p2, "/data/assets.json", "stale-password"))
      );
      assert.equal(await authGet(p2, "/data/assets.json", PASSWORD), 200);
    } finally {
      c2.kill();
    }
  });

  it("locks out after distinct wrong passwords", async () => {
    const { child: c3, port: p3 } = await startAuthedServer();
    try {
      for (let i = 0; i < 10; i++) await authGet(p3, "/", "guess-" + i);
      assert.equal(await authGet(p3, "/data/assets.json", PASSWORD), 429);
    } finally {
      c3.kill();
    }
  });
});

describe("AUTH_CACHE", () => {
  it("reports a freshly added credential as cached", () => {
    AUTH_CACHE.add("fp-a");
    assert.equal(AUTH_CACHE.has("fp-a"), true);
  });

  it("reports an unknown credential as not cached", () => {
    assert.equal(AUTH_CACHE.has("fp-never-added"), false);
  });

  it("expires an entry once its TTL has passed", () => {
    AUTH_CACHE.add("fp-b");
    AUTH_CACHE._map.set("fp-b", Date.now() - 1);
    assert.equal(AUTH_CACHE.has("fp-b"), false);
  });

  it("stays within MAX_ENTRIES", () => {
    for (let i = 0; i < AUTH_CACHE.MAX_ENTRIES + 20; i++) AUTH_CACHE.add("fp-bulk-" + i);
    assert.ok(AUTH_CACHE._map.size <= AUTH_CACHE.MAX_ENTRIES);
  });
});

// ---------------------------------------------------------------------------
// Trusted-proxy handling and the fixes from the serving-logic audit.
// ---------------------------------------------------------------------------

describe("X-Forwarded-For is not trusted by default", () => {
  let child, port;
  before(async () => { ({ child, port } = await startAuthedServer()); }); // no TRUSTED_PROXIES
  after(() => { if (child) child.kill(); });

  it("does not let a rotating forged header evade the lockout", async () => {
    // Ten distinct guesses, each claiming a different origin. If the header
    // were honoured these would land in ten separate buckets and never trip.
    for (let i = 0; i < 10; i++) {
      await authGet(port, "/", "guess-" + i, { "X-Forwarded-For": "10.1.1." + i });
    }
    assert.equal(await authGet(port, "/", "guess-x", { "X-Forwarded-For": "10.9.9.9" }), 429);
  });
});

describe("X-Forwarded-For from a configured proxy", () => {
  let child, port;
  before(async () => {
    ({ child, port } = await startAuthedServer({ TRUSTED_PROXIES: "127.0.0.1" }));
  });
  after(() => { if (child) child.kill(); });

  it("locks out the forwarded client, not everyone behind the proxy", async () => {
    for (let i = 0; i < 10; i++) {
      await authGet(port, "/", "guess-" + i, { "X-Forwarded-For": "203.0.113.5" });
    }
    assert.equal(
      await authGet(port, "/", "guess-x", { "X-Forwarded-For": "203.0.113.5" }), 429,
      "the offending client should be locked out"
    );
    assert.equal(
      await authGet(port, "/data/config.json", PASSWORD, { "X-Forwarded-For": "203.0.113.6" }), 200,
      "a different client behind the same proxy should be unaffected"
    );
  });
});

describe("a verified credential is not penalised for its IP", () => {
  let child, port;
  before(async () => { ({ child, port } = await startAuthedServer()); });
  after(() => { if (child) child.kill(); });

  it("serves promptly despite failures attributed to the same address", async () => {
    // An IP is not a caller: shared NAT or a forged header can attribute
    // failures to an address that also belongs to a legitimate session.
    assert.equal(await authGet(port, "/data/config.json", PASSWORD), 200);
    for (let i = 0; i < 5; i++) await authGet(port, "/", "bad-" + i);

    const started = Date.now();
    const code = await authGet(port, "/data/config.json", PASSWORD);
    const elapsed = Date.now() - started;

    assert.equal(code, 200);
    assert.ok(elapsed < 1000, `cached credential waited ${elapsed}ms; backoff should not apply`);
  });
});

describe("malformed requests do not take the server down", () => {
  let child, port;
  before(async () => { ({ child, port } = await startAuthedServer()); });
  after(() => { if (child) child.kill(); });

  it("survives a bad percent-escape in the path", async () => {
    // decodeURIComponent throws URIError here; unhandled, it exits the process.
    const code = await authGet(port, "/%", PASSWORD);
    assert.ok(code === 400 || code === 500, `expected an error status, got ${code}`);
    assert.equal(await authGet(port, "/data/config.json", PASSWORD), 200, "server should still be up");
  });
});
