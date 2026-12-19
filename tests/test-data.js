const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { niceMax, processData, filterData, rebuildCumulatives, applySymbolOrder, resolveGroups, applyGroups } = require("../app/js/data.js");

// ---------------------------------------------------------------------------
// niceMax
// ---------------------------------------------------------------------------

describe("niceMax", () => {
  it("returns 1 for zero", () => {
    assert.equal(niceMax(0), 1);
  });

  it("returns 1 for negative", () => {
    assert.equal(niceMax(-100), 1);
  });

  it("rounds up to the next nice number", () => {
    assert.equal(niceMax(73000), 80000);
    assert.equal(niceMax(100000), 100000);
    assert.equal(niceMax(100001), 125000);
    assert.equal(niceMax(250000), 250000);
    assert.equal(niceMax(250001), 300000);
  });

  it("handles small values", () => {
    assert.equal(niceMax(1), 1);
    assert.equal(niceMax(1.5), 1.5);
    assert.equal(niceMax(9), 10);
  });
});

// ---------------------------------------------------------------------------
// processData
// ---------------------------------------------------------------------------

const MARKET = [
  { timestamp: "2024-01-02 16:00", VTI: "100", VXUS: "50" },
  { timestamp: "2024-01-03 16:00", VTI: "105", VXUS: "52" },
  { timestamp: "2024-01-04 16:00", VTI: "110", VXUS: "55" },
];

