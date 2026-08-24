// Resolve which GA4 event tables to read: prefer events_YYYYMMDD per day, fall back to that day's
// events_intraday_YYYYMMDD when consolidation failed. A BETWEEN bound silently drops intraday
// (string sort) and froze the Arrow dashboard for a week — see build-analytics-data.mjs history.
import { execSync } from 'child_process';
export function resolveSuffixes({ project, dataset, days }) {
  const out = execSync(`bq ls --project_id=${project} --max_results=10000 --format=json ${project}:${dataset}`,
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const ids = (JSON.parse(out || '[]')).map((r) => (r.tableReference && r.tableReference.tableId) || '');
  const daily = new Set(), intraday = new Set();
  for (const id of ids) {
    let m = /^events_(\d{8})$/.exec(id); if (m) { daily.add(m[1]); continue; }
    m = /^events_intraday_(\d{8})$/.exec(id); if (m) intraday.add(m[1]);
  }
  const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
  const TODAY = ymd(new Date());
  const pick = (freshest) => {
    const s = []; const now = new Date();
    for (let i = days; i >= 0; i--) {
      const d = ymd(new Date(now.getTime() - i * 864e5));
      if (!freshest && d === TODAY) continue;
      if (daily.has(d)) s.push(d); else if (intraday.has(d)) s.push('intraday_' + d);
    }
    return s;
  };
  const clause = (s) => s.length ? `_TABLE_SUFFIX IN (${s.map((x) => `'${x}'`).join(',')})` : 'FALSE';
  const gaps = pick(true).filter((x) => x.startsWith('intraday_') && !x.endsWith(TODAY)).map((x) => x.slice(9));
  if (gaps.length) {
    console.warn(`! ${gaps.length} day(s) read from intraday (daily export missing): ${gaps.join(', ')}`);
    console.warn('  Check Firebase console -> Integrations -> BigQuery for this project.');
  }
  return { SUF: clause(pick(false)), SUF_FRESH: clause(pick(true)) };
}
export function reportQueryCost(project) {
  try {
    const jobs = JSON.parse(execSync(`bq --project_id=${project} ls -j -n 200 --format=json`,
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }) || '[]');
    const since = Date.now() - 60 * 60 * 1000;
    let bytes = 0, n = 0;
    for (const j of jobs) {
      const st = j.statistics || {};
      if (+(st.creationTime || 0) < since) continue;
      const b = +(((st.query) || {}).totalBytesBilled || 0);
      if (b) { bytes += b; n++; }
    }
    if (n) console.log(`  cost: ${n} queries · ${(bytes / 1073741824).toFixed(1)} GB billed · ~$${(bytes / 1099511627776 * 6.25).toFixed(2)}`);
  } catch { /* never fail the build over cost reporting */ }
}
