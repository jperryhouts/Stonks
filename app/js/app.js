"use strict";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

// Defaults — overridden at startup by config/config.json
var COLORS = [
  { fill: "rgba(118, 185, 0, 0.55)", stroke: "#76b900" },
  { fill: "rgba(239, 68, 68, 0.55)", stroke: "rgb(239, 68, 68)" },
  { fill: "rgba(59, 130, 246, 0.55)", stroke: "rgb(59, 130, 246)" },
  { fill: "rgba(245, 158, 11, 0.55)", stroke: "rgb(245, 158, 11)" },
  { fill: "rgba(168, 85, 247, 0.55)", stroke: "rgb(168, 85, 247)" },
  { fill: "rgba(20, 184, 166, 0.55)", stroke: "rgb(20, 184, 166)" },
  { fill: "rgba(236, 72, 153, 0.55)", stroke: "rgb(236, 72, 153)" },
  { fill: "rgba(234, 179, 8, 0.55)", stroke: "rgb(234, 179, 8)" },
  { fill: "rgba(99, 102, 241, 0.55)", stroke: "rgb(99, 102, 241)" },
  { fill: "rgba(249, 115, 22, 0.55)", stroke: "rgb(249, 115, 22)" },
  { fill: "rgba(14, 165, 233, 0.55)", stroke: "rgb(14, 165, 233)" },
  { fill: "rgba(139, 92, 246, 0.55)", stroke: "rgb(139, 92, 246)" },
];
var EXPOSURE_MAP = {};
var EXPOSURE_DISPLAY = [];
var SYMBOL_ORDER = [];
var GROUPS = null;
var REBALANCING_CONFIG = { categories: [], targets: {}, tradeable: null };
var MARGIN_LOAN_DISPLAY = "proportional";
var GAINS_WINDOW = "YTD";

var PAD = { top: 12, right: 28, bottom: 28, left: 56 };
var ASPECT = 0.45;

// Formatting helpers — loaded from js/fmt.js via Portfolio namespace
var MONTHS = Portfolio.MONTHS;
var fmtDollar = Portfolio.fmtDollar;
var fmtShort = Portfolio.fmtShort;
var fmtDate = Portfolio.fmtDate;
var fmtDateLong = Portfolio.fmtDateLong;
var fmtShares = Portfolio.fmtShares;

// ---------------------------------------------------------------------------
// Demo mode helper
// ---------------------------------------------------------------------------

// Returns true when running as the static GitHub Pages demo.
// static.js sets window.DEMO_MODE = true before this file loads.
function isDemo() {
  return typeof DEMO_MODE !== "undefined" && DEMO_MODE;
}

// ---------------------------------------------------------------------------
// Data loading
// ---------------------------------------------------------------------------

async function fetchJSON(url) {
  if (isDemo()) {
    var cached = demoGet(url);
    if (cached !== null) return cached;
  }
  var res = await fetch(url);
  if (!res.ok) throw new Error("Failed to fetch " + url + ": " + res.status);
  var data = await res.json();
  if (isDemo()) {
    demoSet(url, data); // no-op for unmapped URLs (e.g. market.json is always fetched fresh)
  }
  return data;
}

// ETag captured from the last GET of retirement.json; sent as If-Match on writes.
var retirementEtag = null;

// ETag captured from the last GET of trades.json; nulled after writes so the
// next auto-refresh fetches unconditionally (trades POST doesn't return an etag).
var tradesEtag = null;

// ETag captured from the last GET of market.json; used for conditional refresh checks.
var marketEtag = null;
var lastMarketLoadTime = null;

async function fetchRetirementData() {
  if (isDemo()) {
    try { return await fetchJSON("data/retirement.json"); } catch (e) { return null; }
  }
  try {
    var res = await fetch("data/retirement.json");
    if (!res.ok) return null;
    retirementEtag = res.headers.get("etag");
    return await res.json();
  } catch (e) {
    return null;
  }
}

async function fetchTradesData() {
  if (isDemo()) {
    try { return await fetchJSON("data/trades.json"); } catch (e) { return []; }
  }
  try {
    var res = await fetch("data/trades.json");
    if (!res.ok) return [];
    tradesEtag = res.headers.get("etag");
    return await res.json();
  } catch (e) {
    return [];
  }
}

async function fetchMarketData() {
  var res = await fetch("data/market.json");
  if (!res.ok) throw new Error("Failed to fetch data/market.json: " + res.status);
  marketEtag = res.headers.get("etag");
  lastMarketLoadTime = Date.now();
  return res.json();
}

// Config parser — loaded from js/config.js via Portfolio namespace
var parseConfig = Portfolio.parseConfig;

/**
 * Load data/config.json and apply to globals. Failures are non-fatal (defaults remain).
 * Structure: { chartColors: [...], exposure: { allocations: [...], display: [...] } }
 */
async function loadConfig() {
  try {
    var cfg = await fetchJSON("data/config.json").catch(function () { return null; });
    if (!cfg) return;
    var parsed = parseConfig(cfg);
    if (parsed.colors) COLORS = parsed.colors;
    if (parsed.exposureMap) EXPOSURE_MAP = parsed.exposureMap;
    if (parsed.exposureDisplay) EXPOSURE_DISPLAY = parsed.exposureDisplay;
    // Assigned unconditionally so removing the key in Settings takes effect
    // on reload instead of leaving the previous value in place.
    SYMBOL_ORDER = parsed.symbolOrder || [];
    GROUPS = parsed.groups;
    if (parsed.rebalancingConfig) REBALANCING_CONFIG = parsed.rebalancingConfig;
    if (parsed.marginLoanDisplay) MARGIN_LOAN_DISPLAY = parsed.marginLoanDisplay;
  } catch (e) {
    // Config load failure is non-fatal; defaults remain
  }
}

// Data processing — loaded from js/data.js via Portfolio namespace
var processData = Portfolio.processData;
var niceMax = Portfolio.niceMax;
var filterData = Portfolio.filterData;
var rebuildCumulatives = Portfolio.rebuildCumulatives;
var applySymbolOrder = Portfolio.applySymbolOrder;
var applyGroups = Portfolio.applyGroups;

// Retirement account interpolation — loaded from js/retirement.js via Portfolio namespace
var mergeRetirement = Portfolio.mergeRetirement;

// Computed assets — loaded from js/assets.js via Portfolio namespace
var computeMortgageEquity = Portfolio.computeMortgageEquity;
var computeIBondValue = Portfolio.computeIBondValue;
var mergeAssets = Portfolio.mergeAssets;

// Capital gains computation — loaded from js/gains.js via Portfolio namespace
var computeGains = Portfolio.computeGains;

// Return metrics — loaded from js/returns.js via Portfolio namespace
var assetCashFlows = Portfolio.assetCashFlows;
var computeReturns = Portfolio.computeReturns;

// UI utilities — loaded from js/ui-utils.js via Portfolio namespace
var localDateString = Portfolio.localDateString;
var tableArrowNav = Portfolio.tableArrowNav;
var historyDeltaStyle = Portfolio.historyDeltaStyle;

// Allocation — loaded from js/allocation.js via Portfolio namespace
var buildAllocationPanel = Portfolio.buildAllocationPanel;

// Settings — loaded from js/settings.js via Portfolio namespace
var buildSettingsPanel = Portfolio.buildSettingsPanel;

// ---------------------------------------------------------------------------
// Canvas setup
// ---------------------------------------------------------------------------

function setupCanvas(canvas, wrapEl) {
  var dpr = window.devicePixelRatio || 1;
  var cssW = wrapEl.clientWidth;
  var cssH = Math.round(cssW * ASPECT);

  canvas.width = cssW * dpr;
  canvas.height = cssH * dpr;
  canvas.style.width = cssW + "px";
  canvas.style.height = cssH + "px";

  var ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  return { ctx: ctx, w: cssW, h: cssH };
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

function drawChart(chart, data, hoverIdx) {
  var ctx = chart.ctx;
  var w = chart.w;
  var h = chart.h;
  var cd = data.chartData;
  var len = cd.length;
  if (len < 2) return;

  PAD.left = w < 420 ? 44 : 56;
  var pL = PAD.left,
    pT = PAD.top;
  var pW = w - PAD.left - PAD.right;
  var pH = h - PAD.top - PAD.bottom;

  ctx.clearRect(0, 0, w, h);

  function xFor(i) {
    return pL + (i / (len - 1)) * pW;
  }
  function yFor(v) {
    return pT + pH - (v / data.yMax) * pH;
  }

  // Grid lines & Y labels
  var tickCount = 5;
  var tickStep = data.yMax / tickCount;
  ctx.textBaseline = "middle";
  ctx.textAlign = "right";
  ctx.font = "11px system-ui, sans-serif";

  for (var t = 0; t <= tickCount; t++) {
    var val = t * tickStep;
    var y = yFor(val);
    ctx.beginPath();
    ctx.moveTo(pL, y);
    ctx.lineTo(pL + pW, y);
    ctx.strokeStyle = "#e5e5e5";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#888";
    ctx.fillText(fmtShort(val), pL - 8, y);
  }

  // X labels — fit as many as the available width can comfortably hold
  var labelCount = Math.min(Math.max(2, Math.floor(pW / 60)), 8, len);
  var labelStep = Math.floor(len / labelCount);
  ctx.textAlign = "center";
  ctx.textBaseline = "top";

  for (var li = 0; li < len; li += labelStep) {
    var lx = xFor(li);
    ctx.fillStyle = "#888";
    ctx.fillText(fmtDate(cd[li].date), lx, pT + pH + 8);
    // small tick
    ctx.beginPath();
    ctx.moveTo(lx, pT + pH);
    ctx.lineTo(lx, pT + pH + 4);
    ctx.strokeStyle = "#ccc";
    ctx.stroke();
  }

  // Stacked areas — draw topmost first so bottom layers paint over
  var symbols = data.symbols;
  var liabSet = {};
  if (data.liabilitySymbols) {
    for (var lsi = 0; lsi < data.liabilitySymbols.length; lsi++) {
      liabSet[data.liabilitySymbols[lsi]] = true;
    }
  }
  for (var si = symbols.length - 1; si >= 0; si--) {
    if (liabSet[symbols[si]]) continue; // skip liability bands
    ctx.beginPath();
    // Top edge (cumulative[si])
    for (var di = 0; di < len; di++) {
      var px = xFor(di);
      var py = yFor(cd[di].cumulative[si]);
      if (di === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    // Bottom edge (cumulative[si-1] or 0)
    for (var di2 = len - 1; di2 >= 0; di2--) {
      var bx = xFor(di2);
      var by = si > 0 ? yFor(cd[di2].cumulative[si - 1]) : yFor(0);
      ctx.lineTo(bx, by);
    }
    ctx.closePath();

    var ci = si % COLORS.length;
    ctx.fillStyle = COLORS[ci].fill;
    ctx.fill();

    // Stroke just the top edge
    ctx.beginPath();
    for (var di3 = 0; di3 < len; di3++) {
      var sx = xFor(di3);
      var sy = yFor(cd[di3].cumulative[si]);
      if (di3 === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.strokeStyle = COLORS[ci].stroke;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // Baseline
  ctx.beginPath();
  ctx.moveTo(pL, yFor(0));
  ctx.lineTo(pL + pW, yFor(0));
  ctx.strokeStyle = "#ccc";
  ctx.lineWidth = 1;
  ctx.stroke();

  // Hover line
  if (hoverIdx != null && hoverIdx >= 0 && hoverIdx < len) {
    var hx = xFor(hoverIdx);
    ctx.beginPath();
    ctx.moveTo(hx, pT);
    ctx.lineTo(hx, pT + pH);
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = "#555";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
  }
}

// ---------------------------------------------------------------------------
// Detail panel
// ---------------------------------------------------------------------------

function updateDetail(data, idx) {
  var pt = data.chartData[idx];
  var prev = idx > 0 ? data.chartData[idx - 1] : null;
  var first = data.chartData[0];
  var symbols = data.symbols;

  document.getElementById("detail").classList.remove("hidden");
  document.getElementById("detail-date").textContent = fmtDateLong(pt.date);

  var tbody = document.getElementById("detail-body");
  tbody.innerHTML = "";

  for (var i = 0; i < symbols.length; i++) {
    var sym = symbols[i];
    var shares = pt.positions[sym] || 0;
    var value = pt.values[sym] || 0;
    if (value < 0.01 && value > -0.01 && shares < 1e-4) continue;
    var price = parseFloat(pt.prices[sym]) || 0;

    var tr = document.createElement("tr");

    // Asset cell with color swatch
    var tdAsset = document.createElement("td");
    var swatch = document.createElement("span");
    swatch.className = "swatch";
    swatch.style.backgroundColor = COLORS[i % COLORS.length].stroke;
    tdAsset.appendChild(swatch);
    tdAsset.appendChild(document.createTextNode(sym));
    tr.appendChild(tdAsset);

    var tdShares = document.createElement("td");
    tdShares.className = "col-shares";
    tdShares.textContent = shares >= 1e-4 ? fmtShares(shares) : "\u2014";
    tr.appendChild(tdShares);

    var tdPrice = document.createElement("td");
    tdPrice.className = "col-price";
    tdPrice.textContent = price > 0 && shares >= 1e-4 ? fmtDollar(price) : "\u2014";
    tr.appendChild(tdPrice);

    var tdVal = document.createElement("td");
    tdVal.textContent = fmtDollar(value);
    tr.appendChild(tdVal);

    var tdChg = document.createElement("td");
    if (prev) {
      var prevValue = prev.values[sym] || 0;
      var chg = value - prevValue;
      var sign = chg >= 0 ? "+" : "";
      tdChg.textContent = sign + fmtDollar(chg);
      tdChg.style.color = chg >= 0 ? "#16a34a" : "#dc2626";
    } else {
      tdChg.textContent = "\u2014";
    }
    tr.appendChild(tdChg);

    var tdWinChg = document.createElement("td");
    tdWinChg.className = "col-win-chg";
    var firstValue = first.values[sym] || 0;
    var winChg = value - firstValue;
    var winSign = winChg >= 0 ? "+" : "";
    tdWinChg.textContent = winSign + fmtDollar(winChg);
    tdWinChg.style.color = winChg >= 0 ? "#16a34a" : "#dc2626";
    tr.appendChild(tdWinChg);

    tbody.appendChild(tr);
  }

  document.getElementById("detail-total").textContent = fmtDollar(pt.total);

  var totalChgEl = document.getElementById("detail-change");
  if (prev) {
    var totalChg = pt.total - prev.total;
    var totalSign = totalChg >= 0 ? "+" : "";
    totalChgEl.textContent = totalSign + fmtDollar(totalChg);
    totalChgEl.style.color = totalChg >= 0 ? "#16a34a" : "#dc2626";
  } else {
    totalChgEl.textContent = "\u2014";
  }

  var winTotalEl = document.getElementById("detail-win-chg");
  var winTotal = pt.total - first.total;
  var winTotalSign = winTotal >= 0 ? "+" : "";
  winTotalEl.textContent = winTotalSign + fmtDollar(winTotal);
  winTotalEl.style.color = winTotal >= 0 ? "#16a34a" : "#dc2626";
}

function hideDetail() {
  document.getElementById("detail").classList.add("hidden");
}

// ---------------------------------------------------------------------------
// Interaction
// ---------------------------------------------------------------------------

// Returns an object with an `update` method so resize can swap in new chart
// dimensions without re-attaching DOM listeners.
function attachListeners(canvas, state, chartRef) {
  var lastIdx = null;
  var rafPending = false;

  function idxFromX(clientX) {
    var pL = PAD.left;
    var pW = chartRef.w - PAD.left - PAD.right;
    var len = state.data.chartData.length;
    var rect = canvas.getBoundingClientRect();
    var mx = clientX - rect.left;
    if (mx < pL || mx > pL + pW) return null;
    var idx = Math.round(((mx - pL) / pW) * (len - 1));
    return Math.max(0, Math.min(len - 1, idx));
  }

  function redraw(idx) {
    drawChart(chartRef, state.data, idx);
    var detailIdx = idx != null ? idx : state.data.chartData.length - 1;
    if (detailIdx >= 0) updateDetail(state.data, detailIdx);
    else hideDetail();
  }

  function onMove(clientX) {
    var idx = idxFromX(clientX);
    if (idx === lastIdx) return;
    lastIdx = idx;
    if (!rafPending) {
      rafPending = true;
      requestAnimationFrame(function () {
        rafPending = false;
        redraw(lastIdx);
      });
    }
  }

  canvas.addEventListener("mousemove", function (e) {
    onMove(e.clientX);
  });
  canvas.addEventListener("mouseleave", function () {
    lastIdx = null;
    redraw(null);
  });

  canvas.addEventListener(
    "touchmove",
    function (e) {
      e.preventDefault();
      if (e.touches.length > 0) onMove(e.touches[0].clientX);
    },
    { passive: false },
  );
  canvas.addEventListener("touchend", function () {
    lastIdx = null;
    redraw(null);
  });
}

// ---------------------------------------------------------------------------
// History table
// ---------------------------------------------------------------------------

// Shared popup for history cell deltas — touch-friendly alternative to title tooltip.
var _histPopup = null;
var _histPopupCell = null;

function _histGetPopup() {
  if (!_histPopup) {
    _histPopup = document.createElement("div");
    _histPopup.className = "history-cell-popup";
    _histPopup.style.display = "none";
    document.body.appendChild(_histPopup);
    document.addEventListener("click", function () {
      _histHidePopup();
    });
  }
  return _histPopup;
}

function _histHidePopup() {
  if (_histPopup) _histPopup.style.display = "none";
  _histPopupCell = null;
}

function _histShowPopup(td, text) {
  var popup = _histGetPopup();
  popup.textContent = text;
  popup.style.display = "block";

  var rect = td.getBoundingClientRect();
  var left = Math.max(8, Math.min(rect.left, window.innerWidth - 170));
  var below = rect.bottom + 6;
  var above = rect.top - 6;

  if (below + 44 > window.innerHeight && rect.top > 60) {
    popup.style.top = above + "px";
    popup.style.transform = "translateY(-100%)";
  } else {
    popup.style.top = below + "px";
    popup.style.transform = "";
  }
  popup.style.left = left + "px";
  _histPopupCell = td;
}

// ---------------------------------------------------------------------------
// Retirement cell inline edit dialog
// ---------------------------------------------------------------------------

var _histEditDlg = null;
// _histEditState captures a reference to the module-level `retirement` object at
// dialog-open time.  The auto-refresh path (performRefresh) must NOT reassign
// `retirement` while _histEditState !== null — otherwise the dialog's save would
// operate on a detached object and could overwrite fresher server data.
// The hasDirtyEdits() guard in performRefresh preserves this invariant.
var _histEditState = null; // { date, account, retirement, rebuildAll }

function _histGetEditDialog() {
  if (_histEditDlg) return _histEditDlg;

  var dlg = document.createElement("div");
  dlg.className = "hist-edit-dialog";
  dlg.style.display = "none";

  var header = document.createElement("div");
  header.className = "hist-edit-header";
  dlg.appendChild(header);

  var input = document.createElement("input");
  input.type = "number";
  input.className = "trades-input hist-edit-input";
  input.placeholder = "0.00";
  input.step = "0.01";
  input.min = "0";
  dlg.appendChild(input);

  var btnRow = document.createElement("div");
  btnRow.className = "hist-edit-btn-row";

  var saveBtn = document.createElement("button");
  saveBtn.className = "trades-btn trades-btn-primary";
  saveBtn.textContent = "Save";
  saveBtn.addEventListener("click", function () { _histEditSave(); });

  var cancelBtn = document.createElement("button");
  cancelBtn.className = "trades-btn";
  cancelBtn.textContent = "Cancel";
  cancelBtn.addEventListener("click", function () { _histEditHide(); });

  var delBtn = document.createElement("button");
  delBtn.className = "trades-btn trades-btn-danger";
  delBtn.textContent = "Delete";
  delBtn.addEventListener("click", function () { _histEditDelete(); });

  btnRow.appendChild(saveBtn);
  btnRow.appendChild(cancelBtn);
  btnRow.appendChild(delBtn);
  dlg.appendChild(btnRow);

  var statusEl = document.createElement("div");
  statusEl.className = "hist-edit-status";
  statusEl.style.display = "none";
  dlg.appendChild(statusEl);

  document.body.appendChild(dlg);

  // Dismiss on outside click
  document.addEventListener("click", function (e) {
    if (_histEditDlg && _histEditDlg.style.display !== "none" && !_histEditDlg.contains(e.target)) {
      _histEditHide();
    }
  });

  // Dismiss on Escape; save on Enter
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") _histEditHide();
  });
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); _histEditSave(); }
  });

  _histEditDlg = dlg;
  return dlg;
}

