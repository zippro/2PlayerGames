#!/usr/bin/env node
// check-art-isolation.mjs — the "never again" guard for the 2026-08 Christmas incident.
//
// Take Me Out once streamed campaign pictures from JigArts' LIVE art folder (jigsort/img/level-N).
// JigArts reskinned that folder to Christmas in place and TMO players saw Christmas for three weeks.
// This guard enforces two invariants every day (run from ~/.config/arrow-analytics/refresh.sh):
//   1. SOURCE: TMO's game source, its admin pages and the Live-Game embed never reference another
//      game's live art folder (jigsort/img, jigsort/generated, jigsort/stock, jigsort/reserve, …).
//   2. LIVE: every picture URL in the live campaign pack and the live daily months sits under a
//      TMO-owned folder (jigsort/tmo-img|tmo-extra|tmo-art|tmo-daily), answers HTTP 200, and its
//      content hash equals the recorded manifest (an in-place overwrite by ANY pipeline is caught).
// Usage:  node scripts/check-art-isolation.mjs            → verify (exit 1 on any violation)
//         node scripts/check-art-isolation.mjs --init     → (re)record the manifest from the live packs
//         node scripts/check-art-isolation.mjs --status F → also write a JSON status file to F
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const HOME = process.env.HOME;
// Every network call goes through a retrying fetch: GCS/undici reset sockets under bursts, and a guard
// that crashes on a transient reset is worse than none (it would cry wolf in the daily log).
async function fetchRetry(url, opts = {}, attempts = 5) {
  let last;
  for (let a = 0; a < attempts; a++) {
    try { return await fetch(url, opts); } catch (e) { last = e; await new Promise((r) => setTimeout(r, 500 * (a + 1) * (a + 1))); }
  }
  throw last;
}
const PROJECT = 'take-me-out-62e81';
const ALLOWED = ['https://storage.googleapis.com/jigarts-puzzle.firebasestorage.app/jigsort/tmo-img/',
                 'https://storage.googleapis.com/jigarts-puzzle.firebasestorage.app/jigsort/tmo-extra/',
                 'https://storage.googleapis.com/jigarts-puzzle.firebasestorage.app/jigsort/tmo-art/',
                 'https://storage.googleapis.com/jigarts-puzzle.firebasestorage.app/jigsort/tmo-daily/'];
// Whole paths AND the fragments pages build by concatenation (`OTA + '/img/level-' + i`) — the Level
// Studio hid its JigArts source that way and the first version of this guard walked straight past it.
const FORBIDDEN = ['jigsort/img/', 'jigsort/generated/', 'jigsort/stock/', 'jigsort/reserve/', 'jigsort/daily/', 'cubesnap-originals/',
                   "'/img/level-", '"/img/level-', "'/reserve/", '"/reserve/', "'/generated/", '"/generated/', "'/stock/", '"/stock/'];
const SCAN = [
  { dir: join(HOME, 'takemeout/src'), exts: ['.js', '.jsx', '.ts', '.tsx'] },
  // The BUILT output too: source can be clean while a stale chunk in dist/ (or the admin's Live-Game
  // embed, which is a copy of dist) still carries a forbidden path into a store build.
  { dir: join(HOME, 'takemeout/dist/assets'), exts: ['.js'] },
  { dir: join(HOME, 'arrowadmin/admin/takemeout-game/assets'), exts: ['.js'] },
  { dir: join(HOME, 'takemeout/scripts'), exts: ['.mjs', '.js'] },
  { dir: join(HOME, 'arrowadmin/admin'), exts: ['.html', '.js', '.json'], only: /^takemeout/ },
  { dir: join(HOME, 'arrowadmin/admin/takemeout-game'), exts: ['.html'] },
];
const MANIFEST = join(HOME, '2PlayerGames/scripts/art-manifest/takemeout.json');
const args = process.argv.slice(2); const INIT = args.includes('--init'); const statusIdx = args.indexOf('--status');
const problems = [];

// ── 1. source scan ──
function walk(dir, exts, only, out = []) {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f); const st = statSync(p);
    if (st.isDirectory()) { if (f === 'node_modules') continue; walk(p, exts, only, out); }
    else if (exts.some((e) => f.endsWith(e)) && (!only || only.test(f))) out.push(p);
  }
  return out;
}
for (const s of SCAN) for (const f of walk(s.dir, s.exts, s.only)) {
  const txt = readFileSync(f, 'utf8');
  for (const bad of FORBIDDEN) {
    let i = txt.indexOf(bad);
    while (i >= 0) {
      const line = txt.slice(0, i).split('\n').length; const ctx = txt.slice(Math.max(0, i - 60), i + bad.length + 20).replace(/\s+/g, ' ');
      const lineStart = txt.lastIndexOf('\n', i) + 1;
      const before = txt.slice(lineStart, i);
      // Only treat it as a comment when the marker is close by — a minified 200KB single-line chunk
      // would otherwise always look "commented" because some `//` appears earlier on the line.
      const isComment = before.length < 400 && /(^|\s)(\/\/|\/\*|\*|<!--)/.test(before);
      if (!isComment) problems.push(`SOURCE ${f.replace(HOME, '~')}:${line} references ${bad} — "${ctx}"`);
      i = txt.indexOf(bad, i + 1);
    }
  }
}

