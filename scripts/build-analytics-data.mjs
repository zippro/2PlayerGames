// Build the analytics dashboard's data file from the Firebase Analytics → BigQuery export.
//
// The dashboard (arrowadmin/dashboard/index.html) reads ONE global, window.ARROW_DATA, from
// dashboard/data.js. This script runs the BigQuery queries and writes that file in the exact shape
// the UI expects (KPIs, daily series, per-level funnel/churn, retention, ad metrics).
//
// PREREQUISITES (one-time):
//   1. Firebase console → Project settings → Integrations → BigQuery → Link  (enable "Streaming"
//      too if you want same-day/intraday numbers). Data flows from link time forward — no backfill.
//   2. Google Cloud SDK installed and signed in:  gcloud auth login  &&  gcloud config set project arrow-sort-out
//      (the SDK ships the `bq` CLI this script uses; the signed-in account needs BigQuery access.)
//
// Usage:
//   node scripts/build-analytics-data.mjs                 # last 30 days → write + push dashboard/data.js
//   node scripts/build-analytics-data.mjs --days 7        # last 7 days
//   node scripts/build-analytics-data.mjs --dataset analytics_123456789   # skip auto-detect
//   node scripts/build-analytics-data.mjs --dry           # query + print summary, do NOT write/push
//   node scripts/build-analytics-data.mjs --no-push       # write data.js but don't commit/push
//
// LIVE REVENUE (no app update needed): set your AppLovin MAX Report Key (MAX dashboard → Account →
// Keys → Report Key) and revenue / eCPM / impressions come straight from MAX — accurate, not
// dependent on the app sending events:
//   ARROW_MAX_REPORT_KEY='your-report-key' node scripts/build-analytics-data.mjs
//   …add --package com.arrow.sortout if your MAX account has more than one app.
//
// NOTE: revenue/ad-format/retention queries assume GA4's standard ad_impression + first_open events.
// Verify the numbers against the Firebase console on the first run and tell me if any need tuning.
import { existsSync, writeFileSync } from 'fs';
import { execSync, execFileSync } from 'child_process';
import { homedir } from 'os';
import { join } from 'path';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const PROJECT = process.env.ARROW_BQ_PROJECT || 'arrow-sort-out';
const DAYS = parseInt(opt('days', '30'), 10) || 30;
const MAX_GB = parseFloat(opt('max-gb', '5')) || 5;             // hard per-query cost cap (BigQuery refuses to scan more)
const MAX_KEY = process.env.ARROW_MAX_REPORT_KEY || opt('max-key', '');   // AppLovin MAX Report Key → live revenue
const MAX_PACKAGE = process.env.ARROW_MAX_PACKAGE || opt('package', 'com.arrow.sortout');  // Arrow-only by default; --package all = whole MAX account
const dry = argv.includes('--dry');
const noPush = argv.includes('--no-push');
const REPO_DIR = process.env.ARROWADMIN_DIR || join(homedir(), 'arrowadmin');

