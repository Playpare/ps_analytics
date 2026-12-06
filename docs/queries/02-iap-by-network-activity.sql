-- 02 - Network -> IAP: the main query of the first dashboard.
--
-- Same four-factor identity as 01, but split two ways at once:
--   * by the INSTALL NETWORK of the paying user (UA attribution carried forward)
--   * by how long ago that user installed (age_bucket)
--
-- The age_bucket column is the one that answers "is this a UA problem?", and it
-- is the reason this query exists instead of a plain network cut:
--   - revenue from users installed TODAY or in the last 7 days falling
--     -> look at UA: the traffic we are buying right now
--   - revenue from the 31d+ base falling while new users look normal
--     -> it is not UA. It is the game, a price change, a store issue, an event
--      that ended, or a build regression.
-- A network table on its own cannot tell these apart, because on any mature
-- game most of today's money comes from users bought months ago. Reading a
-- same-day network table as if it were UA quality is the classic mistake here.
--
-- Roll up over age_bucket for the channel table; roll up over network for the
-- new-vs-existing panel. One query feeds both.

WITH cohort AS (                   -- one row per user: their install, de-duped
    SELECT
        adid,
        MIN(dt)                          AS install_date,
        MIN_BY(network_name, dt)         AS network_name,
        MIN_BY(campaign_name, dt)        AS campaign_name,   -- CONFIRM column
        MIN_BY(country, dt)              AS country
    FROM install_v1
    WHERE install_source IN ('google', 'legit', 'google_play_store')
      AND network_name <> 'Untrusted Devices'
      AND country <> 'China'
      AND app_version NOT IN ('1000.0.8', '1.0.02', '1.0.03', '1.1.01')
    GROUP BY adid
),
active AS (
    SELECT a.dt AS act_date, a.adid, c.network_name, c.install_date
    FROM appactivity a
    JOIN cohort c ON c.adid = a.adid
    WHERE a.dt >= :from AND a.dt <= :to
    GROUP BY a.dt, a.adid, c.network_name, c.install_date
),
buys AS (
    SELECT i.dt AS act_date, i.adid, i.revenue_usd AS rev_usd   -- CONFIRM columns
    FROM iap_adjust_v1 i
    JOIN cohort c ON c.adid = i.adid
    WHERE i.dt >= :from AND i.dt <= :to
      AND i.pv_status = 'verified_passed'
),
bucketed AS (
    SELECT
        act_date,
        network_name,
        CASE
            WHEN DATEDIFF(act_date, install_date) = 0      THEN 'd0 (installed today)'
            WHEN DATEDIFF(act_date, install_date) <= 7     THEN '1-7d'
            WHEN DATEDIFF(act_date, install_date) <= 30    THEN '8-30d'
            ELSE '31d+'
        END AS age_bucket,
        adid
    FROM active
)
SELECT
    b.act_date,
    b.network_name,
    b.age_bucket,
    COUNT(DISTINCT b.adid)                                        AS active_users,
    COUNT(DISTINCT p.adid)                                        AS payers,
    COUNT(p.adid)                                                 AS purchases,
    ROUND(SUM(COALESCE(p.rev_usd, 0)), 2)                         AS revenue_usd,
    ROUND(COUNT(DISTINCT p.adid) / NULLIF(COUNT(DISTINCT b.adid), 0) * 100, 4)
                                                                  AS payer_rate_pct,
    ROUND(COUNT(p.adid) / NULLIF(COUNT(DISTINCT p.adid), 0), 3)   AS purchases_per_payer,
    ROUND(SUM(COALESCE(p.rev_usd, 0)) / NULLIF(COUNT(p.adid), 0), 3)
                                                                  AS avg_price_usd,
    ROUND(SUM(COALESCE(p.rev_usd, 0)) / NULLIF(COUNT(DISTINCT b.adid), 0), 4)
                                                                  AS arpdau_iap_usd
FROM bucketed b
LEFT JOIN buys p
       ON p.adid = b.adid AND p.act_date = b.act_date
GROUP BY b.act_date, b.network_name, b.age_bucket
ORDER BY b.act_date, revenue_usd DESC;

-- MIX vs RATE, computed on the dashboard from these rows, not here:
-- when total arpdau_iap falls, split the fall into
--   mix  = SUM(share_now x arpdau_prev) - SUM(share_prev x arpdau_prev)
--   rate = SUM(share_now x arpdau_now)  - SUM(share_now  x arpdau_prev)
-- mix  = we shifted our users toward weaker networks (a buying decision)
-- rate = each network's own users got worse (a traffic-quality or game problem)
-- Without this split a network table shows a drop and leaves you guessing which.
