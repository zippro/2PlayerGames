WITH base AS (SELECT user_pseudo_id u, platform, event_name e, event_timestamp ts,
  (SELECT p.value.int_value FROM UNNEST(event_params) p WHERE p.key='ga_session_number') sn, (SELECT COALESCE(p.value.int_value, CAST(p.value.double_value AS INT64)) FROM UNNEST(event_params) p WHERE p.key='level') lvl
  FROM `__P__.__DS__.events_*` WHERE REGEXP_EXTRACT(_TABLE_SUFFIX, r'([0-9]{8})$') BETWEEN '__A__' AND '__B__' AND event_name IN ('level_start','level_complete')),
s1 AS (SELECT u, ANY_VALUE(platform) platform, MAX(IF(e='level_complete',lvl,NULL)) maxc, COUNT(DISTINCT IF(e='level_complete',lvl,NULL)) wins, (MAX(ts)-MIN(ts))/60e6 mins FROM base WHERE sn=1 AND lvl BETWEEN 1 AND 2000 GROUP BY 1)
SELECT platform, COUNT(*) users, APPROX_QUANTILES(maxc,4)[OFFSET(1)] q1_maxwin, APPROX_QUANTILES(maxc,2)[OFFSET(1)] med_maxwin, APPROX_QUANTILES(maxc,4)[OFFSET(3)] q3_maxwin,
 ROUND(100*COUNTIF(maxc<8)/COUNT(*),1) pct_s1_ends_before_L8, ROUND(100*COUNTIF(maxc BETWEEN 8 AND 9)/COUNT(*),1) pct_ends_L8_9, ROUND(100*COUNTIF(maxc>=15)/COUNT(*),1) pct_reaches_L15,
 ROUND(APPROX_QUANTILES(mins,2)[OFFSET(1)],1) med_minutes, ROUND(AVG(wins),1) avg_wins
FROM s1 GROUP BY 1 ORDER BY 1
