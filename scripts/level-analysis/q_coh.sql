-- matched-window cohort: installs in [__A__,__B__], outcomes observed through __C__ only
WITH base AS (SELECT user_pseudo_id u, platform, event_name e, PARSE_DATE('%Y%m%d',event_date) d, event_timestamp ts, (SELECT COALESCE(p.value.int_value, CAST(p.value.double_value AS INT64)) FROM UNNEST(event_params) p WHERE p.key='level') lvl,
  (SELECT p.value.double_value FROM UNNEST(event_params) p WHERE p.key='value') val
  FROM `__P__.__DS__.events_*` WHERE REGEXP_EXTRACT(_TABLE_SUFFIX, r'([0-9]{8})$') BETWEEN '__A__' AND '__C__'),
inst AS (SELECT u, ANY_VALUE(platform) platform, MIN(d) d0 FROM base WHERE e='first_open' GROUP BY 1 HAVING MIN(d) BETWEEN PARSE_DATE('%Y%m%d','__A__') AND PARSE_DATE('%Y%m%d','__B__')),
mx AS (SELECT b.u, MAX(lvl) maxl, COUNTIF(e='level_fail') fails, COUNTIF(e='level_complete') wins FROM base b JOIN inst USING(u) WHERE lvl BETWEEN 1 AND 2000 GROUP BY 1),
act AS (SELECT DISTINCT b.u, DATE_DIFF(b.d,i.d0,DAY) off FROM base b JOIN inst i USING(u) WHERE e NOT IN ('first_open','app_remove')),
ret AS (SELECT u, LOGICAL_OR(off=1) r1, LOGICAL_OR(off=2) r2, LOGICAL_OR(off=3) r3 FROM act GROUP BY 1),
rm AS (SELECT u FROM base WHERE e='app_remove' GROUP BY 1),
rev AS (SELECT b.u, SUM(val) v FROM base b JOIN inst i USING(u) WHERE e='ad_impression' AND DATE_DIFF(b.d,i.d0,DAY)<=2 GROUP BY 1)
SELECT i.platform, COUNT(*) installs,
 ROUND(100*COUNTIF(m.maxl>=8)/COUNT(*),1) reach8, ROUND(100*COUNTIF(m.maxl>=10)/COUNT(*),1) reach10, ROUND(100*COUNTIF(m.maxl>=15)/COUNT(*),1) reach15, ROUND(100*COUNTIF(m.maxl>=20)/COUNT(*),1) reach20, ROUND(100*COUNTIF(m.maxl>=30)/COUNT(*),1) reach30, ROUND(100*COUNTIF(m.maxl>=50)/COUNT(*),1) reach50,
 ROUND(AVG(m.wins),1) avg_wins, ROUND(AVG(m.fails),1) avg_fails,
 ROUND(100*COUNTIF(r.r1)/COUNT(*),1) d1, ROUND(100*COUNTIF(r.r2)/COUNT(*),1) d2, ROUND(100*COUNTIF(r.r3)/COUNT(*),1) d3,
 ROUND(100*COUNTIF(x.u IS NOT NULL)/COUNT(*),1) uninst, ROUND(SUM(v.v)/COUNT(*),4) ltv_d2
FROM inst i LEFT JOIN mx m USING(u) LEFT JOIN ret r USING(u) LEFT JOIN rm x USING(u) LEFT JOIN rev v USING(u) GROUP BY 1 ORDER BY 1
