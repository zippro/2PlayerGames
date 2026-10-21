#!/usr/bin/env node
// Build the Little Rescue analytics data file from the Firebase Analytics → BigQuery export, in the
// shape little-rescue/admin/analytics.html hydrates from (window.LITTLERESCUE_ANALYTICS). A twin of
// build-wormmaze-analytics.mjs (Little Rescue was forked from Worm Maze and logs the same events),
// plus what makes this game this game — the caged friends on the rescue levels:
//   { generatedAt, project, source:'bigquery', days,
//     kpis:{revenue30d,arpdau,dau,mau,installs30d,d1,d7,d30,adImpressions,avgSessionMin,dailyRate,medianStreak},
//     daily:[{date,revenue,dau,newUsers}], retention:{d1,d7,d30},
//     revByFormat/adImps/ecpm:{interstitial,rewarded,banner},
//     rewarded:{clue,heart_refill,apple_double,free_coins,hint_claim,out_of_stars,time_extend,win_bonus_coins,other}
//       (rewarded_completed counted by its `placement` — src/lib/mobile.js),
//     levels:[{id,starts,completes,fails,completionRate,avgSolveSec,avgMoves,churnPct,churn3dPct,lost3d,elig3d}],
//     rescue:{ events:{rescue,rescueFirst,rescueReward,collectionClaim},
//              funnel:{reachedUsers,clearedUsers,rescuedUsers,firstRescues,completions,completerUsers},
//              coins:{total,onCompletion,claimAmount},
//              byCollection:[{id,name,total,reachedUsers,clearedUsers,rescuers,firstRescues,completers,completions}],
//              byLevel:{[level]:{characterId,collectionId,reachedUsers,clearedUsers,firstRescues}} },
//     builds:[], dailyLevels:{date:{level:starts}}, platforms:{android,ios} }
// Rescue events (ArrowPuzzle.jsx): `rescue` {level,character_id,collection_id,first,completed} on EVERY
// rescue-level clear (paid or not), `rescue_reward` {level,character_id,coins,completed} when a first
// rescue pays, `collection_claim` {amount,collection_id} when it completes a set. level_start /
// level_complete carry no rescue flag — cage levels are joined by level id with src/data/rescueLevels.json,
// friends with characters.json (→ collectionId), sets with collections.json.
// dailyRate / medianStreak / streak / push stay null until those events exist in volume — the page
// keeps those cards dashed ("awaiting data"), which is honest.
//
//   node scripts/build-littlerescue-analytics.mjs             # last 30 days, writes + no push
//   node scripts/build-littlerescue-analytics.mjs --days 14
//   node scripts/build-littlerescue-analytics.mjs --dry       # print, write nothing
//
// The dataset is DETECTED (the analytics_* dataset in the little-rescue-dd5f1 project — today
// analytics_556595551) — never typed in: the Worm Maze property number sat hard-coded in this game's
// scripts once already.
import { existsSync, writeFileSync, mkdirSync, readFileSync } from 'fs';
import { resolveSuffixes, reportQueryCost } from './lib/bq-suffixes.mjs';
import { execSync, execFileSync } from 'child_process';
import { homedir } from 'os';
import { join } from 'path';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
// The Firebase project the game, the admin console and functions/index.js (BQ_PROJECT) all use —
// the old default 'little-rescue' is not this game's project id.
const PROJECT = process.env.LITTLERESCUE_BQ_PROJECT || 'little-rescue-dd5f1';
const DAYS = parseInt(opt('days', '30'), 10) || 30;
const MAX_GB = parseFloat(opt('max-gb', '16')) || 16;   // 5→16 2026-08: the 5 GB cap had been failing this build silently for weeks
const dry = argv.includes('--dry');
const REPO_DIR = process.env.LITTLERESCUE_DIR || join(homedir(), 'little-rescue');
const MAX_BYTES = Math.round(MAX_GB * 1024 * 1024 * 1024);

