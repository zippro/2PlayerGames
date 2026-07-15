#!/usr/bin/env node
// Regenerate the admin browser build of the level-quality library from the single source of truth.
//
//   SOURCE:  ~/2PlayerGames/scripts/lib/level-quality.mjs   (Node ESM — the ONE place logic lives)
//   OUTPUT:  ~/arrowadmin/admin/level-quality.browser.js     (IIFE → window.LQ, loaded by level-editor.html)
//
// The browser build differs from the .mjs in only three fixed spots:
//   • HEADER  — an IIFE opener + the 3 geometry helpers (getArrowCells / getEscapeDir / canArrowEscape)
//               that the .mjs pulls from lib/arrowLevels.js via require(); the browser can't require, so
//               they're INLINED here. Hand-maintained; preserved verbatim across regenerations.
//   • BODY    — everything from `export const RULES` to EOF of the .mjs, with the `export ` keyword
//               stripped. This is the part that changes when you edit the .mjs — the whole point.
//   • FOOTER  — expand() + EXPAND_CELL_CAP (browser-only, no Node caller) and the `window.LQ = {…}`
//               surface. Hand-maintained; preserved verbatim.
//
// So regenerating = keep this file's HEADER/FOOTER, swap in the fresh BODY. Run after ANY .mjs edit:
//   node scripts/build-level-quality-browser.mjs
// It refuses to run if the markers move (so a refactor can't silently drop expand()/window.LQ).
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const here = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(here, 'lib/level-quality.mjs');
const OUT = resolve(here, '../../arrowadmin/admin/level-quality.browser.js');

const src = readFileSync(SRC, 'utf8');
const out = readFileSync(OUT, 'utf8');

// 1) BODY from the .mjs: from `export const RULES` to EOF, `export ` stripped.
const bodyStart = src.indexOf('export const RULES');
if (bodyStart < 0) { console.error('✗ SOURCE: could not find `export const RULES` — aborting.'); process.exit(1); }
const body = src.slice(bodyStart).replace(/^export\s+(function|const|class)\b/gm, '$1');

// 2) HEADER + FOOTER from the existing browser build (preserved verbatim).
const hMark = out.indexOf('\nconst RULES = {');            // header ends just before the RULES block
const fMark = out.indexOf('const EXPAND_CELL_CAP');         // footer = expand() + window.LQ surface
if (hMark < 0) { console.error('✗ OUTPUT: `const RULES = {` marker not found — header shape changed; fix by hand.'); process.exit(1); }
if (fMark < 0) { console.error('✗ OUTPUT: `const EXPAND_CELL_CAP` marker not found — footer shape changed; fix by hand.'); process.exit(1); }
const header = out.slice(0, hMark + 1);                     // through the newline before `const RULES`
const footer = out.slice(fMark);

// 3) Assemble. Body already starts with `const RULES = {`, so header must end right before it.
const next = header + body.replace(/\s*$/, '') + '\n\n' + footer;

// Sanity: the surface must still be intact.
if (!/window\.LQ\s*=\s*\{/.test(next)) { console.error('✗ result lost the window.LQ surface — aborting, not written.'); process.exit(1); }
for (const fn of ['rebalanceDirections', 'fillEmptiness', 'lengthenShort', 'mixLevels', 'refine', 'assess', 'expand']) {
  if (!next.includes('function ' + fn) && !new RegExp('\\b' + fn + '\\b\\s*[:=]').test(next)) {
    console.error(`✗ result is missing ${fn} — aborting, not written.`); process.exit(1);
  }
}

if (next === out) { console.log('• level-quality.browser.js already up to date.'); process.exit(0); }
writeFileSync(OUT, next);
console.log(`✓ regenerated ${OUT}`);
console.log(`  body ${body.length} chars · header ${header.length} · footer ${footer.length} · total ${next.length}`);
