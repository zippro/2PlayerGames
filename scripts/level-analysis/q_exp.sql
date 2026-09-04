WITH base AS (SELECT user_pseudo_id u, platform, event_name e, event_timestamp ts, PARSE_DATE('%Y%m%d',event_date) d,
  (SELECT p.value.string_value FROM UNNEST(event_params) p WHERE p.key='experiment') exp,
  (SELECT p.value.string_value FROM UNNEST(event_params) p WHERE p.key='arm') arm,
  (SELECT p.value.double_value FROM UNNEST(event_params) p WHERE p.key='value') val, (SELECT COALESCE(p.value.int_value, CAST(p.value.double_value AS INT64)) FROM UNNEST(event_params) p WHERE p.key='level') lvl
  FROM `take-me-out-62e81.analytics_546256933.events_*` WHERE REGEXP_EXTRACT(_TABLE_SUFFIX, r'([0-9]{8})$') BETWEEN '20260721' AND '20260902'),
ex AS (SELECT u, exp, ANY_VALUE(arm) arm, MIN(d) d_exp FROM base WHERE e='experiment_exposure' AND exp IS NOT NULL GROUP BY 1,2),
inst AS (SELECT u, ANY_VALUE(platform) platform, MIN(d) d0 FROM base WHERE e='first_open' GROUP BY 1),
act AS (SELECT DISTINCT u, d FROM base WHERE e NOT IN ('first_open','app_remove')),
ret AS (SELECT a.u, LOGICAL_OR(DATE_DIFF(a.d,i.d0,DAY)=1) r1, LOGICAL_OR(DATE_DIFF(a.d,i.d0,DAY)=3) r3, LOGICAL_OR(DATE_DIFF(a.d,i.d0,DAY)=7) r7 FROM act a JOIN inst i USING(u) GROUP BY 1),
rm AS (SELECT u, MIN(ts) trm FROM base WHERE e='app_remove' GROUP BY 1),
rev AS (SELECT u, SUM(val) v FROM base WHERE e='ad_impression' GROUP BY 1),
inter AS (SELECT u, COUNT(*) n FROM base WHERE e='interstitial_shown' GROUP BY 1),
mx AS (SELECT u, MAX(lvl) maxl FROM base WHERE e='level_start' AND lvl BETWEEN 1 AND 2000 GROUP BY 1),
ld AS (SELECT MAX(d) ld FROM base)
SELECT x.exp, x.arm, i.platform, COUNT(*) users,
 ROUND(100*COUNTIF(r.r1)/NULLIF(COUNTIF(i.d0<=DATE_SUB(ld.ld,INTERVAL 1 DAY)),0),2) d1,
 ROUND(100*COUNTIF(r.r3)/NULLIF(COUNTIF(i.d0<=DATE_SUB(ld.ld,INTERVAL 3 DAY)),0),2) d3,
 ROUND(100*COUNTIF(r.r7)/NULLIF(COUNTIF(i.d0<=DATE_SUB(ld.ld,INTERVAL 7 DAY)),0),2) d7,
 ROUND(100*COUNTIF(m.trm IS NOT NULL)/COUNT(*),2) uninst,
 ROUND(100*COUNTIF(mx.maxl>=10)/COUNT(*),1) reach10, ROUND(100*COUNTIF(mx.maxl>=20)/COUNT(*),1) reach20, ROUND(100*COUNTIF(mx.maxl>=50)/COUNT(*),1) reach50,
 ROUND(SUM(rv.v)/COUNT(*),4) arpu, ROUND(AVG(IFNULL(it.n,0)),2) inters_per_user, ROUND(AVG(mx.maxl),1) avg_max_level
FROM ex x JOIN inst i USING(u) LEFT JOIN ret r USING(u) LEFT JOIN rm m USING(u) LEFT JOIN rev rv USING(u) LEFT JOIN inter it USING(u) LEFT JOIN mx USING(u) CROSS JOIN ld
WHERE DATE_DIFF(x.d_exp, i.d0, DAY) <= 1
GROUP BY 1,2,3 ORDER BY 1,3,2
