WITH base AS (SELECT user_pseudo_id u, event_name e, event_timestamp ts, (SELECT COALESCE(p.value.int_value, CAST(p.value.double_value AS INT64)) FROM UNNEST(event_params) p WHERE p.key='level') lvl FROM `__P__.__DS__.events_*` WHERE REGEXP_EXTRACT(_TABLE_SUFFIX, r'([0-9]{8})$') BETWEEN '__A__' AND '__B__' AND event_name IN ('first_open','app_remove','level_start') AND platform='ANDROID'),
inst AS (SELECT u, MIN(ts) t0 FROM base WHERE e='first_open' GROUP BY 1),
rm AS (SELECT u, MIN(ts) trm FROM base WHERE e='app_remove' GROUP BY 1),
mx AS (SELECT u, MAX(lvl) maxl, COUNT(*) starts FROM base WHERE e='level_start' AND lvl BETWEEN 1 AND 2000 GROUP BY 1),
j AS (SELECT r.u, (r.trm-i.t0)/3600e6 h, m.maxl, m.starts FROM rm r JOIN inst i USING(u) LEFT JOIN mx m USING(u))
SELECT CASE WHEN h<1 THEN 'a <1h' WHEN h<6 THEN 'b 1-6h' WHEN h<24 THEN 'c 6-24h' WHEN h<72 THEN 'd 1-3d' WHEN h<168 THEN 'e 3-7d' ELSE 'f 7d+' END bucket,
 COUNT(*) users, ROUND(100*COUNT(*)/(SELECT COUNT(*) FROM j),1) pct_of_uninstalls, ROUND(100*COUNTIF(maxl IS NULL)/COUNT(*),1) pct_never_started_level,
 ROUND(100*COUNTIF(maxl<8)/COUNT(*),1) pct_stopped_before_L8, ROUND(100*COUNTIF(maxl BETWEEN 8 AND 12)/COUNT(*),1) pct_L8_12, APPROX_QUANTILES(maxl,2)[OFFSET(1)] med_max_level, ROUND(AVG(starts),1) avg_level_starts
FROM j GROUP BY 1 ORDER BY 1