function _histEditShow(td, date, sym, retirement, rebuildAll, currentVal) {
  var dlg = _histGetEditDialog();
  _histEditState = { date: date, account: sym, retirement: retirement, rebuildAll: rebuildAll };

  dlg.querySelector(".hist-edit-header").textContent = sym + " \u2014 " + date;
  var statusEl = dlg.querySelector(".hist-edit-status");
  if (statusEl) { statusEl.textContent = ""; statusEl.style.display = "none"; }

  // Pre-populate with existing ground-truth value; fall back to interpolated cell value
  var existingVal = "";
  var values = retirement.values || [];
  for (var i = 0; i < values.length; i++) {
    if (values[i].date === date && values[i].account === sym) {
      existingVal = values[i].value;
      break;
    }
  }

  var input = dlg.querySelector(".hist-edit-input");
  input.value = existingVal !== "" ? existingVal : (currentVal ? currentVal.toFixed(2) : "");

  // Show Delete button only when an existing ground-truth entry exists
  var delBtn = dlg.querySelector(".hist-edit-btn-row").querySelectorAll("button")[2];
  delBtn.style.display = existingVal !== "" ? "" : "none";

  // Position near cell, clamped to viewport
  dlg.style.display = "block";
  var rect = td.getBoundingClientRect();
  var dlgW = 220;
  var dlgH = 120;
  var left = Math.max(8, Math.min(rect.left, window.innerWidth - dlgW - 8));
  var below = rect.bottom + 6;
  if (below + dlgH > window.innerHeight && rect.top > dlgH + 10) {
    dlg.style.top = (rect.top - dlgH - 6) + "px";
  } else {
    dlg.style.top = below + "px";
  }
  dlg.style.left = left + "px";

  input.focus();
  input.select();
}

function _histEditHide() {
  if (_histEditDlg) _histEditDlg.style.display = "none";
  _histEditState = null;
}

function _histEditSave() {
  if (!_histEditState) return;
  var dlg = _histGetEditDialog();
  var rawVal = dlg.querySelector(".hist-edit-input").value.trim();
  if (rawVal === "" || isNaN(parseFloat(rawVal))) return;

  var date = _histEditState.date;
  var account = _histEditState.account;
  var values = _histEditState.retirement.values;
  var found = false;
  for (var i = 0; i < values.length; i++) {
    if (values[i].date === date && values[i].account === account) {
      values[i] = { date: date, account: account, value: rawVal };
      found = true;
      break;
    }
  }
  if (!found) {
    values.push({ date: date, account: account, value: rawVal });
  }
  _histEditPost(_histEditState);
}

function _histEditDelete() {
  if (!_histEditState) return;
  var date = _histEditState.date;
  var account = _histEditState.account;
  var values = _histEditState.retirement.values;
  for (var i = 0; i < values.length; i++) {
    if (values[i].date === date && values[i].account === account) {
      values.splice(i, 1);
      break;
    }
  }
  _histEditPost(_histEditState);
}

function _histEditPost(state) {
  var payload = { accounts: state.retirement.accounts, values: state.retirement.values, contributions: state.retirement.contributions };
  if (isDemo()) {
    demoSet("data/retirement.json", payload);
    _histEditHide();
    if (state.rebuildAll) state.rebuildAll();
    return;
  }
  var headers = { "Content-Type": "application/json" };
  if (retirementEtag) headers["If-Match"] = retirementEtag;
  var dlg = _histEditDlg;
  var statusEl = dlg ? dlg.querySelector(".hist-edit-status") : null;
  fetch("/api/retirement", {
    method: "POST",
    headers: headers,
    body: JSON.stringify(payload),
  })
    .then(function (res) { return res.json().then(function (data) { return { status: res.status, data: data }; }); })
    .then(function (resp) {
      if (resp.status === 412) {
        if (statusEl) {
          statusEl.textContent = "Save failed: file was modified externally. Reload the page and re-apply your edit.";
          statusEl.style.display = "";
        }
        return;
      }
      if (resp.data.etag) retirementEtag = resp.data.etag;
      _histEditHide();
      if (!resp.data.error && state.rebuildAll) state.rebuildAll();
    })
    .catch(function (err) {
      console.error("Failed to save retirement value:", err);
      _histEditHide();
    });
}

function _histAttachEditHandler(td, date, sym, retirement, rebuildAll, currentVal) {
  td.classList.add("history-editable");
  td.style.cursor = "pointer";

  // Desktop: double-click
  td.addEventListener("dblclick", function (e) {
    e.stopPropagation();
    _histEditShow(td, date, sym, retirement, rebuildAll, currentVal);
  });

  // Mobile: long-press (~600 ms)
  var longPressTimer = null;
  td.addEventListener("touchstart", function () {
    longPressTimer = setTimeout(function () {
      longPressTimer = null;
      _histEditShow(td, date, sym, retirement, rebuildAll, currentVal);
    }, 600);
  }, { passive: true });
  td.addEventListener("touchend", function () {
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
  });
  td.addEventListener("touchmove", function () {
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; }
  }, { passive: true });
}

