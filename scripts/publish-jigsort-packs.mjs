#!/usr/bin/env node
/**
 * publish-jigsort-packs.mjs — push JigArt's streamed level packs + daily puzzles
 * over-the-air via Firebase Hosting, then point the app at them with Remote Config.
 * Mirrors Arrow's publish-daily.mjs. Keeps the app binary small: only Pack 1 ships
 * bundled; everything here streams on demand.
 *
 * What it does:
 *   1. Stages public/jigsort/{packs,img,daily} into the standalone app's hosting dir
 *      (~/jigsort/ota-host/jigsort by default).
 *   2. Optionally deploys it to Firebase Hosting (--deploy, runs `firebase deploy`).
 *   3. Tells you the two Remote Config values to set so devices pick it up:
 *        jigsort_pack_base_url  = <your hosting URL>/jigsort
 *        jigsort_pack_version   = <bumped version>
 *
 * Usage:
 *   node scripts/publish-jigsort-packs.mjs --dry            # stage only, show plan
 *   node scripts/publish-jigsort-packs.mjs                  # stage
 *   node scripts/publish-jigsort-packs.mjs --deploy         # stage + firebase deploy
 *   [--app <dir>]   standalone app dir (default ~/jigsort)
 *   [--version N]   pack version (default: unix-ish counter from the manifest mtime)
 *
 * Needs (only for --deploy): firebase-tools on PATH, `firebase login`, and the app's
 * .firebaserc pointing at YOUR JigArt Firebase project.
 */
import { readdir, readFile, writeFile, mkdir, copyFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = path.join(ROOT, 'public/jigsort');

function parseArgs(argv) {
  const a = { app: path.join(os.homedir(), 'jigsort'), dry: false, deploy: false, version: null };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--app') a.app = argv[++i];
    else if (argv[i] === '--dry') a.dry = true;
    else if (argv[i] === '--deploy') a.deploy = true;
    else if (argv[i] === '--version') a.version = Number(argv[++i]);
  }
  return a;
}

async function copyDir(from, to) {
  await mkdir(to, { recursive: true });
  for (const e of await readdir(from, { withFileTypes: true })) {
    const f = path.join(from, e.name);
    const t = path.join(to, e.name);
    if (e.isDirectory()) await copyDir(f, t);
    else await copyFile(f, t);
  }
}

async function main() {
  const args = parseArgs(process.argv);
  const manifest = JSON.parse(await readFile(path.join(SRC, 'packs/manifest.json'), 'utf8'));
  const version = args.version ?? Math.floor((await stat(path.join(SRC, 'packs/manifest.json'))).mtimeMs / 1000);
  const hostDir = path.join(args.app, 'ota-host', 'jigsort');

  const plan = [
    `packs:  ${manifest.packs} (size ${manifest.packSize})`,
    `total:  ${manifest.totalLevels} levels`,
    `version: ${version}`,
    `host:   ${path.relative(args.app, hostDir)}/`,
  ].join('\n  ');
  console.log(`JigArt OTA publish\n  ${plan}\n`);

  if (args.dry) {
    console.log('[dry] would stage packs/img/daily and (with --deploy) run firebase deploy. Nothing written.');
    return;
  }

  // 1. stage into the hosting dir (fresh)
  await rm(hostDir, { recursive: true, force: true });
  await copyDir(path.join(SRC, 'packs'), path.join(hostDir, 'packs'));
  await copyDir(path.join(SRC, 'img'), path.join(hostDir, 'img'));
  try {
    await copyDir(path.join(SRC, 'daily'), path.join(hostDir, 'daily'));
  } catch {
    /* daily optional */
  }
  await writeFile(path.join(hostDir, 'version.json'), JSON.stringify({ version }));
  console.log(`✓ staged → ${hostDir}`);

  // 2. optional firebase deploy
  if (args.deploy) {
    console.log('→ firebase deploy --only hosting …');
    execFileSync('firebase', ['deploy', '--only', 'hosting'], { cwd: args.app, stdio: 'inherit' });
  }

  // 3. Remote Config values to set
  console.log(
    `\nNext — set these in Firebase Remote Config (your JigArt project) and publish:\n` +
      `  jigsort_pack_base_url = https://<your-app>.web.app/jigsort\n` +
      `  jigsort_pack_version  = ${version}\n` +
      (args.deploy ? '' : `(re-run with --deploy to push to Firebase Hosting)\n`),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
