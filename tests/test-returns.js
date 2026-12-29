const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { assetCashFlows, computeReturns } = require("../app/js/returns.js");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function days(n) {
  const d = new Date("2024-01-01");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Build a synthetic chartData where portfolio grows linearly from start to end
// over N+1 daily entries (days 0..N), with no intra-day variation.
function linearChart(startVal, endVal, numDays) {
  const out = [];
  for (let i = 0; i <= numDays; i++) {
    const frac = numDays === 0 ? 1 : i / numDays;
    out.push({ date: days(i), total: startVal + (endVal - startVal) * frac });
  }
  return out;
}

function close(a, b, tol = 0.0001) {
  return Math.abs(a - b) < tol;
}

// ---------------------------------------------------------------------------
// TWR — no cash flows
// ---------------------------------------------------------------------------

describe("computeReturns TWR no cash flows", () => {
  it("returns 10% annualized for exactly 1-year 10% gain with no trades", () => {
    const cd = linearChart(10000, 11000, 365);
    const { twr } = computeReturns(cd, [], days(0), days(365));
    assert.ok(twr !== null, "twr should not be null");
    assert.ok(close(twr, 0.10, 0.001), `expected ~0.10, got ${twr}`);
  });

  it("returns null when window has fewer than 2 days of data", () => {
    const cd = [{ date: days(0), total: 10000 }];
    const { twr, xirr } = computeReturns(cd, [], days(0), days(0));
    assert.equal(twr, null);
    assert.equal(xirr, null);
  });
});

// ---------------------------------------------------------------------------
// TWR — with cash flows (must strip their effect)
// ---------------------------------------------------------------------------

describe("computeReturns TWR strips cash flows", () => {
  it("TWR is same as simple return when a buy occurs mid-window on a flat price day", () => {
    // Day 0: 100 shares at $100 = $10,000
    // Day 182: price stays $105, buy 50 shares @ $105 → portfolio = $15,750, CF = $5,250
    // Day 365: price rises to $110 → 150 shares = $16,500
    //
    // Sub-period 1: 10000 → 10500 (days 0-182, price $100→$105): 5% over ~182 days
    // Day 182 trade: HPR = (15750 - 5250)/10500 - 1 = 0 (price flat on trade day)
    // Sub-period 2: 15750 → 16500 (days 182-365, price $105→$110): ~4.76%
    // Chain: (1.05)(1.00)(1.0476) ≈ 1.10 → ~10% over 365 days → annualized ≈ 10%

    const cd = [];
    for (let i = 0; i <= 365; i++) {
      let price, shares;
      if (i < 182) {
        price = 100 + (5 / 182) * i;    // $100 → $105 over 182 days
        shares = 100;
      } else {
        price = 105 + (5 / 183) * (i - 182); // $105 → $110 over 183 days
        shares = 150;
      }
      cd.push({ date: days(i), total: shares * price });
    }

    const trades = [
      { date: days(182), symbol: "VTI", price: "105", quantity: "50" },
    ];

    const { twr } = computeReturns(cd, trades, days(0), days(365));
    assert.ok(twr !== null);
    // TWR should be ~10% (annualized over 365 days), regardless of the mid-window buy
    assert.ok(close(twr, 0.10, 0.01), `expected ~0.10, got ${twr}`);
  });
});

// Flat chartData with an optional one-time step up on stepDay (simulates a
// contribution landing in an account with no market movement on its own).
function flatChart(startVal, numDays, stepDay, stepAmount) {
  const out = [];
  for (let i = 0; i <= numDays; i++) {
    out.push({ date: days(i), total: i >= stepDay ? startVal + stepAmount : startVal });
  }
  return out;
}

// ---------------------------------------------------------------------------
// XIRR — simple cases
// ---------------------------------------------------------------------------

describe("computeReturns XIRR", () => {
  it("returns 10% for invest $10k today, receive $11k in exactly 1 year", () => {
    // chartData: starts at 10000, ends at 11000
    // No trades in window; initial portfolio treated as lump sum
    const cd = linearChart(10000, 11000, 365);
    const { xirr } = computeReturns(cd, [], days(0), days(365));
    assert.ok(xirr !== null, "xirr should not be null");
    assert.ok(close(xirr, 0.10, 0.001), `expected ~0.10, got ${xirr}`);
  });

  it("returns null for empty/flat zero-value portfolio", () => {
    const cd = linearChart(0, 0, 365);
    const { xirr } = computeReturns(cd, [], days(0), days(365));
    assert.equal(xirr, null);
  });
});

// ---------------------------------------------------------------------------
// Retirement account contributions
//
// renderMetrics converts retirement.contributions entries into synthetic buy
// trades of the form { date, quantity:"1", price:amount, type:"buy" } before
// calling computeReturns.  These tests exercise that path directly against
// computeReturns to verify both TWR stripping and XIRR accounting.
// ---------------------------------------------------------------------------

describe("computeReturns retirement account contributions", () => {
  it("XIRR is exactly 0% when total contributions equal the terminal gain", () => {
    // $10k start, $1k contribution at day 182, $11k end — no real market gain.
    // NPV at r=0: −10000 − 1000 + 11000 = 0  →  XIRR = 0% exactly.
    const cd = flatChart(10000, 365, 182, 1000);
    const trades = [{ date: days(182), quantity: "1", price: "1000", type: "buy" }];
    const { xirr } = computeReturns(cd, trades, days(0), days(365));
    assert.ok(xirr !== null, "xirr should not be null");
    assert.ok(close(xirr, 0, 0.0001), `expected XIRR = 0, got ${xirr}`);
  });

  it("XIRR is lower with a contribution than without for the same terminal value", () => {
    // Without contribution: $10k → $11k  →  XIRR ≈ 10%.
    const cdClean = linearChart(10000, 11000, 365);
    const { xirr: xirrClean } = computeReturns(cdClean, [], days(0), days(365));

    // With $1k contribution at day 182 and the same $11k terminal value  →  XIRR = 0%.
    // Investor put in $11k total and got $11k back, so real return is zero.
    const cdContrib = flatChart(10000, 365, 182, 1000);
    const trades = [{ date: days(182), quantity: "1", price: "1000", type: "buy" }];
    const { xirr: xirrContrib } = computeReturns(cdContrib, trades, days(0), days(365));

    assert.ok(xirrClean !== null && xirrContrib !== null);
    assert.ok(
      xirrContrib < xirrClean,
      `XIRR with contribution (${xirrContrib}) should be less than without (${xirrClean})`
    );
  });

  it("TWR strips contribution and matches the underlying market return", () => {
    // Two equal sub-periods of 91 days each, both with 5% market gain.
    // A: no contribution.
    const cdA = [];
    for (let i = 0; i <= 182; i++) {
      const total =
        i <= 91
          ? 10000 * (1 + 0.05 * (i / 91))
          : 10000 * 1.05 * (1 + 0.05 * ((i - 91) / 91));
      cdA.push({ date: days(i), total });
    }
    const { twr: twrA } = computeReturns(cdA, [], days(0), days(182));

    // B: same market rate, but a $5,000 contribution lands on day 91.
    // From day 91 onward the account holds $15,500 (market + contribution), growing
    // at the same 5% rate.  Day 91's total must INCLUDE the contribution because
    // computeReturns strips it from that day's HPR using the cfMap.
    const cdB = [];
    for (let i = 0; i <= 182; i++) {
      let total;
      if (i < 91) {
        total = 10000 * (1 + 0.05 * (i / 91));
      } else {
        const rate = 1 + 0.05 * ((i - 91) / 91);
        total = (10000 * 1.05 + 5000) * rate; // both original and contribution grow
      }
      cdB.push({ date: days(i), total });
    }
    const tradesB = [{ date: days(91), quantity: "1", price: "5000", type: "buy" }];
    const { twr: twrB } = computeReturns(cdB, tradesB, days(0), days(182));

    assert.ok(twrA !== null && twrB !== null);
    assert.ok(
      close(twrA, twrB, 0.002),
      `TWR with contribution (${twrB}) should match market-only TWR (${twrA})`
    );
  });

  it("contribution before window start is ignored", () => {
    const cd = linearChart(10000, 11000, 365);
    const trades = [{ date: days(-1), quantity: "1", price: "5000", type: "buy" }];
    const { twr, xirr } = computeReturns(cd, trades, days(0), days(365));
    const { twr: twrClean, xirr: xirrClean } = computeReturns(cd, [], days(0), days(365));
    assert.ok(close(twr, twrClean, 0.0001), "pre-window contribution should not affect TWR");
    assert.ok(close(xirr, xirrClean, 0.0001), "pre-window contribution should not affect XIRR");
  });

  it("contribution after window end is ignored", () => {
    const cd = linearChart(10000, 11000, 365);
    const trades = [{ date: days(366), quantity: "1", price: "5000", type: "buy" }];
    const { twr, xirr } = computeReturns(cd, trades, days(0), days(365));
    const { twr: twrClean, xirr: xirrClean } = computeReturns(cd, [], days(0), days(365));
    assert.ok(close(twr, twrClean, 0.0001), "post-window contribution should not affect TWR");
    assert.ok(close(xirr, xirrClean, 0.0001), "post-window contribution should not affect XIRR");
  });

  it("multiple contributions are each treated as investor outflows in XIRR", () => {
    // $10k start + $500 at day 121 + $500 at day 243 = $11k end.
    // NPV at r=0: −10000 − 500 − 500 + 11000 = 0  →  XIRR = 0% exactly.
    const cd = [];
    for (let i = 0; i <= 365; i++) {
      const total = i < 121 ? 10000 : i < 243 ? 10500 : 11000;
      cd.push({ date: days(i), total });
    }
    const trades = [
      { date: days(121), quantity: "1", price: "500", type: "buy" },
      { date: days(243), quantity: "1", price: "500", type: "buy" },
    ];
    const { xirr } = computeReturns(cd, trades, days(0), days(365));
    assert.ok(xirr !== null, "xirr should not be null");
    assert.ok(close(xirr, 0, 0.001), `expected XIRR = 0 for zero net return, got ${xirr}`);
  });

  it("drip trade does not affect TWR (treated as organic portfolio growth, not external cash)", () => {
    // Same chartData whether or not we record the drip — TWR should be identical
    const cd = linearChart(10000, 11000, 365);
    const drip = [{ date: days(182), symbol: "VTI", price: "100", quantity: "0.5", type: "drip" }];
    const { twr: twrWithDrip } = computeReturns(cd, drip, days(0), days(365));
    const { twr: twrNoDrip } = computeReturns(cd, [], days(0), days(365));
    assert.ok(twrWithDrip !== null && twrNoDrip !== null);
    assert.ok(
      close(twrWithDrip, twrNoDrip),
      `drip should not affect TWR: with=${twrWithDrip}, without=${twrNoDrip}`
    );
  });

  it("drip trade does not affect XIRR (not counted as investor outflow)", () => {
    // Same chartData — XIRR should be identical with or without the drip trade
    const cd = linearChart(10000, 11000, 365);
    const drip = [{ date: days(182), symbol: "VTI", price: "100", quantity: "0.5", type: "drip" }];
    const { xirr: xirrWithDrip } = computeReturns(cd, drip, days(0), days(365));
    const { xirr: xirrNoDrip } = computeReturns(cd, [], days(0), days(365));
    assert.ok(xirrWithDrip !== null && xirrNoDrip !== null);
    assert.ok(
      close(xirrWithDrip, xirrNoDrip),
      `drip should not affect XIRR: with=${xirrWithDrip}, without=${xirrNoDrip}`
    );
  });

  it("drip has higher XIRR than an equivalent buy for the same portfolio value", () => {
    // Buy of same amount is counted as investor outflow → lowers XIRR
    // Drip is not → XIRR equals the no-trade baseline
    const cd = linearChart(10000, 11000, 365);
    const drip = [{ date: days(182), symbol: "VTI", price: "100", quantity: "0.5", type: "drip" }];
    const buyTrade = [{ date: days(182), symbol: "VTI", price: "100", quantity: "0.5", type: "buy" }];
    const { xirr: xirrDrip } = computeReturns(cd, drip, days(0), days(365));
    const { xirr: xirrBuy } = computeReturns(cd, buyTrade, days(0), days(365));
    assert.ok(xirrDrip !== null && xirrBuy !== null);
    assert.ok(
      xirrDrip > xirrBuy,
      `drip XIRR (${xirrDrip}) should be higher than buy XIRR (${xirrBuy})`
    );
  });

  it("withdrawal (negative amount) is treated as an investor inflow and increases XIRR", () => {
    // Without withdrawal: $10k → $11k  →  XIRR ≈ 10%.
    const cd = linearChart(10000, 11000, 365);
    const { xirr: xirrClean } = computeReturns(cd, [], days(0), days(365));

    // With $1k withdrawal at day 182 on the same portfolio: investor receives $1k
    // mid-period AND the account still ends at $11k  →  XIRR > 10%.
    const trades = [{ date: days(182), quantity: "1", price: "-1000", type: "buy" }];
    const { xirr: xirrWithdrawal } = computeReturns(cd, trades, days(0), days(365));

    assert.ok(xirrClean !== null && xirrWithdrawal !== null);
    assert.ok(
      xirrWithdrawal > xirrClean,
      `XIRR with withdrawal (${xirrWithdrawal}) should exceed without (${xirrClean})`
    );
  });

  it("cash dividend has the same TWR effect as an equivalent sell (both are portfolio outflows)", () => {
    // A cash dividend leaves the portfolio just like a sell of the same dollar
    // amount — quantity/price differ (dividend: qty=1, price=amount) but the
    // net cash flow on that date is identical, so TWR should match exactly.
    const cd = linearChart(10000, 11000, 365);
    const dividend = [{ date: days(182), symbol: "VTI", price: "100", quantity: "1", type: "dividend" }];
    const sellEquiv = [{ date: days(182), symbol: "VTI", price: "100", quantity: "1", type: "sell" }];
    const { twr: twrDividend } = computeReturns(cd, dividend, days(0), days(365));
    const { twr: twrSell } = computeReturns(cd, sellEquiv, days(0), days(365));
    assert.ok(twrDividend !== null && twrSell !== null);
    assert.ok(
      close(twrDividend, twrSell),
      `dividend TWR (${twrDividend}) should equal equivalent sell TWR (${twrSell})`
    );
  });

  it("cash dividend has the same XIRR effect as an equivalent sell", () => {
    const cd = linearChart(10000, 11000, 365);
    const dividend = [{ date: days(182), symbol: "VTI", price: "100", quantity: "1", type: "dividend" }];
    const sellEquiv = [{ date: days(182), symbol: "VTI", price: "100", quantity: "1", type: "sell" }];
    const { xirr: xirrDividend } = computeReturns(cd, dividend, days(0), days(365));
    const { xirr: xirrSell } = computeReturns(cd, sellEquiv, days(0), days(365));
    assert.ok(xirrDividend !== null && xirrSell !== null);
    assert.ok(
      close(xirrDividend, xirrSell),
      `dividend XIRR (${xirrDividend}) should equal equivalent sell XIRR (${xirrSell})`
    );
  });

  it("cash dividend increases XIRR relative to an equivalent drip (unlike drip, the cash left the portfolio)", () => {
    // drip: organic reinvested income, skipped from XIRR (baseline).
    // dividend: cash paid out to the investor — counted like a withdrawal,
    // so XIRR should be higher than the drip baseline (same as the
    // "withdrawal... increases XIRR" case above).
    const cd = linearChart(10000, 11000, 365);
    const drip = [{ date: days(182), symbol: "VTI", price: "100", quantity: "1", type: "drip" }];
    const dividend = [{ date: days(182), symbol: "VTI", price: "100", quantity: "1", type: "dividend" }];
    const { xirr: xirrDrip } = computeReturns(cd, drip, days(0), days(365));
    const { xirr: xirrDividend } = computeReturns(cd, dividend, days(0), days(365));
    assert.ok(xirrDrip !== null && xirrDividend !== null);
    assert.ok(
      xirrDividend > xirrDrip,
      `dividend XIRR (${xirrDividend}) should exceed drip XIRR (${xirrDrip})`
    );
  });

  it("XIRR does not double-count a contribution on the first chart date", () => {
    // Simulate a retirement account that starts from a $5k contribution on day 0,
    // grows 10% over 365 days. The contribution is baked into slice[0].total AND
    // represented as a synthetic trade.  XIRR should be ~10%, not wildly negative.
    const cd = linearChart(5000, 5500, 365);
    const trades = [{ date: days(0), quantity: "1", price: "5000", type: "buy" }];
    const { xirr } = computeReturns(cd, trades, days(0), days(365));
    assert.ok(xirr !== null, "xirr should not be null");
    assert.ok(close(xirr, 0.10, 0.01), `expected ~0.10, got ${xirr}`);
  });

  it("XIRR does not double-count a contribution between windowStart and first chart date", () => {
    // windowStart is day -1, but chart starts at day 0. A contribution on day -1
    // is applied at day 0 (first chart entry), so it's in startVal. The trade
    // should NOT also be counted as a separate cash flow.
    const cd = linearChart(5000, 5500, 365);
    const trades = [{ date: days(-1), quantity: "1", price: "5000", type: "buy" }];
    // windowStart = days(-1), so the trade date is >= windowStart.
    // Without the fix, this trade would pass the date filter AND be in startVal.
    const { xirr } = computeReturns(cd, trades, days(-1), days(365));
    assert.ok(xirr !== null, "xirr should not be null");
    assert.ok(close(xirr, 0.10, 0.01), `expected ~0.10, got ${xirr}`);
  });

  it("frequent contributions show same XIRR as infrequent for the same proxy return", () => {
    // Two accounts with the same 10% annual proxy return.
    // Account A: one big contribution at start.
    // Account B: 12 monthly contributions.
    // Both should produce reasonable XIRR values (not wildly different).
    const cdA = linearChart(12000, 13200, 365);
    const tradesA = [{ date: days(0), quantity: "1", price: "12000", type: "buy" }];
    const { xirr: xirrA } = computeReturns(cdA, tradesA, days(0), days(365));

    // Account B: $1k monthly, each growing at proxy rate from contribution date
    const cdB = [];
    for (let i = 0; i <= 365; i++) {
      let total = 0;
      for (let m = 0; m < 12; m++) {
        const contribDay = m * 30;
        if (i >= contribDay) {
          // Each $1k grows at ~10% annually from contribution date
          const daysHeld = i - contribDay;
          total += 1000 * Math.pow(1.10, daysHeld / 365);
        }
      }
      cdB.push({ date: days(i), total });
    }
    const tradesB = [];
    for (let m = 0; m < 12; m++) {
      tradesB.push({ date: days(m * 30), quantity: "1", price: "1000", type: "buy" });
    }
    const { xirr: xirrB } = computeReturns(cdB, tradesB, days(0), days(365));

    assert.ok(xirrA !== null && xirrB !== null);
    // Both should be close to 10% — the underlying return rate
    assert.ok(close(xirrA, 0.10, 0.02), `Account A XIRR expected ~0.10, got ${xirrA}`);
    assert.ok(close(xirrB, 0.10, 0.02), `Account B XIRR expected ~0.10, got ${xirrB}`);
  });
});

// ---------------------------------------------------------------------------
// twrCumulative — total period return (not annualized)
// ---------------------------------------------------------------------------

describe("computeReturns twrCumulative", () => {
  it("is null when window has fewer than 2 data points", () => {
    const cd = [{ date: days(0), total: 10000 }];
    const { twrCumulative } = computeReturns(cd, [], days(0), days(0));
    assert.equal(twrCumulative, null);
  });

  it("equals the simple total return for a 1-year 10% gain (same as annualized over exactly 1 year)", () => {
    const cd = linearChart(10000, 11000, 365);
    const { twr, twrCumulative } = computeReturns(cd, [], days(0), days(365));
    assert.ok(twrCumulative !== null);
    assert.ok(close(twrCumulative, 0.10, 0.001), `expected ~0.10, got ${twrCumulative}`);
    assert.ok(close(twrCumulative, twr, 0.001), "over exactly 1 year, cumulative should match annualized");
  });

  it("is smaller than annualized twr for sub-year windows", () => {
    // 5% gain over 6 months: cumulative = 5%, annualized ≈ 10.25%
    const cd = linearChart(10000, 10500, 182);
    const { twr, twrCumulative } = computeReturns(cd, [], days(0), days(182));
    assert.ok(twrCumulative !== null && twr !== null);
    assert.ok(close(twrCumulative, 0.05, 0.001), `expected ~0.05, got ${twrCumulative}`);
    assert.ok(
      twr > twrCumulative,
      `annualized twr (${twr}) should exceed cumulative (${twrCumulative}) for a 6-month window`
    );
  });

  it("is larger than annualized twr for multi-year windows", () => {
    // 10% annualized over 2 years → cumulative ≈ 21%
    const cd = linearChart(10000, 12100, 730);
    const { twr, twrCumulative } = computeReturns(cd, [], days(0), days(730));
    assert.ok(twrCumulative !== null && twr !== null);
    assert.ok(close(twrCumulative, 0.21, 0.01), `expected ~0.21, got ${twrCumulative}`);
    assert.ok(
      twrCumulative > twr,
      `cumulative (${twrCumulative}) should exceed annualized twr (${twr}) for a 2-year window`
    );
  });

  it("correctly reflects a negative return period", () => {
    const cd = linearChart(10000, 9000, 365);
    const { twr, twrCumulative } = computeReturns(cd, [], days(0), days(365));
    assert.ok(twrCumulative !== null);
    assert.ok(close(twrCumulative, -0.10, 0.001), `expected ~-0.10, got ${twrCumulative}`);
    assert.ok(twrCumulative < 0, "negative return window should produce negative twrCumulative");
    assert.ok(close(twrCumulative, twr, 0.001), "over exactly 1 year, cumulative should match annualized for losses too");
  });
});

// ---------------------------------------------------------------------------
// Asset not held at window start (bought mid-window)
// ---------------------------------------------------------------------------

describe("computeReturns: asset not held at window start", () => {
  // 5-day window; asset bought on day 3 (zero value on days 1-2)
  function midWindowChart() {
    return [
      { date: days(0), total: 0 },
      { date: days(1), total: 0 },
      { date: days(2), total: 1000 },  // bought here
      { date: days(3), total: 1100 },
      { date: days(4), total: 1210 },
    ];
  }
  const midTrades = [
    { date: days(2), symbol: 'S', price: '100', quantity: '10', type: 'buy' }
  ];

  it("returns non-null twr when asset is bought mid-window", () => {
    const cd = midWindowChart();
    const { twr } = computeReturns(cd, midTrades, days(0), days(4));
    assert.notStrictEqual(twr, null);
  });

  it("twrCumulative reflects only the held-period return", () => {
    const cd = midWindowChart();
    // HPR day2→3: (1100 - 0) / 1000 - 1 = 0.10
    // HPR day3→4: (1210 - 0) / 1100 - 1 = 0.10
    // chainProduct = 1.1 * 1.1 = 1.21 → cumulative = 0.21
    const { twrCumulative } = computeReturns(cd, midTrades, days(0), days(4));
    assert.ok(twrCumulative !== null, "twrCumulative should not be null");
    assert.ok(close(twrCumulative, 0.21, 0.001),
      `expected twrCumulative ≈ 0.21, got ${twrCumulative}`);
  });

  it("returns null twr/xirr when asset has zero value throughout window", () => {
    const cd = [
      { date: days(0), total: 0 },
      { date: days(1), total: 0 },
      { date: days(2), total: 0 },
    ];
    const { twr, xirr } = computeReturns(cd, [], days(0), days(2));
    assert.equal(twr, null);
    assert.equal(xirr, null);
  });

  it("returns non-null xirr when asset is bought mid-window (longer window for convergence)", () => {
    // Use a 180-day window so XIRR can converge (2-day windows produce astronomical rates)
    const cd2 = [];
    for (let i = 0; i <= 180; i++) {
      cd2.push({ date: days(i), total: i < 90 ? 0 : 1000 + (i - 90) * 2 });
    }
    const trade2 = [{ date: days(90), symbol: 'S', price: '100', quantity: '10', type: 'buy' }];
    const { xirr } = computeReturns(cd2, trade2, days(0), days(180));
    assert.notStrictEqual(xirr, null);
    assert.ok(xirr > 0, `expected positive xirr, got ${xirr}`);
  });
});

// ---------------------------------------------------------------------------
// xirrCumulative — period-total return implied by the annualized XIRR
// ---------------------------------------------------------------------------

describe("computeReturns xirrCumulative", () => {
  it("is null when window has fewer than 2 data points", () => {
    const cd = [{ date: days(0), total: 10000 }];
    const { xirrCumulative } = computeReturns(cd, [], days(0), days(0));
    assert.equal(xirrCumulative, null);
  });

  it("is null for a zero-value portfolio where xirr cannot be computed", () => {
    const cd = linearChart(0, 0, 365);
    const { xirrCumulative } = computeReturns(cd, [], days(0), days(365));
    assert.equal(xirrCumulative, null);
  });

  it("satisfies (1 + xirr)^(days/365) - 1 for a 6-month window", () => {
    const cd = linearChart(10000, 10500, 182);
    const { xirr, xirrCumulative } = computeReturns(cd, [], days(0), days(182));
    assert.ok(xirr !== null && xirrCumulative !== null);
    // Compute days the same way computeReturns does (from actual slice dates), to be
    // timezone-robust (the days() helper can produce off-by-one results in non-UTC envs).
    const actualDays = Math.round(
      (new Date(cd[cd.length - 1].date) - new Date(cd[0].date)) / 86400000
    );
    const expected = Math.pow(1 + xirr, actualDays / 365) - 1;
    assert.ok(
      close(xirrCumulative, expected, 0.0001),
      `expected (1+xirr)^(${actualDays}/365)-1 = ${expected}, got ${xirrCumulative}`
    );
  });

  it("equals xirr for an exactly 1-year window (exponent = 1)", () => {
    const cd = linearChart(10000, 11000, 365);
    const { xirr, xirrCumulative } = computeReturns(cd, [], days(0), days(365));
    assert.ok(xirr !== null && xirrCumulative !== null);
    assert.ok(
      close(xirrCumulative, xirr, 0.001),
      `over 1 year, xirrCumulative (${xirrCumulative}) should equal xirr (${xirr})`
    );
  });

  it("is smaller than xirr for sub-year windows (annualization inflates short periods)", () => {
    const cd = linearChart(10000, 10500, 182);
    const { xirr, xirrCumulative } = computeReturns(cd, [], days(0), days(182));
    assert.ok(xirr !== null && xirrCumulative !== null);
    assert.ok(
      xirr > xirrCumulative,
      `annualized xirr (${xirr}) should exceed cumulative (${xirrCumulative}) for a 6-month window`
    );
  });

  it("is larger than xirr for multi-year windows", () => {
    const cd = linearChart(10000, 12100, 730);
    const { xirr, xirrCumulative } = computeReturns(cd, [], days(0), days(730));
    assert.ok(xirr !== null && xirrCumulative !== null);
    assert.ok(
      xirrCumulative > xirr,
      `cumulative (${xirrCumulative}) should exceed annualized xirr (${xirr}) for a 2-year window`
    );
  });
});

// ---------------------------------------------------------------------------
// Donations
// ---------------------------------------------------------------------------

describe("computeReturns donations", () => {
  it("donating shares from a flat portfolio is 0% for both TWR and XIRR", () => {
    const cd = linearChart(1000, 1000, 365).map((e, i) => ({ date: e.date, total: i >= 180 ? 500 : 1000 }));
    const trades = [{ date: days(180), symbol: "VTI", price: "500", quantity: "1", type: "donate" }];
    const { twr, xirr } = computeReturns(cd, trades, days(0), days(365));
    assert.ok(close(twr, 0), `twr ${twr}`);
    assert.ok(close(xirr, 0), `xirr ${xirr}`);
  });
});

// ---------------------------------------------------------------------------
// assets.json cash flows
// ---------------------------------------------------------------------------

describe("assetCashFlows", () => {
  const loan = (balances) => ({ type: "margin_loan", name: "Loan", balances });

  it("returns nothing for missing assets or mortgages", () => {
    assert.deepEqual(assetCashFlows(null), []);
    assert.deepEqual(assetCashFlows([{ type: "mortgage", name: "Home", purchaseDate: days(0), downPayment: 1 }]), []);
  });

  it("emits a buy for an I-bond purchase", () => {
    assert.deepEqual(
      assetCashFlows([{ type: "ibond", name: "I-Bond", purchaseDate: days(5), purchaseValue: 2500 }]),
      [{ date: days(5), symbol: "I-Bond", type: "buy", quantity: "1", price: "2500" }]
    );
  });

  it("emits loan balance changes in date order, skipping unchanged balances", () => {
    const flows = assetCashFlows([loan([
      { date: days(20), amount: "200" },
      { date: days(5), amount: "500" },
      { date: days(10), amount: "500" },
    ])]);
    assert.deepEqual(flows.map((f) => [f.date, f.type, f.price]), [
      [days(5), "sell", "500"],
      [days(20), "buy", "300"],
    ]);
  });

  it("an I-bond purchase does not count as a gain in an aggregate", () => {
    const cd = linearChart(1000, 1000, 365).map((e, i) => ({ date: e.date, total: i >= 100 ? 1500 : 1000 }));
    const flows = assetCashFlows([{ type: "ibond", name: "I-Bond", purchaseDate: days(100), purchaseValue: 500 }]);
    const { twr, xirr } = computeReturns(cd, flows, days(0), days(365));
    assert.ok(close(twr, 0), `twr ${twr}`);
    assert.ok(close(xirr, 0), `xirr ${xirr}`);
  });

  it("borrowing to buy stock, then repaying, is 0% on flat prices", () => {
    // Day 100: borrow 500 and buy 500 of stock (net 1000). Day 200: repay from outside cash (net 1500).
    const cd = linearChart(1000, 1000, 365).map((e, i) => ({ date: e.date, total: i >= 200 ? 1500 : 1000 }));
    const trades = [{ date: days(100), symbol: "VTI", price: "500", quantity: "1", type: "buy" }]
      .concat(assetCashFlows([loan([{ date: days(100), amount: 500 }, { date: days(200), amount: 0 }])]));
    const { twr, xirr } = computeReturns(cd, trades, days(0), days(365));
    assert.ok(close(twr, 0), `twr ${twr}`);
    assert.ok(close(xirr, 0), `xirr ${xirr}`);
  });

  it("XIRR ignores a flow after the last chart date in the window", () => {
    const cd = linearChart(1000, 1100, 363);
    const flows = assetCashFlows([{ type: "ibond", name: "I-Bond", purchaseDate: days(364), purchaseValue: 500 }]);
    const base = computeReturns(cd, [], days(0), days(365));
    assert.equal(computeReturns(cd, flows, days(0), days(365)).xirr, base.xirr);
  });
});

// ---------------------------------------------------------------------------
// Holdings acquired mid-window
// ---------------------------------------------------------------------------

describe("computeReturns measures mid-window holdings from when they were acquired", () => {
  // Nothing until day 183, then 1000 growing linearly to 1100 on day 365 (182 days held)
  const cd = linearChart(0, 0, 365).map((e, i) => ({
    date: e.date, total: i < 183 ? 0 : 1000 + 100 * (i - 183) / 182,
  }));
  const buy = (n, price) => ({ date: days(n), symbol: "X", price: String(price), quantity: "1", type: "buy" });
  const annual = Math.pow(1.1, 365 / 182) - 1;

  it("cumulative is the return actually earned and annualized uses the held period", () => {
    const r = computeReturns(cd, [buy(183, 1000)], days(0), days(365));
    assert.ok(close(r.twrCumulative, 0.1), `twrCumulative ${r.twrCumulative}`);
    assert.ok(close(r.xirrCumulative, 0.1), `xirrCumulative ${r.xirrCumulative}`);
    assert.ok(close(r.twr, annual), `twr ${r.twr}`);
    assert.ok(close(r.xirr, annual), `xirr ${r.xirr}`);
  });

  it("gives the same result as a window starting on the purchase date", () => {
    const wide = computeReturns(cd, [buy(183, 1000)], days(0), days(365));
    const narrow = computeReturns(cd, [buy(183, 1000)], days(183), days(365));
    for (const k of Object.keys(wide)) assert.ok(close(wide[k], narrow[k]), `${k}: ${wide[k]} vs ${narrow[k]}`);
  });

  it("does not depend on the order of the cash flows", () => {
    const cd2 = cd.map((e, i) => ({ date: e.date, total: e.total + (i >= 300 ? 500 : 0) }));
    const a = computeReturns(cd2, [buy(183, 1000), buy(300, 500)], days(0), days(365));
    const b = computeReturns(cd2, [buy(300, 500), buy(183, 1000)], days(0), days(365));
    assert.ok(close(a.xirrCumulative, b.xirrCumulative), `${a.xirrCumulative} vs ${b.xirrCumulative}`);
  });
});

// ---------------------------------------------------------------------------
// Holdings sold off mid-window
// ---------------------------------------------------------------------------

describe("computeReturns stops measuring when a holding is sold off", () => {
  const span = (a, b) => (new Date(days(b)) - new Date(days(a))) / 86400000;
  const trade = (type, n, price) => ({ date: days(n), symbol: "X", price: String(price), quantity: "1", type });
  // Worth 1000 on day `from`, growing linearly toward 1100, sold for 1100 on day `to`
  const chart = (from, to) => linearChart(0, 0, 365).map((e, i) => ({
    date: e.date, total: i < from || i >= to ? 0 : 1000 + 100 * (i - from) / (to - from),
  }));

  function check(r, heldDays) {
    const annual = Math.pow(1.1, 365 / heldDays) - 1;
    assert.ok(close(r.twrCumulative, 0.1), `twrCumulative ${r.twrCumulative}`);
    assert.ok(close(r.xirrCumulative, 0.1), `xirrCumulative ${r.xirrCumulative}`);
    assert.ok(close(r.twr, annual), `twr ${r.twr} vs ${annual}`);
    assert.ok(close(r.xirr, annual), `xirr ${r.xirr} vs ${annual}`);
  }

  it("held at window start, sold on day 30", () => {
    check(computeReturns(chart(0, 30), [trade("sell", 30, 1100)], days(0), days(365)), span(0, 30));
  });

  it("quick losses report the loss actually taken", () => {
    for (const [held, end] of [[5, 900], [5, 700], [30, 700]]) {
      const cd = linearChart(0, 0, 365).map((e, i) => ({ date: e.date, total: i >= 40 && i < 40 + held ? 1000 : 0 }));
      const r = computeReturns(cd, [trade("buy", 40, 1000), trade("sell", 40 + held, end)], days(0), days(365));
      assert.ok(close(r.twrCumulative, end / 1000 - 1), `twrCumulative ${r.twrCumulative}`);
      assert.ok(close(r.xirrCumulative, end / 1000 - 1), `xirrCumulative ${r.xirrCumulative} for ${end} in ${held}d`);
    }
  });

  it("donated instead of sold", () => {
    check(computeReturns(chart(0, 30), [trade("donate", 30, 1100)], days(0), days(365)), span(0, 30));
  });

  it("bought and sold inside the window", () => {
    const trades = [trade("buy", 40, 1000), trade("sell", 100, 1100)];
    check(computeReturns(chart(40, 100), trades, days(0), days(365)), span(40, 100));
  });

  it("sold on the last day of the window", () => {
    check(computeReturns(chart(0, 365), [trade("sell", 365, 1100)], days(0), days(365)), span(0, 365));
  });

  it("a partial sale still measures to the end of the window", () => {
    const cd = linearChart(1000, 1000, 365).map((e, i) => ({ date: e.date, total: i < 30 ? 1000 : i < 365 ? 500 : 550 }));
    const r = computeReturns(cd, [trade("sell", 30, 500)], days(0), days(365));
    assert.ok(close(r.twr, Math.pow(1.1, 365 / span(0, 365)) - 1), `twr ${r.twr}`);
    assert.ok(close(r.xirrCumulative, Math.pow(1 + r.xirr, span(0, 365) / 365) - 1));
  });
});
