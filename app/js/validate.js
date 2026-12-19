(function (exports) {
  "use strict";

  var resolveGroups = (typeof Portfolio !== "undefined")
    ? Portfolio.resolveGroups
    : require("./data.js").resolveGroups;

  /**
   * Validate loaded portfolio data and return an array of notification items.
   *
   * @param {Array}  trades     - trade array
   * @param {Object} gainsData  - result of computeGains()
   * @param {Object} retirement - retirement.json contents (may be null)
   * @param {Array}  market     - market.json rows [{timestamp, ...prices}]
   * @param {Object} [config]   - parsed config fields: { exposureMap, symbolOrder, assets, groups }
   * @returns {Array} items - [{level: 'warning'|'error', text: string}]
   */
  function validateData(trades, gainsData, retirement, market, config) {
    var items = [];

    // Check for gains cost-basis warnings (insufficient shares / lot not found)
    if (gainsData && gainsData.realized) {
      var warnCount = 0;
      for (var ri = 0; ri < gainsData.realized.length; ri++) {
        if (gainsData.realized[ri].warning) warnCount++;
      }
      if (warnCount > 0) {
        items.push({
          level: "warning",
          text: warnCount + " trade" + (warnCount === 1 ? "" : "s") +
                " have cost basis gaps \u2014 see Gains tab for details",
        });
      }
    }

    // Check retirement proxy coverage
    if (retirement && retirement.accounts && market && market.length > 0) {
      var marketKeys = market[0];
      for (var ai = 0; ai < retirement.accounts.length; ai++) {
        var acct = retirement.accounts[ai];
        var proxy = acct.proxy || "VTI";
        if (!(proxy in marketKeys)) {
          items.push({
            level: "warning",
            text: "Retirement account \u201c" + acct.name + "\u201d: proxy " + proxy +
                  " has no market data \u2014 values are estimated without market scaling",
          });
        }
      }
    }

    // Config checks
    if (config) {
      // Build the set of known symbols from all data sources
      var knownSymbols = {};
      if (market && market.length > 0) {
        for (var mk in market[0]) {
          if (mk !== "timestamp") knownSymbols[mk] = true;
        }
      }
      if (trades) {
        for (var ti = 0; ti < trades.length; ti++) {
          if (trades[ti].symbol) knownSymbols[trades[ti].symbol] = true;
        }
      }
      if (retirement && retirement.accounts) {
        for (var ki = 0; ki < retirement.accounts.length; ki++) {
          if (retirement.accounts[ki].name) knownSymbols[retirement.accounts[ki].name] = true;
        }
      }
      if (config.assets) {
        for (var xi = 0; xi < config.assets.length; xi++) {
          if (config.assets[xi].name) knownSymbols[config.assets[xi].name] = true;
        }
      }

      // Check allocations for unknown tickers and fractions that don't sum to 1
      var exposureMap = config.exposureMap;
      if (exposureMap && typeof exposureMap === "object") {
        for (var sym in exposureMap) {
          if (!knownSymbols[sym]) {
            items.push({
              level: "warning",
              text: "config.json: allocation symbol \u201c" + sym + "\u201d not found in trades, market data, or retirement accounts",
            });
          }
          var catMap = exposureMap[sym];
          var sum = 0;
          for (var cat in catMap) sum += catMap[cat];
          if (!isFinite(sum) || Math.abs(sum - 1.0) > 0.01) {
            items.push({
              level: "warning",
              text: "config.json: allocation fractions for \u201c" + sym + "\u201d sum to " +
                    (isFinite(sum) ? sum.toFixed(4) : "invalid") +
                    " (expected 1.0)",
            });
          }
        }
      }

      // Check symbolOrder for entries not matching any known symbol (group
      // names are valid entries — they refer to overview meta-assets)
      var groups = Array.isArray(config.groups) ? config.groups : [];
      var groupNames = {};
      for (var gni = 0; gni < groups.length; gni++) groupNames[groups[gni].name] = true;

      var symbolOrder = config.symbolOrder;
      if (Array.isArray(symbolOrder)) {
        for (var si = 0; si < symbolOrder.length; si++) {
          if (!knownSymbols[symbolOrder[si]] && !groupNames[symbolOrder[si]]) {
            items.push({
              level: "warning",
              text: "config.json: symbolOrder entry \u201c" + symbolOrder[si] + "\u201d not found in trades, market data, or retirement accounts",
            });
          }
        }
      }

      // Check groups. Members are resolved by resolveGroups() against the
      // same symbols the chart has (trades, retirement accounts, assets), so
      // each warning describes exactly what the Overview tab does.
      if (groups.length > 0) {
        var chartSymbols = [];
        var addChartSymbol = function (s) {
          if (s && chartSymbols.indexOf(s) === -1) chartSymbols.push(s);
        };
        for (var cti = 0; cti < (trades || []).length; cti++) addChartSymbol(trades[cti].symbol);
        if (retirement && retirement.accounts) {
          for (var cri = 0; cri < retirement.accounts.length; cri++) addChartSymbol(retirement.accounts[cri].name);
        }
        var liabilityNames = [];
        var assetList = Array.isArray(config.assets) ? config.assets : [];
        for (var cai = 0; cai < assetList.length; cai++) {
          if (!assetList[cai]) continue;
          addChartSymbol(assetList[cai].name);
          if (assetList[cai].type === "margin_loan") liabilityNames.push(assetList[cai].name);
        }

        var issues = resolveGroups(groups, chartSymbols, assetList, liabilityNames).issues;
        for (var ii = 0; ii < issues.length; ii++) {
          var issue = issues[ii];
          var gname = "\u201c" + issue.group + "\u201d";
          var gsym = "\u201c" + issue.symbol + "\u201d";
          if (issue.kind === "duplicate") {
            items.push({ level: "error", text: "config.json: duplicate group name " + gname + " \u2014 only the first group with this name is used" });
          } else if (issue.kind === "collision") {
            items.push({ level: "error", text: "config.json: group name " + gname + " collides with an existing symbol \u2014 the group is ignored" });
          } else if (issue.kind === "liability") {
            items.push({ level: "warning", text: "config.json: group " + gname + ": " + gsym + " is a liability and cannot be grouped \u2014 it is left out of the group" });
          } else if (issue.kind === "overlap") {
            items.push({ level: "warning", text: "config.json: " + gsym + " belongs to more than one group \u2014 it stays in \u201c" + issue.owner + "\u201d, the first one listed" });
          } else if (issue.kind === "empty") {
            items.push({ level: "warning", text: "config.json: group " + gname + " has no matching symbols" });
          }
        }
      }
    }

    return items;
  }

  exports.validateData = validateData;
})(typeof module !== "undefined" && module.exports
  ? module.exports
  : (window.Portfolio = window.Portfolio || {}));