function buildHistoryTable(data, retirement, rebuildAll, trades, marketTickers) {
  var container = document.getElementById("panel-history");

  // Sub-tab bar
  var subtabBar = document.createElement("div");
  subtabBar.className = "subtabs";
  var balancesBtn = document.createElement("button");
  balancesBtn.className = "subtab active";
  balancesBtn.textContent = "Balances";
  var tradesBtn = document.createElement("button");
  tradesBtn.className = "subtab";
  tradesBtn.textContent = "Trades";
  var contribBtn = document.createElement("button");
  contribBtn.className = "subtab";
  contribBtn.textContent = "Retirement Contributions";
  subtabBar.appendChild(balancesBtn);
  subtabBar.appendChild(tradesBtn);
  subtabBar.appendChild(contribBtn);
  container.appendChild(subtabBar);

  // Sub-panels
  var balancesPanel = document.createElement("div");
  balancesPanel.className = "wide-table-scroll";
  container.appendChild(balancesPanel);
  var tradesSubPanel = document.createElement("div");
  tradesSubPanel.id = "panel-trades";
  tradesSubPanel.className = "hidden";
  container.appendChild(tradesSubPanel);
  var contribSubPanel = document.createElement("div");
  contribSubPanel.id = "panel-contributions";
  contribSubPanel.className = "hidden";
  container.appendChild(contribSubPanel);

  var cd = data.chartData;
  var symbols = data.symbols;

  // Build retirement lookup sets
  var retirementSet = {};
  var gtSet = {};
  var acctHasAnyValues = {};
  if (retirement) {
    var _accts = retirement.accounts || [];
    for (var _ai = 0; _ai < _accts.length; _ai++) {
      retirementSet[_accts[_ai].name] = true;
    }
    var _vals = retirement.values || [];
    for (var _vi = 0; _vi < _vals.length; _vi++) {
      gtSet[_vals[_vi].date + ":" + _vals[_vi].account] = true;
      acctHasAnyValues[_vals[_vi].account] = true;
    }
  }

  // Split symbols into active (current value > 0) vs zero (currently $0, collapsed by default)
  var latestPt = cd.length > 0 ? cd[cd.length - 1] : null;
  var activeSymbols = [], zeroSymbols = [];
  for (var si = 0; si < symbols.length; si++) {
    if (latestPt && (latestPt.values[symbols[si]] || 0) === 0) {
      zeroSymbols.push(symbols[si]);
    } else {
      activeSymbols.push(symbols[si]);
    }
  }
  var hasZeroCols = zeroSymbols.length > 0;

  var table = document.createElement("table");
  table.id = "history-table";

  // Header
  var thead = document.createElement("thead");
  var headerRow = document.createElement("tr");

  var thDate = document.createElement("th");
  thDate.textContent = "Date";
  headerRow.appendChild(thDate);

  for (var i = 0; i < activeSymbols.length; i++) {
    var th = document.createElement("th");
    th.textContent = activeSymbols[i];
    if (retirementSet[activeSymbols[i]]) th.classList.add("history-editable");
    headerRow.appendChild(th);
  }

  if (hasZeroCols) {
    var thExpand = document.createElement("th");
    thExpand.className = "history-expand-col";
    var expandBtn = document.createElement("button");
    expandBtn.className = "history-expand-btn";
    expandBtn.textContent = "+";
    expandBtn.title = "Show columns with $0 current value: " + zeroSymbols.join(", ");
    expandBtn.addEventListener("click", function () {
      var expanding = !table.classList.contains("expanded");
      table.classList.toggle("expanded");
      expandBtn.textContent = expanding ? "−" : "+";
      expandBtn.title = expanding
        ? "Hide columns with $0 current value"
        : "Show columns with $0 current value: " + zeroSymbols.join(", ");
    });
    thExpand.appendChild(expandBtn);
    headerRow.appendChild(thExpand);

    for (var i2 = 0; i2 < zeroSymbols.length; i2++) {
      var thZ = document.createElement("th");
      thZ.textContent = zeroSymbols[i2];
      thZ.className = "zero-col";
      if (retirementSet[zeroSymbols[i2]]) thZ.classList.add("history-editable");
      headerRow.appendChild(thZ);
    }
  }

  var thTotal = document.createElement("th");
  thTotal.textContent = "Total";
  headerRow.appendChild(thTotal);

  thead.appendChild(headerRow);
  table.appendChild(thead);

  // Body — built incrementally via requestIdleCallback so the main thread
  // stays responsive (chart hover etc.) while the history table fills in.
  var tbody = document.createElement("tbody");
  var j = cd.length - 1;

  // requestIdleCallback shimmed for environments that lack it (old Safari).
  var _rIC = window.requestIdleCallback || function (cb) {
    setTimeout(function () { cb({ timeRemaining: function () { return 50; } }); }, 0);
  };

  function _finalize() {
    table.appendChild(tbody);
    balancesPanel.appendChild(table);

    // Sub-tab switching
    balancesBtn.addEventListener("click", function () {
      balancesBtn.classList.add("active");
      tradesBtn.classList.remove("active");
      contribBtn.classList.remove("active");
      balancesPanel.classList.remove("hidden");
      tradesSubPanel.classList.add("hidden");
      contribSubPanel.classList.add("hidden");
    });
    tradesBtn.addEventListener("click", function () {
      tradesBtn.classList.add("active");
      balancesBtn.classList.remove("active");
      contribBtn.classList.remove("active");
      tradesSubPanel.classList.remove("hidden");
      balancesPanel.classList.add("hidden");
      contribSubPanel.classList.add("hidden");
    });
    contribBtn.addEventListener("click", function () {
      contribBtn.classList.add("active");
      balancesBtn.classList.remove("active");
      tradesBtn.classList.remove("active");
      contribSubPanel.classList.remove("hidden");
      balancesPanel.classList.add("hidden");
      tradesSubPanel.classList.add("hidden");
    });

    // Populate trades and contributions sub-tabs
    buildTradesPanel(trades, marketTickers, rebuildAll);
    buildContributionsPanel(retirement, rebuildAll);

    console.log("App fully loaded in " + (performance.now() / 1000).toFixed(2) + "s");
  }

  function _buildChunk(deadline) {
    while (j >= 0 && deadline.timeRemaining() > 2) {
      var pt = cd[j];
      var prev = j > 0 ? cd[j - 1] : null;
      var tr = document.createElement("tr");

      var rowDate = pt.date.slice(0, 10);
      var tdDate = document.createElement("td");
      tdDate.textContent = rowDate;
      tr.appendChild(tdDate);

      for (var k = 0; k < activeSymbols.length; k++) {
        var sym = activeSymbols[k];
        var val = pt.values[sym] || 0;
        var td = document.createElement("td");
        if (retirementSet[sym] && !acctHasAnyValues[sym]) {
          td.textContent = "—";
          td.style.color = "#9ca3af";
          td.title = "No ground-truth values recorded yet — double-click to add one";
        } else {
          td.textContent = fmtDollar(val);
          if (retirementSet[sym] && gtSet[rowDate + ":" + sym]) {
            td.style.fontWeight = "bold";
          }
          if (prev !== null) {
            var prevVal = prev.values[sym] || 0;
            historyColorCell(td, val, prevVal);
          }
        }
        if (retirementSet[sym] && retirement) {
          _histAttachEditHandler(td, rowDate, sym, retirement, rebuildAll, val);
        }
        tr.appendChild(td);
      }

      if (hasZeroCols) {
        var tdPlaceholder = document.createElement("td");
        tdPlaceholder.className = "history-expand-col";
        tr.appendChild(tdPlaceholder);

        for (var m = 0; m < zeroSymbols.length; m++) {
          var symZ = zeroSymbols[m];
          var valZ = pt.values[symZ] || 0;
          var tdZ = document.createElement("td");
          tdZ.className = "zero-col";
          if (retirementSet[symZ] && !acctHasAnyValues[symZ]) {
            tdZ.textContent = "—";
            tdZ.style.color = "#9ca3af";
            tdZ.title = "No ground-truth values recorded yet — double-click to add one";
          } else {
            tdZ.textContent = fmtDollar(valZ);
            if (retirementSet[symZ] && gtSet[rowDate + ":" + symZ]) {
              tdZ.style.fontWeight = "bold";
            }
            if (prev !== null) {
              var prevValZ = prev.values[symZ] || 0;
              historyColorCell(tdZ, valZ, prevValZ);
            }
          }
          if (retirementSet[symZ] && retirement) {
            _histAttachEditHandler(tdZ, rowDate, symZ, retirement, rebuildAll, valZ);
          }
          tr.appendChild(tdZ);
        }
      }

      var tdTotal = document.createElement("td");
      tdTotal.textContent = fmtDollar(pt.total);
      if (prev !== null) {
        historyColorCell(tdTotal, pt.total, prev.total);
      }
      tr.appendChild(tdTotal);

      tbody.appendChild(tr);
      j--;
    }

    if (j >= 0) {
      _rIC(_buildChunk, { timeout: 500 });
    } else {
      _finalize();
    }
  }

  _rIC(_buildChunk, { timeout: 500 });
}

// Apply a red→white→green background and a delta tooltip to a history cell.
function historyColorCell(td, val, prevVal) {
  var s = historyDeltaStyle(val, prevVal);
  td.style.background = s.background;
  td.title = s.title;
  td.style.cursor = "default";
  td.addEventListener("click", function (e) {
    e.stopPropagation();
    if (_histPopupCell === td) {
      _histHidePopup();
    } else {
      _histShowPopup(td, s.title);
    }
  });
}

// ---------------------------------------------------------------------------
// Exposure panel
// ---------------------------------------------------------------------------

function computeExposure(data) {
  var cd = data.chartData;
  if (cd.length === 0) return null;

  var latest = cd[cd.length - 1];
  var symbols = data.symbols;
  var buckets = {};

  for (var i = 0; i < symbols.length; i++) {
    var sym = symbols[i];
    var val = latest.values[sym] || 0;
    var map = EXPOSURE_MAP[sym];
    if (!map) continue;
    for (var cat in map) {
      buckets[cat] = (buckets[cat] || 0) + val * map[cat];
    }
  }

  var mappedTotal = 0;
  for (var cat in buckets) mappedTotal += buckets[cat];

  return { buckets: buckets, total: mappedTotal };
}

function drawExposureChart(wrap, rows, barColors, total, onHighlight) {
  if (total <= 0) return;
  var dpr = window.devicePixelRatio || 1;
  var size = 280;
  var cx = size / 2, cy = size / 2;
  var r = size / 2 - 6;

  var canvas = document.createElement("canvas");
  canvas.width  = size * dpr;
  canvas.height = size * dpr;
  canvas.style.width  = size + "px";
  canvas.style.height = size + "px";

  wrap.appendChild(canvas);

  var ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  var innerR1 = r * 0.27;
  var innerR2 = r * 0.64;
  var outerR1 = r * 0.69;
  var outerR2 = r * 0.95;

  var GAP   = 0.018;
  var START = -Math.PI / 2;

  var innerSlices = [];
  var lastParentIdx = -1;

  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var color = barColors[row.name] || "#888";
    if (!row.indent) {
      innerSlices.push({ name: row.name, value: row.value, color: color, isGroup: row.group, children: [] });
      lastParentIdx = row.group ? innerSlices.length - 1 : -1;
    } else {
      if (lastParentIdx >= 0) {
        innerSlices[lastParentIdx].children.push({ name: row.name, value: row.value, color: color });
      }
    }
  }

  var N = innerSlices.length;
  if (N === 0) return;
  var totalSweep = 2 * Math.PI - N * GAP;

  var angle = START;
  for (var i = 0; i < N; i++) {
    var s = innerSlices[i];
    s.sweep      = (s.value / total) * totalSweep;
    s.startAngle = angle + GAP / 2;
    s.endAngle   = s.startAngle + s.sweep;
    angle += s.sweep + GAP;
  }

  // Build flat segments array for hit-testing
  var segments = [];
  for (var i = 0; i < N; i++) {
    var s = innerSlices[i];
    segments.push({ name: s.name, value: s.value, color: s.color, r1: innerR1, r2: innerR2, startAngle: s.startAngle, endAngle: s.endAngle });

    if (s.children.length === 0) continue;

    var childTotal = 0;
    for (var j = 0; j < s.children.length; j++) childTotal += s.children[j].value;
    var parentSpan = s.endAngle - s.startAngle;
    var CHILD_GAP = s.children.length > 1 ? 0.008 : 0;
    var childSweepTotal = parentSpan - CHILD_GAP * (s.children.length - 1);

    var ca = s.startAngle;
    for (var j = 0; j < s.children.length; j++) {
      var c = s.children[j];
      var cs = (childTotal > 0 ? c.value / childTotal : 1 / s.children.length) * childSweepTotal;
      segments.push({ name: c.name, value: c.value, color: c.color, r1: outerR1, r2: outerR2, startAngle: ca, endAngle: ca + cs });
      ca += cs + CHILD_GAP;
    }
  }

  function drawSector(r1, r2, a1, a2, fillColor, highlight) {
    if (a2 - a1 < 0.001) return;
    ctx.beginPath();
    ctx.arc(cx, cy, r2, a1, a2);
    ctx.arc(cx, cy, r1, a2, a1, true);
    ctx.closePath();
    ctx.fillStyle = fillColor;
    ctx.fill();
    if (highlight) {
      ctx.strokeStyle = "rgba(255,255,255,0.75)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  function render(hoveredSeg) {
    ctx.clearRect(0, 0, size, size);
    for (var k = 0; k < segments.length; k++) {
      var seg = segments[k];
      drawSector(seg.r1, seg.r2, seg.startAngle, seg.endAngle, seg.color, seg === hoveredSeg);
    }
  }

  render(null);

  function hitTest(mx, my) {
    var dx = mx - cx, dy = my - cy;
    var dist = Math.sqrt(dx * dx + dy * dy);
    var rawAngle = Math.atan2(dy, dx);
    if (rawAngle < START) rawAngle += 2 * Math.PI;
    for (var k = 0; k < segments.length; k++) {
      var seg = segments[k];
      if (dist >= seg.r1 && dist <= seg.r2 && rawAngle >= seg.startAngle && rawAngle <= seg.endAngle) {
        return seg;
      }
    }
    return null;
  }

  var lastHovered = null;

  canvas.addEventListener("mousemove", function(e) {
    var rect = canvas.getBoundingClientRect();
    var seg = hitTest(e.clientX - rect.left, e.clientY - rect.top);
    if (seg !== lastHovered) {
      lastHovered = seg;
      render(seg);
      canvas.style.cursor = seg ? "pointer" : "default";
      onHighlight(seg ? seg.name : null);
    }
  });

  canvas.addEventListener("mouseleave", function() {
    if (lastHovered !== null) {
      lastHovered = null;
      render(null);
      onHighlight(null);
    }
  });

  canvas.addEventListener("touchstart", function(e) {
    var touch = e.touches[0];
    var rect = canvas.getBoundingClientRect();
    var seg = hitTest(touch.clientX - rect.left, touch.clientY - rect.top);
    lastHovered = seg;
    render(seg);
    onHighlight(seg ? seg.name : null);
  }, { passive: true });

  canvas.addEventListener("touchmove", function(e) {
    var touch = e.touches[0];
    var rect = canvas.getBoundingClientRect();
    var seg = hitTest(touch.clientX - rect.left, touch.clientY - rect.top);
    if (seg !== lastHovered) {
      lastHovered = seg;
      render(seg);
      onHighlight(seg ? seg.name : null);
    }
  }, { passive: true });
}

// ---------------------------------------------------------------------------
// Gains panel
// ---------------------------------------------------------------------------