describe("processData", () => {
  it("returns null for empty trades", () => {
    assert.equal(processData([], MARKET), null);
  });

  it("returns empty chartData when trades are after all market dates", () => {
    const trades = [{ date: "2025-01-01", symbol: "VTI", price: "100", quantity: "10" }];
    const result = processData(trades, MARKET);
    assert.ok(result, "result should not be null");
    assert.equal(result.chartData.length, 0);
  });

  it("computes values for a single trade", () => {
    const trades = [{ date: "2024-01-02", symbol: "VTI", price: "100", quantity: "10" }];
    const result = processData(trades, MARKET);
    assert.ok(result, "result should not be null");
    assert.deepEqual(result.symbols, ["VTI"]);
    assert.equal(result.chartData.length, 3);
    assert.equal(result.chartData[0].values.VTI, 1000);  // 10 shares * 100
    assert.equal(result.chartData[1].values.VTI, 1050);  // 10 shares * 105
    assert.equal(result.chartData[2].values.VTI, 1100);  // 10 shares * 110
  });

  it("cumulative stacks add up correctly", () => {
    const trades = [
      { date: "2024-01-02", symbol: "VTI", price: "100", quantity: "10" },
      { date: "2024-01-02", symbol: "VXUS", price: "50", quantity: "5" },
    ];
    const result = processData(trades, MARKET);
    // Day 1: VTI=1000, VXUS=250, cumulative=[1000, 1250]
    assert.deepEqual(result.chartData[0].cumulative, [1000, 1250]);
    assert.equal(result.chartData[0].total, 1250);
  });

  it("handles sells (negative quantity)", () => {
    const trades = [
      { date: "2024-01-02", symbol: "VTI", price: "100", quantity: "10" },
      { date: "2024-01-03", symbol: "VTI", price: "105", quantity: "-3" },
    ];
    const result = processData(trades, MARKET);
    // After sell: 7 shares
    assert.equal(result.chartData[1].positions.VTI, 7);
    assert.equal(result.chartData[2].positions.VTI, 7);
  });

  it("applies transactions in date order regardless of input order", () => {
    const trades = [
      { date: "2024-01-03", symbol: "VTI", price: "105", quantity: "5" }, // later first
      { date: "2024-01-02", symbol: "VTI", price: "100", quantity: "10" },
    ];
    const result = processData(trades, MARKET);
    // day 1: 10 shares (only first txn applied)
    assert.equal(result.chartData[0].values.VTI, 1000);
    // day 2: 15 shares
    assert.equal(result.chartData[1].values.VTI, 15 * 105);
  });

  it("computes a valid yMax", () => {
    const trades = [{ date: "2024-01-02", symbol: "VTI", price: "100", quantity: "10" }];
    const result = processData(trades, MARKET);
    assert.ok(result.yMax >= 1100, "yMax should be >= highest total");
  });

  it("handles type:sell with positive quantity identically to legacy negative quantity", () => {
    const legacyTrades = [
      { date: "2024-01-02", symbol: "VTI", price: "100", quantity: "10" },
      { date: "2024-01-03", symbol: "VTI", price: "105", quantity: "-3" },
    ];
    const typedTrades = [
      { date: "2024-01-02", symbol: "VTI", price: "100", quantity: "10", type: "buy" },
      { date: "2024-01-03", symbol: "VTI", price: "105", quantity: "3", type: "sell" },
    ];
    const legacy = processData(legacyTrades, MARKET);
    const typed = processData(typedTrades, MARKET);
    assert.equal(typed.chartData[1].positions.VTI, legacy.chartData[1].positions.VTI);
    assert.equal(typed.chartData[2].positions.VTI, legacy.chartData[2].positions.VTI);
  });

  it("handles type:buy with positive quantity the same as unsigned buy", () => {
    const trades = [
      { date: "2024-01-02", symbol: "VTI", price: "100", quantity: "10", type: "buy" },
    ];
    const result = processData(trades, MARKET);
    assert.equal(result.chartData[0].values.VTI, 1000);
  });

  it("handles type:donation with positive quantity as a position reduction", () => {
    const trades = [
      { date: "2024-01-02", symbol: "VTI", price: "100", quantity: "10", type: "buy" },
      { date: "2024-01-03", symbol: "VTI", price: "105", quantity: "3", type: "donate" },
    ];
    const result = processData(trades, MARKET);
    // After donation: 7 shares remain
    assert.equal(result.chartData[1].positions.VTI, 7);
    assert.equal(result.chartData[2].positions.VTI, 7);
  });

  it("type:drip increases share count like a buy", () => {
    const trades = [
      { date: "2024-01-02", symbol: "VTI", price: "100", quantity: "10", type: "buy" },
      { date: "2024-01-03", symbol: "VTI", price: "105", quantity: "0.5", type: "drip" },
    ];
    const result = processData(trades, MARKET);
    // After drip: 10.5 shares
    assert.equal(result.chartData[1].positions.VTI, 10.5);
    assert.equal(result.chartData[2].positions.VTI, 10.5);
  });

  it("type:dividend (cash) leaves share count and value unchanged", () => {
    const trades = [
      { date: "2024-01-02", symbol: "VTI", price: "100", quantity: "10", type: "buy" },
      { date: "2024-01-03", symbol: "VTI", price: "52", quantity: "1", type: "dividend" },
    ];
    const result = processData(trades, MARKET);
    // Cash dividend adds no shares — position stays at 10 throughout.
    assert.equal(result.chartData[0].positions.VTI, 10);
    assert.equal(result.chartData[1].positions.VTI, 10);
    assert.equal(result.chartData[2].positions.VTI, 10);
    assert.equal(result.chartData[1].values.VTI, 10 * 105);
  });
});

// ---------------------------------------------------------------------------
// filterData
// ---------------------------------------------------------------------------

const FULL_DATA = {
  symbols: ["VTI"],
  chartData: [
    { date: "2024-01-02", total: 1000, values: { VTI: 1000 }, cumulative: [1000] },
    { date: "2024-03-15", total: 1100, values: { VTI: 1100 }, cumulative: [1100] },
    { date: "2024-06-01", total: 1200, values: { VTI: 1200 }, cumulative: [1200] },
    { date: "2024-12-31", total: 1300, values: { VTI: 1300 }, cumulative: [1300] },
  ],
  yMax: 1500,
};

