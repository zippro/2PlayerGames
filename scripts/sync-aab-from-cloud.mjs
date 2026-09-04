// Sync the standalone AAB bundle source FROM the live Firebase cloud (the admin working set that
// gets published), read via `gcloud storage` using your gcloud login — NO admin password needed.
//
// Fixes the recurring "I rebuilt the AAB but the game still shows old levels": the bundle source
// (arrow-sort-out/src/lib) had DRIFTED from the cloud, so every build baked stale levels. After this,
// `npm run build:aab` bakes EXACTLY what players get over the air. The user rule: always ship the cloud.
//
// Usage: node scripts/sync-aab-from-cloud.mjs   (gcloud must be logged in: gcloud auth login)
import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { writeAABSource } from './lib/level-sources.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STANDALONE_LEVELS = join(ROOT, '..', 'arrow-sort-out', 'src', 'lib', 'arrowLevels.js');
const BUCKET = process.env.ARROW_BUCKET || 'arrow-sort-out.firebasestorage.app';
const WS = `gs://${BUCKET}/admin/levels-working.json`;

const hash = (lv) => createHash('sha1')
  .update(JSON.stringify(lv.slice().sort((a, b) => a.id - b.id).map((l) => ({ id: l.id, gridW: l.gridW, gridH: l.gridH, arrows: (l.arrows || []).map((a) => a.points) }))))
  .digest('hex').slice(0, 12);

let raw;
try { raw = execFileSync('gcloud', ['storage', 'cat', WS], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }); }
catch (e) { console.error('✗ could not read ' + WS + ' — is gcloud logged in? (gcloud auth login)\n  ' + (e.message || e)); process.exit(1); }
const ws = JSON.parse(raw);
const levels = ws.levels;
if (!Array.isArray(levels) || !levels.length) { console.error('✗ working set has no levels'); process.exit(1); }
const cloudHash = hash(levels);
console.log(`cloud working set: rev${ws.rev} · ${levels.length} levels · hash ${cloudHash}`);

const w = await writeAABSource(levels, ROOT);
console.log(`✓ wrote standalone AAB source (${w.count} levels; backup ${w.backup.split('/').pop()})`);

const reloaded = (await import(STANDALONE_LEVELS + '?t=' + Date.now())).LEVELS;
const newHash = hash(reloaded);
if (newHash === cloudHash) console.log(`✓ VERIFIED standalone src/lib == cloud (hash ${newHash}). A fresh AAB will now bake the published levels.`);
else { console.error(`✗ MISMATCH after write (standalone ${newHash} vs cloud ${cloudHash}) — aborting.`); process.exit(1); }
