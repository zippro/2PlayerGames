#!/usr/bin/env node
// Build the Worm Maze analytics data file from the Firebase Analytics → BigQuery export —
// the TMO twin of build-analytics-data.mjs (Arrow), but emitting the shape that
// arrowadmin/admin/wormmaze-analytics.html hydrates from (window.WORMMAZE_ANALYTICS):
//   { generatedAt, project, source:'bigquery', days,
//     kpis:{revenue30d,arpdau,dau,mau,installs30d,d1,d7,d30,adImpressions,avgSessionMin,dailyRate,medianStreak},
//     daily:[{date,revenue,dau,newUsers}], retention:{d1,d7,d30},
//     revByFormat/adImps/ecpm:{interstitial,rewarded,banner}, rewarded:{clue,heart},
//     levels:[{id,starts,completionRate,avgSolveSec,churnPct,churn3dPct,lost3d,elig3d}],
//     builds:[], dailyLevels:{date:{level:starts}}, platforms:{android,ios} }
// dailyRate / medianStreak / streak / push stay null until those TMO events exist in volume —
// the page keeps those cards dashed ("awaiting data"), which is honest.
//
//   node scripts/build-wormmaze-analytics.mjs             # last 30 days, writes + no push
//   node scripts/build-wormmaze-analytics.mjs --days 14
//   node scripts/build-wormmaze-analytics.mjs --dry       # print, write nothing
import { existsSync, writeFileSync, mkdirSync } from 'fs';
import { resolveSuffixes, reportQueryCost } from './lib/bq-suffixes.mjs';
import { execSync, execFileSync } from 'child_process';
import { homedir } from 'os';
import { join } from 'path';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const PROJECT = process.env.WORMMAZE_BQ_PROJECT || 'worm-maze';
const DAYS = parseInt(opt('days', '30'), 10) || 30;
const MAX_GB = parseFloat(opt('max-gb', '16')) || 16;   // 5→16 2026-08: the 5 GB cap had been failing this build silently for weeks
const dry = argv.includes('--dry');
const REPO_DIR = process.env.ARROWADMIN_DIR || join(homedir(), 'arrowadmin');
const MAX_BYTES = Math.round(MAX_GB * 1024 * 1024 * 1024);