// ── bq plumbing ──
function haveBq() { try { execSync('bq version', { stdio: 'ignore' }); return true; } catch { return false; } }
const MAX_BYTES = Math.round(MAX_GB * 1024 * 1024 * 1024);
function bq(sql) {
  // --maximum_bytes_billed HARD-caps each query: BigQuery REFUSES (errors) rather than scanning more,
  // so a query can never cost more than MAX_GB × $6.25/TB (≈ $0.03 at 5 GB). Real small-game scans are
  // KB–MB and fall under the 1 TB/month free tier anyway → effectively $0. Raise with --max-gb if needed.
  // execFileSync (no shell) so backticks / newlines / quotes in the SQL pass through literally.
  const out = execFileSync('bq', [
    'query', `--project_id=${PROJECT}`, '--use_legacy_sql=false', '--format=json',
    '--quiet', '--max_rows=100000', `--maximum_bytes_billed=${MAX_BYTES}`, sql,
  ], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return JSON.parse(out || '[]');
}
function detectDataset() {
  const cli = opt('dataset', process.env.ARROW_BQ_DATASET);
  if (cli) return cli;
  const rows = JSON.parse(execSync(`bq ls --project_id=${PROJECT} --datasets --format=json --max_results=1000`, { encoding: 'utf8' }) || '[]');
  const ds = rows.map((r) => (r.datasetReference && r.datasetReference.datasetId) || '').filter((id) => /^analytics_\d+$/.test(id));
  if (!ds.length) throw new Error('no analytics_* dataset found in ' + PROJECT + ' — is the Firebase→BigQuery export linked yet? (data appears the day AFTER linking)');
  return ds.sort().pop();
}

if (!haveBq()) {
  console.error('✗ the `bq` CLI is not installed / not on PATH.');
  console.error('  Install the Google Cloud SDK, then:  gcloud auth login  &&  gcloud config set project ' + PROJECT);
  console.error('  https://cloud.google.com/sdk/docs/install');
  process.exit(1);
}

const DATASET = detectDataset();
const T = `\`${PROJECT}.${DATASET}.events_*\``;            // daily tables (events_YYYYMMDD)
// Explicit date range overrides the rolling window: --from YYYYMMDD --to YYYYMMDD (dashes ok).
const FROM = (opt('from', '') || '').replace(/-/g, '');
const TO = (opt('to', '') || '').replace(/-/g, '');
const RANGE = FROM && TO;
// date window as _TABLE_SUFFIX bounds (YYYYMMDD). Include intraday too via a UNION-friendly wildcard.
const SUF = RANGE
  ? `_TABLE_SUFFIX BETWEEN '${FROM}' AND '${TO}'`
  : `_TABLE_SUFFIX BETWEEN FORMAT_DATE('%Y%m%d', DATE_SUB(CURRENT_DATE(), INTERVAL ${DAYS} DAY)) AND FORMAT_DATE('%Y%m%d', CURRENT_DATE())`;
// Fresh variant (lower bound only): "intraday_YYYYMMDD" sorts AFTER any digit suffix, so >= keeps
// today's partial (intraday) table too. Used for the 3-day-churn window, where an up-to-the-minute
// "now" is what decides who has truly been gone 3 days. The daily-only SUF stays for the time-series
// charts (so today's partial day can't dip the DAU/revenue line). For an explicit range we bound it
// to [from,to] so the churn is measured strictly within the chosen window.
const SUF_FRESH = RANGE
  ? `_TABLE_SUFFIX BETWEEN '${FROM}' AND '${TO}'`
  : `_TABLE_SUFFIX >= FORMAT_DATE('%Y%m%d', DATE_SUB(CURRENT_DATE(), INTERVAL ${DAYS} DAY))`;
console.log(RANGE ? `Dataset ${DATASET} · ${FROM}–${TO} · project ${PROJECT}` : `Dataset ${DATASET} · last ${DAYS} days · project ${PROJECT}`);

// ── queries — wrapped in buildData(PLAT) so we run the SAME set per platform.
//    PLAT = '' (everyone) | "AND platform = 'ANDROID'" | "AND platform = 'IOS'".  `platform` is the
//    top-level Firebase-export column (ANDROID / IOS). Returns the dashboard-shaped object. ──
const n = (v) => Number(v || 0);
const ecpm = (rev, imp) => imp ? Math.round((rev / imp) * 1000 * 100) / 100 : 0;
function buildData(PLAT) {
  // starts/completes = DISTINCT PLAYERS (a true "players reached each level" funnel — matches the
  // dashboard label; event counts would double-count restarts and distort churn). fails = attempts.
  const levelsRows = bq(`
    WITH per_level AS (
      SELECT (SELECT value.int_value FROM UNNEST(event_params) WHERE key='level') AS level,
        COUNT(DISTINCT IF(event_name='level_start',    user_pseudo_id, NULL)) AS starts,
        COUNT(DISTINCT IF(event_name='level_complete', user_pseudo_id, NULL)) AS completes,
        COUNTIF(event_name='level_fail') AS fails
      FROM ${T}
      WHERE ${SUF} ${PLAT} AND event_name IN ('level_start','level_complete','level_fail')
      GROUP BY level )
    SELECT level, starts, completes, fails,
      ROUND(100*SAFE_DIVIDE(completes, starts), 1) AS completionRate,
      -- GREATEST(0,…): a "negative churn" (more players on the next level than this one) is just
      -- low-volume sampling noise; clamp it so the churn line/table never shows nonsense.
      GREATEST(0, ROUND(100*(1 - SAFE_DIVIDE(LEAD(starts) OVER (ORDER BY level), starts)), 1)) AS churnPct
    FROM per_level WHERE level IS NOT NULL ORDER BY level`);

  // Median play duration per level — derived from each player's level_start → level_complete gap
  // (the app logs no duration param). Capped at 30 min to drop backgrounded/idle outliers.
  const durRows = bq(`
    WITH lv AS (
      SELECT user_pseudo_id, event_name, event_timestamp,
        (SELECT value.int_value FROM UNNEST(event_params) WHERE key='level') AS level
      FROM ${T} WHERE ${SUF} ${PLAT} AND event_name IN ('level_start','level_complete') ),
    s AS (SELECT user_pseudo_id, level, MIN(event_timestamp) t FROM lv WHERE event_name='level_start'    GROUP BY 1,2),
    c AS (SELECT user_pseudo_id, level, MIN(event_timestamp) t FROM lv WHERE event_name='level_complete' GROUP BY 1,2)
    SELECT s.level, APPROX_QUANTILES((c.t - s.t)/1e6, 100)[OFFSET(50)] AS med
    FROM s JOIN c USING (user_pseudo_id, level)
    WHERE c.t > s.t AND (c.t - s.t) < 1800e6 GROUP BY s.level`);
  const durMap = {};
  durRows.forEach((d) => { durMap[n(d.level)] = Math.round(n(d.med)); });

  // ── 3-day churn: players who reached a level and NEVER came back within 3 days ──
  // This is the "graveyard level" metric (different from step-churn = drop to the next level). A
  // player is counted as lost-at-L if their LAST level_start was L and they've had NO activity of
  // any kind for 3+ days (last_date ≤ maxDay − 3). Denominator = players who reached L with a fair
  // 3-day observation window (first reached L on a day ≤ maxDay − 3), so recent arrivals who simply
  // haven't had 3 days yet don't deflate the rate. lost3d = absolute count who quit for good here.
  const churn3dRows = bq(`
    WITH mx AS (SELECT MAX(PARSE_DATE('%Y%m%d', event_date)) m FROM ${T} WHERE ${SUF_FRESH} ${PLAT}),
    ulast AS (
      SELECT user_pseudo_id, MAX(PARSE_DATE('%Y%m%d', event_date)) AS last_date
      FROM ${T} WHERE ${SUF_FRESH} ${PLAT} GROUP BY 1 ),
    llevel AS (
      SELECT user_pseudo_id, level FROM (
        SELECT user_pseudo_id,
          (SELECT value.int_value FROM UNNEST(event_params) WHERE key='level') AS level,
          ROW_NUMBER() OVER (PARTITION BY user_pseudo_id ORDER BY event_timestamp DESC) AS rn
        FROM ${T} WHERE ${SUF_FRESH} ${PLAT} AND event_name='level_start'
          AND (SELECT value.int_value FROM UNNEST(event_params) WHERE key='level') IS NOT NULL
      ) WHERE rn=1 ),
    ufirst AS (
      SELECT user_pseudo_id,
        (SELECT value.int_value FROM UNNEST(event_params) WHERE key='level') AS level,
        MIN(PARSE_DATE('%Y%m%d', event_date)) AS first_date
      FROM ${T} WHERE ${SUF_FRESH} ${PLAT} AND event_name='level_start'
        AND (SELECT value.int_value FROM UNNEST(event_params) WHERE key='level') IS NOT NULL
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
      COUNTIF(event_name='session_start') AS sessions,
      ROUND(SUM(IF(event_name='ad_impression', (SELECT COALESCE(value.double_value, value.float_value, CAST(value.int_value AS FLOAT64)) FROM UNNEST(event_params) WHERE key='value'), 0)), 2) AS revenue
    FROM ${T} WHERE ${SUF} ${PLAT}
    GROUP BY date ORDER BY date`);

  const kpiRows = bq(`
    SELECT
      COUNT(DISTINCT user_pseudo_id) AS mau,
      COUNT(DISTINCT IF(event_name='first_open', user_pseudo_id, NULL)) AS installs,
      COUNTIF(event_name='session_start') AS sessions,
      COUNTIF(event_name='ad_impression') AS adImpressions,
      ROUND(SUM(IF(event_name='ad_impression', (SELECT COALESCE(value.double_value, value.float_value, CAST(value.int_value AS FLOAT64)) FROM UNNEST(event_params) WHERE key='value'), 0)), 2) AS revenueUSD,
      ROUND(SUM(IF(event_name='user_engagement', (SELECT value.int_value FROM UNNEST(event_params) WHERE key='engagement_time_msec'), 0))/1000/60/NULLIF(COUNTIF(event_name='session_start'),0), 2) AS avgSessionMin
    FROM ${T} WHERE ${SUF} ${PLAT}`);

  // Retention = returners on exactly day N ÷ cohorts OLD ENOUGH to have a day N (d0 ≤ maxDay − N).
  // Dividing by ALL signups (incl. users who installed < N days ago and can't have returned yet)
  // artificially near-zeros D7/D30 on a short window — the fix for the "D7 0.2%" artifact.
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
      COUNTIF(event_name='rewarded_offered')   AS rewardedOffered,
      COUNTIF(event_name='clue_used')          AS rw_clue,
      COUNTIF(event_name='heart_refill')       AS rw_heart,
      ROUND(SUM(IF(event_name='ad_impression' AND (SELECT value.string_value FROM UNNEST(event_params) WHERE key='ad_format') LIKE '%nter%', (SELECT COALESCE(value.double_value, value.float_value, CAST(value.int_value AS FLOAT64)) FROM UNNEST(event_params) WHERE key='value'),0)),2) AS rev_inter,
      ROUND(SUM(IF(event_name='ad_impression' AND (SELECT value.string_value FROM UNNEST(event_params) WHERE key='ad_format') LIKE '%ewarded%', (SELECT COALESCE(value.double_value, value.float_value, CAST(value.int_value AS FLOAT64)) FROM UNNEST(event_params) WHERE key='value'),0)),2) AS rev_rewarded,
      ROUND(SUM(IF(event_name='ad_impression' AND (SELECT value.string_value FROM UNNEST(event_params) WHERE key='ad_format') LIKE '%anner%', (SELECT COALESCE(value.double_value, value.float_value, CAST(value.int_value AS FLOAT64)) FROM UNNEST(event_params) WHERE key='value'),0)),2) AS rev_banner
    FROM ${T} WHERE ${SUF} ${PLAT}`);

  const k = kpiRows[0] || {}, r = retRows[0] || {}, a = adRows[0] || {};
  const daily = dailyRows.map((d) => ({ date: d.date, dau: n(d.dau), newUsers: n(d.newUsers), sessions: n(d.sessions), revenue: n(d.revenue) }));
  const dau = daily.length ? daily[daily.length - 1].dau : 0;
  return {
    kpis: {
      revenueUSD: n(k.revenueUSD), dau, mau: n(k.mau),
      arpdau: dau ? Math.round((n(k.revenueUSD) / Math.max(1, n(k.mau))) * 100) / 100 : 0,
      retentionD1: n(r.d1), retentionD7: n(r.d7), retentionD30: n(r.d30),
      sessions: n(k.sessions), avgSessionMin: n(k.avgSessionMin), adImpressions: n(k.adImpressions), installs: n(k.installs),
    },
    daily,
    levels: levelsRows.map((l) => ({ level: n(l.level), starts: n(l.starts), completes: n(l.completes), fails: n(l.fails), completionRate: n(l.completionRate), churnPct: n(l.churnPct), avgDurationSec: durMap[n(l.level)] || 0, lost3d: lost3dMap[n(l.level)] || 0, churn3dPct: churn3dMap[n(l.level)] || 0, elig3d: elig3dMap[n(l.level)] || 0 })),
    revenueByFormat: { interstitial: n(a.rev_inter), rewarded: n(a.rev_rewarded), banner: n(a.rev_banner) },
    adMetrics: {
      ecpm: { interstitial: ecpm(n(a.rev_inter), n(a.imp_inter)), rewarded: ecpm(n(a.rev_rewarded), n(a.imp_rewarded)), banner: ecpm(n(a.rev_banner), n(a.imp_banner)) },
      impressions: { interstitial: n(a.imp_inter), rewarded: n(a.imp_rewarded), banner: n(a.imp_banner) },
      rewardedOffered: n(a.rewardedOffered),
      rewardedCompletionRate: n(a.rewardedOffered) ? Math.round((n(a.imp_rewarded) / n(a.rewardedOffered)) * 1000) / 10 : 0,
      rewardedBreakdown: { clue: n(a.rw_clue), heart_refill: n(a.rw_heart) },
    },
  };
}

console.log('Querying all users…');   const all = buildData('');
console.log('Querying Android…');      const android = buildData("AND platform = 'ANDROID'");
console.log('Querying iOS…');          const ios = buildData("AND platform = 'IOS'");

// ── per-DAY per-LEVEL starts → powers the dashboard's date-range picker WITHOUT any live queries.
//    One small scan per build (level_start only, capped like every query); the picker sums these
//    client-side for any chosen [from,to], so checking data costs $0. Stored compactly (only non-zero,
//    all-platforms) to keep data.js small. Shape: { 'YYYY-MM-DD': { level: distinctStarts } }. ──
console.log('Querying daily per-level starts (date-range picker source)…');
const dlRows = bq(`
  SELECT FORMAT_DATE('%Y-%m-%d', PARSE_DATE('%Y%m%d', event_date)) AS date,
    (SELECT value.int_value FROM UNNEST(event_params) WHERE key='level') AS level,
    COUNT(DISTINCT user_pseudo_id) AS starts
  FROM ${T} WHERE ${SUF} AND event_name='level_start'
    AND (SELECT value.int_value FROM UNNEST(event_params) WHERE key='level') IS NOT NULL
  GROUP BY date, level`);
const dailyLevels = {};
for (const row of dlRows) { const st = n(row.starts); if (!st) continue; (dailyLevels[row.date] = dailyLevels[row.date] || {})[n(row.level)] = st; }

// ── per-BUILD level data (grouped by app_info.version) so the dashboard can isolate "this build
//    only" — e.g. did changing level 7 in the latest build improve its churn vs the prior build?
//    Only builds that actually logged level events appear (pre-analytics-fix builds logged none).
//    Three grouped queries (funnel / duration / meta), pivoted per version in JS. ──
console.log('Querying per-build level data…');
const buildFunnel = bq(`
  SELECT app_info.version AS version,
    (SELECT value.int_value FROM UNNEST(event_params) WHERE key='level') AS level,
    COUNT(DISTINCT IF(event_name='level_start',    user_pseudo_id, NULL)) AS starts,
    COUNT(DISTINCT IF(event_name='level_complete', user_pseudo_id, NULL)) AS completes,
    COUNTIF(event_name='level_fail') AS fails
  FROM ${T} WHERE ${SUF} AND event_name IN ('level_start','level_complete','level_fail')
  GROUP BY version, level`);
const buildDur = bq(`
  WITH lv AS (
    SELECT user_pseudo_id, app_info.version AS version, event_name, event_timestamp,
      (SELECT value.int_value FROM UNNEST(event_params) WHERE key='level') AS level
    FROM ${T} WHERE ${SUF} AND event_name IN ('level_start','level_complete') ),
  s AS (SELECT user_pseudo_id, version, level, MIN(event_timestamp) t FROM lv WHERE event_name='level_start'    GROUP BY 1,2,3),
  c AS (SELECT user_pseudo_id, version, level, MIN(event_timestamp) t FROM lv WHERE event_name='level_complete' GROUP BY 1,2,3)
  SELECT s.version, s.level, APPROX_QUANTILES((c.t - s.t)/1e6, 100)[OFFSET(50)] AS med
  FROM s JOIN c USING (user_pseudo_id, version, level)
  WHERE c.t > s.t AND (c.t - s.t) < 1800e6 GROUP BY s.version, s.level`);
const buildMeta = bq(`
  SELECT app_info.version AS version, MIN(event_date) AS firstSeen, MAX(event_date) AS lastSeen,
    COUNT(DISTINCT user_pseudo_id) AS users,
    COUNT(DISTINCT IF(event_name='first_open', user_pseudo_id, NULL)) AS installs,
    COUNTIF(event_name='level_start') AS lstarts
  FROM ${T} WHERE ${SUF} GROUP BY version`);

const fmtDay = (s) => (s ? `${String(s).slice(0, 4)}-${String(s).slice(4, 6)}-${String(s).slice(6, 8)}` : '');
const durByVL = {};
buildDur.forEach((d) => { durByVL[`${d.version}|${n(d.level)}`] = Math.round(n(d.med)); });
const byVer = {};
buildFunnel.forEach((r) => {
  if (!r.version || r.level == null) return;
  (byVer[r.version] = byVer[r.version] || []).push({
    level: n(r.level), starts: n(r.starts), completes: n(r.completes), fails: n(r.fails),
    completionRate: n(r.starts) ? Math.round((1000 * n(r.completes)) / n(r.starts)) / 10 : 0,
    avgDurationSec: durByVL[`${r.version}|${n(r.level)}`] || 0,
  });
});
const builds = buildMeta
  .filter((m) => n(m.lstarts) > 0 && n(m.users) >= 3)   // only builds that actually logged level events
  .map((m) => {
    // starts >= 2 cuts single-player deep-level noise (stray high-level taps / marketing preview).
    const lv = (byVer[m.version] || []).filter((x) => x.starts >= 2).sort((a, b) => a.level - b.level);
    for (let i = 0; i < lv.length; i++) {                // churn = drop to the NEXT level within this build
      const nx = lv[i + 1];
      lv[i].churnPct = nx && lv[i].starts ? Math.max(0, Math.round(1000 * (1 - nx.starts / lv[i].starts)) / 10) : 0;
    }
    return { version: m.version, firstSeen: fmtDay(m.firstSeen), lastSeen: fmtDay(m.lastSeen), users: n(m.users), installs: n(m.installs), levels: lv };
  })
  .sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : a.lastSeen > b.lastSeen ? -1 : (a.version < b.version ? 1 : -1)));
console.log(`  builds with level data: ${builds.map((b) => b.version + '(' + b.users + 'u)').join(', ') || 'none'}`);

// ── live revenue from AppLovin MAX Reporting API (no app update needed — MAX already has every
//    impression server-side). Overrides the revenue fields; engagement/levels stay from BigQuery. ──
const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
async function applyMaxRevenue(data) {
  if (!MAX_KEY) { console.log('  (no MAX key → revenue from BigQuery ad_impression only; pass --max-key or set ARROW_MAX_REPORT_KEY for live AppLovin revenue)'); return; }
  const today = new Date(), end = today.toISOString().slice(0, 10);
  const start = new Date(today.getTime() - DAYS * 864e5).toISOString().slice(0, 10);
  let rows;
  try {
    const qs = new URLSearchParams({ api_key: MAX_KEY, start, end, format: 'json', columns: 'day,ad_format,country,impressions,estimated_revenue' });
    if (MAX_PACKAGE && MAX_PACKAGE !== 'all') qs.set('filter_package_name', MAX_PACKAGE);
    const res = await fetch('https://r.applovin.com/maxReport?' + qs.toString());
    const text = await res.text();
    if (!res.ok) throw new Error('HTTP ' + res.status + ' — ' + text.slice(0, 180));
    const json = JSON.parse(text);
    rows = json.results || json.ad_revenue_report || (Array.isArray(json) ? json : []);
  } catch (e) { console.log('  ⚠ MAX revenue fetch failed (' + (e.message || e) + ') — keeping BigQuery revenue'); return; }
  if (argv.includes('--max-debug') && rows[0]) console.log('  MAX sample row: ' + JSON.stringify(rows[0]));
  if (!rows.length) { console.log('  ⚠ MAX returned 0 rows for ' + start + '…' + end + (MAX_PACKAGE ? ' (package ' + MAX_PACKAGE + ')' : '') + ' — check the report key / package filter'); return; }
  const fmtOf = (s) => { s = String(s || '').toLowerCase(); return s.includes('inter') ? 'interstitial' : s.includes('reward') ? 'rewarded' : (s.includes('banner') || s.includes('mrec')) ? 'banner' : 'interstitial'; };
  const byDay = {}, rev = { interstitial: 0, rewarded: 0, banner: 0 }, imp = { interstitial: 0, rewarded: 0, banner: 0 };
  let totRev = 0, totImp = 0;
  for (const row of rows) {
    const rv = Number(row.estimated_revenue || row.revenue || 0), im = Number(row.impressions || 0);
    const day = String(row.day || row.date || '').slice(0, 10), f = fmtOf(row.ad_format || row.ad_type);
    totRev += rv; totImp += im; if (day) byDay[day] = (byDay[day] || 0) + rv; rev[f] += rv; imp[f] += im;
  }
  const ecpm = (rv, im) => im ? Math.round((rv / im) * 1000 * 100) / 100 : 0;
  data.kpis.revenueUSD = r2(totRev);
  data.kpis.adImpressions = totImp;
  data.kpis.arpdau = data.kpis.mau ? r2(totRev / data.kpis.mau) : 0;
  data.revenueByFormat = { interstitial: r2(rev.interstitial), rewarded: r2(rev.rewarded), banner: r2(rev.banner) };
  data.adMetrics.impressions = { interstitial: imp.interstitial, rewarded: imp.rewarded, banner: imp.banner };
  data.adMetrics.ecpm = { interstitial: ecpm(rev.interstitial, imp.interstitial), rewarded: ecpm(rev.rewarded, imp.rewarded), banner: ecpm(rev.banner, imp.banner) };
  const dmap = new Map(data.daily.map((d) => [d.date, d]));
  for (const [day, v] of Object.entries(byDay)) {
    if (dmap.has(day)) dmap.get(day).revenue = r2(v);
    else dmap.set(day, { date: day, dau: 0, newUsers: 0, sessions: 0, revenue: r2(v) });
  }
  data.daily = [...dmap.values()].sort((x, y) => (x.date < y.date ? -1 : 1));
  data.meta.empty = false;
  if (data.daily.length) data.meta.dateRange = `${data.daily[0].date} → ${data.daily[data.daily.length - 1].date}`;
  console.log(`  💰 MAX revenue $${data.kpis.revenueUSD} · ${totImp} impressions · ${Object.keys(byDay).length} days  (inter $${r2(rev.interstitial)} / rew $${r2(rev.rewarded)} / ban $${r2(rev.banner)})`);
}

// ── Push notification stats. Firebase Analytics AUTO-logs these for FCM notifications, so this shows
//    real delivery + engagement with no app change: notification_receive = REACHED (landed on device),
//    notification_open = CLICKED, notification_dismiss = swiped away. Gives the operator the visibility
//    that was missing (why push "felt" dead even though it delivers). ──
console.log('Querying push notification stats…');
const pushRows = bq(`
  SELECT FORMAT_DATE('%Y-%m-%d', PARSE_DATE('%Y%m%d', event_date)) AS date,
    COUNTIF(event_name='notification_receive')  AS received,
    COUNTIF(event_name='notification_open')     AS opened,
    COUNTIF(event_name='notification_dismiss')  AS dismissed
  FROM ${T} WHERE ${SUF} AND event_name IN ('notification_receive','notification_open','notification_dismiss')
  GROUP BY date ORDER BY date`);
const pushDaily = pushRows.map((r) => ({ date: r.date, received: n(r.received), opened: n(r.opened), dismissed: n(r.dismissed) }));
const pushTot = pushDaily.reduce((a, d) => ({ received: a.received + d.received, opened: a.opened + d.opened, dismissed: a.dismissed + d.dismissed }), { received: 0, opened: 0, dismissed: 0 });
const push = { daily: pushDaily, totals: { ...pushTot, ctr: pushTot.received ? Math.round((1000 * pushTot.opened) / pushTot.received) / 10 : 0 } };
console.log(`  push: ${pushTot.received} received · ${pushTot.opened} opened (${push.totals.ctr}% CTR) · ${pushTot.dismissed} dismissed`);

// ── assemble ARROW_DATA — aggregate at the top level (dashboard back-compat) + each platform under
//    .platforms so the dashboard's All / Android / iOS toggle can swap datasets. ──
const daily = all.daily;
const data = {
  meta: { app: 'Arrow Sort Out', appId: 'com.arrow.sortout',
    dateRange: daily.length ? `${daily[0].date} → ${daily[daily.length - 1].date}` : `last ${DAYS} days`,
    generated: new Date().toISOString().slice(0, 16).replace('T', ' '), sample: false, empty: daily.length === 0 },
  ...all,
  platforms: { android, ios },
  dailyLevels,                             // { date: { level: starts } } → client-side date-range churn (no live queries)
  builds,                                  // per-app-version level data (newest first) for the Build filter + comparison
  latestBuild: builds[0] ? builds[0].version : null,
  push,                                    // notification delivery/engagement: {daily[], totals{received,opened,dismissed,ctr}}
};

await applyMaxRevenue(data);   // override revenue with live AppLovin MAX numbers (no app update needed)

console.log(`\n  installs ${data.kpis.installs} · DAU ${data.kpis.dau} · MAU ${data.kpis.mau} · sessions ${data.kpis.sessions}`);
console.log(`  revenue $${data.kpis.revenueUSD} · ad impressions ${data.kpis.adImpressions} · D1 ${data.kpis.retentionD1}% D7 ${data.kpis.retentionD7}%`);
console.log(`  levels with data: ${data.levels.length} · days: ${data.daily.length}`);
if (!data.daily.length) console.log('  ⚠ no rows — the export may have no data yet (it starts the day AFTER you link, unless Streaming is on).');

if (dry) { console.log('\n--dry: not writing.'); process.exit(0); }

// ── write dashboard/data.js into the arrowadmin clone, commit + push ──
if (!existsSync(join(REPO_DIR, 'dashboard'))) { console.error('✗ ' + join(REPO_DIR, 'dashboard') + ' not found — clone zippro/arrowadmin there first (or set ARROWADMIN_DIR).'); process.exit(1); }
const file = join(REPO_DIR, 'dashboard', 'data.js');
const banner = '/** Arrow Sort Out — analytics, generated by scripts/build-analytics-data.mjs from BigQuery (' + DATASET + '). Do not edit by hand. */\n';
writeFileSync(file, banner + 'window.ARROW_DATA = ' + JSON.stringify(data, null, 2) + ';\n');
console.log('\n✓ wrote ' + file);

if (noPush) { console.log('--no-push: not committing.'); process.exit(0); }
try { execSync('git config user.email zippro@gmail.com', { cwd: REPO_DIR }); } catch {}
const stat = execSync('git status --porcelain dashboard/data.js', { cwd: REPO_DIR }).toString().trim();
if (!stat) { console.log('✓ dashboard data unchanged — nothing to push.'); process.exit(0); }
execSync('git add dashboard/data.js', { cwd: REPO_DIR, stdio: 'inherit' });
execSync(`git commit -m ${JSON.stringify('analytics: refresh dashboard data (' + data.meta.dateRange + ')')}`, { cwd: REPO_DIR, stdio: 'inherit' });
execSync('git push origin HEAD:main', { cwd: REPO_DIR, stdio: 'inherit' });
console.log('✓ pushed → Vercel will redeploy the dashboard.');