// ── 2. live packs ──
const token = execSync('gcloud auth print-access-token', { encoding: 'utf8' }).trim();
const rc = await (await fetchRetry(`https://firebaseremoteconfig.googleapis.com/v1/projects/${PROJECT}/remoteConfig`, { headers: { Authorization: `Bearer ${token}`, 'x-goog-user-project': PROJECT } })).json();
const P = (k) => rc.parameters?.[k]?.defaultValue?.value;
const packUrl = P('levels_pack_full_url'); const dailyBase = P('daily_pack_base_url');
async function getJson(u) { const b = Buffer.from(await (await fetchRetry(u)).arrayBuffer()); return JSON.parse((b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b).toString('utf8')); }
const pack = await getJson(packUrl);
const levels = pack.levels || pack;
const urls = new Map(); // url -> where
for (const l of levels) if (l.image) urls.set(l.image, `level ${l.id}`);
const months = []; const now = new Date();
for (let k = -1; k <= 3; k++) { const d = new Date(now.getFullYear(), now.getMonth() + k, 1); months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); }
const REQUIRE_PICTURES_FROM = '2026-09'; // every published month from here on must carry a picture on EVERY day
const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
if (!dailyBase) problems.push('LIVE daily: daily_pack_base_url is not set — no remote daily pack (September pictures are not live)');
if (dailyBase) for (const m of months) {
  let mj = null;
  try { mj = await getJson(`${dailyBase.replace(/\/$/, '')}/${m}.json`); } catch (e) { if (m === cur) problems.push(`LIVE daily: month file ${m}.json unreadable (${e.message})`); continue; }
  const days = Object.entries(mj); let missing = 0;
  for (const [date, b] of days) { if (b && b.image) urls.set(b.image, `daily ${date}`); else if (m >= REQUIRE_PICTURES_FROM) missing++; }
  if (m >= REQUIRE_PICTURES_FROM && m <= cur && missing) problems.push(`LIVE daily ${m}: ${missing}/${days.length} days have NO picture — the month's cards were lost (re-attach + republish)`);
}
for (const [u, where] of urls) if (!ALLOWED.some((a) => u.startsWith(a))) problems.push(`LIVE ${where}: picture outside TMO-owned folders → ${u}`);