function bq(sql) {
  const out = execFileSync('bq', [
    'query', `--project_id=${PROJECT}`, '--use_legacy_sql=false', '--format=json',
    '--quiet', '--max_rows=100000', `--maximum_bytes_billed=${MAX_BYTES}`, sql,
  ], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return JSON.parse(out || '[]');
}
function detectDataset() {
  const cli = opt('dataset', process.env.TMO_BQ_DATASET);
  if (cli) return cli;
  const rows = JSON.parse(execSync(`bq ls --project_id=${PROJECT} --datasets --format=json --max_results=1000`, { encoding: 'utf8' }) || '[]');
  const ds = rows.map((r) => (r.datasetReference && r.datasetReference.datasetId) || '').filter((id) => /^analytics_\d+$/.test(id));
  if (!ds.length) throw new Error('no analytics_* dataset in ' + PROJECT + ' — link the BigQuery export in the Firebase console first.');
  return ds.sort().pop();
}

const DATASET = detectDataset();
const T = `\`${PROJECT}.${DATASET}.events_*\``;
const { SUF, SUF_FRESH } = resolveSuffixes({ project: PROJECT, dataset: DATASET, days: DAYS });
console.log(`Dataset ${DATASET} · last ${DAYS} days · project ${PROJECT}`);

const n = (v) => Number(v || 0);
const ecpmOf = (rev, imp) => imp ? Math.round((rev / imp) * 1000 * 100) / 100 : 0;

// Same query set as Arrow's builder (TMO logs the same event names — cloned lib/events.js),
// but assembled into the wormmaze-analytics.html contract.
// JOURNEY (the timed ladder) logs level_* with ids 1..N that collide with the campaign's. Its
// events carry `mode:'journey'`; every level-keyed query below excludes them, or the campaign
// funnel silently absorbs the ladder (Journey level 7 counted as campaign level 7).
const CAMPAIGN_ONLY = "AND NOT EXISTS (SELECT 1 FROM UNNEST(event_params) mp WHERE mp.key='mode' AND mp.value.string_value='journey')";

function buildData(PLAT) {
  const levelsRows = bq(`
    WITH per_level AS (
      SELECT (SELECT COALESCE(value.int_value, CAST(value.double_value AS INT64)) FROM UNNEST(event_params) WHERE key='level') AS level,
        COUNT(DISTINCT IF(event_name='level_start',    user_pseudo_id, NULL)) AS starts,
        COUNT(DISTINCT IF(event_name='level_complete', user_pseudo_id, NULL)) AS completes,
        COUNTIF(event_name='level_fail') AS fails
      FROM ${T}
      WHERE ${SUF} ${PLAT} ${CAMPAIGN_ONLY} AND event_name IN ('level_start','level_complete','level_fail')
      GROUP BY level )
    SELECT level, starts, completes, fails,
      ROUND(100*SAFE_DIVIDE(completes, starts), 1) AS completionRate,
      GREATEST(0, ROUND(100*(1 - SAFE_DIVIDE(LEAD(starts) OVER (ORDER BY level), starts)), 1)) AS churnPct
    FROM per_level WHERE level IS NOT NULL ORDER BY level`);

  const durRows = bq(`
    WITH lv AS (
      SELECT user_pseudo_id, event_name, event_timestamp,
        (SELECT COALESCE(value.int_value, CAST(value.double_value AS INT64)) FROM UNNEST(event_params) WHERE key='level') AS level
      FROM ${T} WHERE ${SUF} ${PLAT} ${CAMPAIGN_ONLY} AND event_name IN ('level_start','level_complete') ),
    s AS (SELECT user_pseudo_id, level, MIN(event_timestamp) t FROM lv WHERE event_name='level_start'    GROUP BY 1,2),
    c AS (SELECT user_pseudo_id, level, MIN(event_timestamp) t FROM lv WHERE event_name='level_complete' GROUP BY 1,2)
    SELECT s.level, APPROX_QUANTILES((c.t - s.t)/1e6, 100)[OFFSET(50)] AS med
    FROM s JOIN c USING (user_pseudo_id, level)
    WHERE c.t > s.t AND (c.t - s.t) < 1800e6 GROUP BY s.level`);
  const durMap = {};
  durRows.forEach((d) => { durMap[n(d.level)] = Math.round(n(d.med)); });

  const churn3dRows = bq(`
    WITH mx AS (SELECT MAX(PARSE_DATE('%Y%m%d', event_date)) m FROM ${T} WHERE ${SUF_FRESH} ${PLAT}),
    ulast AS (
      SELECT user_pseudo_id, MAX(PARSE_DATE('%Y%m%d', event_date)) AS last_date
      FROM ${T} WHERE ${SUF_FRESH} ${PLAT} GROUP BY 1 ),
    llevel AS (
      SELECT user_pseudo_id, level FROM (
        SELECT user_pseudo_id,
          (SELECT COALESCE(value.int_value, CAST(value.double_value AS INT64)) FROM UNNEST(event_params) WHERE key='level') AS level,
          ROW_NUMBER() OVER (PARTITION BY user_pseudo_id ORDER BY event_timestamp DESC) AS rn
        FROM ${T} WHERE ${SUF_FRESH} ${PLAT} ${CAMPAIGN_ONLY} AND event_name='level_start'
          AND (SELECT COALESCE(value.int_value, CAST(value.double_value AS INT64)) FROM UNNEST(event_params) WHERE key='level') IS NOT NULL
      ) WHERE rn=1 ),
    ufirst AS (
      SELECT user_pseudo_id,
        (SELECT COALESCE(value.int_value, CAST(value.double_value AS INT64)) FROM UNNEST(event_params) WHERE key='level') AS level,
        MIN(PARSE_DATE('%Y%m%d', event_date)) AS first_date
      FROM ${T} WHERE ${SUF_FRESH} ${PLAT} ${CAMPAIGN_ONLY} AND event_name='level_start'
        AND (SELECT COALESCE(value.int_value, CAST(value.double_value AS INT64)) FROM UNNEST(event_params) WHERE key='level') IS NOT NULL
      GROUP BY 1,2 ),
    elig AS (
      SELECT level, COUNT(DISTINCT user_pseudo_id) AS elig3d FROM ufirst
      WHERE first_date <= DATE_SUB((SELECT m FROM mx), INTERVAL 3 DAY) GROUP BY level ),
    lost AS (
      SELECT l.level, COUNT(DISTINCT l.user_pseudo_id) AS lost3d
      FROM llevel l JOIN ulast u USING (user_pseudo_id)
      WHERE u.last_date <= DATE_SUB((SELECT m FROM mx), INTERVAL 3 DAY) GROUP BY l.level )
    SELECT COALESCE(e.level, lo.level) AS level,
      COALESCE(e.elig3d, 0) AS elig3d, COALESCE(lo.lost3d, 0) AS lost3d,
      ROUND(100*SAFE_DIVIDE(lo.lost3d, e.elig3d), 1) AS churn3dPct
    FROM elig e FULL OUTER JOIN lost lo ON e.level = lo.level
    WHERE COALESCE(e.level, lo.level) IS NOT NULL ORDER BY level`);
  const lost3dMap = {}, churn3dMap = {}, elig3dMap = {};
  churn3dRows.forEach((c) => { lost3dMap[n(c.level)] = n(c.lost3d); churn3dMap[n(c.level)] = n(c.churn3dPct); elig3dMap[n(c.level)] = n(c.elig3d); });

  const dailyRows = bq(`
    SELECT
      FORMAT_DATE('%Y-%m-%d', PARSE_DATE('%Y%m%d', event_date)) AS date,
      COUNT(DISTINCT user_pseudo_id) AS dau,
      COUNT(DISTINCT IF(event_name='first_open', user_pseudo_id, NULL)) AS newUsers,
      ROUND(SUM(IF(event_name='ad_impression', (SELECT COALESCE(value.double_value, value.float_value, CAST(COALESCE(value.int_value, CAST(value.double_value AS INT64)) AS FLOAT64)) FROM UNNEST(event_params) WHERE key='value'), 0)), 2) AS revenue
    FROM ${T} WHERE ${SUF} ${PLAT}
    GROUP BY date ORDER BY date`);

  const kpiRows = bq(`
    SELECT
      COUNT(DISTINCT user_pseudo_id) AS mau,
      COUNT(DISTINCT IF(event_name='first_open', user_pseudo_id, NULL)) AS installs,
      COUNTIF(event_name='session_start') AS sessions,
      COUNTIF(event_name='ad_impression') AS adImpressions,
      ROUND(SUM(IF(event_name='ad_impression', (SELECT COALESCE(value.double_value, value.float_value, CAST(COALESCE(value.int_value, CAST(value.double_value AS INT64)) AS FLOAT64)) FROM UNNEST(event_params) WHERE key='value'), 0)), 2) AS revenueUSD,
      ROUND(SUM(IF(event_name='user_engagement', (SELECT COALESCE(value.int_value, CAST(value.double_value AS INT64)) FROM UNNEST(event_params) WHERE key='engagement_time_msec'), 0))/1000/60/NULLIF(COUNTIF(event_name='session_start'),0), 2) AS avgSessionMin
    FROM ${T} WHERE ${SUF} ${PLAT}`);

  const retRows = bq(`
    WITH cohort AS (
      SELECT user_pseudo_id, MIN(PARSE_DATE('%Y%m%d', event_date)) AS d0
      FROM ${T} WHERE ${SUF} ${PLAT} AND event_name='first_open' GROUP BY 1 ),
    act AS ( SELECT DISTINCT user_pseudo_id, PARSE_DATE('%Y%m%d', event_date) AS d FROM ${T} WHERE ${SUF} ${PLAT} ),
    mx AS ( SELECT MAX(PARSE_DATE('%Y%m%d', event_date)) AS m FROM ${T} WHERE ${SUF} ${PLAT} )
    SELECT
      ROUND(100*SAFE_DIVIDE(COUNT(DISTINCT IF(DATE_DIFF(a.d,c.d0,DAY)=1,  c.user_pseudo_id, NULL)), COUNT(DISTINCT IF(c.d0 <= DATE_SUB((SELECT m FROM mx), INTERVAL 1  DAY), c.user_pseudo_id, NULL))),1) AS d1,
      ROUND(100*SAFE_DIVIDE(COUNT(DISTINCT IF(DATE_DIFF(a.d,c.d0,DAY)=7,  c.user_pseudo_id, NULL)), COUNT(DISTINCT IF(c.d0 <= DATE_SUB((SELECT m FROM mx), INTERVAL 7  DAY), c.user_pseudo_id, NULL))),1) AS d7,
      ROUND(100*SAFE_DIVIDE(COUNT(DISTINCT IF(DATE_DIFF(a.d,c.d0,DAY)=30, c.user_pseudo_id, NULL)), COUNT(DISTINCT IF(c.d0 <= DATE_SUB((SELECT m FROM mx), INTERVAL 30 DAY), c.user_pseudo_id, NULL))),1) AS d30
    FROM cohort c LEFT JOIN act a USING (user_pseudo_id)`);

  const adRows = bq(`
    SELECT
      COUNTIF(event_name='interstitial_shown') AS imp_inter,
      COUNTIF(event_name='banner_shown')       AS imp_banner,
      COUNTIF(event_name='rewarded_completed') AS imp_rewarded,
      COUNTIF(event_name='hint_earned')        AS rw_clue,
      COUNTIF(event_name='star_refill')        AS rw_heart,
      ROUND(SUM(IF(event_name='ad_impression' AND (SELECT value.string_value FROM UNNEST(event_params) WHERE key='ad_format') LIKE '%nter%', (SELECT COALESCE(value.double_value, value.float_value, CAST(COALESCE(value.int_value, CAST(value.double_value AS INT64)) AS FLOAT64)) FROM UNNEST(event_params) WHERE key='value'),0)),2) AS rev_inter,
      ROUND(SUM(IF(event_name='ad_impression' AND (SELECT value.string_value FROM UNNEST(event_params) WHERE key='ad_format') LIKE '%ewarded%', (SELECT COALESCE(value.double_value, value.float_value, CAST(COALESCE(value.int_value, CAST(value.double_value AS INT64)) AS FLOAT64)) FROM UNNEST(event_params) WHERE key='value'),0)),2) AS rev_rewarded,
      ROUND(SUM(IF(event_name='ad_impression' AND (SELECT value.string_value FROM UNNEST(event_params) WHERE key='ad_format') LIKE '%anner%', (SELECT COALESCE(value.double_value, value.float_value, CAST(COALESCE(value.int_value, CAST(value.double_value AS INT64)) AS FLOAT64)) FROM UNNEST(event_params) WHERE key='value'),0)),2) AS rev_banner
    FROM ${T} WHERE ${SUF} ${PLAT}`);

  const k = kpiRows[0] || {}, r = retRows[0] || {}, a = adRows[0] || {};
  const daily = dailyRows.map((d) => ({ date: d.date, dau: n(d.dau), newUsers: n(d.newUsers), revenue: n(d.revenue) }));
  const dau = daily.length ? daily[daily.length - 1].dau : 0;
  return {
    kpis: {
      revenue30d: n(k.revenueUSD),
      // TRUE ARPDAU = revenue / sum of daily DAU. The old revenue/MAU figure (0.88 vs real 0.48)
      // overstated by ~2x and fed a wrong number into every cross-game comparison.
      arpdau: (() => { const dd = daily.reduce((a, d) => a + d.dau, 0); return dd ? Math.round((n(k.revenueUSD) / dd) * 100) / 100 : 0; })(),
      revPerMau: n(k.mau) ? Math.round((n(k.revenueUSD) / n(k.mau)) * 100) / 100 : 0,
      dau, mau: n(k.mau), installs30d: n(k.installs),
      d1: n(r.d1), d7: n(r.d7), d30: n(r.d30),
      adImpressions: n(k.adImpressions), avgSessionMin: n(k.avgSessionMin),
      dailyRate: null, medianStreak: null,   // TMO-specific cards stay "awaiting data" until those events have volume
    },
    daily,
    retention: { d1: n(r.d1), d7: n(r.d7), d30: n(r.d30) },
    revByFormat: { interstitial: n(a.rev_inter), rewarded: n(a.rev_rewarded), banner: n(a.rev_banner) },
    adImps: { interstitial: n(a.imp_inter), rewarded: n(a.imp_rewarded), banner: n(a.imp_banner) },
    ecpm: {
      interstitial: ecpmOf(n(a.rev_inter), n(a.imp_inter)),
      rewarded: ecpmOf(n(a.rev_rewarded), n(a.imp_rewarded)),
      banner: ecpmOf(n(a.rev_banner), n(a.imp_banner)),
    },
    rewarded: { clue: n(a.rw_clue), heart: n(a.rw_heart) },
    levels: levelsRows.map((l) => ({
      id: n(l.level), starts: n(l.starts), completes: n(l.completes), fails: n(l.fails), completionRate: n(l.completionRate),
      avgSolveSec: durMap[n(l.level)] || null, churnPct: n(l.churnPct),
      churn3dPct: churn3dMap[n(l.level)] || 0, lost3d: lost3dMap[n(l.level)] || 0, elig3d: elig3dMap[n(l.level)] || 0,
    })),
    builds: [],   // per-app-version scoping arrives once TMO has store traffic worth splitting
  };
}

console.log('Querying all users…');   const all = buildData('');
console.log('Querying Android…');      const android = buildData("AND platform = 'ANDROID'");
console.log('Querying iOS…');          const ios = buildData("AND platform = 'IOS'");

// dailyLevels — {date: {level: distinct starts}} for the client-side custom-range churn (no query cost).
console.log('Querying daily level starts…');
const dlRows = bq(`
  SELECT FORMAT_DATE('%Y-%m-%d', PARSE_DATE('%Y%m%d', event_date)) AS date,
    (SELECT COALESCE(value.int_value, CAST(value.double_value AS INT64)) FROM UNNEST(event_params) WHERE key='level') AS level,
    COUNT(DISTINCT user_pseudo_id) AS starts
  FROM ${T} WHERE ${SUF} ${CAMPAIGN_ONLY} AND event_name='level_start'
    AND (SELECT COALESCE(value.int_value, CAST(value.double_value AS INT64)) FROM UNNEST(event_params) WHERE key='level') IS NOT NULL
  GROUP BY date, level`);
const dailyLevels = {};
dlRows.forEach((r) => { (dailyLevels[r.date] = dailyLevels[r.date] || {})[n(r.level)] = n(r.starts); });

const data = {
  generatedAt: new Date().toISOString(),
  project: PROJECT,
  source: 'bigquery',
  days: DAYS,
  ...all,
  dailyLevels,
  platforms: { android, ios },
};

console.log(`\n  installs ${data.kpis.installs30d} · DAU ${data.kpis.dau} · MAU ${data.kpis.mau} · revenue $${data.kpis.revenue30d}`);
console.log(`  levels with data: ${data.levels.length} · days: ${data.daily.length} · android MAU ${android.kpis.mau} · ios MAU ${ios.kpis.mau}`);
if (!data.daily.length) console.log('  ⚠ no rows yet — streaming starts right after linking; daily tables land the next day.');

if (dry) { console.log('\n--dry: not writing.'); process.exit(0); }

const outDir = join(REPO_DIR, 'admin', 'wormmaze-data');
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
const file = join(outDir, 'analytics.js');
const banner = '/** Worm Maze — analytics, generated by scripts/build-wormmaze-analytics.mjs from BigQuery (' + DATASET + '). Do not edit by hand. */\n';
writeFileSync(file, banner + 'window.WORMMAZE_ANALYTICS = ' + JSON.stringify(data, null, 2) + ';\n');
console.log('✓ wrote ' + file + '\n  Now commit + push arrowadmin to deploy.');
reportQueryCost(PROJECT);
