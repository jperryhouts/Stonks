# Transaction Log (trades.json)

`trades.json` is the source of truth for your transaction history. It's a JSON array where each entry represents one trade or event that changes your share count.

See the [JSON File Reference](json-reference.md#tradesjson) for a complete field listing.

```json
[
  { "date": "2024-03-15", "symbol": "VTI",  "price": "252.10", "quantity": "10", "type": "buy" },
  { "date": "2024-03-15", "symbol": "VXUS", "price": "55.80",  "quantity": "25", "type": "buy" },
  { "date": "2024-03-15", "symbol": "BND",  "price": "71.50",  "quantity": "20", "type": "buy" }
]
```

All values are strings. The `price` should match the actual closing price on that date — the chart uses `market.csv` for daily valuation, but the Performance tab uses trade prices for cost basis.

## Trade types

The `type` field determines the transaction type. Quantity is always positive — the type controls whether shares are added or removed.

**Buys** — `type` can be omitted (defaults to `"buy"`):
```json
{ "date": "2024-06-01", "symbol": "VTI", "price": "265.00", "quantity": "5" }
```

**Sells** — `type: "sell"`. Optionally specify `lotDate` to match a specific purchase lot for gains tracking:
```json
{ "date": "2024-09-15", "symbol": "VTI", "price": "280.00", "quantity": "3", "type": "sell", "lotDate": "2024-03-15" }
```

**Dividend reinvestment (DRIP)** — `type: "drip"` marks it as organic income rather than external capital, so it doesn't inflate your return calculations:
```json
{ "date": "2024-09-20", "symbol": "VTI", "price": "278.50", "quantity": "0.12", "type": "drip" }
```

**Charitable donations** — `type: "donate"` tracks donated shares separately in the Performance tab. In return metrics (TWR/XIRR) a donation is a withdrawal at the donated value, so giving shares away does not look like a loss:
```json
{ "date": "2024-12-01", "symbol": "VTI", "price": "290.00", "quantity": "2", "type": "donate" }
```

**Cash dividends** — `type: "dividend"` records a dividend paid out as cash rather than reinvested. Unlike DRIP, it doesn't add any shares — `quantity` is always `"1"` and `price` holds the cash amount received. It counts toward your return metrics (XIRR/TWR) as income, and appears alongside DRIP in the Performance tab's Dividend Income table:
```json
{ "date": "2024-09-20", "symbol": "VTI", "price": "52.00", "quantity": "1", "type": "dividend" }
```

You can also add a `note` field to any trade for your own reference — it's displayed in the Trades sub-tab but doesn't affect calculations.

## Return Metrics

The **Returns** table on the Performance tab shows two measures for each row:

- **TWR** (time-weighted) compounds daily returns with deposits and withdrawals removed. It measures how the holdings performed, regardless of when you added money.
- **XIRR** (money-weighted) is the single annual rate that explains your actual cash flows, so the timing and size of your purchases matter.

The **Investments** row covers everything except retirement accounts and mortgages. It is not a sum or average of the rows beneath it: the app adds up the holdings' daily dollar values, pools their cash flows, and computes TWR and XIRR on that combined series as if it were one holding. Larger holdings therefore carry more weight.

Each is shown annualized and as a cumulative total. If something was first bought partway through the selected window, its returns are measured from the purchase rather than from the start of the window. Likewise, if you sold (or donated) all of it, measurement stops at that point rather than at the end of the window. If you sold everything and bought back in later, the gap in between counts as time held.

Annualized figures for short holding periods can look extreme, because a few days of movement is projected over a full year.

| Event | Effect on return metrics |
|-------|--------------------------|
| `buy` | Deposit |
| `sell`, `donate`, `dividend` | Withdrawal |
| `drip` | Not a cash flow; counts as growth |
| I-bond purchase (`assets.json`) | Deposit of `purchaseValue` on `purchaseDate` |

Retirement accounts have their own rows; see [Retirement return metrics](retirement.md#return-metrics).

## Wash Sales

The IRS wash sale rule disallows a realized loss when you buy the same security within 30 days before or after the sale. The disallowed amount is added to the replacement lot's cost basis instead, deferring (not eliminating) the tax benefit.

The Performance tab automatically detects wash sales from your `trades.json` data at runtime — no data files are modified. Detection uses the same-symbol matching rule:

- **Look-back**: if you bought the same ticker within 30 days *before* a loss sale, those recent shares are treated as replacement shares.
- **Look-forward**: if you buy the same ticker within 30 days *after* a loss sale, the new lot's cost basis is increased by the disallowed amount.

In the Realized Gains table, wash sale entries show:
- The original (disallowed) loss in strikethrough
- The adjusted gain/loss after disallowance
- A **⚠ WS** badge with the disallowed dollar amount on hover
- A detail row below with the replacement lot's purchase date

The adjusted cost basis carries forward automatically — if you later sell the replacement lot, the gain calculation uses the higher basis.

Charitable donation sells (`type: "donate"`) are excluded from wash sale detection since they don't generate tax losses.

## Tips

- Enter trades in chronological order (the app sorts them, but it's easier to read)
- Once the server is running, you can edit trades through the Trades sub-tab (under History) in the browser, which saves back to the server via `POST /api/trades`

## Importing from Charles Schwab

If you have existing transaction history in Charles Schwab, `utils/importers/import_schwab.py` can convert Schwab's JSON exports to the `trades.json` format. See [Importing from Charles Schwab](setup.md#importing-from-charles-schwab) in the setup guide.