describe("filterData", () => {
  it("returns full data for 'All' window", () => {
    const result = filterData(FULL_DATA, "All");
    assert.equal(result, FULL_DATA);
  });

  it("returns full data for empty chartData", () => {
    const empty = { symbols: [], chartData: [], yMax: 1 };
    assert.equal(filterData(empty, "1M"), empty);
  });

  it("filters for YTD (from start of last year in data)", () => {
    const result = filterData(FULL_DATA, "YTD");
    // Last date is 2024-12-31, YTD cutoff = 2024-01-01
    assert.ok(result.chartData.every(d => d.date >= "2024-01-01"));
  });

  it("filters for 1Y window", () => {
    const result = filterData(FULL_DATA, "1Y");
    // Last date 2024-12-31, cutoff ~= 2023-12-31
    assert.ok(result.chartData.length > 0);
    assert.ok(result.chartData.every(d => d.date >= "2023-12-31"));
  });

  it("PREV_YEAR returns only data from Jan 1 to Dec 31 of year before last data point", () => {
    const data = {
      symbols: ["VTI"],
      chartData: [
        { date: "2024-01-15", total: 1000, values: { VTI: 1000 }, cumulative: [1000] },
        { date: "2024-06-01", total: 1100, values: { VTI: 1100 }, cumulative: [1100] },
        { date: "2024-12-31", total: 1200, values: { VTI: 1200 }, cumulative: [1200] },
        { date: "2025-01-02", total: 1250, values: { VTI: 1250 }, cumulative: [1250] },
        { date: "2025-06-01", total: 1300, values: { VTI: 1300 }, cumulative: [1300] },
      ],
      yMax: 1500,
    };
    const result = filterData(data, "PREV_YEAR");
    assert.equal(result.chartData.length, 3);
    assert.equal(result.chartData[0].date, "2024-01-15");
    assert.equal(result.chartData[2].date, "2024-12-31");
  });

  it("PREV_YEAR year is relative to last data point, not today", () => {
    // Last data point in 2023 — previous year is 2022
    const data = {
      symbols: ["VTI"],
      chartData: [
        { date: "2022-03-01", total: 900, values: { VTI: 900 }, cumulative: [900] },
        { date: "2022-12-15", total: 950, values: { VTI: 950 }, cumulative: [950] },
        { date: "2023-03-01", total: 1000, values: { VTI: 1000 }, cumulative: [1000] },
      ],
      yMax: 1200,
    };
    const result = filterData(data, "PREV_YEAR");
    assert.equal(result.chartData.length, 2);
    assert.equal(result.chartData[0].date, "2022-03-01");
    assert.equal(result.chartData[1].date, "2022-12-15");
  });

  it("falls back to full data when filtered result has < 2 points", () => {
    const sparse = {
      symbols: ["VTI"],
      chartData: [
        { date: "2020-01-01", total: 1000, values: { VTI: 1000 }, cumulative: [1000] },
        { date: "2024-12-31", total: 1300, values: { VTI: 1300 }, cumulative: [1300] },
      ],
      yMax: 1500,
    };
    // 1M filter would include only 1 row — should fall back to full
    const result = filterData(sparse, "1M");
    assert.equal(result.chartData.length, 2);
  });
});

// ---------------------------------------------------------------------------
// rebuildCumulatives
// ---------------------------------------------------------------------------

describe("rebuildCumulatives", () => {
  it("rebuilds cumulative arrays and totals", () => {
    const data = {
      symbols: ["VTI", "VXUS"],
      chartData: [
        { values: { VTI: 1000, VXUS: 300 }, cumulative: [], total: 0 },
        { values: { VTI: 1100, VXUS: 320 }, cumulative: [], total: 0 },
      ],
      yMax: 0,
    };
    rebuildCumulatives(data);
    assert.deepEqual(data.chartData[0].cumulative, [1000, 1300]);
    assert.equal(data.chartData[0].total, 1300);
    assert.deepEqual(data.chartData[1].cumulative, [1100, 1420]);
    assert.equal(data.chartData[1].total, 1420);
  });

  it("updates yMax to a nice round number >= actual max", () => {
    const data = {
      symbols: ["VTI"],
      chartData: [
        { values: { VTI: 73000 }, cumulative: [], total: 0 },
      ],
      yMax: 0,
    };
    rebuildCumulatives(data);
    assert.ok(data.yMax >= 73000);
    assert.equal(data.yMax, 80000);
  });

  it("treats missing symbol values as 0", () => {
    const data = {
      symbols: ["VTI", "VXUS"],
      chartData: [
        { values: { VTI: 500 }, cumulative: [], total: 0 },
      ],
      yMax: 0,
    };
    rebuildCumulatives(data);
    assert.deepEqual(data.chartData[0].cumulative, [500, 500]);
    assert.equal(data.chartData[0].total, 500);
  });
});