// ── the game's own rescue content (the console's admin/data copies are synced from these) ──
// Read BEFORE any query, so a missing file fails the build before it spends a byte of BigQuery.
const SRC_DATA = join(REPO_DIR, 'src', 'data');
const readJSON = (f) => JSON.parse(readFileSync(join(SRC_DATA, f), 'utf8'));
const RESCUE_SCHEDULE = readJSON('rescueLevels.json');   // { "12": "cat_lovers_002", … } level → friend
const CHARACTERS = readJSON('characters.json');          // [{ id, name, species, collectionId, … }] the 253 friends
const COLLECTIONS = readJSON('collections.json');        // [{ id, name, total, completionReward }] the 25 sets
const LEVEL_OF = new Map(Object.entries(RESCUE_SCHEDULE).map(([lvl, id]) => [id, parseInt(lvl, 10)]));
const sqlStr = (s) => "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
// Every friend as (cage level, friend, set): joins level_* events to cage levels by level id, and
// rescue_reward (which carries no collection) to its set by character id.
const FRIEND_MAP_SQL = CHARACTERS.map((c) => {
  const lvl = LEVEL_OF.get(c.id);
  return `STRUCT(CAST(${lvl == null ? 'NULL' : lvl} AS INT64) AS level, ${sqlStr(c.id)} AS character_id, ${sqlStr(c.collectionId || '')} AS col)`;
}).join(',\n        ');
// Rewarded-ad placements (src/lib/mobile.js showRewarded callers) — anything else lands in `other`.
const RW_PLACEMENTS = ['clue', 'heart_refill', 'apple_double', 'free_coins', 'hint_claim', 'out_of_stars', 'time_extend', 'win_bonus_coins'];

