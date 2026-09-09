#!/usr/bin/env node
/**
 * SKAdNetwork identifiers — GENERATED, never hand-written.
 *
 * Run from a game repo root (or pass it as argv[2]):
 *   node ../2PlayerGames/scripts/skadnetwork.mjs            # refresh Info.plist
 *   node ../2PlayerGames/scripts/skadnetwork.mjs . --check  # assert only, never write
 *
 * ── Why this exists (2026-09-09) ─────────────────────────────────────────────────────────────────
 * All six games shipped the SAME 152 identifiers, and those 152 turned out to be AppLovin's own list
 * and nothing else — not one id from Unity, Mintegral, Liftoff, DT Exchange, Meta, Pangle, AdMob or
 * ironSource. The MAX Mediation Debugger on a device says it plainly: four networks sit under
 * "Incomplete SDK Integrations" with `SKADNETWORK IDENTIFIERS Incomplete`, even though their adapters
 * are loaded and working. A network whose id is absent cannot attribute an iOS install, so its buyers
 * bid low or not at all — the adapter is present and the demand still is not.
 *
 * A hand-written list cannot stay right: networks add identifiers continuously (AppLovin alone
 * publishes 152 and revises them). So the list is fetched at build time and committed as a snapshot.
 *
 * ── The safety property: THIS SCRIPT ONLY EVER ADDS ──────────────────────────────────────────────
 * The result is the UNION of every source plus everything already in the plist plus the committed
 * snapshot. Nothing is ever removed. That is what makes it safe to scrape a vendor's HTML doc page:
 * if a page moves or its markup changes, the worst case is "no new ids this run", never a plist that
 * silently lost the network it had. Every source failure is reported, never swallowed.
 *
 * ── Sources ──────────────────────────────────────────────────────────────────────────────────────
 * Three vendors publish machine-readable lists; three more only put them in a doc page; and Mintegral,
 * DT Exchange and Meta publish neither in a form we can fetch. For those, MAX's own **Info.plist
 * Generator** (AppLovin dashboard → MAX → Mediation → Networks) emits the exact combined block for the
 * networks you have enabled: save its ids into `ios/skadnetwork-extra.json` (a bare JSON array of
 * "xxxxxxxxxx.skadnetwork" strings) and they merge in like any other source.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { resolve, dirname, join } from 'path';

const ROOT = resolve(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : process.cwd());
const CHECK_ONLY = process.argv.includes('--check');
const PLIST = resolve(ROOT, 'ios/App/App/Info.plist');
const SNAPSHOT = resolve(ROOT, 'ios/skadnetwork-ids.json');
const EXTRA = resolve(ROOT, 'ios/skadnetwork-extra.json');

const ID_RE = /\b[a-z0-9]{10}\.skadnetwork\b/gi;

/** Every source we can actually reach. `json` sources are contractual; `doc` sources are scraped. */
const SOURCES = [
  { name: 'AppLovin', kind: 'json', url: 'https://skadnetwork-ids.applovin.com/v1/skadnetworkids.json' },
  { name: 'Unity Ads', kind: 'json', url: 'https://skan.mz.unity3d.com/v3/partner/skadnetworks.plist.json' },
  { name: 'Liftoff Monetize', kind: 'json', url: 'https://vungle.com/skadnetworkids.json' },
  { name: 'Google AdMob', kind: 'doc', url: 'https://developers.google.com/admob/ios/quick-start' },
  { name: 'Pangle', kind: 'doc', url: 'https://www.pangleglobal.com/integration/ios-initialize-sdk' },
  { name: 'ironSource', kind: 'doc', url: 'https://docs.unity.com/en-us/grow/levelplay/sdk/ios/skadnetwork-id-manager' },
];

const norm = (s) => String(s).trim().toLowerCase();
const idsIn = (text) => [...new Set((text.match(ID_RE) || []).map(norm))];