describe("rebuildCumulatives with liabilitySymbols", () => {
  it("with no liabilitySymbols: behavior unchanged", () => {
    const data = {
      symbols: ["VTI", "VXUS"],
      chartData: [
        { values: { VTI: 1000, VXUS: 500 }, cumulative: [], total: 0 },
      ],
      yMax: 0,
    };
    rebuildCumulatives(data);
    assert.deepEqual(data.chartData[0].cumulative, [1000, 1500]);
    assert.equal(data.chartData[0].total, 1500);
  });

  it("with liabilitySymbols: scales asset bands proportionally", () => {
    const data = {
      symbols: ["VTI", "VXUS", "Margin Loan"],
      liabilitySymbols: ["Margin Loan"],
      chartData: [
        { values: { VTI: 6000, VXUS: 4000, "Margin Loan": -2000 }, cumulative: [], total: 0 },
      ],
      yMax: 0,
    };
    rebuildCumulatives(data);
    // grossTotal = 6000 + 4000 = 10000, liability = -2000, net = 8000
    // ratio = 8000/10000 = 0.8
    // VTI scaled = 6000*0.8 = 4800, VXUS scaled = 4000*0.8 = 3200
    // Margin Loan gets zero-width band (same cumulative as previous)
    assert.equal(data.chartData[0].cumulative[0], 4800); // VTI
    assert.equal(data.chartData[0].cumulative[1], 8000); // VTI + VXUS
    assert.equal(data.chartData[0].cumulative[2], 8000); // Margin Loan = zero-width
    assert.equal(data.chartData[0].total, 8000);
  });

  it("liability symbol gets zero-width band", () => {
    const data = {
      symbols: ["VTI", "Margin Loan"],
      liabilitySymbols: ["Margin Loan"],
      chartData: [
        { values: { VTI: 10000, "Margin Loan": -3000 }, cumulative: [], total: 0 },
      ],
      yMax: 0,
    };
    rebuildCumulatives(data);
    // grossTotal = 10000, net = 7000, ratio = 0.7
    assert.equal(data.chartData[0].cumulative[0], 7000); // VTI scaled
    assert.equal(data.chartData[0].cumulative[1], 7000); // Margin Loan = same
    assert.equal(data.chartData[0].total, 7000);
  });

  it("total reflects net value", () => {
    const data = {
      symbols: ["VTI", "Loan"],
      liabilitySymbols: ["Loan"],
      chartData: [
        { values: { VTI: 5000, Loan: -1000 }, cumulative: [], total: 0 },
        { values: { VTI: 6000, Loan: -1000 }, cumulative: [], total: 0 },
      ],
      yMax: 0,
    };
    rebuildCumulatives(data);
    assert.equal(data.chartData[0].total, 4000);
    assert.equal(data.chartData[1].total, 5000);
  });

  it("yMax reflects net max", () => {
    const data = {
      symbols: ["VTI", "Loan"],
      liabilitySymbols: ["Loan"],
      chartData: [
        { values: { VTI: 10000, Loan: -2000 }, cumulative: [], total: 0 },
        { values: { VTI: 8000, Loan: -2000 }, cumulative: [], total: 0 },
      ],
      yMax: 0,
    };
    rebuildCumulatives(data);
    assert.ok(data.yMax >= 8000);
    // Net max is 8000 (first row), niceMax(8000) = 8000
    assert.equal(data.yMax, 8000);
  });
});

// ---------------------------------------------------------------------------
// applySymbolOrder
// ---------------------------------------------------------------------------