function bq(sql) {
  const out = execFileSync('bq', [
    'query', `--project_id=${PROJECT}`, '--use_legacy_sql=false', '--format=json',
    '--quiet', '--max_rows=100000', `--maximum_bytes_billed=${MAX_BYTES}`, sql,
  ], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return JSON.parse(out || '[]');
}
function detectDataset() {
  const cli = opt('dataset', process.env.LITTLERESCUE_BQ_DATASET);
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

// Same query set as Worm Maze's builder (Little Rescue logs the same event names — cloned
// lib/events.js), assembled into the analytics.html contract, plus the rescue query below.
// JOURNEY (the timed ladder) logs level_* with ids 1..N that collide with the campaign's. Its
// events carry `mode:'journey'`; every level-keyed query below excludes them, or the campaign
// funnel silently absorbs the ladder (Journey level 7 counted as campaign level 7).
const CAMPAIGN_ONLY = "AND NOT EXISTS (SELECT 1 FROM UNNEST(event_params) mp WHERE mp.key='mode' AND mp.value.string_value='journey')";
const INT_PARAM = (k) => `(SELECT COALESCE(value.int_value, CAST(value.double_value AS INT64)) FROM UNNEST(event_params) WHERE key='${k}')`;
// 1/0 flags (the game logs ints); a bool/string that slipped through still reads right.
const FLAG_PARAM = (k) => `(SELECT COALESCE(value.int_value, CAST(value.double_value AS INT64), IF(LOWER(value.string_value) IN ('true','1'), 1, IF(LOWER(value.string_value) IN ('false','0'), 0, NULL))) FROM UNNEST(event_params) WHERE key='${k}')`;
const STR_PARAM = (k) => `(SELECT value.string_value FROM UNNEST(event_params) WHERE key='${k}')`;

// ── RESCUES — one scan per platform, rolled up friend → set → all ──────────────────────────────
// Cage levels reached/cleared come from level_start/level_complete on the scheduled levels (those
// events carry no rescue flag); a FIRST rescue is `rescue` with first=1 OR `rescue_reward` (which
// only fires on a paying first rescue — a build with both logs both, so (player, friend) is counted
// once); a set completion is `rescue` with completed=1 OR `collection_claim`, once per (player, set).
// Coins: rescue_reward.coins is everything a rescue paid (on the set-completing one it already
// includes the set's completionReward, which collection_claim.amount repeats — never add the two).
function rescueSQL(PLAT) {
  return `
    WITH map AS (SELECT * FROM UNNEST([
        ${FRIEND_MAP_SQL}])),
    raw AS (
      SELECT user_pseudo_id, event_name, ${INT_PARAM('level')} AS level,
        ${STR_PARAM('character_id')} AS character_id, ${STR_PARAM('collection_id')} AS collection_id,
        ${FLAG_PARAM('first')} AS first, ${FLAG_PARAM('completed')} AS completed,
        ${INT_PARAM('coins')} AS coins, ${INT_PARAM('amount')} AS amount
      FROM ${T}
      WHERE ${SUF} ${PLAT} ${CAMPAIGN_ONLY}
        AND event_name IN ('level_start','level_complete','rescue','rescue_reward','collection_claim') ),
    ev AS (
      SELECT r.user_pseudo_id, r.event_name, r.first, r.completed, r.coins, r.amount,
        COALESCE(ml.character_id, NULLIF(r.character_id, '')) AS ch,
        COALESCE(ml.col, mc.col, NULLIF(r.collection_id, '')) AS col
      FROM raw r
      LEFT JOIN map ml ON r.event_name IN ('level_start','level_complete') AND ml.level = r.level
      LEFT JOIN map mc ON r.event_name NOT IN ('level_start','level_complete') AND mc.character_id = r.character_id
      WHERE r.event_name NOT IN ('level_start','level_complete') OR ml.level IS NOT NULL ),
    flagged AS (
      SELECT *,
        IFNULL((event_name='rescue_reward' OR (event_name='rescue' AND first=1)) AND ch IS NOT NULL, FALSE) AS is_first,
        IFNULL((event_name='collection_claim' OR (event_name='rescue' AND completed=1)) AND col IS NOT NULL, FALSE) AS is_comp
      FROM ev )
    SELECT GROUPING(col) AS g_col, GROUPING(ch) AS g_ch, col, ch,
      COUNT(DISTINCT IF(event_name='level_start',    user_pseudo_id, NULL)) AS reached,
      COUNT(DISTINCT IF(event_name='level_complete', user_pseudo_id, NULL)) AS cleared,
      COUNT(DISTINCT IF(is_first, user_pseudo_id, NULL)) AS rescuers,
      COUNT(DISTINCT IF(is_first, CONCAT(user_pseudo_id, '|', ch), NULL)) AS first_rescues,
      COUNT(DISTINCT IF(is_comp, user_pseudo_id, NULL)) AS completers,
      COUNT(DISTINCT IF(is_comp, CONCAT(user_pseudo_id, '|', col), NULL)) AS completions,
      COUNTIF(event_name='rescue') AS ev_rescue,
      COUNTIF(event_name='rescue' AND first=1) AS ev_rescue_first,
      COUNTIF(event_name='rescue_reward') AS ev_reward,
      COUNTIF(event_name='collection_claim') AS ev_claim,
      SUM(IF(event_name='rescue_reward', IFNULL(coins, 0), 0)) AS coins,
      SUM(IF(event_name='rescue_reward' AND completed=1, IFNULL(coins, 0), 0)) AS coins_completion,
      SUM(IF(event_name='collection_claim', IFNULL(amount, 0), 0)) AS claim_amount
    FROM flagged
    GROUP BY ROLLUP(col, ch)`;
}
function rescueBlock(rows) {
  const g = (r, k) => n(r && r[k]);
  const total = rows.find((r) => g(r, 'g_col') === 1) || {};
  const colRow = new Map(rows.filter((r) => g(r, 'g_col') === 0 && g(r, 'g_ch') === 1 && r.col).map((r) => [r.col, r]));
  const byLevel = {};
  rows.filter((r) => g(r, 'g_col') === 0 && g(r, 'g_ch') === 0 && r.ch).forEach((r) => {
    const lvl = LEVEL_OF.get(r.ch);
    if (lvl == null) return;
    byLevel[lvl] = { characterId: r.ch, collectionId: r.col || null, reachedUsers: g(r, 'reached'), clearedUsers: g(r, 'cleared'), firstRescues: g(r, 'first_rescues') };
  });
  const friendsIn = (id) => CHARACTERS.filter((c) => c.collectionId === id).length;
  return {
    events: { rescue: g(total, 'ev_rescue'), rescueFirst: g(total, 'ev_rescue_first'), rescueReward: g(total, 'ev_reward'), collectionClaim: g(total, 'ev_claim') },
    funnel: {
      reachedUsers: g(total, 'reached'), clearedUsers: g(total, 'cleared'), rescuedUsers: g(total, 'rescuers'),
      firstRescues: g(total, 'first_rescues'), completions: g(total, 'completions'), completerUsers: g(total, 'completers'),
    },
    coins: { total: g(total, 'coins'), onCompletion: g(total, 'coins_completion'), claimAmount: g(total, 'claim_amount') },
    // all 25 sets, in the game's order, zeros included — the page draws one bar per set
    byCollection: COLLECTIONS.map((c) => {
      const r = colRow.get(c.id) || {};
      return {
        id: c.id, name: c.name, total: n(c.total) || friendsIn(c.id),
        reachedUsers: g(r, 'reached'), clearedUsers: g(r, 'cleared'), rescuers: g(r, 'rescuers'),
        firstRescues: g(r, 'first_rescues'), completers: g(r, 'completers'), completions: g(r, 'completions'),
      };
    }),
    byLevel,
  };
}

function buildData(PLAT) {
  const levelsRows = bq(`
    WITH per_level AS (
      SELECT ${INT_PARAM('level')} AS level,
        COUNT(DISTINCT IF(event_name='level_start',    user_pseudo_id, NULL)) AS starts,
        COUNT(DISTINCT IF(event_name='level_complete', user_pseudo_id, NULL)) AS completes,
        COUNTIF(event_name='level_fail') AS fails,
        -- level_complete.moves: taps before the board cleared (ArrowPuzzle.jsx) — the "Avg. moves" chart
        ROUND(AVG(IF(event_name='level_complete', ${INT_PARAM('moves')}, NULL)), 1) AS avgMoves
      FROM ${T}
      WHERE ${SUF} ${PLAT} ${CAMPAIGN_ONLY} AND event_name IN ('level_start','level_complete','level_fail')
      GROUP BY level )
    SELECT level, starts, completes, fails, avgMoves,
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
      -- what the rewarded ads were watched FOR: rewarded_completed by its placement (src/lib/mobile.js).
      -- (This used to count hint_earned as "clue" and star_refill as "heart" — neither is an ad view.)
      ${RW_PLACEMENTS.map((p) => `COUNTIF(event_name='rewarded_completed' AND ${STR_PARAM('placement')}='${p}') AS rw_${p},`).join('\n      ')}
      COUNTIF(event_name='rewarded_completed' AND IFNULL(${STR_PARAM('placement')}, '') NOT IN (${RW_PLACEMENTS.map((p) => `'${p}'`).join(',')})) AS rw_other,
      ROUND(SUM(IF(event_name='ad_impression' AND (SELECT value.string_value FROM UNNEST(event_params) WHERE key='ad_format') LIKE '%nter%', (SELECT COALESCE(value.double_value, value.float_value, CAST(COALESCE(value.int_value, CAST(value.double_value AS INT64)) AS FLOAT64)) FROM UNNEST(event_params) WHERE key='value'),0)),2) AS rev_inter,
      ROUND(SUM(IF(event_name='ad_impression' AND (SELECT value.string_value FROM UNNEST(event_params) WHERE key='ad_format') LIKE '%ewarded%', (SELECT COALESCE(value.double_value, value.float_value, CAST(COALESCE(value.int_value, CAST(value.double_value AS INT64)) AS FLOAT64)) FROM UNNEST(event_params) WHERE key='value'),0)),2) AS rev_rewarded,
      ROUND(SUM(IF(event_name='ad_impression' AND (SELECT value.string_value FROM UNNEST(event_params) WHERE key='ad_format') LIKE '%anner%', (SELECT COALESCE(value.double_value, value.float_value, CAST(COALESCE(value.int_value, CAST(value.double_value AS INT64)) AS FLOAT64)) FROM UNNEST(event_params) WHERE key='value'),0)),2) AS rev_banner
    FROM ${T} WHERE ${SUF} ${PLAT}`);

  const rescue = rescueBlock(bq(rescueSQL(PLAT)));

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
      dailyRate: null, medianStreak: null,   // daily-puzzle cards stay "awaiting data" until those events have volume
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
    rewarded: Object.fromEntries([...RW_PLACEMENTS, 'other'].map((p) => [p, n(a['rw_' + p])])),
    levels: levelsRows.map((l) => ({
      id: n(l.level), starts: n(l.starts), completes: n(l.completes), fails: n(l.fails), completionRate: n(l.completionRate),
      avgSolveSec: durMap[n(l.level)] || null, avgMoves: l.avgMoves == null ? null : n(l.avgMoves), churnPct: n(l.churnPct),
      churn3dPct: churn3dMap[n(l.level)] || 0, lost3d: lost3dMap[n(l.level)] || 0, elig3d: elig3dMap[n(l.level)] || 0,
    })),
    rescue,
    builds: [],   // per-app-version scoping arrives once Little Rescue has store traffic worth splitting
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
{ const f = data.rescue.funnel, e = data.rescue.events;
  console.log(`  rescues: ${f.reachedUsers} reached a cage · ${f.clearedUsers} cleared one · ${f.rescuedUsers} rescued ${f.firstRescues} friends · ${f.completions} sets completed · ${data.rescue.coins.total} coins`);
  console.log(`    events: rescue ${e.rescue} (first ${e.rescueFirst}) · rescue_reward ${e.rescueReward} · collection_claim ${e.collectionClaim}`); }
if (!data.daily.length) console.log('  ⚠ no rows yet — streaming starts right after linking; daily tables land the next day.');

if (dry) { console.log('\n--dry: not writing.'); process.exit(0); }

// Written into the game repo's admin/data/, which scripts/build-hub-admin.mjs ships to the hub as
// littlerescue-data/ — so a hub rebuild always carries the latest snapshot.
const outDir = join(REPO_DIR, 'admin', 'data');
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
const file = join(outDir, 'analytics.js');
const banner = '/** Little Rescue — analytics, generated by 2PlayerGames/scripts/build-littlerescue-analytics.mjs from BigQuery (' + DATASET + '). Do not edit by hand. */\n';
writeFileSync(file, banner + 'window.LITTLERESCUE_ANALYTICS = ' + JSON.stringify(data, null, 2) + ';\n');
console.log('✓ wrote ' + file + '\n  Now: cd ~/little-rescue && node scripts/build-hub-admin.mjs && bash ~/arrowadmin/build.sh');
reportQueryCost(PROJECT);