async function fetchIds(src) {
  const r = await fetch(src.url, { signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'narcade-build/1.0' } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  // Both shapes end up as text; the regex is the same contract either way, and it tolerates a vendor
  // changing their JSON field names — which two of them have done before.
  return idsIn(await r.text());
}

// ── read what we already have ─────────────────────────────────────────────────
if (!existsSync(PLIST)) { console.error(`✗ ${PLIST} not found — is this a game repo root?`); process.exit(1); }
const plist = readFileSync(PLIST, 'utf8');

const BLOCK_RE = /(<key>SKAdNetworkItems<\/key>\s*<array>)([\s\S]*?)(<\/array>)/;
const block = plist.match(BLOCK_RE);
if (!block) { console.error('✗ Info.plist has no SKAdNetworkItems array — add an empty one first.'); process.exit(1); }

const current = idsIn(block[2]);
const snapshot = existsSync(SNAPSHOT) ? idsIn(readFileSync(SNAPSHOT, 'utf8')) : [];
const extra = existsSync(EXTRA) ? idsIn(readFileSync(EXTRA, 'utf8')) : [];

console.log(`▶ ${ROOT.split('/').pop()} — Info.plist has ${current.length} ids`);
if (extra.length) console.log(`  + ${extra.length} from ios/skadnetwork-extra.json (MAX Info.plist Generator)`);

// ── fetch every source; a failure is reported, never fatal ─────────────────────
const fetched = [];
const failures = [];
const results = await Promise.all(SOURCES.map(async (s) => {
  try { return { s, ids: await fetchIds(s) }; }
  catch (e) { return { s, err: e?.message || String(e) }; }
}));
for (const r of results) {
  if (r.err) { failures.push(`${r.s.name}: ${r.err}`); console.log(`  ✗ ${r.s.name.padEnd(18)} unreachable (${r.err})`); continue; }
  if (!r.ids.length) { failures.push(`${r.s.name}: reachable but yielded 0 ids`); console.log(`  ✗ ${r.s.name.padEnd(18)} 0 ids — page markup changed?`); continue; }
  fetched.push(...r.ids);
  console.log(`  ✓ ${r.s.name.padEnd(18)} ${String(r.ids.length).padStart(3)} ids`);
}

// UNION — never a difference. See the header.
const merged = [...new Set([...current, ...snapshot, ...extra, ...fetched])].sort();
const added = merged.filter((id) => !current.includes(id));

console.log(`\n  union: ${merged.length} ids  (${added.length} new)`);

if (CHECK_ONLY) {
  if (added.length) {
    console.error(`\n✗ Info.plist is missing ${added.length} SKAdNetwork id(s). Run without --check to refresh.`);
    process.exit(1);
  }
  if (failures.length) console.log(`\n⚠ ${failures.length} source(s) unreachable — the check passed on what could be read.`);
  console.log('✓ SKAdNetwork ids are current.');
  process.exit(0);
}

if (!added.length) {
  console.log('✓ Already current — nothing written.');
  process.exit(0);
}

// ── write: replace ONLY the array body, byte-for-byte everywhere else ──────────
const indent = '\t';
const body = '\n' + merged.map((id) =>
  `${indent.repeat(2)}<dict>\n${indent.repeat(3)}<key>SKAdNetworkIdentifier</key>\n${indent.repeat(3)}<string>${id}</string>\n${indent.repeat(2)}</dict>`
).join('\n') + `\n${indent}`;
writeFileSync(PLIST, plist.replace(BLOCK_RE, (_m, open, _old, close) => `${open}${body}${close}`));

mkdirSync(dirname(SNAPSHOT), { recursive: true });
writeFileSync(SNAPSHOT, JSON.stringify({
  note: 'GENERATED by 2PlayerGames/scripts/skadnetwork.mjs — do not hand-edit. Add missing networks in skadnetwork-extra.json instead.',
  count: merged.length,
  ids: merged,
}, null, 2) + '\n');

console.log(`✓ Info.plist → ${merged.length} ids (+${added.length}); snapshot written to ios/skadnetwork-ids.json`);
if (failures.length) console.log(`⚠ unreachable this run: ${failures.join('; ')}`);
