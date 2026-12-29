(function (exports) {
  "use strict";

  /**
   * Build synthetic trades for the external cash flows of assets.json entries,
   * so computeReturns doesn't mistake capital moving in or out for performance.
   *
   *   - ibond: the purchase is a deposit ("buy") of purchaseValue.
   *   - margin_loan: each balance change moves cash without changing net worth.
   *     Borrowing lowers the loan's (negative) value and is a "sell"; repaying
   *     is a "buy". Interest added to a balance is indistinguishable from new
   *     borrowing, so it is treated the same way.
   *
   * Mortgages are not handled: they are excluded from the returns table.
   *
   * @param {Array} assets - assets.json entries
   * @returns {Array} [{date, symbol, type, quantity, price}] in trades.json format
   */
  function assetCashFlows(assets) {
    var flows = [];
    function add(date, symbol, amount) {
      if (!date || !isFinite(amount) || amount === 0) return;
      flows.push({
        date: date,
        symbol: symbol,
        type: amount > 0 ? "buy" : "sell",
        quantity: "1",
        price: String(Math.abs(amount)),
      });
    }

    (Array.isArray(assets) ? assets : []).forEach(function (asset) {
      if (asset.type === "ibond") {
        add(asset.purchaseDate, asset.name, parseFloat(asset.purchaseValue));
      } else if (asset.type === "margin_loan") {
        var balances = (asset.balances || []).slice().sort(function (a, b) {
          return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
        });
        var prev = 0;
        balances.forEach(function (b) {
          var amount = parseFloat(b.amount);
          if (!isFinite(amount)) return;
          add(b.date, asset.name, prev - amount);
          prev = amount;
        });
      }
    });
    return flows;
  }

  /**
   * Compute annualized TWR and XIRR for a given time window.
   *
   * @param {Array}  chartData   - [{date, total, ...}] from processData/mergeRetirement/mergeAssets
   * @param {Array}  trades      - [{date, symbol, price, quantity, type?}] (strings)
   * @param {string} windowStart - "YYYY-MM-DD" inclusive
   * @param {string} windowEnd   - "YYYY-MM-DD" inclusive
   * @returns {{ twr: number|null, xirr: number|null, twrCumulative: number|null, xirrCumulative: number|null }}
   *   twr/xirr are annualized decimal rates (0.12 = 12%). twrCumulative/xirrCumulative are
   *   total-period returns (not annualized). Both cover the
   *   whole window or, for something acquired or sold off mid-window, only the span from
   *   when it was first held to when it was last held. null = insufficient data.
   */
  function computeReturns(chartData, trades, windowStart, windowEnd) {
    // Slice chartData to window
    var slice = [];
    for (var i = 0; i < chartData.length; i++) {
      var d = chartData[i].date;
      if (d >= windowStart && d <= windowEnd) slice.push(chartData[i]);
    }
    if (slice.length < 2) return { twr: null, xirr: null, twrCumulative: null, xirrCumulative: null };

    var days = Math.round(
      (new Date(slice[slice.length - 1].date + "T00:00:00") - new Date(slice[0].date + "T00:00:00")) / 86400000
    );
    if (days < 1) return { twr: null, xirr: null, twrCumulative: null, xirrCumulative: null };

    // Build a sorted list of chart dates for trade-date alignment
    var chartDatesSorted = [];
    for (var ci = 0; ci < slice.length; ci++) {
      chartDatesSorted.push(slice[ci].date);
    }

    // Build net cash flow map: mapped to the first chart date >= trade date.
    // This matches processData behaviour: trades appear in chartData on their date
    // (or the next trading day if traded on a weekend/holiday).
    var cfMap = {};
    for (var ti = 0; ti < trades.length; ti++) {
      var tx = trades[ti];
      if (tx.date < windowStart || tx.date > windowEnd) continue;
      var qty = parseFloat(tx.quantity);
      var price = parseFloat(tx.price);
      if (isNaN(qty) || isNaN(price)) continue;
      // Drip (dividend reinvestment) is organic portfolio income, not external capital
      if (tx.type === "drip") continue;
      if (tx.type === "buy") qty = Math.abs(qty);
      // A cash dividend leaves the portfolio like a sell/donation: it's an
      // outflow here so it doesn't inflate TWR (it exactly offsets the ex-div
      // price drop rather than compounding as growth).
      else if (tx.type === "sell" || tx.type === "donate" || tx.type === "dividend") qty = -Math.abs(qty);
      // Find first chart date >= trade date
      var mappedDate = null;
      for (var ci2 = 0; ci2 < chartDatesSorted.length; ci2++) {
        if (chartDatesSorted[ci2] >= tx.date) { mappedDate = chartDatesSorted[ci2]; break; }
      }
      if (!mappedDate) continue;
      cfMap[mappedDate] = (cfMap[mappedDate] || 0) + qty * price;
    }

    // -------------------------------------------------------------------
    // TWR — chain daily holding-period returns, stripping cash flows
    // -------------------------------------------------------------------
    var twr = null;
    var twrCum = null;
    var xirrCum = null;
    var chainProduct = 1;
    var prevTotal = slice[0].total;

    var computedAnyHpr = false;

    for (var si = 1; si < slice.length; si++) {
      var entry = slice[si];
      var cf = cfMap[entry.date] || 0;
      if (prevTotal <= 0) { prevTotal = entry.total; continue; }
      var hpr = (entry.total - cf) / prevTotal - 1;
      chainProduct *= (1 + hpr);
      prevTotal = entry.total;
      computedAnyHpr = true;
    }

    if (computedAnyHpr) {
      var totalReturn = chainProduct - 1;
      twrCum = totalReturn;
      // Annualize over the days held, not the whole window: from the first day
      // with a value to the day it was sold off (the first day without one).
      var firstHeld = 0;
      while (slice[firstHeld].total <= 0) firstHeld++;
      var heldEnd = slice.length - 1;
      while (heldEnd > 0 && slice[heldEnd - 1].total <= 0) heldEnd--;
      var heldDays = Math.round(
        (new Date(slice[heldEnd].date + "T00:00:00") - new Date(slice[firstHeld].date + "T00:00:00")) / 86400000
      );
      twr = Math.pow(1 + totalReturn, 365 / heldDays) - 1;
    }

    // -------------------------------------------------------------------
    // XIRR — cash flows: initial portfolio (outflow), trades, final value (inflow).
    // Donated shares leave at their donated value, like a sell; otherwise giving
    // shares away would look like an investment loss.
    // -------------------------------------------------------------------
    var xirr = null;
    var startVal = slice[0].total;
    var endVal = slice[slice.length - 1].total;

    if (computedAnyHpr) {
      var t0 = new Date(slice[0].date + "T00:00:00").getTime();
      var cfs = [];

      if (startVal > 0) {
        cfs.push({ amount: -startVal, t: t0 });
      }

      for (var ti2 = 0; ti2 < trades.length; ti2++) {
        var tx2 = trades[ti2];
        // startVal already includes trades applied on or before slice[0].date
        // (mergeRetirement folds contributions into the chart value on that date).
        // Only count trades AFTER the first measurement date to avoid double-counting.
        // Likewise skip flows after the last measurement date (e.g. on a weekend at
        // the end of the window): endVal doesn't reflect them.
        if (tx2.date <= slice[0].date || tx2.date > slice[slice.length - 1].date) continue;
        var qty2 = parseFloat(tx2.quantity);
        var price2 = parseFloat(tx2.price);
        if (isNaN(qty2) || isNaN(price2)) continue;
        // Drip reinvestments are not investor cash flows — skip for XIRR
        if (tx2.type === "drip") continue;
        if (tx2.type === "buy") qty2 = Math.abs(qty2);
        // A cash dividend is money paid out to the investor, same direction as a sell.
        else if (tx2.type === "sell" || tx2.type === "donate" || tx2.type === "dividend") qty2 = -Math.abs(qty2);
        // buy (qty2 > 0): investor pays out → negative CF
        // sell/donate/dividend (qty2 < 0): value leaves the portfolio → positive CF
        var tradeAmt = qty2 > 0 ? -(qty2 * price2) : Math.abs(qty2) * price2;
        cfs.push({ amount: tradeAmt, t: new Date(tx2.date + "T00:00:00").getTime() });
      }

      cfs.push({ amount: endVal, t: new Date(slice[slice.length - 1].date + "T00:00:00").getTime() });

      // A rate only exists if money went both in and out. Start and end values can
      // both be 0 for something bought and sold inside the window.
      var hasIn = cfs.some(function (c) { return c.amount < 0; });
      var hasOut = cfs.some(function (c) { return c.amount > 0; });
      if (hasIn && hasOut) xirr = _xirr(cfs);
      if (xirr !== null) {
        // Compound from the first cash flow to the last, not over the whole window.
        // Zero amounts don't count: after a full sale the final value is 0, so the
        // sale is the last flow. Flows aren't necessarily sorted.
        var firstT = Infinity;
        var lastT = -Infinity;
        for (var fi = 0; fi < cfs.length; fi++) {
          if (cfs[fi].amount === 0) continue;
          firstT = Math.min(firstT, cfs[fi].t);
          lastT = Math.max(lastT, cfs[fi].t);
        }
        var xirrDays = Math.round((lastT - firstT) / 86400000);
        xirrCum = Math.pow(1 + xirr, xirrDays / 365) - 1;
      }
    }

    return { twr: twr, xirr: xirr, twrCumulative: twrCum, xirrCumulative: xirrCum };
  }

  /**
   * Newton-Raphson XIRR solver. Solves for x = ln(1 + rate), which has no lower
   * bound to run into, so large losses over short periods converge too.
   * @param {Array} cfs - [{amount, t}] where t is ms timestamp
   * @returns {number|null} annualized rate, or null if no convergence
   */
  function _xirr(cfs) {
    if (cfs.length < 2) return null;

    // Whole days, so a daylight saving change doesn't shift a flow by an hour
    var t0 = cfs[0].t;
    var years = cfs.map(function (c) { return Math.round((c.t - t0) / 86400000) / 365; });

    var x = Math.log(1.1);
    for (var iter = 0; iter < 200; iter++) {
      var f = 0;
      var df = 0;
      for (var i = 0; i < cfs.length; i++) {
        var pv = cfs[i].amount * Math.exp(-x * years[i]);
        f += pv;
        df -= years[i] * pv;
      }
      if (!isFinite(f) || !isFinite(df) || Math.abs(df) < 1e-12) return null;
      var step = Math.max(-10, Math.min(10, f / df));
      x -= step;
      if (Math.abs(step) < 1e-10) return Math.exp(x) - 1;
    }
    return null;
  }

  exports.assetCashFlows = assetCashFlows;
  exports.computeReturns = computeReturns;
})(typeof module !== "undefined" && module.exports
  ? module.exports
  : (window.Portfolio = window.Portfolio || {}));