describe("applySymbolOrder", () => {
  it("does nothing when symbolOrder is empty", () => {
    const data = {
      symbols: ["VTI", "VXUS", "BND"],
      chartData: [{ values: { VTI: 100, VXUS: 50, BND: 30 }, cumulative: [], total: 0 }],
      yMax: 200,
    };
    applySymbolOrder(data, []);
    assert.deepEqual(data.symbols, ["VTI", "VXUS", "BND"]);
  });

  it("moves ordered symbols to the end", () => {
    const data = {
      symbols: ["VTI", "VXUS", "BND"],
      chartData: [{ values: { VTI: 100, VXUS: 50, BND: 30 }, cumulative: [], total: 0 }],
      yMax: 200,
    };
    applySymbolOrder(data, ["VTI"]);
    // VTI pushed to end; rest keeps original order
    assert.deepEqual(data.symbols, ["VXUS", "BND", "VTI"]);
  });

  it("counts repeated symbolOrder entries once", () => {
    const data = {
      symbols: ["VTI", "VXUS", "BND"],
      chartData: [{ values: { VTI: 100, VXUS: 50, BND: 30 }, cumulative: [], total: 0 }],
      yMax: 200,
    };
    applySymbolOrder(data, ["VTI", "BND", "VTI"]);
    assert.deepEqual(data.symbols, ["VXUS", "VTI", "BND"]);
    assert.equal(data.chartData[0].total, 180);
  });

  it("ignores symbols in order that are not in data", () => {
    const data = {
      symbols: ["VTI", "VXUS"],
      chartData: [{ values: { VTI: 100, VXUS: 50 }, cumulative: [], total: 0 }],
      yMax: 200,
    };
    applySymbolOrder(data, ["BND", "VTI"]);
    assert.deepEqual(data.symbols, ["VXUS", "VTI"]);
  });

  it("rebuilds cumulative arrays after reordering", () => {
    const data = {
      symbols: ["VTI", "VXUS"],
      chartData: [{ values: { VTI: 100, VXUS: 50 }, cumulative: [100, 150], total: 150 }],
      yMax: 200,
    };
    applySymbolOrder(data, ["VTI"]); // VTI moves to end: [VXUS, VTI]
    // cumulative should now be [50, 150]
    assert.deepEqual(data.chartData[0].cumulative, [50, 150]);
  });

  it("preserves liability scaling after reordering", () => {
    const data = {
      symbols: ["VTI", "VXUS", "Margin Loan"],
      liabilitySymbols: ["Margin Loan"],
      chartData: [
        { values: { VTI: 6000, VXUS: 4000, "Margin Loan": -2000 }, cumulative: [], total: 0 },
      ],
      yMax: 0,
    };
    applySymbolOrder(data, ["VXUS"]); // reorder: [VTI, Margin Loan, VXUS]
    // grossTotal = 10000, net = 8000, ratio = 0.8
    // VTI scaled = 6000*0.8 = 4800
    // Margin Loan = zero-width (stays at 4800)
    // VXUS scaled = 4000*0.8 = 3200, cumulative = 4800+3200 = 8000
    assert.equal(data.chartData[0].cumulative[0], 4800);  // VTI
    assert.equal(data.chartData[0].cumulative[1], 4800);  // Margin Loan (zero-width)
    assert.equal(data.chartData[0].cumulative[2], 8000);  // VXUS
    assert.equal(data.chartData[0].total, 8000);
  });
});

// ---------------------------------------------------------------------------
// filterData with liabilitySymbols
// ---------------------------------------------------------------------------

describe("filterData liabilitySymbols", () => {
  it("preserves liabilitySymbols in filtered result", () => {
    const data = {
      symbols: ["VTI", "Loan"],
      liabilitySymbols: ["Loan"],
      chartData: [
        { date: "2024-01-02", total: 4000, values: { VTI: 5000, Loan: -1000 }, cumulative: [4000, 4000] },
        { date: "2024-06-01", total: 4500, values: { VTI: 5500, Loan: -1000 }, cumulative: [4400, 4500] },
        { date: "2024-12-31", total: 5000, values: { VTI: 6000, Loan: -1000 }, cumulative: [5000, 5000] },
      ],
      yMax: 5000,
    };
    const result = filterData(data, "YTD");
    assert.deepEqual(result.liabilitySymbols, ["Loan"]);
  });

  it("liabilitySymbols is undefined when source has none", () => {
    const result = filterData(FULL_DATA, "YTD");
    assert.equal(result.liabilitySymbols, undefined);
  });
});

