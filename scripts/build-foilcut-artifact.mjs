/* Builds the standalone Foil Cut page: ONE html file with React, the component, the sound and
   analytics libs and all 150 murals inside it. Nothing is hand-ported. The page IS the
   component, so it can never drift from the game the repo contains -- which is what the old
   three-slice de-React build did, every time the shell copy changed.

   usage: node scripts/build-foilcut-artifact.mjs <out.html> [--playable=<levelIdx>]

   Output is pure ASCII (esbuild's default charset escapes everything else) because the artifact
   wrapper supplies the charset and a page served without one turns every em dash to mojibake. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = process.argv[2] || path.join(os.tmpdir(), 'foil-cut.html');
const playableArg = process.argv.find((a) => a.startsWith('--playable='));
const PLAYABLE = playableArg ? parseInt(playableArg.split('=')[1], 10) : null;
/* --native: the build that goes inside the Capacitor shell. The debug hook is a test seam and a
   shipped app has no business carrying one, so this is the only build that leaves it out. */
const NATIVE = process.argv.includes('--native');
// --runtime: emit ONLY the bundle JS (no page, no murals). The admin's playable studio composes
// the page itself, so it can swap the level, the one mural it needs and the network glue.
const RUNTIME_ONLY = process.argv.includes('--runtime');

// esbuild is not a dependency of this repo; the sibling repos all carry the same pinned build.
const esb = ['jigcube', 'atelier', 'wormmaze', 'takemeout', 'jigsort', 'arrow-sort-out']
  .map((d) => path.join(os.homedir(), d, 'node_modules', '.bin', 'esbuild'))
  .find((p) => fs.existsSync(p));
if (!esb) throw new Error('no esbuild found in any sibling repo');

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'foilcut-build-'));
// The entry has to live INSIDE the repo: module resolution walks up from the importing file,
// and an entry in the system temp dir cannot see this repo's node_modules.
const entry = path.join(ROOT, 'scripts', '.foilcut-entry.jsx');
fs.writeFileSync(entry, `
import { createRoot } from 'react-dom/client';
import FoilCut from '${path.join(ROOT, 'components/games/FoilCut.js')}';
createRoot(document.getElementById('root')).render(<FoilCut />);
`);

const bundle = path.join(work, 'bundle.js');
execFileSync(esb, [
  entry, '--bundle', '--format=iife', '--jsx=automatic', '--loader:.js=jsx',
  '--minify-syntax', '--minify-whitespace',
  '--charset=ascii', '--target=es2019', '--log-level=warning',
  `--alias:@=${ROOT}`, `--outfile=${bundle}`,
  '--define:process.env.NODE_ENV="production"',
  `--define:process.env.FOIL_HOOK="${NATIVE ? '0' : '1'}"`,
], { stdio: 'inherit', cwd: ROOT });
let js = fs.readFileSync(bundle, 'utf8');
if (/[^\x00-\x7f]/.test(js)) throw new Error('bundle is not ASCII');
if (RUNTIME_ONLY) {
  fs.writeFileSync(OUT, js);
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(entry, { force: true });
  console.log('wrote runtime', OUT, (js.length / 1024).toFixed(0) + ' KB');
  process.exit(0);
}

// the murals, as the only assets a CSP-locked page can ever see
const src = fs.readFileSync(path.join(ROOT, 'components/games/FoilCut.js'), 'utf8');
const names = [...src.match(/const MURAL_SRC = \[[\s\S]*?\];/)[0].matchAll(/'(m\d{3})'/g)].map((m) => m[1]);
const murals = {};
let bytes = 0;
for (const n of names) {
  const f = path.join(ROOT, 'public/wallwriter/img', n + '.webp');
  const b = fs.readFileSync(f);
  bytes += b.length;
  murals[n] = 'data:image/webp;base64,' + b.toString('base64');
}

const head = `<title>${PLAYABLE == null ? 'Foil Cut' : 'Foil Cut playable'}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Chakra+Petch:wght@400;500;600;700&display=swap">
<style>
  html, body { margin: 0; padding: 0; background: #04060C; height: 100%; overflow: hidden; }
  body { color-scheme: dark; -webkit-text-size-adjust: 100%; overscroll-behavior: none; }
  #root { position: fixed; inset: 0; }
</style>
<div id="root"></div>
<script>window.__MURALS=${JSON.stringify(murals)};${PLAYABLE == null ? '' : `window.__PLAYABLE=${JSON.stringify({ level: PLAYABLE })};`}</script>
<script>${js}</script>
`;
if (/[^\x00-\x7f]/.test(head)) throw new Error('page is not ASCII');
fs.writeFileSync(OUT, head);
fs.rmSync(work, { recursive: true, force: true });
fs.rmSync(entry, { force: true });
console.log('wrote', OUT, (fs.statSync(OUT).size / 1048576).toFixed(2) + ' MB',
  '| bundle', (js.length / 1024).toFixed(0) + ' KB', '| murals', names.length, (bytes / 1048576).toFixed(2) + ' MB');
