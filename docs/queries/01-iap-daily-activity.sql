-- 01 - IAP Performance: the daily headline, by ACTIVITY date.
--
-- WHY THIS AND NOT A COHORT QUERY: a cohort number answers "how good were the
-- users we bought on day X", and D7 cannot answer that until 7 days have passed.
-- This query answers "how much money came in on day X, and which of its parts
-- moved" - and it is complete the moment the UTC day closes. This is the query
-- that tells you why today's IAPs are down.
--
-- The identity it computes (every factor measured, nothing modelled):
--     revenue = DAU x payer_rate x purchases_per_payer x average_price
-- A drop always lands on exactly one or two of those four. That is the whole
-- point: "revenue down 9%" is not actionable, "payer_rate down 9% while DAU and
-- price are flat" is.
--
-- :from / :to are ACTIVITY dates. Only complete UTC days - see 'maturity' below.

WITH src AS (            -- the only place column names are spelled out
    SELECT
        adid        AS adid,
        dt          AS act_date,       -- CONFIRM in 00-schema-check
        revenue_usd AS rev_usd,        -- CONFIRM
        pv_status   AS pv_status
    FROM iap_adjust_v1
    WHERE dt >= :from AND dt <= :to
),
dau AS (
    SELECT dt AS act_date, COUNT(DISTINCT adid) AS dau
    FROM appactivity
    WHERE dt >= :from AND dt <= :to
      AND country <> 'China'
    GROUP BY dt
),
iap AS (
    SELECT
        act_date,
        COUNT(DISTINCT adid)                         AS payers,
        COUNT(*)                                     AS purchases,
        SUM(rev_usd)                                 AS revenue
    FROM src
    WHERE pv_status = 'verified_passed'   -- verified_failed = fake, ~10x real revenue
    GROUP BY act_date
)
SELECT
    d.act_date,
    d.dau,
    COALESCE(i.payers, 0)                                      AS payers,
    COALESCE(i.purchases, 0)                                   AS purchases,
    ROUND(COALESCE(i.revenue, 0), 2)                           AS revenue_usd,
    -- the four factors
    ROUND(COALESCE(i.payers, 0) / NULLIF(d.dau, 0) * 100, 4)   AS payer_rate_pct,
    ROUND(COALESCE(i.purchases, 0) / NULLIF(i.payers, 0), 3)   AS purchases_per_payer,
    ROUND(COALESCE(i.revenue, 0) / NULLIF(i.purchases, 0), 3)  AS avg_price_usd,
    ROUND(COALESCE(i.revenue, 0) / NULLIF(d.dau, 0), 4)        AS arpdau_iap_usd
FROM dau d
LEFT JOIN iap i ON i.act_date = d.act_date
ORDER BY d.act_date;

-- MATURITY: drop the last row if the day is still running. A partial day looks
-- exactly like a crash in revenue, and that is the single most common false
-- alarm on a page like this. The dashboard must label it, not plot it as zero.
--
-- REFUNDS are NOT in here. Adjust's verified IAP is a purchase feed; a refund
-- three days later does not come back and remove the row. Refund rate has to
-- come from the store reports (Sales_By_SKU for Android), so on the dashboard
-- it is a separate card with the store named as its source.