function buildGainsPanel(gainsData, data, trades, retirement, assets) {
  var container = document.getElementById("panel-gains");
  container.innerHTML = "";

  var realized = gainsData.realized;
  var donated = gainsData.donated || [];
  var dividends = gainsData.dividends || [];
  var unrealized = gainsData.unrealized;
  var summary = gainsData.summary;

  function makeCell(text, rightAlign, gainColor) {
    var td = document.createElement("td");
    td.textContent = text;
    if (rightAlign) td.className = "gains-num";
    if (gainColor != null) td.style.color = gainColor >= 0 ? "#16a34a" : "#dc2626";
    return td;
  }

  var realizedPanel = document.createElement("div");

  // -- Window selector header (Realized panel) --
  var wHeader = document.createElement("div");
  wHeader.className = "gains-window-header";
  var wLabel = document.createElement("span");
  wLabel.textContent = "Window:";
  var wSel = document.createElement("select");
  wSel.className = "returns-window-select";
  var prevYearLabel = String(new Date().getFullYear() - 1);
  ["1M", "90D", "YTD", "PREV_YEAR", "1Y", "2Y", "All"].forEach(function (w) {
    var opt = document.createElement("option");
    opt.value = w;
    opt.textContent = w === "90D" ? "90 Days" : w === "1M" ? "1 Month" :
      w === "YTD" ? "YTD" : w === "PREV_YEAR" ? prevYearLabel :
      w === "1Y" ? "1 Year" : w === "2Y" ? "2 Years" : "All";
    if (w === GAINS_WINDOW) opt.selected = true;
    wSel.appendChild(opt);
  });
  wHeader.appendChild(wLabel);
  wHeader.appendChild(wSel);
  realizedPanel.appendChild(wHeader);

  var realizedContent = document.createElement("div");
  realizedPanel.appendChild(realizedContent);

  var expandedMetricGroups = {};

  function renderRealizedSections(win) {
    realizedContent.innerHTML = "";

    // -- Performance metrics --
    if (data && data.chartData && data.chartData.length > 0) {
      var cd = data.chartData;
      var metricsLast = cd[cd.length - 1].date;
      var metricsCutoff;
      if (win === "All") {
        metricsCutoff = cd[0].date;
      } else if (win === "YTD") {
        metricsCutoff = metricsLast.slice(0, 4) + "-01-01";
      } else if (win === "PREV_YEAR") {
        var mprevYear = String(parseInt(metricsLast.slice(0, 4), 10) - 1);
        metricsCutoff = mprevYear + "-01-01";
        metricsLast = mprevYear + "-12-31";
      } else {
        var mdayMap = { "1M": 30, "90D": 90, "1Y": 365, "2Y": 730 };
        var md = new Date(metricsLast);
        md.setDate(md.getDate() - (mdayMap[win] || 365));
        metricsCutoff = md.toISOString().slice(0, 10);
      }

      var retirementNamesMap = {};
      if (retirement && retirement.accounts) {
        for (var mri = 0; mri < retirement.accounts.length; mri++) {
          retirementNamesMap[retirement.accounts[mri].name] = true;
        }
      }
      var mortgageNamesMap = {};
      if (assets) {
        for (var mai = 0; mai < assets.length; mai++) {
          if (assets[mai].type === "mortgage") mortgageNamesMap[assets[mai].name] = true;
        }
      }
      var brokerageSymbols = [];
      for (var mbsi = 0; mbsi < data.symbols.length; mbsi++) {
        var mbsym = data.symbols[mbsi];
        if (!retirementNamesMap[mbsym] && !mortgageNamesMap[mbsym]) brokerageSymbols.push(mbsym);
      }

      function makeSlice(symbols) {
        var result = [];
        for (var i = 0; i < cd.length; i++) {
          var total = 0;
          for (var j = 0; j < symbols.length; j++) total += cd[i].values[symbols[j]] || 0;
          result.push({ date: cd[i].date, total: total });
        }
        return result;
      }

      // I-bonds and margin loans live in assets.json, so their cash flows aren't in trades
      var mbt = (trades || []).concat(assetCashFlows(assets));
      var mgroups = [{ name: "Investments", symbols: brokerageSymbols, trades: mbt }];
      if (retirement && retirement.accounts) {
        for (var mgi = 0; mgi < retirement.accounts.length; mgi++) {
          var macct = retirement.accounts[mgi];
          var macctTrades = [];
          if (retirement.contributions) {
            for (var mci = 0; mci < retirement.contributions.length; mci++) {
              var mcontrib = retirement.contributions[mci];
              if (mcontrib.account !== macct.name) continue;
              macctTrades.push({ date: mcontrib.date, quantity: "1", price: String(mcontrib.amount).replace(/,/g, ""), type: "buy" });
            }
          }
          mgroups.push({ name: macct.name, symbols: [macct.name], trades: macctTrades });
        }
      }

      function mfmt(v) {
        if (v === null || !isFinite(v)) return "\u2014";
        var sign = v >= 0 ? "+" : "";
        return sign + (v * 100).toFixed(1) + "%";
      }

      function makeMetricTd(val) {
        var td = document.createElement("td");
        td.className = "returns-metric-value";
        td.textContent = mfmt(val);
        if (val !== null && isFinite(val)) {
          td.style.color = val >= 0 ? "#16a34a" : "#dc2626";
        }
        return td;
      }

      function getActiveSymbols(symbols, windowStart, windowEnd) {
        var active = {};
        for (var i = 0; i < cd.length; i++) {
          var dt = cd[i].date;
          if (dt < windowStart || dt > windowEnd) continue;
          for (var j = 0; j < symbols.length; j++) {
            if ((cd[i].values[symbols[j]] || 0) > 0) active[symbols[j]] = true;
          }
        }
        return symbols.filter(function(s) { return active[s]; });
      }

      var perfSection = document.createElement("div");
      perfSection.className = "gains-section";
      var perfTitle = document.createElement("h3");
      perfTitle.className = "gains-section-title";
      perfTitle.textContent = "Returns";
      perfSection.appendChild(perfTitle);

      var metricsEl = document.createElement("div");
      metricsEl.className = "returns-metrics wide-table-scroll";
      var mtable = document.createElement("table");
      mtable.className = "returns-metrics-table";

      var mthead = document.createElement("thead");
      var mhdr1 = document.createElement("tr");
      var mthBtn = document.createElement("th");
      mthBtn.className = "returns-metric-btn-col";
      mthBtn.setAttribute("rowspan", "2");
      mhdr1.appendChild(mthBtn);
      var mthLabel = document.createElement("th");
      mthLabel.className = "returns-metric-label";
      mthLabel.setAttribute("rowspan", "2");
      mhdr1.appendChild(mthLabel);
      var mthAnn = document.createElement("th");
      mthAnn.className = "returns-metric-group-header";
      mthAnn.setAttribute("colspan", "2");
      mthAnn.textContent = "Annualized";
      mhdr1.appendChild(mthAnn);
      var mthCum = document.createElement("th");
      mthCum.className = "returns-metric-group-header";
      mthCum.setAttribute("colspan", "2");
      var cumWinLabel = win === "PREV_YEAR" ? prevYearLabel : win === "All" ? "" : win;
      mthCum.textContent = cumWinLabel ? "Cumulative (" + cumWinLabel + ")" : "Cumulative";
      mhdr1.appendChild(mthCum);
      mhdr1.appendChild(document.createElement("th")); // spacer
      mthead.appendChild(mhdr1);

      var mhdr2 = document.createElement("tr");
      ["TWR", "XIRR", "TWR", "XIRR"].forEach(function(h) {
        var th = document.createElement("th");
        th.className = "returns-metric-value";
        th.textContent = h;
        mhdr2.appendChild(th);
      });
      mhdr2.appendChild(document.createElement("th")); // spacer
      mthead.appendChild(mhdr2);
      mtable.appendChild(mthead);

      var mtbody = document.createElement("tbody");
      mgroups.forEach(function(group) {
        var isExpandable = group.symbols.length > 1;
        var slice = makeSlice(group.symbols);
        var result = computeReturns(slice, group.trades, metricsCutoff, metricsLast);

        var tr = document.createElement("tr");
        var tdBtn = document.createElement("td");
        tdBtn.className = "returns-metric-btn-col";
        var btn;
        if (isExpandable) {
          btn = document.createElement("button");
          btn.textContent = "+";
          btn.className = "gains-expand-btn";
          tdBtn.appendChild(btn);
        }
        tr.appendChild(tdBtn);

        var tdLabel = document.createElement("td");
        tdLabel.className = "returns-metric-label";
        tdLabel.appendChild(document.createTextNode(group.name));
        tr.appendChild(tdLabel);
        tr.appendChild(makeMetricTd(result.twr));
        tr.appendChild(makeMetricTd(result.xirr));
        tr.appendChild(makeMetricTd(result.twrCumulative));
        tr.appendChild(makeMetricTd(result.xirrCumulative));
        tr.appendChild(document.createElement("td")); // spacer
        mtbody.appendChild(tr);

        if (isExpandable) {
          var activeSyms = getActiveSymbols(group.symbols, metricsCutoff, metricsLast);
          var subRows = [];

          activeSyms.forEach(function(sym) {
            var symSlice = makeSlice([sym]);
            var symTrades = (group.trades || []).filter(function(t) { return t.symbol === sym; });
            var symResult = computeReturns(symSlice, symTrades, metricsCutoff, metricsLast);

            var subTr = document.createElement("tr");
            subTr.className = "returns-metrics-sub-row hidden";
            var subBtnTd = document.createElement("td");
            subBtnTd.className = "returns-metric-btn-col";
            subTr.appendChild(subBtnTd);
            var subLabel = document.createElement("td");
            subLabel.className = "returns-metric-label returns-metric-sub-label";
            subLabel.textContent = sym;
            subTr.appendChild(subLabel);
            subTr.appendChild(makeMetricTd(symResult.twr));
            subTr.appendChild(makeMetricTd(symResult.xirr));
            subTr.appendChild(makeMetricTd(symResult.twrCumulative));
            subTr.appendChild(makeMetricTd(symResult.xirrCumulative));
            subTr.appendChild(document.createElement("td")); // spacer
            mtbody.appendChild(subTr);
            subRows.push(subTr);
          });

          (function(expandBtn, rows, groupName) {
            if (expandedMetricGroups[groupName]) {
              rows.forEach(function(r) { r.classList.remove("hidden"); });
              expandBtn.textContent = "\u2212";
            }
            expandBtn.addEventListener("click", function() {
              var expanded = expandBtn.textContent === "\u2212";
              rows.forEach(function(r) { r.classList.toggle("hidden", expanded); });
              expandBtn.textContent = expanded ? "+" : "\u2212";
              expandedMetricGroups[groupName] = !expanded;
            });
          })(btn, subRows, group.name);
        }
      });

      mtable.appendChild(mtbody);
      metricsEl.appendChild(mtable);
      perfSection.appendChild(metricsEl);
      realizedContent.appendChild(perfSection);
    }

    // Compute cutoff / endDate
    var today = new Date().toISOString().slice(0, 10);
    var cutoff = null, endDate = null, winLabel = win;
    if (win === "YTD") {
      cutoff = today.slice(0, 4) + "-01-01";
    } else if (win === "PREV_YEAR") {
      cutoff = prevYearLabel + "-01-01";
      endDate = prevYearLabel + "-12-31";
      winLabel = prevYearLabel;
    } else if (win !== "All") {
      var dayMap = { "1M": 30, "90D": 90, "1Y": 365, "2Y": 730 };
      var rd = new Date(today);
      rd.setDate(rd.getDate() - (dayMap[win] || 365));
      cutoff = rd.toISOString().slice(0, 10);
    }

    function inWindow(entry) {
      if (cutoff && entry.date < cutoff) return false;
      if (endDate && entry.date > endDate) return false;
      return true;
    }

    var filteredRealized = realized.filter(inWindow);
    var filteredDonated = donated.filter(inWindow);
    var filteredDividends = dividends.filter(inWindow);

    // Summary table (computed from filtered realized)
    var stFiltered = 0, ltFiltered = 0;
    for (var fi = 0; fi < filteredRealized.length; fi++) {
      if (filteredRealized[fi].isLongTerm) ltFiltered += filteredRealized[fi].gain;
      else stFiltered += filteredRealized[fi].gain;
    }

    // Total wash sale disallowed for footnote
    var totalWashDisallowed = 0;
    for (var wfi = 0; wfi < filteredRealized.length; wfi++) {
      totalWashDisallowed += filteredRealized[wfi].washSaleDisallowed || 0;
    }

    // -- Realized gains table --
    var realizedSection = document.createElement("div");
    realizedSection.className = "gains-section";
    var realizedTitle = document.createElement("h3");
    realizedTitle.className = "gains-section-title";
    realizedTitle.textContent = "Realized Gains";
    realizedSection.appendChild(realizedTitle);

    var statTable = document.createElement("table");
    statTable.className = "gains-stat-table";
    var statBody = document.createElement("tbody");
    [
      ["Short-term (" + winLabel + ")", stFiltered],
      ["Long-term (" + winLabel + ")", ltFiltered]
    ].forEach(function(row) {
      var tr = document.createElement("tr");
      var labelTd = document.createElement("td");
      labelTd.textContent = row[0];
      tr.appendChild(labelTd);
      tr.appendChild(makeCell(fmtDollar(row[1]), true, row[1]));
      statBody.appendChild(tr);
    });
    statTable.appendChild(statBody);
    realizedSection.appendChild(statTable);

    if (totalWashDisallowed > 0.005) {
      var wsFn = document.createElement("p");
      wsFn.className = "wash-sale-footnote";
      wsFn.textContent = "* " + fmtDollar(totalWashDisallowed) +
        " in wash sale losses deferred to replacement lot cost basis";
      realizedSection.appendChild(wsFn);
    }

    if (filteredRealized.length === 0) {
      var emptyP = document.createElement("p");
      emptyP.className = "gains-empty";
      emptyP.textContent = "No realized gains recorded.";
      realizedSection.appendChild(emptyP);
    } else {
      var rTable = document.createElement("table");
      rTable.className = "gains-table";

      var rThead = document.createElement("thead");
      var rHr = document.createElement("tr");
      var rHeaders = ["Date Sold", "Symbol", "Shares", "Cost Basis", "Proceeds", "Gain / Loss", "Hold", "Type"];
      for (var rhi = 0; rhi < rHeaders.length; rhi++) {
        var rth = document.createElement("th");
        rth.textContent = rHeaders[rhi];
        if (rhi >= 2) rth.className = "gains-num";
        rHr.appendChild(rth);
      }
      rThead.appendChild(rHr);
      rTable.appendChild(rThead);

      // Sort by date descending
      var sortedRealized = filteredRealized.slice().sort(function (a, b) {
        return a.date > b.date ? -1 : a.date < b.date ? 1 : 0;
      });

      var rTbody = document.createElement("tbody");
      for (var ri = 0; ri < sortedRealized.length; ri++) {
        var r = sortedRealized[ri];
        var rtr = document.createElement("tr");
        rtr.appendChild(makeCell(fmtDateLong(r.date), false, null));
        rtr.appendChild(makeCell(r.symbol, false, null));
        if (r.warning) {
          var warnTd = document.createElement("td");
          warnTd.colSpan = 6;
          warnTd.className = "gains-warning";
          warnTd.textContent = "\u26a0 " + r.warning;
          rtr.appendChild(warnTd);
        } else {
          rtr.appendChild(makeCell(fmtShares(r.shares), true, null));
          rtr.appendChild(makeCell(fmtDollar(r.costBasis), true, null));
          rtr.appendChild(makeCell(fmtDollar(r.proceeds), true, null));
          // Gain/Loss cell — show wash sale adjustment if present
          var gainTd = document.createElement("td");
          gainTd.className = "gains-num";
          if (r.washSaleDisallowed) {
            var rawSpan = document.createElement("del");
            rawSpan.className = "wash-sale-raw";
            rawSpan.textContent = (r.washSaleRawGain >= 0 ? "+" : "") + fmtDollar(r.washSaleRawGain);
            var adjSpan = document.createElement("span");
            adjSpan.style.color = r.gain >= 0 ? "#16a34a" : "#dc2626";
            adjSpan.textContent = " " + (r.gain >= 0 ? "+" : "") + fmtDollar(r.gain);
            var wsBadge = document.createElement("span");
            wsBadge.className = "wash-sale-badge";
            wsBadge.title = "Wash sale \u2014 " + fmtDollar(r.washSaleDisallowed) + " disallowed";
            wsBadge.textContent = " \u26a0 WS";
            gainTd.appendChild(rawSpan);
            gainTd.appendChild(adjSpan);
            gainTd.appendChild(wsBadge);
          } else {
            gainTd.style.color = r.gain >= 0 ? "#16a34a" : "#dc2626";
            gainTd.textContent = (r.gain >= 0 ? "+" : "") + fmtDollar(r.gain);
          }
          rtr.appendChild(gainTd);
          rtr.appendChild(makeCell(r.holdDays != null ? r.holdDays + "d" : "\u2014", true, null));
          rtr.appendChild(makeCell(r.isLongTerm === null ? "\u2014" : r.isLongTerm ? "Long" : "Short", true, null));
        }
        rTbody.appendChild(rtr);
        // Wash sale detail sub-row
        if (r.washSaleDisallowed) {
          var repDates = (r.washSaleReplacements || []).map(function(rep) { return rep.date; });
          // Deduplicate dates
          var seen = {};
          var uniqDates = repDates.filter(function(d) { return seen[d] ? false : (seen[d] = true); });
          var wsDetailTr = document.createElement("tr");
          wsDetailTr.className = "wash-sale-detail-row";
          var wsDetailTd = document.createElement("td");
          wsDetailTd.colSpan = 8;
          wsDetailTd.textContent = "Wash sale \u2014 " + fmtDollar(r.washSaleDisallowed) +
            " disallowed, added to replacement lot basis" +
            (uniqDates.length ? " (purchased " + uniqDates.join(", ") + ")" : "");
          wsDetailTr.appendChild(wsDetailTd);
          rTbody.appendChild(wsDetailTr);
        }
      }
      rTable.appendChild(rTbody);
      var rWrap = document.createElement("div");
      rWrap.className = "wide-table-scroll";
      rWrap.appendChild(rTable);
      realizedSection.appendChild(rWrap);
    }
    realizedContent.appendChild(realizedSection);

    // -- Donations table --
    var donationsSection = document.createElement("div");
    donationsSection.className = "gains-section";
    var donationsTitle = document.createElement("h3");
    donationsTitle.className = "gains-section-title";
    donationsTitle.textContent = "Donations";
    donationsSection.appendChild(donationsTitle);

    if (filteredDonated.length === 0) {
      var donationsEmpty = document.createElement("p");
      donationsEmpty.className = "gains-empty";
      donationsEmpty.textContent = "No donations recorded.";
      donationsSection.appendChild(donationsEmpty);
    } else {
      var dTable = document.createElement("table");
      dTable.className = "gains-table";

      var dThead = document.createElement("thead");
      var dHr = document.createElement("tr");
      var dHeaders = ["Date Donated", "Symbol", "Shares", "Cost Basis", "FMV (Deduction)", "Hold", "Type"];
      for (var dhi = 0; dhi < dHeaders.length; dhi++) {
        var dth = document.createElement("th");
        dth.textContent = dHeaders[dhi];
        if (dhi >= 2) dth.className = "gains-num";
        dHr.appendChild(dth);
      }
      dThead.appendChild(dHr);
      dTable.appendChild(dThead);

      var sortedDonated = filteredDonated.slice().sort(function (a, b) {
        return a.date > b.date ? -1 : a.date < b.date ? 1 : 0;
      });

      var dTbody = document.createElement("tbody");
      for (var di = 0; di < sortedDonated.length; di++) {
        var d = sortedDonated[di];
        var dtr = document.createElement("tr");
        dtr.appendChild(makeCell(fmtDateLong(d.date), false, null));
        dtr.appendChild(makeCell(d.symbol, false, null));
        dtr.appendChild(makeCell(fmtShares(d.shares), true, null));
        dtr.appendChild(makeCell(fmtDollar(d.costBasis), true, null));
        dtr.appendChild(makeCell(fmtDollar(d.fmvTotal), true, null));
        dtr.appendChild(makeCell(d.holdDays != null ? d.holdDays + "d" : "\u2014", true, null));
        dtr.appendChild(makeCell(d.isLongTerm === null ? "\u2014" : d.isLongTerm ? "Long" : "Short", true, null));
        dTbody.appendChild(dtr);
      }
      dTable.appendChild(dTbody);
      var dWrap = document.createElement("div");
      dWrap.className = "wide-table-scroll";
      dWrap.appendChild(dTable);
      donationsSection.appendChild(dWrap);
    }
    realizedContent.appendChild(donationsSection);

    // -- Dividend Income table --
    // Includes both reinvested (DRIP) and cash dividends — the total earned
    // from the position, regardless of whether it was reinvested.
    var dividendsSection = document.createElement("div");
    dividendsSection.className = "gains-section";
    var dividendsTitle = document.createElement("h3");
    dividendsTitle.className = "gains-section-title";
    dividendsTitle.textContent = "Dividend Income";
    dividendsSection.appendChild(dividendsTitle);

    var totalDividends = 0, totalCashDividends = 0;
    for (var dvi = 0; dvi < filteredDividends.length; dvi++) {
      totalDividends += filteredDividends[dvi].amount;
      if (!filteredDividends[dvi].reinvested) totalCashDividends += filteredDividends[dvi].amount;
    }

    var divStatTable = document.createElement("table");
    divStatTable.className = "gains-stat-table";
    var divStatBody = document.createElement("tbody");
    [
      ["Total dividends (" + winLabel + ")", totalDividends],
      ["Cash (not reinvested)", totalCashDividends]
    ].forEach(function (row) {
      var tr = document.createElement("tr");
      var labelTd = document.createElement("td");
      labelTd.textContent = row[0];
      tr.appendChild(labelTd);
      tr.appendChild(makeCell(fmtDollar(row[1]), true, null));
      divStatBody.appendChild(tr);
    });
    divStatTable.appendChild(divStatBody);
    dividendsSection.appendChild(divStatTable);

    if (filteredDividends.length === 0) {
      var dividendsEmpty = document.createElement("p");
      dividendsEmpty.className = "gains-empty";
      dividendsEmpty.textContent = "No dividends recorded.";
      dividendsSection.appendChild(dividendsEmpty);
    } else {
      var divTable = document.createElement("table");
      divTable.className = "gains-table";

      var divThead = document.createElement("thead");
      var divHr = document.createElement("tr");
      var divHeaders = ["Date", "Symbol", "Amount", "Type"];
      for (var dvhi = 0; dvhi < divHeaders.length; dvhi++) {
        var dvth = document.createElement("th");
        dvth.textContent = divHeaders[dvhi];
        if (dvhi === 2) dvth.className = "gains-num";
        divHr.appendChild(dvth);
      }
      divThead.appendChild(divHr);
      divTable.appendChild(divThead);

      var sortedDividends = filteredDividends.slice().sort(function (a, b) {
        return a.date > b.date ? -1 : a.date < b.date ? 1 : 0;
      });

      var divTbody = document.createElement("tbody");
      for (var dvj = 0; dvj < sortedDividends.length; dvj++) {
        var dv = sortedDividends[dvj];
        var dvtr = document.createElement("tr");
        dvtr.appendChild(makeCell(fmtDateLong(dv.date), false, null));
        dvtr.appendChild(makeCell(dv.symbol, false, null));
        dvtr.appendChild(makeCell(fmtDollar(dv.amount), true, null));
        dvtr.appendChild(makeCell(dv.reinvested ? "Reinvested" : "Cash", false, null));
        divTbody.appendChild(dvtr);
      }
      divTable.appendChild(divTbody);
      var divWrap = document.createElement("div");
      divWrap.className = "wide-table-scroll";
      divWrap.appendChild(divTable);
      dividendsSection.appendChild(divWrap);
    }
    realizedContent.appendChild(dividendsSection);
  }

  renderRealizedSections(GAINS_WINDOW);

  wSel.addEventListener("change", function () {
    GAINS_WINDOW = wSel.value;
    renderRealizedSections(GAINS_WINDOW);
  });

  // -- Unrealized summary --
  var uStatTable = document.createElement("table");
  uStatTable.className = "gains-stat-table";
  var uStatBody = document.createElement("tbody");
  [
    ["Short-term", summary.stUnrealized],
    ["Long-term", summary.ltUnrealized]
  ].forEach(function(row) {
    var tr = document.createElement("tr");
    var labelTd = document.createElement("td");
    labelTd.textContent = row[0];
    tr.appendChild(labelTd);
    tr.appendChild(makeCell(fmtDollar(row[1]), true, row[1]));
    uStatBody.appendChild(tr);
  });
  uStatTable.appendChild(uStatBody);

  // -- Unrealized gains table --
  var unrealizedSection = document.createElement("div");
  unrealizedSection.className = "gains-section";
  var unrealizedTitle = document.createElement("h3");
  unrealizedTitle.className = "gains-section-title";
  unrealizedTitle.textContent = "Unrealized Gains";
  unrealizedSection.appendChild(unrealizedTitle);
  unrealizedSection.appendChild(uStatTable);

  if (unrealized.length === 0) {
    var emptyP2 = document.createElement("p");
    emptyP2.className = "gains-empty";
    emptyP2.textContent = "No open positions.";
    unrealizedSection.appendChild(emptyP2);
  } else {
    var uTable = document.createElement("table");
    uTable.className = "gains-table";

    var uThead = document.createElement("thead");
    var uHr = document.createElement("tr");
    var uHeaders = ["Symbol", "Shares", "Avg Cost", "Current Price", "Current Value", "Unrealized G/L", "Type"];
    for (var uhi = 0; uhi < uHeaders.length; uhi++) {
      var uth = document.createElement("th");
      uth.textContent = uHeaders[uhi];
      if (uhi >= 1) uth.className = "gains-num";
      uHr.appendChild(uth);
    }
    uThead.appendChild(uHr);
    uTable.appendChild(uThead);

    var uTbody = document.createElement("tbody");
    for (var ui = 0; ui < unrealized.length; ui++) {
      var u = unrealized[ui];
      var priceCell = u.currentPrice > 0 ? fmtDollar(u.currentPrice) : "\u2014";
      var typeText = u.isLongTerm === true ? "Long" : u.isLongTerm === false ? "Short" : "Mixed";
      var uGainText = (u.gain >= 0 ? "+" : "") + fmtDollar(u.gain);

      // Summary row (always one per symbol)
      var utr = document.createElement("tr");
      utr.setAttribute("data-symbol", u.symbol);

      var symTd = document.createElement("td");
      if (u.lotDetails && u.lotDetails.length > 0) {
        var btn = document.createElement("button");
        btn.className = "gains-expand-btn";
        btn.textContent = "+";
        symTd.appendChild(btn);
      }
      symTd.appendChild(document.createTextNode(u.symbol));
      utr.appendChild(symTd);
      utr.appendChild(makeCell(fmtShares(u.shares), true, null));
      utr.appendChild(makeCell(fmtDollar(u.avgCostBasis), true, null));
      utr.appendChild(makeCell(priceCell, true, null));
      utr.appendChild(makeCell(fmtDollar(u.currentValue), true, null));
      utr.appendChild(makeCell(uGainText, true, u.gain));
      utr.appendChild(makeCell(typeText, true, null));
      uTbody.appendChild(utr);

      // Lot detail rows (hidden by default)
      if (u.lotDetails && u.lotDetails.length > 0) {
        var lotRows = [];
        for (var li2 = 0; li2 < u.lotDetails.length; li2++) {
          var ld = u.lotDetails[li2];
          var lotTr = document.createElement("tr");
          lotTr.className = "gains-lot-row hidden";

          var dateTd = document.createElement("td");
          dateTd.className = "gains-lot-label";
          dateTd.textContent = ld.date;
          lotTr.appendChild(dateTd);

          var lotValue = ld.quantity * u.currentPrice;
          var lotGainText = (ld.gain >= 0 ? "+" : "") + fmtDollar(ld.gain);
          var holdText = ld.holdDays !== null
            ? ld.holdDays + "d \u00b7 " + (ld.isLongTerm ? "Long" : "Short")
            : "\u2014";

          lotTr.appendChild(makeCell(fmtShares(ld.quantity), true, null));
          lotTr.appendChild(makeCell(fmtDollar(ld.price), true, null));
          lotTr.appendChild(makeCell(u.currentPrice > 0 ? fmtDollar(u.currentPrice) : "\u2014", true, null));
          lotTr.appendChild(makeCell(u.currentPrice > 0 ? fmtDollar(lotValue) : "\u2014", true, null));
          lotTr.appendChild(makeCell(lotGainText, true, ld.gain));
          lotTr.appendChild(makeCell(holdText, true, null));

          uTbody.appendChild(lotTr);
          lotRows.push(lotTr);
        }

        // Attach click handler via closure
        (function (expandBtn, rows) {
          expandBtn.addEventListener("click", function () {
            var expanded = expandBtn.textContent === "\u2212";
            rows.forEach(function (r) { r.classList.toggle("hidden", expanded); });
            expandBtn.textContent = expanded ? "+" : "\u2212";
          });
        })(btn, lotRows);
      }
    }
    uTable.appendChild(uTbody);
    var uWrap = document.createElement("div");
    uWrap.className = "wide-table-scroll";
    uWrap.appendChild(uTable);
    unrealizedSection.appendChild(uWrap);
  }
  realizedPanel.appendChild(unrealizedSection);

  container.appendChild(realizedPanel);
}

