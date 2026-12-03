-- 05 - Installs per day x network x country. Cheap, and the first thing to look at.
--
-- Before decomposing anything: if today's IAP revenue is down and today's
-- installs are down by the same proportion, there is nothing to decompose. The
-- funnel got smaller, every rate is unchanged, and the question is a UA volume
-- question. This query is what rules that in or out in one glance, and it is
-- also the share_now / share_prev input for the mix-vs-rate split in 02.

WITH cohort AS (
    SELECT
        adid,
        MIN(dt)                   AS install_date,
        MIN_BY(network_name, dt)  AS network_name,
        MIN_BY(campaign_name, dt) AS campaign_name,   -- CONFIRM column
        MIN_BY(country, dt)       AS country,
        MIN_BY(app_version, dt)   AS app_version
    FROM install_v1
    WHERE dt >= :from AND dt <= :to
      AND install_source IN ('google', 'legit', 'google_play_store')
      AND network_name <> 'Untrusted Devices'
      AND country <> 'China'
      AND app_version NOT IN ('1000.0.8', '1.0.02', '1.0.03', '1.1.01')
    GROUP BY adid
)
SELECT
    install_date,
    network_name,
    country,
    COUNT(*) AS installs,
    ROUND(COUNT(*) * 100.0
          / SUM(COUNT(*)) OVER (PARTITION BY install_date), 2) AS share_pct
FROM cohort
GROUP BY install_date, network_name, country
ORDER BY install_date DESC, installs DESC;

-- country IS available here, from the raw install row - which is worth saying
-- plainly, because it was NOT available from the Adjust report pull (the country
-- dimension there was never confirmed by the probe). Moving to raw data buys
-- the country cut for free, and that is what separates "our users got worse"
-- from "we bought the same users from cheaper countries".
