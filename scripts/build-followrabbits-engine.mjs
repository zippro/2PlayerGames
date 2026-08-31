// ─────────────────────────────────────────────────────────────────────────────
// FOLLOW RABBITS PLAYABLE ENGINE BUILD — node scripts/build-followrabbits-engine.mjs
//
// Assembles the single-file playable-ad engine from:
//   arrowadmin/admin/followrabbits-data/engine-template.html   (UI + game shell)
//   arrowadmin/admin/followrabbits-sim.js                      (inlined verbatim)
//   campaign level 2 (+ its solve trace)                       (default boot level)
// into:
//   arrowadmin/admin/followrabbits-data/base.html          (all networks)
//   arrowadmin/admin/followrabbits-data/base.google.html   (adds the literal
//        exitapi.js tag Google requires — NEVER ship that build to Meta/Moloco)
//
// The studio + public-link runner inject configs through the compiled-in
// `window.__FRCFG__=null` slot — the engine file itself stays byte-identical.
// RE-RUN THIS after ANY change to followrabbits-sim.js or the template.
// ─────────────────────────────────────────────────────────────────────────────
import { readFileSync, writeFileSync, existsSync, readdirSync, unlinkSync } from 'fs';
import { createHash } from 'crypto';
import { join } from 'path';
import { homedir } from 'os';
import { createRequire } from 'module';

const HOME = homedir();
const ADMIN = join(HOME, 'arrowadmin', 'admin');
const DATA = join(ADMIN, 'followrabbits-data');

const require = createRequire(import.meta.url);
const FRSim = require(join(ADMIN, 'followrabbits-sim.js'));

const template = readFileSync(join(DATA, 'engine-template.html'), 'utf8');
const simSrc = readFileSync(join(ADMIN, 'followrabbits-sim.js'), 'utf8');
const artSrc = readFileSync(join(ADMIN, 'followrabbits-art.js'), 'utf8');
const atlasMeta = readFileSync(join(DATA, 'atlas.json'), 'utf8');
const atlasB64 = 'data:image/webp;base64,' + readFileSync(join(DATA, 'atlas.webp')).toString('base64');
// the shared white glove pointer (same PNGs the other games' playables ship)
const handUri = (n) => {
  const p = join(HOME, 'arrowadmin', 'game', n);
  return existsSync(p) ? 'data:image/png;base64,' + readFileSync(p).toString('base64') : '';
};
const handUp = handUri('hand-up.png'), handDown = handUri('hand-down.png');
// the REAL game sounds (scripts/build-followrabbits-audio.py → audio.json);
// engine falls back to synth when absent, so a missing file is not fatal
const audioPath = join(DATA, 'audio.json');
const audioJson = existsSync(audioPath) ? readFileSync(audioPath, 'utf8') : 'null';

// default boot level: campaign level 2 (single mechanic, 3 colors, quick win),
// with its solve trace baked in so the idle hint + auto-play work out of the box
const camp = JSON.parse(readFileSync(join(DATA, 'campaign.json'), 'utf8'));
const BOOT_N = 2;
const entry = camp.levels.find((l) => l.level === BOOT_N);
if (!entry) { console.error('✗ campaign level ' + BOOT_N + ' missing'); process.exit(1); }
const { level, ...dto } = entry;
const L = FRSim.fromDto(dto);
const solved = FRSim.canFinish(L, 40, 8000);
if (!solved || !solved.finished) { console.error('✗ boot level ' + BOOT_N + ' did not solve — engine hint/auto-play would be dead'); process.exit(1); }
dto.trace = solved.trace.map((s) => ({ pit: s.pit, anchor: s.anchor }));
console.log(`✓ boot level ${BOOT_N} solved — ${solved.collections} collections, ${dto.trace.length} steps`);

// the sim exports itself for node; the inline copy must not run module code paths
const inlineSim = simSrc.replace(/\/\*[\s\S]*?═══+\s*\*\//, '/* FRSim — inlined by build-followrabbits-engine.mjs; edit followrabbits-sim.js */');

let html = template
  .replace('/*__FRSIM__*/', () => inlineSim)
  .replace('/*__FRART__*/', () => '/* FRArt — inlined by build; edit followrabbits-art.js */\n' + artSrc)
  .replace('/*__ATLASMETA__*/', () => atlasMeta)
  .replace('__ATLASB64__', () => atlasB64)
  .replace('__HANDUP__', () => handUp)
  .replace('__HANDDOWN__', () => handDown)
  .replace('/*__AUDIO__*/', () => audioJson)
  .replace('/*__BOOTLEVEL__*/', () => JSON.stringify(dto));

for (const ph of ['/*__FRSIM__*/', '/*__FRART__*/', '/*__ATLASMETA__*/', '__ATLASB64__', '__HANDUP__', '__HANDDOWN__', '/*__AUDIO__*/', '/*__BOOTLEVEL__*/']) {
  if (html.includes(ph)) { console.error('✗ template placeholder not replaced: ' + ph); process.exit(1); }
}
if (!html.includes('window.__FRCFG__=null')) { console.error('✗ __FRCFG__ slot missing'); process.exit(1); }

const base = html.replace('<!--GOOGLE_EXITAPI-->', '');
const google = html.replace('<!--GOOGLE_EXITAPI-->', '<script type="text/javascript" src="https://tpc.googlesyndication.com/pagead/gadgets/html5/api/exitapi.js"></script>');

// ── content-addressed filenames ──────────────────────────────────────────────
// The CDN in front of the console serves stale copies of EXISTING paths: a
// plain base.html sat 12 days out of date while the pages that fetch it were
// current, so the studio silently built ads on an old engine. A filename that
// changes with the content has no cache entry to be stale, which is the same
// trick the game bundles already use. The consumer pages carry the id, and they
// deploy fresh, so a new build is picked up immediately.
const stamp = createHash('sha1').update(base).digest('hex').slice(0, 8);
for (const f of readdirSync(DATA)) {
  if (/^base(\.google)?\.[0-9a-f]{8}\.html$/.test(f) && !f.includes(stamp)) unlinkSync(join(DATA, f));
}
writeFileSync(join(DATA, `base.${stamp}.html`), base);
writeFileSync(join(DATA, `base.google.${stamp}.html`), google);
// keep the stable names too: direct links and anything outside this repo use
// them, and they cost nothing extra in history (same bytes, same churn)
writeFileSync(join(DATA, 'base.html'), base);
writeFileSync(join(DATA, 'base.google.html'), google);

// stamp the id into every page that fetches the engine
let stamped = 0;
for (const rel of ['followrabbits-playable.html', 'followrabbits-playable-v2.html', 'followrabbits-play.html',
                   'followrabbits-editor.html', 'followrabbits-game/index.html']) {
  const f = join(ADMIN, rel);
  if (!existsSync(f)) continue;
  const src = readFileSync(f, 'utf8');
  const out = src.replace(/ENGINE_BUILD\s*=\s*'[^']*'/, `ENGINE_BUILD = '${stamp}'`);
  if (out !== src) { writeFileSync(f, out); stamped++; }
  else if (!src.includes('ENGINE_BUILD')) console.warn(`⚠ ${rel} has no ENGINE_BUILD marker — it will fetch the unhashed engine`);
}
console.log(`✓ base.${stamp}.html ${(base.length / 1024).toFixed(0)} KB · google ${(google.length / 1024).toFixed(0)} KB · stamped into ${stamped} page(s)`);