// ---------------------------------------------------------------------------
// Contributions editor
// ---------------------------------------------------------------------------

function buildContributionsPanel(retirement, onSave) {
  var container = document.getElementById("panel-contributions");
  container.innerHTML = "";

  var accounts = (retirement && retirement.accounts) ? retirement.accounts.slice() : [];
  accounts.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
  var allContribs = (retirement && retirement.contributions) ? retirement.contributions : [];

  if (accounts.length === 0) {
    var emptyMsg = document.createElement("p");
    emptyMsg.style.padding = "1rem";
    emptyMsg.textContent = "No retirement accounts found. Add accounts in Settings → Retirement.";
    container.appendChild(emptyMsg);
    return;
  }

  // Controls bar: account selector + action buttons in one row
  var controls = document.createElement("div");
  controls.className = "trades-controls";

  var accountSelect = document.createElement("select");
  accountSelect.className = "trades-input";
  accountSelect.style.width = "auto";
  for (var ai = 0; ai < accounts.length; ai++) {
    var acctOpt = document.createElement("option");
    acctOpt.value = accounts[ai].name;
    acctOpt.textContent = accounts[ai].name;
    accountSelect.appendChild(acctOpt);
  }
  controls.appendChild(accountSelect);

  var addBtn = document.createElement("button");
  addBtn.className = "trades-btn";
  addBtn.textContent = "Add Row";
  controls.appendChild(addBtn);

  var saveBtn = document.createElement("button");
  saveBtn.className = "trades-btn trades-btn-primary";
  saveBtn.textContent = "Save";
  saveBtn.style.display = "none";
  controls.appendChild(saveBtn);

  var status = document.createElement("span");
  status.className = "trades-status";
  controls.appendChild(status);

  container.appendChild(controls);

  // Row list
  var list = document.createElement("div");
  list.id = "contributions-list";
  container.appendChild(list);

  var currentExpanded = null;

  function updateSaveBtn() {
    var dirty = list.querySelectorAll(".trade-row.trade-dirty");
    var invalid = list.querySelectorAll(".trade-row.trade-dirty.trade-invalid");
    saveBtn.style.display = dirty.length > 0 ? "" : "none";
    saveBtn.disabled = invalid.length > 0;
  }

  function validateContribRow(rowDiv) {
    var bad = [];
    var dateInput = rowDiv.querySelector('[name="date"]');
    var amountInput = rowDiv.querySelector('[name="amount"]');
    var dateVal = dateInput ? dateInput.value : "";
    var amountVal = amountInput ? amountInput.value : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateVal) || isNaN(Date.parse(dateVal))) bad.push("date");
    var amt = parseFloat(amountVal);
    if (isNaN(amt) || amt <= 0) bad.push("amount");
    return bad;
  }

  function readContribValues(rowDiv) {
    return {
      date: (rowDiv.querySelector('[name="date"]') || {}).value || "",
      amount: (rowDiv.querySelector('[name="amount"]') || {}).value || "",
    };
  }

  function formatContribSummary(vals) {
    var date = vals.date || "—";
    var amt = parseFloat(vals.amount);
    var amtStr = isNaN(amt) ? "—" : "$" + amt.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return date + "  \u00b7  " + amtStr;
  }

  function collapseRow(rowDiv) {
    if (!rowDiv) return;
    rowDiv.querySelector(".trade-detail").hidden = true;
    rowDiv.classList.remove("trade-expanded");
    if (currentExpanded === rowDiv) currentExpanded = null;
  }

  function expandRow(rowDiv) {
    if (currentExpanded && currentExpanded !== rowDiv) collapseRow(currentExpanded);
    rowDiv.querySelector(".trade-detail").hidden = false;
    rowDiv.classList.add("trade-expanded");
    currentExpanded = rowDiv;
    var dateInput = rowDiv.querySelector('[name="date"]');
    if (dateInput) dateInput.focus();
  }

  function makeContribRow(entry, isNew) {
    var rowDiv = document.createElement("div");
    rowDiv.className = "trade-row";

    // Summary
    var summaryDiv = document.createElement("div");
    summaryDiv.className = "trade-summary";
    var summarySpan = document.createElement("span");
    summarySpan.className = "trade-summary-text";
    summarySpan.textContent = formatContribSummary({ date: entry.date || "", amount: entry.amount || "" });
    var invalidIndicator = document.createElement("span");
    invalidIndicator.className = "trade-invalid-indicator";
    invalidIndicator.title = "This row has missing or invalid fields";
    invalidIndicator.textContent = "\u26a0";
    summaryDiv.appendChild(summarySpan);
    summaryDiv.appendChild(invalidIndicator);
    summaryDiv.addEventListener("click", function () {
      if (currentExpanded === rowDiv) collapseRow(rowDiv);
      else expandRow(rowDiv);
    });
    rowDiv.appendChild(summaryDiv);

    // Detail
    var detailDiv = document.createElement("div");
    detailDiv.className = "trade-detail";
    detailDiv.hidden = true;

    var fieldsGrid = document.createElement("div");
    fieldsGrid.className = "trade-fields-grid";

    function makeField(labelText, widthClass, inputEl) {
      var fieldDiv = document.createElement("div");
      fieldDiv.className = "trade-field " + widthClass;
      var lbl = document.createElement("label");
      lbl.textContent = labelText;
      fieldDiv.appendChild(lbl);
      fieldDiv.appendChild(inputEl);
      return fieldDiv;
    }

    // Account (read-only label)
    var acctDisplay = document.createElement("div");
    acctDisplay.className = "trades-input";
    acctDisplay.style.background = "transparent";
    acctDisplay.style.border = "none";
    acctDisplay.style.padding = "0";
    acctDisplay.style.lineHeight = "1.8";
    acctDisplay.textContent = accountSelect.value;
    fieldsGrid.appendChild(makeField("Account", "trade-field-symbol", acctDisplay));

    // Date
    var inputDate = document.createElement("input");
    inputDate.type = "text";
    inputDate.className = "trades-input";
    inputDate.name = "date";
    inputDate.value = entry.date || "";
    inputDate.placeholder = "YYYY-MM-DD";
    fieldsGrid.appendChild(makeField("Date", "trade-field-date", inputDate));

    // Amount
    var inputAmount = document.createElement("input");
    inputAmount.type = "number";
    inputAmount.className = "trades-input";
    inputAmount.name = "amount";
    inputAmount.value = entry.amount || "";
    inputAmount.placeholder = "0.00";
    inputAmount.min = "0";
    inputAmount.step = "any";
    fieldsGrid.appendChild(makeField("Amount", "trade-field-price", inputAmount));

    detailDiv.appendChild(fieldsGrid);

    var originalVals;

    function updateState() {
      var current = readContribValues(rowDiv);
      var dirty = originalVals === null || !(
        current.date === originalVals.date && current.amount === originalVals.amount
      );
      rowDiv.classList.toggle("trade-dirty", dirty);

      var badFields = dirty ? validateContribRow(rowDiv) : [];
      rowDiv.classList.toggle("trade-invalid", badFields.length > 0);
      detailDiv.querySelectorAll(".trades-input").forEach(function (el) {
        el.classList.toggle("trades-input-invalid", badFields.indexOf(el.name) >= 0);
      });

      summarySpan.textContent = formatContribSummary(current);
      updateSaveBtn();
    }

    rowDiv._update = updateState;
    detailDiv.addEventListener("input", updateState);

    // Footer with delete
    var footer = document.createElement("div");
    footer.className = "trade-detail-footer";

    var delBtn = document.createElement("button");
    delBtn.className = "trades-btn trades-btn-danger trades-btn-del";
    delBtn.textContent = "\u{1F5D1}";
    delBtn.title = "Delete row";
    delBtn.addEventListener("click", function () {
      if (delBtn.dataset.confirm === "1") {
        if (currentExpanded === rowDiv) currentExpanded = null;
        rowDiv.remove();
        updateSaveBtn();
      } else {
        delBtn.dataset.confirm = "1";
        delBtn.title = "Click again to confirm deletion";
        delBtn.classList.add("trades-btn-del-confirm");
        setTimeout(function () {
          delBtn.dataset.confirm = "";
          delBtn.title = "Delete row";
          delBtn.classList.remove("trades-btn-del-confirm");
        }, 2500);
      }
    });
    footer.appendChild(delBtn);
    detailDiv.appendChild(footer);

    rowDiv.appendChild(detailDiv);
    originalVals = isNew ? null : readContribValues(rowDiv);
    return rowDiv;
  }

  function renderRows() {
    list.innerHTML = "";
    currentExpanded = null;
    var selectedAccount = accountSelect.value;
    var filtered = allContribs.filter(function (c) { return c.account === selectedAccount; });
    filtered.sort(function (a, b) { return a.date > b.date ? -1 : a.date < b.date ? 1 : 0; });
    for (var i = 0; i < filtered.length; i++) {
      list.appendChild(makeContribRow(filtered[i], false));
    }
    updateSaveBtn();
  }

  renderRows();

  accountSelect.addEventListener("change", function () {
    renderRows();
    status.textContent = "";
  });

  addBtn.addEventListener("click", function () {
    var today = localDateString();
    var newRow = makeContribRow({ date: today, amount: "" }, true);
    list.insertBefore(newRow, list.firstChild);
    newRow._update();
    expandRow(newRow);
  });

  saveBtn.addEventListener("click", function () {
    if (currentExpanded) collapseRow(currentExpanded);
    var selectedAccount = accountSelect.value;
    var rowDivs = list.querySelectorAll(".trade-row");
    var updatedContribs = [];
    for (var r = 0; r < rowDivs.length; r++) {
      var vals = readContribValues(rowDivs[r]);
      updatedContribs.push({
        date: vals.date.trim(),
        account: selectedAccount,
        amount: vals.amount.trim(),
      });
    }
    // Merge with contributions for other accounts
    var otherContribs = allContribs.filter(function (c) { return c.account !== selectedAccount; });
    var merged = otherContribs.concat(updatedContribs);

    var payload = {
      accounts: retirement ? retirement.accounts : [],
      values: retirement ? (retirement.values || []) : [],
      contributions: merged,
    };

    if (isDemo()) {
      demoSet("data/retirement.json", payload);
      allContribs = merged;
      status.textContent = "Saved " + updatedContribs.length + " contribution" + (updatedContribs.length === 1 ? "" : "s") + ".";
      status.style.color = "#16a34a";
      list.querySelectorAll(".trade-row").forEach(function (r) { r.classList.remove("trade-dirty"); });
      updateSaveBtn();
      if (onSave) onSave();
      return;
    }

    status.textContent = "Saving...";
    status.style.color = "#666";
    saveBtn.disabled = true;

    var contribHeaders = { "Content-Type": "application/json" };
    if (retirementEtag) contribHeaders["If-Match"] = retirementEtag;

    fetch("/api/retirement", {
      method: "POST",
      headers: contribHeaders,
      body: JSON.stringify(payload),
    })
      .then(function (res) { return res.json().then(function (data) { return { status: res.status, data: data }; }); })
      .then(function (resp) {
        saveBtn.disabled = false;
        if (resp.status === 412) {
          status.textContent = "Save failed: file was modified externally. Reload the page and re-apply your changes.";
          status.style.color = "#dc2626";
        } else if (resp.data.error) {
          status.textContent = resp.data.error;
          status.style.color = "#dc2626";
        } else {
          if (resp.data.etag) retirementEtag = resp.data.etag;
          allContribs = merged;
          status.textContent = "Saved " + updatedContribs.length + " contribution" + (updatedContribs.length === 1 ? "" : "s") + ".";
          status.style.color = "#16a34a";
          list.querySelectorAll(".trade-row").forEach(function (r) { r.classList.remove("trade-dirty"); });
          updateSaveBtn();
          if (onSave) onSave();
        }
      })
      .catch(function (err) {
        saveBtn.disabled = false;
        status.textContent = "Error: " + err.message;
        status.style.color = "#dc2626";
      });
  });
}