// ── 2b. Bundled fallback must agree with the live pack ──────────────────────────────────────────
// The bundled level baseline is written by a compact codec that DROPS `image`, so a device that never
// applied an OTA pack resolves pictures from tmoImagePool[id-1]. If that pool disagrees with the pack,
// those players see a different picture than everyone else (and, before 2026-09, JigArts' Christmas
// folder). Keep the pool in level order and equal to the pack.
try {
  const poolSrc = readFileSync(join(HOME, 'takemeout/src/lib/tmoImagePool.js'), 'utf8');
  const pool = [...poolSrc.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const CDN = 'https://storage.googleapis.com/jigarts-puzzle.firebasestorage.app/jigsort/';
  let mismatch = 0, firstBad = null;
  for (const l of levels) {
    const want = l.image ? (l.image.startsWith(CDN) ? l.image.slice(CDN.length) : l.image) : null;
    if (!want) continue;                       // levels 1-20: bundled art, pool keeps img/level-N
    const got = pool[l.id - 1];
    if (got !== want) { mismatch++; if (!firstBad) firstBad = `level ${l.id}: pool "${got}" vs pack "${want}"`; }
  }
  if (mismatch) problems.push(`BUNDLE tmoImagePool disagrees with the live pack on ${mismatch} level(s) — offline/no-pack players see the wrong picture (${firstBad}). Regenerate the pool from the pack.`);
} catch (e) { problems.push(`BUNDLE could not read tmoImagePool.js (${e.message})`); }

// Object inventory via the JSON API (one authenticated listing per TMO folder → name + md5). Far more
// reliable than 2,000 HEADs (GCS resets sockets under bursts and a flaky guard cries wolf).
const BUCKET = 'jigarts-puzzle.firebasestorage.app';
const inv = new Map();
for (const pfx of ['jigsort/tmo-img/', 'jigsort/tmo-extra/', 'jigsort/tmo-art/', 'jigsort/tmo-daily/']) {
  let pageToken = '';
  do {
    const q = new URLSearchParams({ prefix: pfx, fields: 'nextPageToken,items(name,md5Hash,size)', maxResults: '1000' }); if (pageToken) q.set('pageToken', pageToken);
    const r = await fetchRetry(`https://storage.googleapis.com/storage/v1/b/${BUCKET}/o?${q}`, { headers: { Authorization: `Bearer ${token}`, 'x-goog-user-project': 'jigarts-puzzle' } });
    if (!r.ok) { problems.push(`LIVE inventory listing failed for ${pfx}: HTTP ${r.status}`); break; }
    const j = await r.json(); for (const it of j.items || []) inv.set(it.name, { md5: it.md5Hash, size: Number(it.size) }); pageToken = j.nextPageToken || '';
  } while (pageToken);
}
const manifest = existsSync(MANIFEST) ? (JSON.parse(readFileSync(MANIFEST, 'utf8')).urls || {}) : {};
const fresh = {}; const list = [...urls.keys()];
for (const u of list) {
  const name = decodeURIComponent(u.replace(`https://storage.googleapis.com/${BUCKET}/`, ''));
  const o = inv.get(name);
  if (!o) { problems.push(`LIVE ${urls.get(u)}: object MISSING in bucket → ${u}`); continue; }
  if (!o.size) problems.push(`LIVE ${urls.get(u)}: object is EMPTY → ${u}`);
  fresh[u] = { md5: o.md5, size: o.size };
  if (!INIT) {
    if (!manifest[u]) problems.push(`LIVE ${urls.get(u)}: url not in manifest (new picture published without --init) → ${u}`);
    else if (manifest[u].md5 !== o.md5) problems.push(`LIVE ${urls.get(u)}: CONTENT CHANGED since manifest (in-place overwrite?) → ${u}`);
  }
}
// BUNDLED daily months (the offline fallback inside the app) must match the live pack, or a player
// whose month fetch fails (offline, or before Remote Config lands on a fresh install) sees a
// different picture than the one published for that day. 2026-09-07: the shipped 1.0.25 build had
// September with 0 pictures while the live pack had 30.
try {
  const dailyDir = join(HOME, 'takemeout/public/daily');
  if (dailyBase && existsSync(dailyDir)) {
    for (const f of readdirSync(dailyDir).filter((x) => /^\d{4}-\d{2}\.json$/.test(x))) {
      const m = f.slice(0, 7);
      if (m < REQUIRE_PICTURES_FROM) continue;                 // only months we publish pictures for
      let live = null;
      try { live = await getJson(`${dailyBase.replace(/\/$/, '')}/${m}.json`); } catch { continue; }
      const local = JSON.parse(readFileSync(join(dailyDir, f), 'utf8'));
      const liveImgs = Object.entries(live).filter(([, b]) => b && b.image).length;
      const localImgs = Object.entries(local).filter(([, b]) => b && b.image).length;
      if (liveImgs && localImgs < liveImgs) problems.push(`BUNDLED daily ${m}: offline copy has ${localImgs}/${liveImgs} pictures — run the daily sync before building (public/daily/${f})`);
      else {
        const diff = Object.keys(live).filter((d) => (live[d] || {}).image !== (local[d] || {}).image);
        if (diff.length) problems.push(`BUNDLED daily ${m}: ${diff.length} day(s) differ from the live pack (e.g. ${diff.slice(0, 3).join(', ')})`);
      }
    }
  }
} catch (e) { problems.push(`BUNDLED daily check failed: ${e.message}`); }

// Public readability: a deterministic sample of 24 real GETs with retries (the app fetches anonymously).
const sample = list.filter((_, i) => i % Math.max(1, Math.floor(list.length / 24)) === 0).slice(0, 24);
for (const u of sample) {
  let ok = false;
  for (let a = 0; a < 4 && !ok; a++) { try { const r = await fetchRetry(u, { headers: { Range: 'bytes=0-0' } }); ok = r.status === 200 || r.status === 206; if (!ok) problems.push(`LIVE ${urls.get(u)}: anonymous GET HTTP ${r.status} → ${u}`); } catch (e) { if (a === 3) problems.push(`LIVE ${urls.get(u)}: anonymous GET failed (${e.message}) → ${u}`); else await new Promise((r) => setTimeout(r, 500 * (a + 1))); } }
}
if (INIT) { writeFileSync(MANIFEST, JSON.stringify({ recorded: new Date().toISOString(), pack: pack.version, count: list.length, urls: fresh }, null, 0)); }
const summary = { checkedAt: new Date().toISOString(), packVersion: pack.version, pictures: list.length, dailyMonths: months, problems: problems.length, ok: problems.length === 0, sample: problems.slice(0, 20) };
if (statusIdx >= 0 && args[statusIdx + 1]) writeFileSync(args[statusIdx + 1], JSON.stringify(summary, null, 1));
console.log(`[art-isolation] pack v${pack.version} · ${list.length} live pictures · ${INIT ? 'manifest recorded' : 'verified'} · ${problems.length ? 'PROBLEMS: ' + problems.length : 'OK'}`);
for (const p of problems.slice(0, 40)) console.log('  ✗ ' + p);
process.exit(problems.length ? 1 : 0);
