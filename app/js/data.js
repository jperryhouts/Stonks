(function (exports) {
  "use strict";

  var niceMax = exports.niceMax = function niceMax(v) {
    if (!Number.isFinite(v) || v <= 0) return 1;
    var mag = Math.pow(10, Math.floor(Math.log10(v)));
    var steps = [1, 1.25, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 8, 10];
    for (var i = 0; i < steps.length; i++) {
      var candidate = steps[i] * mag;
      if (candidate >= v) return candidate;
    }
    return 10 * mag;
  };

  /**
   * Rebuild cumulative arrays and totals for all symbols, then recompute yMax.
   * Mutates data in place.
   */
  exports.rebuildCumulatives = function rebuildCumulatives(data) {
    var chartData = data.chartData;
    var symbols = data.symbols;
    var liabilities = data.liabilitySymbols || [];
    var hasLiabilities = liabilities.length > 0;

    // Build a lookup set for liability symbols
    var isLiability = {};
    if (hasLiabilities) {
      for (var li = 0; li < liabilities.length; li++) {
        isLiability[liabilities[li]] = true;
      }
    }

    for (var i = 0; i < chartData.length; i++) {
      var cd = chartData[i];
      cd.cumulative = [];

      if (hasLiabilities) {
        // Compute gross total (assets only) and liability total
        var grossTotal = 0;
        var liabilityTotal = 0;
        for (var si = 0; si < symbols.length; si++) {
          var v = cd.values[symbols[si]] || 0;
          if (isLiability[symbols[si]]) {
            liabilityTotal += v; // negative
          } else {
            grossTotal += v;
          }
        }
        var netTotal = grossTotal + liabilityTotal;
        var ratio = grossTotal > 0 ? netTotal / grossTotal : 1;

        var running = 0;
        for (var si2 = 0; si2 < symbols.length; si2++) {
          if (isLiability[symbols[si2]]) {
            // Zero-width band: keep same cumulative as previous
            cd.cumulative.push(running);
          } else {
            running += (cd.values[symbols[si2]] || 0) * ratio;
            cd.cumulative.push(running);
          }
        }
        cd.total = netTotal;
      } else {
        var running2 = 0;
        for (var si3 = 0; si3 < symbols.length; si3++) {
          running2 += cd.values[symbols[si3]] || 0;
          cd.cumulative.push(running2);
        }
        cd.total = running2;
      }
    }
    var rawMax = 0;
    for (var yi = 0; yi < chartData.length; yi++) {
      if (chartData[yi].total > rawMax) rawMax = chartData[yi].total;
    }
    data.yMax = niceMax(rawMax);
  };

  exports.processData = function processData(trades, market) {
    // 1. Build cumulative positions from trades (sorted by date)
    trades.sort(function (a, b) {
      return a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
    });

    var symbolSet = {};
    var symbols = [];
    var snapshots = [];
    var running = {};

    for (var i = 0; i < trades.length; i++) {
      var h = trades[i];
      var sym = h.symbol;
      var qty = parseFloat(h.quantity);
      if (h.type === "buy" || h.type === "drip") qty = Math.abs(qty);
      else if (h.type === "sell" || h.type === "donate") qty = -Math.abs(qty);
      // Cash dividend: no shares change hands, position is unaffected.
      else if (h.type === "dividend") qty = 0;
      if (!symbolSet[sym]) {
        symbolSet[sym] = true;
        symbols.push(sym);
      }
      running[sym] = Math.max(0, (running[sym] || 0) + qty);
      var posCopy = {};
      for (var s in running) posCopy[s] = running[s];
      snapshots.push({ date: h.date, positions: posCopy });
    }

    var firstDate = snapshots.length > 0 ? snapshots[0].date : null;
    if (!firstDate) return null;

    // 2. Walk market days, compute values
    var chartData = [];
    var snapIdx = 0;
    var currentPos = {};

    for (var j = 0; j < market.length; j++) {
      var row = market[j];
      var date = row.timestamp.slice(0, 10);

      if (date < firstDate) continue;

      while (snapIdx < snapshots.length && snapshots[snapIdx].date <= date) {
        currentPos = snapshots[snapIdx].positions;
        snapIdx++;
      }

      var values = {};
      var cumulative = [];
      var runningTotal = 0;

      for (var k = 0; k < symbols.length; k++) {
        var s2 = symbols[k];
        var shares = currentPos[s2] || 0;
        var price = parseFloat(row[s2]) || 0;
        var val = shares * price;
        values[s2] = val;
        runningTotal += val;
        cumulative.push(runningTotal);
      }

      chartData.push({
        date: date,
        prices: row,
        positions: currentPos,
        values: values,
        cumulative: cumulative,
        total: runningTotal,
      });
    }

    // 3. Compute Y-axis max
    var rawMax = 0;
    for (var m = 0; m < chartData.length; m++) {
      var t = chartData[m].total;
      if (t > rawMax) rawMax = t;
    }

    return { symbols: symbols, chartData: chartData, yMax: niceMax(rawMax) };
  };

  exports.filterData = function filterData(fullData, windowKey) {
    if (windowKey === "All") return fullData;

    var cd = fullData.chartData;
    if (cd.length === 0) return fullData;

    var last = cd[cd.length - 1].date;
    var cutoff;

    var endDate = null;
    if (windowKey === "YTD") {
      cutoff = last.slice(0, 4) + "-01-01";
    } else if (windowKey === "PREV_YEAR") {
      var prevYear = String(parseInt(last.slice(0, 4), 10) - 1);
      cutoff = prevYear + "-01-01";
      endDate = prevYear + "-12-31";
    } else {
      var dayMap = { "1M": 30, "90D": 90, "1Y": 365, "2Y": 730 };
      var d = new Date(last);
      d.setDate(d.getDate() - (dayMap[windowKey] || 0));
      cutoff = d.toISOString().slice(0, 10);
    }

    var filtered = [];
    for (var i = 0; i < cd.length; i++) {
      if (cd[i].date >= cutoff && (!endDate || cd[i].date <= endDate)) filtered.push(cd[i]);
    }
    if (filtered.length < 2) return fullData;

    var rawMax = 0;
    for (var j = 0; j < filtered.length; j++) {
      if (filtered[j].total > rawMax) rawMax = filtered[j].total;
    }

    return {
      symbols: fullData.symbols,
      liabilitySymbols: fullData.liabilitySymbols,
      chartData: filtered,
      yMax: niceMax(rawMax),
    };
  };

  /**
   * Return `symbols` with every entry listed in `symbolOrder` moved to the
   * end, in listed order. The end of the array is the top of the chart stack
   * and the bottom of the detail table. Repeated `symbolOrder` entries count
   * once; entries not in `symbols` are ignored.
   */
  function orderSymbols(symbols, symbolOrder) {
    var listed = [];
    for (var i = 0; i < symbolOrder.length; i++) {
      var s = symbolOrder[i];
      if (symbols.indexOf(s) !== -1 && listed.indexOf(s) === -1) listed.push(s);
    }
    var rest = symbols.filter(function (sym) {
      return symbolOrder.indexOf(sym) === -1;
    });
    return rest.concat(listed);
  }

  exports.applySymbolOrder = function applySymbolOrder(fullData, symbolOrder) {
    if (!symbolOrder || !symbolOrder.length) return;
    fullData.symbols = orderSymbols(fullData.symbols, symbolOrder);
    exports.rebuildCumulatives(fullData);
  };

  /**
   * Work out which symbols each config group bundles. Shared by applyGroups
   * (the Overview chart) and validateData (the banner) so they always agree.
   *
   * Groups are processed in listed order:
   *   - a group whose name repeats an earlier group's name is skipped;
   *   - a group whose name matches a symbol in `symbols` is skipped;
   *   - a group's candidates are its explicit `symbols` plus every symbol
   *     whose assets.json entry has `type === assetType`, limited to
   *     `symbols` (anything not in the data is ignored);
   *   - liability symbols are never grouped;
   *   - a symbol already claimed by an earlier group stays with that group.
   *
   * @param {Array} groups - parsed groups: [{ name, symbols?, assetType? }]
   * @param {Array} symbols - symbols present in the data, in stack order
   * @param {Array} [assets] - assets.json array (for assetType matching)
   * @param {Array} [liabilitySymbols] - symbols that must stay ungrouped
   * @returns {{groups: Array, issues: Array}}
   *   groups: [{ name, members }] for each group that applies, members in
   *   `symbols` order.
   *   issues: [{ kind, group, symbol?, owner? }], kind being "duplicate",
   *   "collision", "liability", "overlap" (owner = the group that keeps the
   *   symbol) or "empty" (no candidates at all).
   */
  exports.resolveGroups = function resolveGroups(groups, symbols, assets, liabilitySymbols) {
    var result = { groups: [], issues: [] };
    if (!Array.isArray(groups) || groups.length === 0) return result;

    var present = {};
    for (var pi = 0; pi < symbols.length; pi++) present[symbols[pi]] = true;

    var isLiability = {};
    var liabs = liabilitySymbols || [];
    for (var li = 0; li < liabs.length; li++) isLiability[liabs[li]] = true;

    var typeOf = {};
    if (Array.isArray(assets)) {
      for (var ai = 0; ai < assets.length; ai++) {
        if (assets[ai] && assets[ai].name) typeOf[assets[ai].name] = assets[ai].type;
      }
    }

    var namesSeen = {};
    var claimedBy = {};
    for (var gi = 0; gi < groups.length; gi++) {
      var g = groups[gi];
      if (namesSeen[g.name]) {
        result.issues.push({ kind: "duplicate", group: g.name });
        continue;
      }
      namesSeen[g.name] = true;
      if (present[g.name]) {
        result.issues.push({ kind: "collision", group: g.name });
        continue;
      }

      var explicit = {};
      if (Array.isArray(g.symbols)) {
        for (var ei = 0; ei < g.symbols.length; ei++) explicit[g.symbols[ei]] = true;
      }

      var members = [];
      var candidates = 0;
      for (var si = 0; si < symbols.length; si++) {
        var s = symbols[si];
        if (!explicit[s] && !(g.assetType && typeOf[s] === g.assetType)) continue;
        if (claimedBy[s] === g.name) continue; // symbol listed twice in `symbols`
        candidates++;
        if (isLiability[s]) {
          result.issues.push({ kind: "liability", group: g.name, symbol: s });
        } else if (claimedBy[s]) {
          result.issues.push({ kind: "overlap", group: g.name, symbol: s, owner: claimedBy[s] });
        } else {
          claimedBy[s] = g.name;
          members.push(s);
        }
      }

      if (members.length > 0) result.groups.push({ name: g.name, members: members });
      else if (candidates === 0) result.issues.push({ kind: "empty", group: g.name });
    }
    return result;
  };

  /**
   * Build a display-only view of `data` in which each configured group is
   * shown as one meta-symbol whose value is the sum of its members. Used by
   * the Overview tab (chart + detail table); the other tabs keep the raw
   * data. `data` is not mutated.
   *
   * Membership follows resolveGroups(). Each group takes the stack slot of
   * whichever member comes first in `data.symbols`; a group name listed in
   * `symbolOrder` is then moved exactly like a symbol is by applySymbolOrder.
   *
   * @param {object} data - full portfolio data ({symbols, chartData, ...})
   * @param {Array}  groups - parsed groups: [{ name, symbols?, assetType? }]
   * @param {Array}  assets - assets.json array (for assetType resolution)
   * @param {Array}  [symbolOrder] - config symbolOrder (may name groups)
   * @returns {object} transformed data, or `data` itself if no group applies
   */
  exports.applyGroups = function applyGroups(data, groups, assets, symbolOrder) {
    var resolved = exports.resolveGroups(groups, data.symbols, assets, data.liabilitySymbols).groups;
    if (resolved.length === 0) return data;

    var groupOf = {};
    var groupByName = {};
    for (var ri = 0; ri < resolved.length; ri++) {
      groupByName[resolved[ri].name] = resolved[ri];
      for (var mi = 0; mi < resolved[ri].members.length; mi++) {
        groupOf[resolved[ri].members[mi]] = resolved[ri].name;
      }
    }

    // Each group takes the slot of its first member
    var newSymbols = [];
    var placed = {};
    for (var ni = 0; ni < data.symbols.length; ni++) {
      var sym = data.symbols[ni];
      var name = groupOf[sym] || sym;
      if (placed[name]) continue;
      placed[name] = true;
      newSymbols.push(name);
    }
    if (Array.isArray(symbolOrder) && symbolOrder.length) {
      newSymbols = orderSymbols(newSymbols, symbolOrder);
    }

    // Per-row summed values; prices/positions are shared read-only
    var newChartData = [];
    for (var ci = 0; ci < data.chartData.length; ci++) {
      var row = data.chartData[ci];
      var values = {};
      for (var vi = 0; vi < newSymbols.length; vi++) {
        var dsym = newSymbols[vi];
        var grp = groupByName[dsym];
        if (grp) {
          var sum = 0;
          for (var mj = 0; mj < grp.members.length; mj++) sum += row.values[grp.members[mj]] || 0;
          values[dsym] = sum;
        } else {
          values[dsym] = row.values[dsym] || 0;
        }
      }
      newChartData.push({
        date: row.date,
        prices: row.prices,
        positions: row.positions,
        values: values,
        cumulative: [],
        total: 0,
      });
    }

    var out = {
      symbols: newSymbols,
      liabilitySymbols: data.liabilitySymbols || [],
      chartData: newChartData,
    };
    exports.rebuildCumulatives(out);
    return out;
  };

})(typeof module !== "undefined" && module.exports
  ? module.exports
  : (window.Portfolio = window.Portfolio || {}));