// ---------------------------------------------------------------------------
// Trades editor
// ---------------------------------------------------------------------------

function buildTradesPanel(trades, marketTickers, onSave) {
  var container = document.getElementById("panel-trades");
  container.innerHTML = "";

  // Sort by date descending for display
  var rows = trades.slice().sort(function (a, b) {
    return a.date > b.date ? -1 : a.date < b.date ? 1 : 0;
  });

  // Controls bar
  var controls = document.createElement("div");
  controls.className = "trades-controls";

  var addBtn = document.createElement("button");
  addBtn.className = "trades-btn";
  addBtn.textContent = "Add Row";
  controls.appendChild(addBtn);

  var saveBtn = document.createElement("button");
  saveBtn.className = "trades-btn trades-btn-primary";
  saveBtn.textContent = "Save";
  saveBtn.style.display = "none";
  controls.appendChild(saveBtn);

  var status = document.createElement("span");
  status.className = "trades-status";
  controls.appendChild(status);

  container.appendChild(controls);

  // Row list
  var list = document.createElement("div");
  list.id = "trades-list";
  container.appendChild(list);

  var currentExpanded = null; // rowDiv currently open

  function updateSaveBtn() {
    var dirty = list.querySelectorAll(".trade-row.trade-dirty");
    var invalid = list.querySelectorAll(".trade-row.trade-dirty.trade-invalid");
    saveBtn.style.display = dirty.length > 0 ? "" : "none";
    saveBtn.disabled = invalid.length > 0;
  }

  function validateRow(rowDiv) {
    // Returns array of invalid field names (name attribute values)
    var vals = readFieldValues(rowDiv);
    var bad = [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(vals.date) || isNaN(Date.parse(vals.date))) bad.push("date");
    if (!vals.symbol.trim()) bad.push("symbol");
    var qty = parseFloat(vals.quantity);
    if (isNaN(qty) || qty <= 0) bad.push("quantity");
    var price = parseFloat(vals.price);
    if (isNaN(price) || price < 0) bad.push("price");
    if (vals.lotDate && (!/^\d{4}-\d{2}-\d{2}$/.test(vals.lotDate) || isNaN(Date.parse(vals.lotDate)))) bad.push("lot-date");
    return bad;
  }

  function formatSummary(vals) {
    var typeStr = vals.type || (parseFloat(vals.quantity || "0") < 0 ? "sell" : "buy");
    var typeLabel = typeStr.charAt(0).toUpperCase() + typeStr.slice(1);
    var qty = parseFloat(vals.quantity);
    var price = parseFloat(vals.price);
    var parts = [vals.date || "—", typeLabel, vals.symbol || "—"];
    if (typeStr === "dividend") {
      // Cash dividend: quantity is a fixed placeholder (always 1); the price
      // field holds the cash amount received, so show it directly.
      if (!isNaN(price) && price !== 0) {
        parts.push("$" + price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
      }
    } else if (!isNaN(qty) && qty !== 0) {
      parts.push(String(Math.abs(qty)));
      if (!isNaN(price) && price !== 0) {
        var total = Math.abs(qty) * price;
        parts.push("@ $" + price.toFixed(2) + " ($" + total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ")");
      }
    }
    var text = parts.join(" ");
    if (vals.lotDate) text += " \u00b7 lot " + vals.lotDate;
    return text;
  }

  function readFieldValues(rowDiv) {
    return {
      date: (rowDiv.querySelector('[name="date"]') || {}).value || "",
      symbol: (rowDiv.querySelector('[name="symbol"]') || {}).value || "",
      quantity: (rowDiv.querySelector('[name="quantity"]') || {}).value || "",
      price: (rowDiv.querySelector('[name="price"]') || {}).value || "",
      lotDate: (rowDiv.querySelector('[name="lot-date"]') || {}).value || "",
      note: (rowDiv.querySelector('[name="note"]') || {}).value || "",
      type: (rowDiv.querySelector('[name="type"]') || {}).value || "buy",
    };
  }

  function collapseRow(rowDiv) {
    if (!rowDiv) return;
    rowDiv.querySelector(".trade-detail").hidden = true;
    rowDiv.classList.remove("trade-expanded");
    if (currentExpanded === rowDiv) currentExpanded = null;
  }

  function expandRow(rowDiv) {
    if (currentExpanded && currentExpanded !== rowDiv) collapseRow(currentExpanded);
    rowDiv.querySelector(".trade-detail").hidden = false;
    rowDiv.classList.add("trade-expanded");
    currentExpanded = rowDiv;
    var dateInput = rowDiv.querySelector('[name="date"]');
    if (dateInput) dateInput.focus();
  }

  function makeRow(entry, isNew) {
    var rowDiv = document.createElement("div");
    rowDiv.className = "trade-row";

    // Infer type for initial render
    var inferredType = entry.type || (parseFloat(entry.quantity || "0") < 0 ? "sell" : "buy");
    if (inferredType === "donate") rowDiv.classList.add("trade-donate");

    // --- Summary ---
    var summaryDiv = document.createElement("div");
    summaryDiv.className = "trade-summary";

    var summarySpan = document.createElement("span");
    summarySpan.className = "trade-summary-text";
    var rawQtyNum = parseFloat(entry.quantity);
    var displayQty = isNaN(rawQtyNum) ? "" : String(Math.abs(rawQtyNum));
    summarySpan.textContent = formatSummary({
      date: entry.date || "",
      symbol: entry.symbol || "",
      quantity: displayQty,
      price: entry.price || "",
      lotDate: entry.lotDate || "",
      type: inferredType,
    });
    var invalidIndicator = document.createElement("span");
    invalidIndicator.className = "trade-invalid-indicator";
    invalidIndicator.title = "This row has missing or invalid fields";
    invalidIndicator.textContent = "\u26a0";
    summaryDiv.appendChild(summarySpan);
    summaryDiv.appendChild(invalidIndicator);
    summaryDiv.addEventListener("click", function () {
      if (currentExpanded === rowDiv) collapseRow(rowDiv);
      else expandRow(rowDiv);
    });
    rowDiv.appendChild(summaryDiv);

    // --- Detail ---
    var detailDiv = document.createElement("div");
    detailDiv.className = "trade-detail";
    detailDiv.hidden = true;

    // Fields grid
    var fieldsGrid = document.createElement("div");
    fieldsGrid.className = "trade-fields-grid";

    function makeField(labelText, widthClass, inputEl) {
      var fieldDiv = document.createElement("div");
      fieldDiv.className = "trade-field " + widthClass;
      var lbl = document.createElement("label");
      lbl.textContent = labelText;
      fieldDiv.appendChild(lbl);
      fieldDiv.appendChild(inputEl);
      fieldDiv._label = lbl;
      return fieldDiv;
    }

    // Date
    var inputDate = document.createElement("input");
    inputDate.type = "text";
    inputDate.className = "trades-input";
    inputDate.name = "date";
    inputDate.value = entry.date || "";
    inputDate.placeholder = "YYYY-MM-DD";
    fieldsGrid.appendChild(makeField("Date", "trade-field-date", inputDate));

    // Symbol
    var symEl;
    if (marketTickers && marketTickers.length > 0) {
      symEl = document.createElement("select");
      symEl.className = "trades-input";
      symEl.name = "symbol";
      for (var ti = 0; ti < marketTickers.length; ti++) {
        var symOpt = document.createElement("option");
        symOpt.value = marketTickers[ti];
        symOpt.textContent = marketTickers[ti];
        symEl.appendChild(symOpt);
      }
      symEl.value = entry.symbol || marketTickers[0];
    } else {
      symEl = document.createElement("input");
      symEl.type = "text";
      symEl.className = "trades-input";
      symEl.name = "symbol";
      symEl.value = entry.symbol || "";
      symEl.placeholder = "e.g. VTI";
    }
    fieldsGrid.appendChild(makeField("Symbol", "trade-field-symbol", symEl));

    // Type
    var selectType = document.createElement("select");
    selectType.className = "trades-input";
    selectType.name = "type";
    var typeOptions = [["buy", "Buy"], ["sell", "Sell"], ["donate", "Donate"], ["drip", "Drip"], ["dividend", "Dividend"]];
    for (var oi = 0; oi < typeOptions.length; oi++) {
      var typeOpt = document.createElement("option");
      typeOpt.value = typeOptions[oi][0];
      typeOpt.textContent = typeOptions[oi][1];
      selectType.appendChild(typeOpt);
    }
    selectType.value = inferredType;
    fieldsGrid.appendChild(makeField("Type", "trade-field-type", selectType));

    // Quantity (displayed as absolute value)
    var inputQty = document.createElement("input");
    inputQty.type = "text";
    inputQty.className = "trades-input";
    inputQty.name = "quantity";
    inputQty.value = isNaN(rawQtyNum) ? "" : String(Math.abs(rawQtyNum));
    inputQty.placeholder = "0";
    var qtyFieldDiv = makeField("Qty", "trade-field-qty", inputQty);
    fieldsGrid.appendChild(qtyFieldDiv);

    // Price (relabeled "Amount" for cash dividends, which carry no share quantity)
    var inputPrice = document.createElement("input");
    inputPrice.type = "text";
    inputPrice.className = "trades-input";
    inputPrice.name = "price";
    inputPrice.value = entry.price || "";
    inputPrice.placeholder = "0.00";
    var priceFieldDiv = makeField("Price", "trade-field-price", inputPrice);
    fieldsGrid.appendChild(priceFieldDiv);

    // Lot Date (hidden for Buy/Drip/Dividend trades)
    var inputLotDate = document.createElement("input");
    inputLotDate.type = "text";
    inputLotDate.className = "trades-input";
    inputLotDate.name = "lot-date";
    inputLotDate.value = entry.lotDate || "";
    inputLotDate.placeholder = "YYYY-MM-DD";
    var lotDateFieldDiv = makeField("Lot Date", "trade-field-lotdate", inputLotDate);
    fieldsGrid.appendChild(lotDateFieldDiv);

    // Apply per-type field visibility (Lot Date, Qty/Amount) and styling.
    // A cash dividend has no share quantity — the Qty field is hidden and its
    // value pinned to "1" so quantity*price still equals the cash amount.
    function applyTypeUI(type) {
      rowDiv.classList.toggle("trade-donate", type === "donate");
      rowDiv.classList.toggle("trade-dividend", type === "dividend");
      lotDateFieldDiv.style.display = (type === "buy" || type === "drip" || type === "dividend") ? "none" : "";
      qtyFieldDiv.style.display = type === "dividend" ? "none" : "";
      if (type === "dividend") inputQty.value = "1";
      priceFieldDiv._label.textContent = type === "dividend" ? "Amount" : "Price";
    }
    applyTypeUI(inferredType);
    selectType.addEventListener("change", function () {
      applyTypeUI(selectType.value);
      // applyTypeUI may force-set inputQty.value programmatically (no "input"
      // event), so explicitly refresh the summary/validity state here.
      if (rowDiv._update) rowDiv._update();
    });

    // Note (full-width)
    var inputNote = document.createElement("input");
    inputNote.type = "text";
    inputNote.className = "trades-input";
    inputNote.name = "note";
    inputNote.value = entry.note || "";
    inputNote.placeholder = "Note";
    fieldsGrid.appendChild(makeField("Note", "trade-field-note", inputNote));

    detailDiv.appendChild(fieldsGrid);

    // Declared here so updateState closes over the binding; assigned after
    // rowDiv.appendChild(detailDiv) so the inputs are actually queryable.
    var originalVals;

    function updateState() {
      var current = readFieldValues(rowDiv);
      var dirty = originalVals === null || !(
        current.date === originalVals.date && current.symbol === originalVals.symbol &&
        current.quantity === originalVals.quantity && current.price === originalVals.price &&
        current.lotDate === originalVals.lotDate && current.type === originalVals.type &&
        current.note === originalVals.note
      );
      rowDiv.classList.toggle("trade-dirty", dirty);

      var badFields = dirty ? validateRow(rowDiv) : [];
      rowDiv.classList.toggle("trade-invalid", badFields.length > 0);
      detailDiv.querySelectorAll(".trades-input").forEach(function (el) {
        el.classList.toggle("trades-input-invalid", badFields.indexOf(el.name) >= 0);
      });

      summarySpan.textContent = formatSummary(current);
      updateSaveBtn();
    }

    rowDiv._update = updateState;
    detailDiv.addEventListener("input", updateState);

    // Footer with delete button
    var footer = document.createElement("div");
    footer.className = "trade-detail-footer";

    var delBtn = document.createElement("button");
    delBtn.className = "trades-btn trades-btn-danger trades-btn-del";
    delBtn.textContent = "\u{1F5D1}";
    delBtn.title = "Delete row";
    delBtn.addEventListener("click", function () {
      if (delBtn.dataset.confirm === "1") {
        if (currentExpanded === rowDiv) currentExpanded = null;
        rowDiv.remove();
        updateSaveBtn();
      } else {
        delBtn.dataset.confirm = "1";
        delBtn.title = "Click again to confirm deletion";
        delBtn.classList.add("trades-btn-del-confirm");
        setTimeout(function () {
          delBtn.dataset.confirm = "";
          delBtn.title = "Delete row";
          delBtn.classList.remove("trades-btn-del-confirm");
        }, 2500);
      }
    });
    footer.appendChild(delBtn);
    detailDiv.appendChild(footer);

    rowDiv.appendChild(detailDiv);
    // Snapshot after inputs are in the DOM so querySelector works correctly
    originalVals = isNew ? null : readFieldValues(rowDiv);
    return rowDiv;
  }

  for (var j = 0; j < rows.length; j++) {
    list.appendChild(makeRow(rows[j]));
  }

  // Add row
  addBtn.addEventListener("click", function () {
    var today = localDateString();
    var defaultSym = marketTickers && marketTickers.length > 0 ? marketTickers[0] : "";
    var newRow = makeRow({ date: today, symbol: defaultSym, price: "", quantity: "", type: "buy" }, true);
    list.insertBefore(newRow, list.firstChild);
    newRow._update(); // run initial validation + show Save
    expandRow(newRow);
  });

  // Save
  saveBtn.addEventListener("click", function () {
    if (currentExpanded) collapseRow(currentExpanded);
    var rowDivs = list.querySelectorAll(".trade-row");
    var data = [];
    for (var r = 0; r < rowDivs.length; r++) {
      var rd = rowDivs[r];
      var vals = readFieldValues(rd);
      data.push({
        date: vals.date.trim(),
        symbol: vals.symbol.trim(),
        price: vals.price.trim(),
        quantity: vals.quantity.trim(),
        lotDate: vals.lotDate.trim(),
        note: vals.note.trim(),
        type: vals.type || "buy",
      });
    }

    if (isDemo()) {
      demoSet("data/trades.json", data);
      saveBtn.disabled = false;
      status.textContent = "Saved (" + data.length + " rows)";
      status.style.color = "#16a34a";
      list.querySelectorAll(".trade-row").forEach(function (r) { r.classList.remove("trade-dirty"); });
      updateSaveBtn();
      if (onSave) onSave();
      return;
    }

    status.textContent = "Saving...";
    status.style.color = "#666";
    saveBtn.disabled = true;

    fetch("/api/trades", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    })
      .then(function (res) { return res.json(); })
      .then(function (result) {
        saveBtn.disabled = false;
        if (result.error) {
          status.textContent = result.error;
          status.style.color = "#dc2626";
        } else {
          tradesEtag = null; // server wrote a new file; force unconditional GET on next refresh
          status.textContent = "Saved (" + result.rows + " rows)";
          status.style.color = "#16a34a";
          list.querySelectorAll(".trade-row").forEach(function (r) { r.classList.remove("trade-dirty"); });
          updateSaveBtn();
          if (onSave) onSave();
        }
      })
      .catch(function (err) {
        saveBtn.disabled = false;
        status.textContent = "Error: " + err.message;
        status.style.color = "#dc2626";
      });
  });
}


