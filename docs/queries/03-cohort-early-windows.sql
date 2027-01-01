-- 03 - Network -> IAP: the cohort view, but on EARLY windows.
--
-- This replaces the D7 number in the mock-up as the dashboard's primary.
-- D7 is the right metric and the wrong clock: an install made today cannot have
-- a D7 value until next week, so a D7 panel is always reporting on traffic you
-- bought a week ago and can no longer do anything about.
--
-- So: D0 and D1 lead (D0 closes the same day, D1 the next morning), and D3/D7
-- trail behind them as confirmation. On this game D0 is a real signal, not noise,
-- because a large share of first purchases happen on install day.
--
-- Read it as a triangle: each row is an install date, each d* column a window.
-- A column only has a value where install_date + N <= the last complete day;
-- everywhere else it must render as BLANK, never as zero. Zero and
-- "not matured yet" look identical on a chart and mean opposite things.

WITH cohort AS (
    SELECT
        adid,
        MIN(dt)                   AS install_date,
        MIN_BY(network_name, dt)  AS network_name,
        MIN_BY(campaign_name, dt) AS campaign_name,   -- CONFIRM column
        MIN_BY(country, dt)       AS country
    FROM install_v1
    WHERE dt >= :from AND dt <= :to
      AND install_source IN ('google', 'legit', 'google_play_store')
      AND network_name <> 'Untrusted Devices'
      AND country <> 'China'
      AND app_version NOT IN ('1000.0.8', '1.0.02', '1.0.03', '1.1.01')
    GROUP BY adid
),
buys AS (
    SELECT
        c.install_date,
        c.network_name,
        c.adid,
        DATEDIFF(i.dt, c.install_date) AS dd,
        i.revenue_usd                  AS rev_usd     -- CONFIRM column
    FROM iap_adjust_v1 i
    JOIN cohort c ON c.adid = i.adid
    WHERE i.pv_status = 'verified_passed'
      AND i.dt >= c.install_date
      AND DATEDIFF(i.dt, c.install_date) <= 7
),
inst AS (
    SELECT install_date, network_name, COUNT(*) AS installs
    FROM cohort
    GROUP BY install_date, network_name
)
SELECT
    n.install_date,
    n.network_name,
    n.installs,
    -- revenue per install, by window
    ROUND(SUM(CASE WHEN b.dd = 0 THEN b.rev_usd END) / n.installs, 4) AS rev_per_install_d0,
    ROUND(SUM(CASE WHEN b.dd <= 1 THEN b.rev_usd END) / n.installs, 4) AS rev_per_install_d1,
    ROUND(SUM(CASE WHEN b.dd <= 3 THEN b.rev_usd END) / n.installs, 4) AS rev_per_install_d3,
    ROUND(SUM(CASE WHEN b.dd <= 7 THEN b.rev_usd END) / n.installs, 4) AS rev_per_install_d7,
    -- payer % by window: the factor that moves first when traffic quality changes
    ROUND(COUNT(DISTINCT CASE WHEN b.dd = 0  THEN b.adid END) / n.installs * 100, 4) AS payer_pct_d0,
    ROUND(COUNT(DISTINCT CASE WHEN b.dd <= 1 THEN b.adid END) / n.installs * 100, 4) AS payer_pct_d1,
    ROUND(COUNT(DISTINCT CASE WHEN b.dd <= 7 THEN b.adid END) / n.installs * 100, 4) AS payer_pct_d7,
    -- and the price side, so a payer-% fall is never confused with a price fall
    ROUND(SUM(CASE WHEN b.dd <= 7 THEN b.rev_usd END)
          / NULLIF(COUNT(CASE WHEN b.dd <= 7 THEN 1 END), 0), 3)       AS avg_price_d7
FROM inst n
LEFT JOIN buys b
       ON b.install_date = n.install_date AND b.network_name = n.network_name
GROUP BY n.install_date, n.network_name, n.installs
ORDER BY n.install_date DESC, n.installs DESC;

-- Swap network_name for campaign_name to get the drill-down inside the one
-- network that is dragging. Same query, one column changed.
--
-- SPEND / CPI / ROAS ARE NOT IN HERE and cannot be: StarRocks holds events,
-- not ad cost. Those keep coming from the existing Adjust pull
-- (UA_Performance_automation.js -> Channel Performance), joined on
-- install_date + network_name. Keep the two sources visibly separate on the
-- page: revenue and payers from raw, cost and CPI from Adjust.
