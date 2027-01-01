-- 00 - RUN THIS FIRST, BEFORE ANY OTHER QUERY IN THIS FOLDER.
--
-- Every other file here is written against column names taken from the
-- build-comparison-report rules (install_v1, appactivity, iap_adjust_v1,
-- in_app_purchase_v1 with pv_status / network_name / install_source).
-- The TABLE names are confirmed. Several COLUMN names are not.
-- Run this, paste the output back, and the queries get corrected once -
-- each one isolates its column names in a single `src` CTE at the top,
-- so a fix is one edit per file, not a rewrite.

SHOW CREATE TABLE install_v1;
SHOW CREATE TABLE appactivity;
SHOW CREATE TABLE iap_adjust_v1;
SHOW CREATE TABLE in_app_purchase_v1;

-- What we specifically need to know:
--   install_v1        : the install timestamp column, country, app_version,
--                       campaign_name / adgroup_name / creative_name
--   appactivity       : the activity-date column + whether one row = one session
--                       or one row = one user-day (changes the DAU count)
--   iap_adjust_v1     : the event timestamp column, the USD revenue column,
--                       whether a refund/chargeback shows up at all
--                       (another pv_status? a negative revenue row?)
--   in_app_purchase_v1: the product name/id column and its timestamp
