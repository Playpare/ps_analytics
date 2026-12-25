-- 04 - IAP Performance: the per-product table, by ACTIVITY date.
--
-- This is the query that turns "IAPs are down" into "the starter bundle stopped
-- selling". A total can only fall in three shapes - fewer payers, fewer
-- purchases each, or a cheaper mix - and the third one is only visible per product.
--
-- Product name is NOT on the Adjust IAP row: it comes from in_app_purchase_v1,
-- matched to the verified Adjust purchase within 2 minutes, one-to-one. Rows that
-- find no match are kept as '(no product match)' rather than dropped, so the
-- revenue total here always equals the total in 01. If the unmatched share is
-- more than a percent or two, the matching window is the thing to fix - do not
-- quietly ignore it and do not silently drop the rows.

WITH buys AS (
    SELECT
        i.adid,
        i.dt          AS act_date,
        i.revenue_usd AS rev_usd,     -- CONFIRM column
        i.created_at  AS buy_ts       -- CONFIRM: the real event timestamp
    FROM iap_adjust_v1 i
    WHERE i.dt >= :from AND i.dt <= :to
      AND i.pv_status = 'verified_passed'
),
prod AS (
    SELECT
        p.adid,
        p.created_at  AS prod_ts,     -- CONFIRM
        p.product_id  AS product      -- CONFIRM: product id or name column
    FROM in_app_purchase_v1 p
    WHERE p.created_at >= :from AND p.created_at < DATE_ADD(:to, INTERVAL 2 DAY)
),
matched AS (
    SELECT
        b.act_date,
        b.adid,
        b.rev_usd,
        -- nearest product event within 2 minutes either side
        MIN_BY(p.product, ABS(TIMESTAMPDIFF(SECOND, b.buy_ts, p.prod_ts))) AS product
    FROM buys b
    LEFT JOIN prod p
           ON p.adid = b.adid
          AND ABS(TIMESTAMPDIFF(SECOND, b.buy_ts, p.prod_ts)) <= 120
    GROUP BY b.act_date, b.adid, b.rev_usd, b.buy_ts
)
SELECT
    act_date,
    COALESCE(product, '(no product match)')      AS product,
    COUNT(*)                                     AS purchases,
    COUNT(DISTINCT adid)                         AS payers,
    ROUND(SUM(rev_usd), 2)                       AS revenue_usd,
    ROUND(SUM(rev_usd) / NULLIF(COUNT(*), 0), 3) AS avg_price_usd,
    ROUND(SUM(rev_usd) * 100
          / SUM(SUM(rev_usd)) OVER (PARTITION BY act_date), 2) AS share_of_day_pct
FROM matched
GROUP BY act_date, COALESCE(product, '(no product match)')
ORDER BY act_date, revenue_usd DESC;

-- NOTE on payers: summing the payers column across products double counts
-- anyone who bought two different products that day. The unique payer count for
-- the day is the one in 01 - the product table's payer column is per product
-- only, and the page should say so next to the column.
