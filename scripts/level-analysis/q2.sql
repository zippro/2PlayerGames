WITH base AS (
  SELECT user_pseudo_id u, platform, event_name e, event_timestamp ts, PARSE_DATE('%Y%m%d',event_date) d,
    (SELECT p.value.double_value FROM UNNEST(event_params) p WHERE p.key='value') val
  FROM `__P__.__DS__.events_*` WHERE REGEXP_EXTRACT(_TABLE_SUFFIX, r'([0-9]{8})$') BETWEEN '__A__' AND '__B__'
),
lastday AS (SELECT MAX(d) ld FROM base),
inst AS (SELECT u, ANY_VALUE(platform) platform, MIN(d) d0, MIN(ts) t0 FROM base WHERE e='first_open' GROUP BY 1),
act AS (SELECT DISTINCT u, d FROM base WHERE e NOT IN ('first_open','app_remove')),
ret AS (SELECT a.u, LOGICAL_OR(DATE_DIFF(a.d,i.d0,DAY)=1) r1, LOGICAL_OR(DATE_DIFF(a.d,i.d0,DAY)=3) r3, LOGICAL_OR(DATE_DIFF(a.d,i.d0,DAY)=7) r7, LOGICAL_OR(DATE_DIFF(a.d,i.d0,DAY)=14) r14,
        COUNT(DISTINCT a.d) active_days FROM act a JOIN inst i USING(u) GROUP BY 1),
rm AS (SELECT u, MIN(ts) trm FROM base WHERE e='app_remove' GROUP BY 1),
rev AS (SELECT b.u, DATE_DIFF(b.d,i.d0,DAY) off, SUM(val) v, COUNT(*) imps FROM base b JOIN inst i USING(u) WHERE e='ad_impression' GROUP BY 1,2),
ltv AS (SELECT u, SUM(v) v_all, SUM(IF(off<=0,v,0)) v0, SUM(IF(off<=1,v,0)) v1, SUM(IF(off<=3,v,0)) v3, SUM(IF(off<=7,v,0)) v7, SUM(IF(off<=14,v,0)) v14, SUM(imps) imps FROM rev GROUP BY 1),
iap AS (SELECT u, COUNT(*) n, SUM(val) v FROM base WHERE e='in_app_purchase' GROUP BY 1),
coh AS (SELECT i.*, r.r1, r.r3, r.r7, r.r14, IFNULL(r.active_days,1) active_days, m.trm, l.v_all, l.v0, l.v1, l.v3, l.v7, l.v14, l.imps, p.n iap_n, p.v iap_v, (SELECT ld FROM lastday) ld
        FROM inst i LEFT JOIN ret r USING(u) LEFT JOIN rm m USING(u) LEFT JOIN ltv l USING(u) LEFT JOIN iap p USING(u))
SELECT platform, COUNT(*) installs,
  ROUND(100*COUNTIF(r1)/NULLIF(COUNTIF(d0<=DATE_SUB(ld,INTERVAL 1 DAY)),0),2) d1,
  ROUND(100*COUNTIF(r3)/NULLIF(COUNTIF(d0<=DATE_SUB(ld,INTERVAL 3 DAY)),0),2) d3,
  ROUND(100*COUNTIF(r7)/NULLIF(COUNTIF(d0<=DATE_SUB(ld,INTERVAL 7 DAY)),0),2) d7,
  ROUND(100*COUNTIF(r14)/NULLIF(COUNTIF(d0<=DATE_SUB(ld,INTERVAL 14 DAY)),0),2) d14,
  ROUND(100*COUNTIF(trm IS NOT NULL)/COUNT(*),2) uninst_pct,
  ROUND(100*COUNTIF(trm IS NOT NULL AND (trm-t0)<86400e6)/COUNT(*),2) uninst_24h_pct,
  ROUND(100*COUNTIF(trm IS NOT NULL AND (trm-t0)<7*86400e6)/NULLIF(COUNTIF(d0<=DATE_SUB(ld,INTERVAL 7 DAY)),0),2) uninst_7d_pct,
  ROUND(AVG(active_days),2) avg_active_days,
  ROUND(SUM(v_all)/COUNT(*),4) arpu_all,
  ROUND(SUM(v0)/COUNT(*),4) ltv_d0,
  ROUND(SUM(IF(d0<=DATE_SUB(ld,INTERVAL 1 DAY),v1,NULL))/NULLIF(COUNTIF(d0<=DATE_SUB(ld,INTERVAL 1 DAY)),0),4) ltv_d1,
  ROUND(SUM(IF(d0<=DATE_SUB(ld,INTERVAL 3 DAY),v3,NULL))/NULLIF(COUNTIF(d0<=DATE_SUB(ld,INTERVAL 3 DAY)),0),4) ltv_d3,
  ROUND(SUM(IF(d0<=DATE_SUB(ld,INTERVAL 7 DAY),v7,NULL))/NULLIF(COUNTIF(d0<=DATE_SUB(ld,INTERVAL 7 DAY)),0),4) ltv_d7,
  ROUND(SUM(IF(d0<=DATE_SUB(ld,INTERVAL 14 DAY),v14,NULL))/NULLIF(COUNTIF(d0<=DATE_SUB(ld,INTERVAL 14 DAY)),0),4) ltv_d14,
  ROUND(SUM(imps)/COUNT(*),1) imps_per_install,
  ROUND(SUM(v_all)/NULLIF(SUM(imps),0)*1000,3) ecpm,
  COUNTIF(iap_n>0) payers, ROUND(SUM(iap_v),2) iap_rev,
  ROUND(100*COUNTIF(v_all IS NULL OR v_all=0)/COUNT(*),2) pct_zero_revenue_users
FROM coh GROUP BY 1
