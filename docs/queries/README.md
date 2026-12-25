# Raw-data feed for the two new dashboards

Source of truth: **StarRocks** (`install_v1`, `appactivity`, `iap_adjust_v1`,
`in_app_purchase_v1`). Game: My Supermarket Simulator 3D, Android, Adjust app
token `3krzf2i9ugcg`.

| File | Feeds | Grain |
|---|---|---|
| `00-schema-check.sql` | nothing - **run first** | — |
| `01-iap-daily-activity.sql` | IAP Performance: hero KPIs + daily trend | activity date |
| `02-iap-by-network-activity.sql` | Network → IAP: channel table, new-vs-existing | activity date × network × age bucket |
| `03-cohort-early-windows.sql` | Network → IAP: UA quality (D0/D1/D3/D7) | install date × network |
| `04-iap-by-product-activity.sql` | IAP Performance: product table | activity date × product |
| `05-installs-by-network.sql` | both: volume + mix | install date × network × country |

## The one decision that shapes everything: two clocks

* **Activity date** (01, 02, 04) — money booked on a day, whoever paid it.
  Complete when the UTC day closes. This is the clock that answers *"aaj IAP kam
  kyun aayi"*.
* **Install cohort** (03, 05) — how good the users bought on a day turned out to
  be. D7 needs seven days; D0 closes same-day, D1 next morning.

The mock-up led with D7 and that was wrong for this purpose: a D7 panel always
reports on traffic bought a week ago. **D0 and D1 lead now; D3/D7 trail as
confirmation.** D7 stays on the page, but as context, never as the alarm.

Both dashboards compute the same identity, because every drop lands on one of
its four terms and a total alone never says which:

```
revenue = active users × payer rate × purchases per payer × average price
```

## Standing data rules (inherited, do not relax)

* IAP = `iap_adjust_v1` with `pv_status = 'verified_passed'` **only**.
  `verified_failed` is fake purchases, roughly 10× real revenue. Verified Adjust
  IAP matches Google Play Console to ~98–99%.
* Cohort = first `install_v1` row per `adid`; `install_source IN ('google',
  'legit', 'google_play_store')`; exclude `network_name = 'Untrusted Devices'`,
  China, and junk builds `1000.0.8 / 1.0.02 / 1.0.03 / 1.1.01`.
* Only complete UTC days. A partial day is **labelled, not plotted** — an
  unlabelled partial day looks exactly like a revenue collapse, and it is the
  commonest false alarm on a page like this.
* A cohort cell that has not matured renders **blank, never zero**.

## What the backend needs

StarRocks speaks the MySQL wire protocol, so **Apps Script cannot reach it** —
it only does HTTPS. The Apps Script web app therefore cannot be the fetcher. What
is needed is one small scheduled job, on a machine that already has StarRocks
access (the same one DBeaver runs on, or a VM):

1. **A runner** — Python with `pymysql` (or the MySQL client) + a Google service
   account for Sheets. One cron/Task Scheduler entry, once a day after the UTC
   day closes.
2. **Credentials** — StarRocks host / port / user / password, and a Google
   service account JSON with edit rights on the target workbook. Neither goes in
   this repo.
3. **A target workbook**, one tab per query above, named for the file.
4. **Full refresh of a rolling 90-day window on every run, not append.** Late
   events and the previous partial day both change rows that already exist;
   appending would leave two versions of the same day in the sheet and the
   dashboard would pick whichever it hit first.
5. **A `meta` tab**: `last_run_utc`, `last_complete_day`, row count per tab. The
   frontend reads `last_complete_day` to draw the maturity line instead of
   inferring it — which is what keeps rule 3 above honest rather than aspirational.
6. **Then** the existing Apps Script web app gains `action=network` and
   `action=iap` that just read those tabs and return JSON — the same shape as
   the existing `action=data`, so the frontend pattern does not change.

### Row-count caution

Aggregates only, so most tabs are small (02 ≈ 90 days × 10 networks × 4 buckets).
`05` is the exception: date × network × country can reach six figures. Group
countries under 1,000 installs into `Other` (the comparison report already does
this) before writing the sheet.

### What raw data does NOT have

**Ad spend, CPI and ROAS.** StarRocks holds events, not ad cost. Those keep
coming from the existing Adjust pull (`UA_Performance_automation.js` →
`Channel Performance`), joined on `install_date` + `network_name`. Keep the two
visibly separate on the page: revenue and payers from raw, cost and CPI from
Adjust.

**Refunds.** Adjust's verified IAP is a purchase feed; a refund three days later
does not come back and remove the row. Refund rate comes from the store
(`Sales_By_SKU` for Android) and belongs in its own card with the store named as
its source.

What raw data *gains* over the Adjust pull: **country**, which the Adjust
dimension probe never confirmed. That is the cut that separates "our users got
worse" from "we bought the same users from cheaper countries".

## Before these run

`00-schema-check.sql` first. Table names are confirmed; several **column** names
in these queries are taken from the comparison-report rules and are marked
`-- CONFIRM`. Each file isolates its column names in a single `src`/`cohort` CTE
at the top, so a correction is one edit per file.
