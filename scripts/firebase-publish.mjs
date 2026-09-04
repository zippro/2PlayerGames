// Save / publish campaign levels to FIREBASE — the cloud the GAME reads (separate from the
// GitHub/Vercel admin dashboard that push-levels.mjs updates).
//
// Mirrors exactly what the hosted Level Editor + Publish screen do, but from the terminal:
//   node scripts/firebase-publish.mjs            → saveLevelSet  (save working set to cloud;
//                                                   shows in the editor/Publish screen, NOT live)
//   node scripts/firebase-publish.mjs --publish  → saveLevelSet + publishPack (upload a versioned
//                                                   pack + bump Remote Config → LIVE next launch)
//
// Auth: signs in as an admin with Firebase Auth (email/password) using env vars that are NEVER
// written to disk or committed:
//   export ARROW_ADMIN_EMAIL=you@example.com
//   export ARROW_ADMIN_PASSWORD='…'
// (the super admin is zippro@gmail.com). Difficulty is baked per level, same data as push-levels.

import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { writeAABSource } from './lib/level-sources.mjs';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const API_KEY = 'AIzaSyBorPk7THGhwyEkMfAO4kiNuL4ESx0CgC0';   // public web API key (from firebase-init.js)
const PROJECT = 'arrow-sort-out';
const REGION = 'us-central1';
const FN = (name) => `https://${REGION}-${PROJECT}.cloudfunctions.net/${name}`;

const publish = process.argv.includes('--publish');
const email = process.env.ARROW_ADMIN_EMAIL;
const password = process.env.ARROW_ADMIN_PASSWORD;

if (!email || !password) {
  console.log('⚠ Firebase credentials not set — skipping cloud publish.');
  console.log('  Set them (not stored anywhere) and re-run:');
  console.log("    export ARROW_ADMIN_EMAIL='zippro@gmail.com'");
  console.log("    export ARROW_ADMIN_PASSWORD='your-admin-password'");
  console.log('    node scripts/firebase-publish.mjs            # save to cloud (draft)');
  console.log('    node scripts/firebase-publish.mjs --publish  # go live (OTA)');
  process.exit(0);
}

// ── 1. Bake levels + difficulty (same source as push-levels.mjs) ──
const m = await import('../lib/arrowLevels.js?t=' + Date.now());
const { LEVELS, getDifficulty } = m;
const levels = LEVELS.map((l) => {
  const o = { id: l.id, gridW: l.gridW, gridH: l.gridH,
    arrows: l.arrows.map((a) => ({ id: a.id, points: a.points.map((p) => [p[0], p[1]]) })) };
  const label = getDifficulty(l)?.label;
  if (label) o.difficulty = label;
  return o;
});
console.log(`Prepared ${levels.length} levels (ids ${levels[0].id}–${levels[levels.length - 1].id}).`);

// ── 2. Sign in (Firebase Auth REST) → ID token ──
async function signIn() {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const d = await r.json();
  if (!r.ok || !d.idToken) throw new Error('sign-in failed: ' + (d.error?.message || r.status));
  return d.idToken;
}

// ── 3. Call a v2 callable function ({data} in, {result} out) ──
async function call(name, data, idToken) {
  const r = await fetch(FN(name), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken },
    body: JSON.stringify({ data }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error(`${name}: ` + (d.error?.message || JSON.stringify(d.error) || r.status));
  return d.result;
}

try {
  const token = await signIn();
  console.log(`Signed in as ${email}.`);

  // Always save the working set first (this is the editor's "save to cloud").
  const saved = await call('saveLevelSet', { levels }, token);
  console.log(`☁️  saveLevelSet → cloud working set: ${saved.count} levels.`);

  if (publish) {
    const state = await call('getLiveopsState', {}, token);
    const cur = Number(state?.levels_pack_version) || 1;
    const v = cur + 1;
    const res = await call('publishPack', { type: 'levels', version: v, pack: { version: v, levels } }, token);
    console.log(`🚀 publishPack → LIVE v${res.version} (${res.levels} levels). Players adopt it next launch.`);

    // Also sync the AAB source so a FRESH build ships exactly what we just published (backup first).
    try {
      const w = await writeAABSource(levels, ROOT);
      console.log(`📦 synced AAB source (${w.count} levels) → arrow-sort-out/src/lib/  (backup: backups/${w.backup.split('/').pop()})`);
      console.log('   → rebuild the AAB to ship this to fresh installs too.');
    } catch (e) { console.log('⚠ AAB source sync skipped (publish to players still succeeded): ' + e.message); }
  } else {
    console.log('Saved as a cloud draft. Re-run with --publish (or use the Publish screen) to go live.');
  }
} catch (e) {
  console.error('✗ ' + e.message);
  process.exit(1);
}