// ---------------------------------------------------------------------------
// applyGroups
// ---------------------------------------------------------------------------


const GROUP_ASSETS = [
  { type: "ibond", name: "IB1", purchaseDate: "2024-01-01" },
  { type: "ibond", name: "IB2", purchaseDate: "2024-06-01" },
  { type: "mortgage", name: "Home Equity", purchaseDate: "2024-06-15" },
];

function makeGroupData() {
  return {
    symbols: ["VTI", "IB1", "IB2", "Home Equity"],
    liabilitySymbols: [],
    chartData: [
      { date: "2024-01-02", prices: { VTI: "100" }, positions: { VTI: 10 }, values: { VTI: 1000, IB1: 50, IB2: 0, "Home Equity": 5 }, cumulative: [], total: 0 },
      { date: "2024-01-03", prices: { VTI: "105" }, positions: { VTI: 10 }, values: { VTI: 1050, IB1: 51, IB2: 0, "Home Equity": 6 }, cumulative: [], total: 0 },
    ],
    yMax: 1,
  };
}

describe("applyGroups", () => {
  it("returns data unchanged when no groups", () => {
    const data = makeGroupData();
    assert.equal(applyGroups(data, null, GROUP_ASSETS), data);
    assert.equal(applyGroups(data, [], GROUP_ASSETS), data);
  });

  it("bundles assetType members into a summed meta-symbol", () => {
    const data = makeGroupData();
    const out = applyGroups(data, [{ name: "I-Bonds", assetType: "ibond" }], GROUP_ASSETS);
    assert.deepEqual(out.symbols, ["VTI", "I-Bonds", "Home Equity"]);
    // group value = IB1 + IB2
    assert.equal(out.chartData[0].values["I-Bonds"], 50);
    assert.equal(out.chartData[1].values["I-Bonds"], 51);
    // cumulative rebuilt from summed values
    assert.deepEqual(out.chartData[0].cumulative, [1000, 1050, 1055]);
    assert.equal(out.chartData[0].total, 1055);
    // source data untouched
    assert.deepEqual(data.symbols, ["VTI", "IB1", "IB2", "Home Equity"]);
    assert.equal(data.chartData[0].values.IB1, 50);
  });

  it("bundles explicit symbol members in data.symbols order", () => {
    const data = makeGroupData();
    const out = applyGroups(data, [{ name: "IBs", symbols: ["IB2", "IB1"] }], GROUP_ASSETS);
    // members re-ordered to data.symbols order; group takes first member's slot
    assert.deepEqual(out.symbols, ["VTI", "IBs", "Home Equity"]);
    assert.equal(out.chartData[0].values.IBs, 50);
  });

  it("supports union of symbols and assetType", () => {
    const data = makeGroupData();
    const out = applyGroups(
      data,
      [{ name: "IBs", symbols: ["Home Equity"], assetType: "ibond" }],
      GROUP_ASSETS,
    );
    assert.deepEqual(out.symbols, ["VTI", "IBs"]);
    assert.equal(out.chartData[0].values.IBs, 55); // 50 + 0 + 5
  });

  it("renames a single-member group", () => {
    const data = makeGroupData();
    const out = applyGroups(data, [{ name: "The Bond", symbols: ["IB1"] }], GROUP_ASSETS);
    assert.deepEqual(out.symbols, ["VTI", "The Bond", "IB2", "Home Equity"]);
    assert.equal(out.chartData[0].values["The Bond"], 50);
  });

  it("drops a group with no matching members and leaves data unchanged", () => {
    const data = makeGroupData();
    const out = applyGroups(data, [{ name: "Nope", assetType: "savings" }], GROUP_ASSETS);
    assert.equal(out, data);
  });

  it("first group wins when members overlap", () => {
    const data = makeGroupData();
    const out = applyGroups(
      data,
      [
        { name: "A", symbols: ["IB1", "IB2"] },
        { name: "B", assetType: "ibond" },
      ],
      GROUP_ASSETS,
    );
    assert.deepEqual(out.symbols, ["VTI", "A", "Home Equity"]);
  });

  it("honors symbolOrder for group names", () => {
    const data = makeGroupData();
    const out = applyGroups(
      data,
      [{ name: "I-Bonds", assetType: "ibond" }],
      GROUP_ASSETS,
      ["I-Bonds"],
    );
    // same semantics as applySymbolOrder: listed entries end up last in the array
    assert.deepEqual(out.symbols, ["VTI", "Home Equity", "I-Bonds"]);
    assert.deepEqual(out.chartData[0].cumulative, [1000, 1005, 1055]);
  });

  it("preserves totals across grouping", () => {
    const data = makeGroupData();
    rebuildCumulatives(data);
    const out = applyGroups(data, [{ name: "I-Bonds", assetType: "ibond" }], GROUP_ASSETS);
    for (let i = 0; i < data.chartData.length; i++) {
      assert.equal(out.chartData[i].total, data.chartData[i].total);
    }
    assert.equal(out.yMax, data.yMax);
  });

  it("does not mutate the source rows", () => {
    const data = makeGroupData();
    rebuildCumulatives(data);
    const before = JSON.stringify(data);
    applyGroups(data, [{ name: "I-Bonds", assetType: "ibond" }], GROUP_ASSETS, ["I-Bonds"]);
    assert.equal(JSON.stringify(data), before);
  });

  it("uses only the first of two groups with the same name", () => {
    const data = makeGroupData();
    rebuildCumulatives(data);
    const out = applyGroups(
      data,
      [
        { name: "G", symbols: ["IB1"] },
        { name: "G", symbols: ["IB2", "Home Equity"] },
      ],
      GROUP_ASSETS,
    );
    assert.deepEqual(out.symbols, ["VTI", "G", "IB2", "Home Equity"]);
    assert.equal(out.chartData[0].values.G, 50);
    assert.equal(out.chartData[0].total, data.chartData[0].total);
  });

  it("skips a group whose name matches an existing symbol", () => {
    const data = makeGroupData();
    const out = applyGroups(data, [{ name: "Home Equity", symbols: ["IB1"] }], GROUP_ASSETS);
    assert.equal(out, data);
  });

  it("never groups a liability symbol", () => {
    const data = makeGroupData();
    data.symbols.push("Loan");
    data.liabilitySymbols = ["Loan"];
    data.chartData[0].values.Loan = -100;
    data.chartData[1].values.Loan = -100;
    const out = applyGroups(data, [{ name: "G", symbols: ["IB1", "Loan"] }], GROUP_ASSETS);
    assert.deepEqual(out.symbols, ["VTI", "G", "IB2", "Home Equity", "Loan"]);
    assert.equal(out.chartData[0].values.G, 50);
    assert.deepEqual(out.liabilitySymbols, ["Loan"]);
  });

  it("keeps proportional liability scaling for ungrouped liabilities", () => {
    const data = makeGroupData();
    data.symbols.push("Loan");
    data.liabilitySymbols = ["Loan"];
    data.chartData[0].values.Loan = -211; // net 844 of gross 1055 = 0.8
    data.chartData[1].values.Loan = -211;
    rebuildCumulatives(data);
    const out = applyGroups(data, [{ name: "I-Bonds", assetType: "ibond" }], GROUP_ASSETS);
    // Bands scaled by net/gross; the liability band has zero width
    const cum = out.chartData[0].cumulative.map((v) => Math.round(v * 100) / 100);
    assert.deepEqual(cum, [800, 840, 844, 844]);
    assert.equal(out.chartData[0].total, data.chartData[0].total);
    assert.equal(out.chartData[0].total, 844);
  });
});

