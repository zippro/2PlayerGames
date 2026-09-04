WITH ev AS (
  SELECT user_pseudo_id u, platform, event_name e, event_timestamp ts,
    (SELECT COALESCE(p.value.int_value, CAST(p.value.double_value AS INT64)) FROM UNNEST(event_params) p WHERE p.key='level') lvl
  FROM `__P__.__DS__.events_*`
  WHERE REGEXP_EXTRACT(_TABLE_SUFFIX, r'([0-9]{8})$') BETWEEN '__A__' AND '__B__'
    AND event_name IN ('level_start','level_complete','level_fail','interstitial_shown','app_remove')
),
lv AS (SELECT * FROM ev WHERE e!='app_remove' AND lvl BETWEEN 1 AND 2000),
u_start AS (SELECT u, ANY_VALUE(platform) platform, lvl, MIN(ts) first_start, COUNT(*) starts FROM lv WHERE e='level_start' GROUP BY 1,3),
u_comp  AS (SELECT u, lvl, MIN(ts) first_complete FROM lv WHERE e='level_complete' GROUP BY 1,2),
u_fail  AS (SELECT u, lvl, COUNT(*) fails FROM lv WHERE e='level_fail' GROUP BY 1,2),
u_ad    AS (SELECT u, lvl, COUNT(*) ads FROM lv WHERE e='interstitial_shown' GROUP BY 1,2),
rm      AS (SELECT u, MIN(ts) rm_ts FROM ev WHERE e='app_remove' GROUP BY 1),
last_lvl AS (SELECT u, MAX(lvl) max_started FROM lv WHERE e='level_start' GROUP BY 1),
per AS (
  SELECT s.u, s.platform, s.lvl, s.starts, IFNULL(f.fails,0) fails,
    c.first_complete IS NOT NULL AS completed,
    c.first_complete IS NOT NULL AND DATE(TIMESTAMP_MICROS(c.first_complete)) < PARSE_DATE('%Y%m%d','__B__') AS elig,   -- had >=1 day to continue
    n.u IS NOT NULL AS cont,
    IFNULL(a.ads,0) > 0 AS saw_ad,
    r.u IS NOT NULL AND ll.max_started = s.lvl AS uninst_last_here,
    (c.first_complete - s.first_start)/1e6 AS secs_to_first_win
  FROM u_start s
  LEFT JOIN u_comp c USING (u,lvl) LEFT JOIN u_fail f USING (u,lvl) LEFT JOIN u_ad a USING (u,lvl)
  LEFT JOIN u_start n ON n.u=s.u AND n.lvl=s.lvl+1
  LEFT JOIN rm r ON r.u=s.u LEFT JOIN last_lvl ll ON ll.u=s.u
)
SELECT platform, lvl,
  COUNT(*) starters, COUNTIF(completed) completers, SUM(starts) start_events, SUM(fails) fail_events, COUNTIF(fails>0) users_failed,
  COUNTIF(elig) comp_elig, COUNTIF(elig AND cont) cont_elig,
  COUNTIF(elig AND saw_ad) comp_ad, COUNTIF(elig AND saw_ad AND cont) cont_ad,
  COUNTIF(elig AND NOT saw_ad) comp_noad, COUNTIF(elig AND NOT saw_ad AND cont) cont_noad,
  COUNTIF(uninst_last_here) uninst_last_here,
  COUNTIF(NOT completed) never_completed,
  APPROX_QUANTILES(IF(completed, secs_to_first_win, NULL), 2)[OFFSET(1)] med_secs_to_win
FROM per GROUP BY 1,2 ORDER BY 1,2
