#!/usr/bin/env node
/**
 * JOURNEY TIME REPORT — decide the countdown from data, not taste.
 *
 *   node scripts/build-journey-time-report.mjs            # last 30 days
 *   node scripts/build-journey-time-report.mjs --days 60
 *   node scripts/build-journey-time-report.mjs --json     # also write scratch JSON
 *
 * Reads Worm Maze's Firebase→BigQuery export and, per worm-count bucket, shows what players
 * actually need against what the clock gives them:
 *   · completions, time_used p50/p75/p90 (seconds actually spent, continues included)
 *   · time-up rate (time_up / level_start), continue rate (journey_continue / time_up)
 *   · the current countdown for that bucket (scripts/lib/journey-time.mjs) and the ratio
 *     countdown ÷ p90 — the number that says whether the clock is fair (target ≈ 1.1)
 *   · a recommended base for the bucket (p90 × 1.10 + 10) so JOURNEY_TIME can be re-fit
 * Events are emitted by ArrowPuzzle.jsx with mode='journey' and carry worms / seconds_total /
 * time_used / continues (level_complete), worms / worms_left / continues (time_up).
 */
import { execSync } from 'child_process';
import { writeFileSync } from 'fs';
import { baseSeconds, JOURNEY_TIME } from './lib/journey-time.mjs';

const PROJECT = process.env.WORMMAZE_BQ_PROJECT || 'worm-maze';
const argv = process.argv.slice(2);
const arg = (k, d) => { const j = argv.indexOf(k); return j >= 0 ? argv[j + 1] : d; };
const DAYS = Number(arg('--days', 30));
const dataset = (() => {
  const rows = JSON.parse(execSync(`bq ls --project_id=${PROJECT} --datasets --format=json --max_results=1000`, { encoding: 'utf8' }) || '[]');
  const ds = rows.map((r) => (r.datasetReference && r.datasetReference.datasetId) || '').filter((id) => /^analytics_\d+$/.test(id));
  if (!ds.length) throw new Error('no analytics_* dataset in ' + PROJECT);
  return ds[0];
})();
const P = (key, kind = 'int') => kind === 'str'
  ? `(SELECT value.string_value FROM UNNEST(event_params) WHERE key='${key}')`
  : `(SELECT COALESCE(value.int_value, CAST(value.double_value AS INT64)) FROM UNNEST(event_params) WHERE key='${key}')`;
const SQL = `
WITH ev AS (
  SELECT event_name, ${P('mode','str')} AS mode, ${P('level')} AS level, ${P('worms')} AS worms,
         ${P('seconds_total')} AS seconds_total, ${P('time_used')} AS time_used, ${P('continues')} AS continues, ${P('worms_left')} AS worms_left
  FROM \`${PROJECT}.${dataset}.events_*\`
  WHERE _TABLE_SUFFIX BETWEEN FORMAT_DATE('%Y%m%d', DATE_SUB(CURRENT_DATE(), INTERVAL ${DAYS} DAY)) AND FORMAT_DATE('%Y%m%d', CURRENT_DATE())
    AND event_name IN ('level_start','level_complete','time_up','journey_continue')
), j AS (SELECT * FROM ev WHERE mode='journey' AND worms IS NOT NULL),
b AS (SELECT *, CASE WHEN worms<=15 THEN '5-15' WHEN worms<=25 THEN '16-25' WHEN worms<=35 THEN '26-35' WHEN worms<=45 THEN '36-45' WHEN worms<=60 THEN '46-60' WHEN worms<=80 THEN '61-80' WHEN worms<=110 THEN '81-110' ELSE '111-160' END AS bucket FROM j)
SELECT bucket, MIN(worms) AS w_min, MAX(worms) AS w_max, ROUND(AVG(worms),1) AS w_avg,
  COUNTIF(event_name='level_start') AS starts, COUNTIF(event_name='level_complete') AS completes,
  COUNTIF(event_name='time_up') AS time_ups, COUNTIF(event_name='journey_continue') AS continues,
  ROUND(APPROX_QUANTILES(IF(event_name='level_complete', time_used, NULL), 100)[OFFSET(50)],1) AS p50,
  ROUND(APPROX_QUANTILES(IF(event_name='level_complete', time_used, NULL), 100)[OFFSET(75)],1) AS p75,
  ROUND(APPROX_QUANTILES(IF(event_name='level_complete', time_used, NULL), 100)[OFFSET(90)],1) AS p90,
  ROUND(AVG(IF(event_name='level_complete', seconds_total, NULL)),1) AS clock_avg,
  ROUND(AVG(IF(event_name='time_up', worms_left, NULL)),1) AS left_at_timeup
FROM b GROUP BY bucket ORDER BY MIN(worms)`;
// the SQL goes in on stdin — on the command line the shell would eat the backticked table name
const out = JSON.parse(execSync(`bq query --project_id=${PROJECT} --use_legacy_sql=false --format=json --max_rows=100`, { input: SQL, encoding: 'utf8', maxBuffer: 1 << 26 }) || '[]');
console.log(`\n  JOURNEY TIME REPORT — ${PROJECT}.${dataset}, last ${DAYS} days  (formula: n·(${JOURNEY_TIME.P90_A}+${JOURNEY_TIME.P90_B}·n)·${JOURNEY_TIME.MARGIN}+${JOURNEY_TIME.SETUP})\n`);
if (!out.length) { console.log('  no journey events yet — the mode has not reached players (or the build with mode=journey events is not live).\n'); process.exit(0); }
console.log('  worms     starts  done   timeUp  cont   p50    p75    p90    clock  now/p90  timeUp%  rec.base  left@timeUp');
for (const r of out) {
  const n = +r.w_avg, clock = baseSeconds(n), p90 = +r.p90 || 0;
  const rec = p90 ? Math.round((p90 * 1.10 + 10) / 5) * 5 : null;
  console.log('  ' + String(r.bucket).padEnd(9) + String(r.starts).padEnd(8) + String(r.completes).padEnd(7) + String(r.time_ups).padEnd(8) + String(r.continues).padEnd(7)
    + String(r.p50 ?? '-').padEnd(7) + String(r.p75 ?? '-').padEnd(7) + String(r.p90 ?? '-').padEnd(7) + String(Math.round(clock)).padEnd(7)
    + (p90 ? (clock / p90).toFixed(2) : '-').padEnd(9) + (r.starts ? (100 * r.time_ups / r.starts).toFixed(0) + '%' : '-').padEnd(9)
    + String(rec ?? '-').padEnd(10) + String(r.left_at_timeup ?? '-'));
}
console.log('\n  reading it: now/p90 < 1.0 → the clock is tighter than 90% of finishers need (raise); > 1.4 → slack (lower).');
console.log('  rec.base is the bucket\'s data-driven base (p90 × 1.10 + 10); re-fit P90_A/P90_B in scripts/lib/journey-time.mjs when several buckets disagree.\n');
if (argv.includes('--json')) { const f = '/private/tmp/claude-501/-Users-narcadeteknolojiltd-sti--2PlayerGames/cb813052-8304-436e-a279-2d5c9bf8d9e4/scratchpad/journey-time-report.json'; writeFileSync(f, JSON.stringify(out, null, 2)); console.log('  json → ' + f + '\n'); }