// ---------------------------------------------------------------------------
// resolveGroups
// ---------------------------------------------------------------------------

describe("resolveGroups", () => {
  const SYMS = ["VTI", "IB1", "IB2", "Home Equity", "Loan"];
  const ASSETS = GROUP_ASSETS.concat([{ type: "margin_loan", name: "Loan" }]);

  it("returns nothing for missing or empty groups", () => {
    assert.deepEqual(resolveGroups(null, SYMS, ASSETS, ["Loan"]), { groups: [], issues: [] });
    assert.deepEqual(resolveGroups([], SYMS, ASSETS, ["Loan"]), { groups: [], issues: [] });
  });

  it("lists members in symbols order, explicit and assetType combined", () => {
    const r = resolveGroups([{ name: "G", symbols: ["Home Equity", "IB2"], assetType: "ibond" }], SYMS, ASSETS, []);
    assert.deepEqual(r.groups, [{ name: "G", members: ["IB1", "IB2", "Home Equity"] }]);
    assert.deepEqual(r.issues, []);
  });

  it("ignores explicit symbols that are not in the data", () => {
    const r = resolveGroups([{ name: "G", symbols: ["GONE", "IB1"] }], SYMS, ASSETS, []);
    assert.deepEqual(r.groups, [{ name: "G", members: ["IB1"] }]);
    assert.deepEqual(r.issues, []);
  });

  it("reports duplicate names and skips the later group", () => {
    const r = resolveGroups([{ name: "G", symbols: ["IB1"] }, { name: "G", symbols: ["IB2"] }], SYMS, ASSETS, []);
    assert.deepEqual(r.groups, [{ name: "G", members: ["IB1"] }]);
    assert.deepEqual(r.issues, [{ kind: "duplicate", group: "G" }]);
  });

  it("reports a name that collides with a symbol and skips the group", () => {
    const r = resolveGroups([{ name: "VTI", symbols: ["IB1"] }], SYMS, ASSETS, []);
    assert.deepEqual(r.groups, []);
    assert.deepEqual(r.issues, [{ kind: "collision", group: "VTI" }]);
  });

  it("a skipped group claims nothing", () => {
    const r = resolveGroups([{ name: "VTI", symbols: ["IB1"] }, { name: "G", symbols: ["IB1"] }], SYMS, ASSETS, []);
    assert.deepEqual(r.groups, [{ name: "G", members: ["IB1"] }]);
  });

  it("reports liability candidates and leaves them out", () => {
    const r = resolveGroups([{ name: "G", symbols: ["IB1", "Loan"] }], SYMS, ASSETS, ["Loan"]);
    assert.deepEqual(r.groups, [{ name: "G", members: ["IB1"] }]);
    assert.deepEqual(r.issues, [{ kind: "liability", group: "G", symbol: "Loan" }]);
  });

  it("reports overlaps with the group that keeps the symbol", () => {
    const r = resolveGroups([{ name: "A", symbols: ["IB1"] }, { name: "B", assetType: "ibond" }], SYMS, ASSETS, []);
    assert.deepEqual(r.groups, [{ name: "A", members: ["IB1"] }, { name: "B", members: ["IB2"] }]);
    assert.deepEqual(r.issues, [{ kind: "overlap", group: "B", symbol: "IB1", owner: "A" }]);
  });

  it("reports empty only when nothing matched at all", () => {
    const r = resolveGroups(
      [
        { name: "None", assetType: "mortgage", symbols: [] },
        { name: "A", assetType: "ibond" },
        { name: "B", symbols: ["IB1"] }, // matched, but already claimed
        { name: "C", assetType: "savings" },
      ],
      ["VTI", "IB1", "IB2"],
      ASSETS,
      [],
    );
    assert.deepEqual(r.groups, [{ name: "A", members: ["IB1", "IB2"] }]);
    assert.deepEqual(r.issues.map((i) => i.kind + ":" + i.group), ["empty:None", "overlap:B", "empty:C"]);
  });
});
