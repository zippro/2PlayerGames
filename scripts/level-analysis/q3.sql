WITH base AS (
  SELECT user_pseudo_id u, platform, PARSE_DATE('%Y%m%d',event_date) d, event_name e,
    (SELECT p.value.double_value FROM UNNEST(event_params) p WHERE p.key='value') val,
    (SELECT p.value.string_value FROM UNNEST(event_params) p WHERE p.key='ad_format') fmt,
    (SELECT p.value.string_value FROM UNNEST(event_params) p WHERE p.key='network') net
  FROM `__P__.__DS__.events_*` WHERE REGEXP_EXTRACT(_TABLE_SUFFIX, r'([0-9]{8})$') BETWEEN '__A__' AND '__B__'
)
SELECT 'format' k, platform, IFNULL(fmt,'?') dim, COUNT(*) imps, ROUND(SUM(val),2) rev, COUNT(DISTINCT u) users FROM base WHERE e='ad_impression' GROUP BY 1,2,3
UNION ALL
SELECT 'network', platform, IFNULL(net,'?'), COUNT(*), ROUND(SUM(val),2), COUNT(DISTINCT u) FROM base WHERE e='ad_impression' GROUP BY 1,2,3
UNION ALL
SELECT 'daily', platform, CAST(d AS STRING), COUNTIF(e='ad_impression'), ROUND(SUM(IF(e='ad_impression',val,0)),2), COUNT(DISTINCT u) FROM base WHERE d >= DATE_SUB((SELECT MAX(d) FROM base), INTERVAL 21 DAY) GROUP BY 1,2,3
ORDER BY 1,2,4 DESC