// ---------------------------------------------------------------------------
// Notification banner
// ---------------------------------------------------------------------------

function showBanner(items) {
  var banner = document.getElementById("banner");
  var list = document.getElementById("banner-list");
  list.innerHTML = "";
  if (!items || items.length === 0) {
    banner.classList.add("hidden");
    return;
  }
  var hasError = false;
  for (var bi = 0; bi < items.length; bi++) {
    var li = document.createElement("li");
    li.textContent = "\u26a0 " + items[bi].text;
    list.appendChild(li);
    if (items[bi].level === "error") hasError = true;
  }
  banner.classList.toggle("banner-error", hasError);
  banner.classList.remove("hidden");
}

// ---------------------------------------------------------------------------
// performRefresh — module-scope, injectable deps for testability
// ---------------------------------------------------------------------------
//
// Conditionally re-fetches market, retirement, and trades data (conditional
// GETs using ETags when available).  Market is the gate: if it hasn't changed
// the function returns { changed: false } and callers skip the UI rebuild.
// Retirement and trades are best-effort: a fetch failure leaves the existing
// in-memory value intact without aborting the market refresh.
//
// All mutable state is passed in/out via `state` so the function can be
// unit-tested without DOM setup.  The hasDirtyEdits() predicate is also
// injected so tests can simulate in-flight edits.
//
// IMPORTANT: retirement data and its etag are committed together (or both
// skipped).  Splitting them would let a subsequent save send a fresh If-Match
// with stale data, silently overwriting newer server state.
async function performRefresh(fetchImpl, nowFn, state, minIntervalMs, hasDirtyEdits) {
  if (!state.marketEtag) return { changed: false };
  if (state.lastMarketLoadTime &&
      (nowFn() - state.lastMarketLoadTime) < minIntervalMs) {
    return { changed: false };
  }

  function condFetch(url, etag) {
    if (!etag) return Promise.resolve(null);
    return fetchImpl(url, { headers: { "If-None-Match": etag } })
      .catch(function () { return null; }); // best-effort: network errors don't abort market refresh
  }

  var responses = await Promise.all([
    fetchImpl("data/market.json", { headers: { "If-None-Match": state.marketEtag } })
      .catch(function () { return null; }),
    condFetch("data/retirement.json", state.retirementEtag),
    condFetch("data/trades.json", state.tradesEtag),
  ]);
  state.lastMarketLoadTime = nowFn();

  var marketRes = responses[0];
  if (!marketRes || marketRes.status === 304 || !marketRes.ok) {
    return { changed: false };
  }

  var newMarketEtag = marketRes.headers.get("etag");
  var newMarket = await marketRes.json();

  // Parse retirement and trades responses (best-effort).  Collect each as a
  // candidate {data, etag} rather than mutating state immediately, so we can
  // apply the dirty-edit guard atomically below.
  var retirementCandidate = null;
  var retirementRes = responses[1];
  if (retirementRes && retirementRes.status === 200 && retirementRes.ok) {
    try {
      retirementCandidate = {
        data: await retirementRes.json(),
        etag: retirementRes.headers.get("etag"),
      };
    } catch (e) { /* ignore parse errors; keep existing in-memory value */ }
  }

  var tradesCandidate = null;
  var tradesRes = responses[2];
  if (tradesRes && tradesRes.status === 200 && tradesRes.ok) {
    try {
      tradesCandidate = {
        data: await tradesRes.json(),
        etag: tradesRes.headers.get("etag"),
      };
    } catch (e) { /* ignore parse errors; keep existing in-memory value */ }
  }

  // Always commit market.
  state.market = newMarket;
  state.marketEtag = newMarketEtag;

  // Only commit retirement/trades (and their etags) when no edits are in
  // flight.  Skipping the etag along with the data prevents a save-after-
  // refresh from sending a new If-Match with the old in-memory data.
  if (!hasDirtyEdits()) {
    if (retirementCandidate) {
      state.retirement = retirementCandidate.data;
      state.retirementEtag = retirementCandidate.etag;
    }
    if (tradesCandidate) {
      state.trades = tradesCandidate.data;
      state.tradesEtag = tradesCandidate.etag;
    }
  }

  return { changed: true };
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

document.addEventListener("DOMContentLoaded", async function () {
  if (isDemo()) {
    var _demoBannerEl = demoBanner();
    demoCheckVersion(_demoBannerEl).catch(function () {}); // fire-and-forget; errors already caught internally
  }

  var trades, market, retirement, assets;
  try {
    var results = await Promise.all([
      loadConfig(),
      fetchTradesData(),
      fetchMarketData(),
      fetchRetirementData(),
      fetchJSON("data/assets.json").catch(function () { return null; }),
    ]);
    trades = results[1];
    market = results[2];
    retirement = results[3];
    assets = results[4];
  } catch (err) {
    document.body.classList.remove("loading");
    document.getElementById("app").textContent =
      "Error loading data: " + err.message;
    return;
  }

  // Yield one frame so the browser can paint the skeleton before we start
  // processing data. Without this, the async handler resumes from the awaits
  // above and immediately runs heavy synchronous work, giving the browser no
  // opportunity to paint.
  await new Promise(function (r) { requestAnimationFrame(r); });

  var fullData = processData(trades, market);
  if (!fullData) {
    fullData = { symbols: [], chartData: [], yMax: 1 };
  }
  mergeRetirement(fullData, retirement, market);
  mergeAssets(fullData, assets, market);
  applySymbolOrder(fullData, SYMBOL_ORDER);
  var overviewData = applyGroups(fullData, GROUPS, assets, SYMBOL_ORDER);
  var gainsData = null;
  if (fullData.chartData.length < 2) {
    document.body.classList.remove("loading");
    document.getElementById("app").textContent = "Not enough data to display.";
    return;
  }

  var select = document.getElementById("time-window");
  var prevYearOpt = document.getElementById("prev-year-option");
  if (prevYearOpt) prevYearOpt.textContent = String(new Date().getFullYear() - 1);
  var state = { data: filterData(overviewData, select.value) };

  var canvas = document.getElementById("chart");
  var wrap = document.getElementById("chart-wrap");

  // chartRef is mutated on resize; listeners read from it directly.
  // Initialized in requestAnimationFrame to avoid forcing layout before the
  // browser's first layout pass (fixes Firefox "layout forced before page
  // fully loaded" console warning).
  var chartRef = null;

  function updateTitle() {
    document.getElementById("tab-chart-btn").textContent = "Overview";
  }

  // Tab switching
  var tabs = document.querySelectorAll("#tabs .tab");
  var panelNames = ["chart", "allocation", "gains", "history", "settings"];
  for (var ti = 0; ti < tabs.length; ti++) {
    tabs[ti].addEventListener("click", function () {
      var target = this.getAttribute("data-tab");
      for (var tj = 0; tj < tabs.length; tj++) {
        tabs[tj].classList.toggle("active", tabs[tj] === this);
      }
      for (var pi = 0; pi < panelNames.length; pi++) {
        document.getElementById("panel-" + panelNames[pi]).classList.toggle(
          "hidden",
          panelNames[pi] !== target,
        );
      }
      if (target === "chart") resizeChart();
      if (!isDemo()) {
        fetch("/api/log", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tab: target }),
        }).catch(function () {});
      }
    });
  }

  function rebuildAll() {
    Promise.all([
      fetchTradesData(),
      fetchMarketData(),
      fetchRetirementData(),
      fetchJSON("data/assets.json").catch(function () { return null; }),
    ])
      .then(function (results) {
        trades = results[0];
        market = results[1];
        retirement = results[2];
        assets = results[3];
        fullData = processData(trades, market);
        if (!fullData) fullData = { symbols: [], chartData: [], yMax: 1 };
        mergeRetirement(fullData, retirement, market);
        mergeAssets(fullData, assets, market);
        applySymbolOrder(fullData, SYMBOL_ORDER);
        overviewData = applyGroups(fullData, GROUPS, assets, SYMBOL_ORDER);
        gainsData = computeGains(trades || [], market || []);
        if (fullData.chartData.length < 2) return;
        state.data = filterData(overviewData, select.value);
        drawChart(chartRef, state.data, null);
        updateTitle();
        updateDetail(state.data, state.data.chartData.length - 1);
        document.getElementById("panel-history").innerHTML = "";
        var tickers = market.length > 0
          ? Object.keys(market[0]).filter(function (k) { return k !== "timestamp"; })
          : [];
        buildHistoryTable(fullData, retirement, rebuildAll, trades, tickers);
        buildGainsPanel(gainsData, fullData, trades, retirement, assets);
        buildAllocationPanel(fullData, EXPOSURE_MAP, REBALANCING_CONFIG, EXPOSURE_DISPLAY);
        buildSettingsPanel(document.getElementById("panel-settings"), reloadAllData);
        showBanner(Portfolio.validateData(trades, gainsData, retirement, market, { exposureMap: EXPOSURE_MAP, symbolOrder: SYMBOL_ORDER, assets: assets, groups: GROUPS }));
      });
  }

  function reloadAllData() {
    return loadConfig().then(function() {
      rebuildAll();
    });
  }

  var marketTickers = market.length > 0
    ? Object.keys(market[0]).filter(function (k) { return k !== "timestamp"; })
    : [];

  function updateLastFetchedDisplay(mkt) {
    if (!mkt || mkt.length === 0) return;
    var lastTs = mkt[mkt.length - 1].timestamp; // "YYYY-MM-DD HH:MM"
    var tsParts = lastTs.split(" ");
    var dateParts = tsParts[0].split("-");
    var timeParts = (tsParts[1] || "").split(":");
    var h = parseInt(timeParts[0], 10);
    var m = timeParts[1] || "00";
    var ampm = h >= 12 ? "PM" : "AM";
    var h12 = h % 12 || 12;
    var fetchedLabel = MONTHS[parseInt(dateParts[1], 10) - 1] + " " +
      parseInt(dateParts[2], 10) + ", " + h12 + ":" + m + "\u202f" + ampm + " ET";
    document.getElementById("detail-fetched").textContent = "Fetched " + fetchedLabel;
  }

  updateLastFetchedDisplay(market);

  // How often the setInterval timer fires a staleness check (ms).
  var MARKET_REFRESH_INTERVAL_MS = 60000;
  // Minimum elapsed time before performRefresh will actually hit the network.
  // Must be less than MARKET_REFRESH_INTERVAL_MS so the interval always clears
  // it even with timer jitter — if both values were equal a few-ms early fire
  // would skip the check and push the effective poll rate to 2 minutes.
  var MARKET_REFRESH_DEBOUNCE_MS = 55000;

  function hasDirtyEdits() {
    if (document.querySelectorAll(".trade-row.trade-dirty").length > 0) return true;
    if (_histEditState !== null) return true;
    return false;
  }

  // Silently re-fetch market, retirement, and trades data when the user
  // returns to the tab.  Uses conditional GETs (If-None-Match) so unchanged
  // files return 304 with no body — essentially free.  Only rebuilds views
  // when market data has actually changed; skips the history panel when
  // edits are in-flight (same guard also prevents retirement/trades being
  // overwritten mid-edit — see performRefresh).
  function refreshMarketData() {
    var refreshState = {
      market: market, trades: trades, retirement: retirement,
      marketEtag: marketEtag, tradesEtag: tradesEtag, retirementEtag: retirementEtag,
      lastMarketLoadTime: lastMarketLoadTime,
    };

    performRefresh(fetch, Date.now, refreshState, MARKET_REFRESH_DEBOUNCE_MS, hasDirtyEdits)
      .then(function (result) {
        // Copy mutable timing/etag state back unconditionally; data fields only
        // when performRefresh decided to commit them.
        lastMarketLoadTime = refreshState.lastMarketLoadTime;
        marketEtag = refreshState.marketEtag;
        retirementEtag = refreshState.retirementEtag;
        tradesEtag = refreshState.tradesEtag;
        market = refreshState.market;
        retirement = refreshState.retirement;
        trades = refreshState.trades;

        if (!result.changed) return;

        fullData = processData(trades, market);
        if (!fullData) fullData = { symbols: [], chartData: [], yMax: 1 };
        mergeRetirement(fullData, retirement, market);
        mergeAssets(fullData, assets, market);
        applySymbolOrder(fullData, SYMBOL_ORDER);
        overviewData = applyGroups(fullData, GROUPS, assets, SYMBOL_ORDER);
        gainsData = computeGains(trades || [], market || []);

        if (fullData.chartData.length < 2) return;
        state.data = filterData(overviewData, select.value);

        drawChart(chartRef, state.data, null);
        updateTitle();
        updateDetail(state.data, state.data.chartData.length - 1);
        buildGainsPanel(gainsData, fullData, trades, retirement, assets);
        buildAllocationPanel(fullData, EXPOSURE_MAP, REBALANCING_CONFIG, EXPOSURE_DISPLAY);
        updateLastFetchedDisplay(market);

        // Only rebuild the history panel if no edits are in-flight.
        if (!hasDirtyEdits()) {
          var tickers = market.length > 0
            ? Object.keys(market[0]).filter(function (k) { return k !== "timestamp"; })
            : [];
          document.getElementById("panel-history").innerHTML = "";
          buildHistoryTable(fullData, retirement, rebuildAll, trades, tickers);
        }
      })
      .catch(function () {}); // network offline — silently ignore
  }

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) refreshMarketData();
  });

  // Also poll while the tab is actively visible — catches the case where the
  // user has the app open on a second monitor and never switches away.
  // The rate-limit guard in performRefresh prevents double-firing if the
  // visibilitychange trigger already ran within the same window.
  setInterval(function () {
    if (!document.hidden) refreshMarketData();
  }, MARKET_REFRESH_INTERVAL_MS);

  // Defer canvas setup to rAF so clientWidth is read after layout is complete.
  requestAnimationFrame(function () {
    chartRef = setupCanvas(canvas, wrap);
    drawChart(chartRef, state.data, null);
    updateTitle();
    updateDetail(state.data, state.data.chartData.length - 1);
    attachListeners(canvas, state, chartRef);
    document.body.classList.remove("loading");

    // Build hidden panels after first paint so they don't block FCP.
    // Each panel is its own task (chained setTimeout) so the browser can
    // paint frames and handle input between builds.
    setTimeout(function () {
      gainsData = computeGains(trades || [], market || []);
      buildHistoryTable(fullData, retirement, rebuildAll, trades, marketTickers);
      setTimeout(function () {
        buildGainsPanel(gainsData, fullData, trades, retirement, assets);
        setTimeout(function () {
          buildAllocationPanel(fullData, EXPOSURE_MAP, REBALANCING_CONFIG, EXPOSURE_DISPLAY);
          buildSettingsPanel(document.getElementById("panel-settings"), reloadAllData);
          showBanner(Portfolio.validateData(trades, gainsData, retirement, market, { exposureMap: EXPOSURE_MAP, symbolOrder: SYMBOL_ORDER, assets: assets, groups: GROUPS }));
        }, 0);
      }, 0);
    }, 0);
  });

  document.getElementById("banner-dismiss").addEventListener("click", function () {
    document.getElementById("banner").classList.add("hidden");
  });

  document.getElementById("detail-expand").addEventListener("click", function () {
    document.getElementById("detail").classList.toggle("detail-expanded");
  });

  select.addEventListener("change", function () {
    state.data = filterData(overviewData, select.value);
    drawChart(chartRef, state.data, null);
    updateTitle();
    updateDetail(state.data, state.data.chartData.length - 1);
  });

  function resizeChart() {
    if (!chartRef || wrap.clientWidth === 0) return;
    var fresh = setupCanvas(canvas, wrap);
    chartRef.ctx = fresh.ctx;
    chartRef.w = fresh.w;
    chartRef.h = fresh.h;
    drawChart(chartRef, state.data, null);
    updateDetail(state.data, state.data.chartData.length - 1);
  }

  var resizeTimer = null;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resizeChart, 150);
  });
});

// Node.js test hook — not used in browser builds.
if (typeof module !== "undefined") {
  module.exports = { isDemo: isDemo, fetchJSON: fetchJSON, fetchMarketData: fetchMarketData, fetchTradesData: fetchTradesData, performRefresh: performRefresh };
}
