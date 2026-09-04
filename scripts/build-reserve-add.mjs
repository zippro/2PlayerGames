// build-reserve-add.mjs ──────────────────────────────────────────────────────
// APPEND the screenshots under app/Screenshots/reserve/<folder>/ to the reserve pool
// (lib/reserveLevels.js), keeping the original 50 (ids 1–50). Numeric-named single-colour folders
// (1-50(1)/, 54-80/) use the STANDARD tracer (campaign-style shots); the multi-colour, free-named
// folder(s) in COLOUR_FOLDERS (new/) use the COLOUR tracer (traceLevel) instead. Each level is
// verified solvable + overlap-free before it's kept. New reserve ids continue from 51. Idempotent:
// re-running rebuilds 51+ fresh (the standard tracer is deterministic; the colour folder uses the
// CELL / SKIP / PREPROCESS overrides below).
//
//   node scripts/build-reserve-add.mjs --dry   # trace + verify + report, no write
//   node scripts/build-reserve-add.mjs         # write lib/reserveLevels.js (.bak first)
import { buildLevel, levelToBlock } from './lib/build-level.mjs';
import { traceLevel } from './lib/color-trace.mjs';
import { designSolvable } from './lib/completion.mjs';
import { solve, getArrowCells } from '../lib/arrowLevels.js';
import { RESERVE_LEVELS } from '../lib/reserveLevels.js';
import { readdirSync, existsSync, writeFileSync, copyFileSync } from 'fs';
import { tmpdir } from 'os';
import { join as pjoin } from 'path';
import sharp from 'sharp';

const dry = process.argv.includes('--dry');
const ROOT = 'app/Screenshots/reserve';
const OUT = 'lib/reserveLevels.js';
const KEEP = 50;                                   // ids 1..KEEP are the original reserve set

// reserve/new/ is MULTI-colour (flame/butterfly/etc.) + arbitrarily-named, unlike the single-colour
// numeric folders → it needs the COLOUR tracer (traceLevel), not the standard buildLevel. Per-file CELL
// override fixes a butterfly whose auto grid mis-calibrates (52 arrows vs 9).
const COLOUR_FOLDERS = new Set(['new']);
const CELL = { 'IMG_3359.png': 28 };
const SKIP = new Set();

// bear.png is grayscale line-art (navy/gray lines on WHITE) dropped into the colour folder — the COLOUR
// tracer needs vivid hues and sees ~nothing (0 arrows), so trace it with the STANDARD (luminance) tracer
// after binarising (threshold+negate → light lines on dark). STDGRID pins the tuned grid because
// auto-detect over-fines it (62×45 → 244 drops vs 60×44 → far fewer). This maze is an ultra-dense art
// piece, so even the best solvable trace keeps ~35% of the lines — enough to read as the animal.
const STANDARD = new Set(['bear.png']);
const STDGRID = { 'bear.png': { w: 60, h: 44 } };

// Some shots can't be traced raw and need a sharp pre-pass first. ok_top.png is a 607×445 soccer ball:
// thin 2-colour lines on WHITE, only ~1010 vivid px → the vivid mask sees almost nothing (1–3 arrows).
// Crop the top-right flag, 3× upscale + boost saturation so the lines become vivid → 90 clean arrows.
const PREPROCESS = {
  'ok_top.png': { crop: { left: 0, top: 0, width: 525 }, scale: 3, saturation: 2.2 },
  // bear: crop to the maze bbox, then binarise (threshold) + negate → crisp light lines on black.
  'bear.png': { crop: { left: 24, top: 360, width: 940, height: 684 }, threshold: 238, negate: true },
};
async function preprocessShot(srcPng, cfg) {
  const meta = await sharp(srcPng).metadata();
  const w = cfg.crop ? cfg.crop.width : meta.width;
  const h = cfg.crop ? (cfg.crop.height || meta.height) : meta.height;
  let pipe = sharp(srcPng);
  if (cfg.crop) pipe = pipe.extract({ left: cfg.crop.left, top: cfg.crop.top, width: w, height: h });
  pipe = pipe.resize(Math.round(w * (cfg.scale || 1)), Math.round(h * (cfg.scale || 1)), { kernel: 'lanczos3' });
  if (cfg.threshold) pipe = pipe.grayscale().threshold(cfg.threshold);   // binarise muted line-art on white
  else pipe = pipe.modulate({ saturation: cfg.saturation || 1 }).sharpen();
  if (cfg.negate) pipe = pipe.negate({ alpha: false });                  // → light lines on dark for the std tracer
  const out = pjoin(tmpdir(), `reserve-pp-${srcPng.split('/').pop()}`);
  await pipe.toFile(out);
  return out;
}

const base = RESERVE_LEVELS.filter((l) => l.id <= KEEP);   // keep original; rebuild everything above
const cellsDisjoint = (arrows) => { const seen = new Set(); for (const a of arrows) for (const c of getArrowCells(a)) { if (seen.has(c)) return false; seen.add(c); } return true; };

const folders = readdirSync(ROOT, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
console.log(`reserve folders: ${folders.join(', ')}`);

const added = [], rows = [];
let nextId = KEEP + 1;
for (const folder of folders) {
  const dir = `${ROOT}/${folder}`;
  const colour = COLOUR_FOLDERS.has(folder);
  // numeric folders: id-ordered single-colour shots → standard tracer. colour folders: any *.png
  // (minus SKIP) → colour tracer; sort by name for stable id assignment.
  const files = colour
    ? readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.png') && !SKIP.has(f)).sort()
    : readdirSync(dir).filter((f) => /^\d+\.png$/.test(f)).sort((a, b) => parseInt(a) - parseInt(b));
  for (const f of files) {
    const png = `${dir}/${f}`;
    if (!existsSync(png)) continue;
    try {
      let lv, sim;
      if (colour && STANDARD.has(f)) {
        // grayscale line-art in the colour folder → binarise + STANDARD (luminance) tracer at the tuned grid
        const tracePng = await preprocessShot(png, PREPROCESS[f]);
        const g = STDGRID[f] || {};
        const { level, report } = await buildLevel(tracePng, nextId, g.w, g.h);
        lv = { id: nextId, gridW: level.gridW, gridH: level.gridH, arrows: level.arrows.map((a, i) => ({ id: 'a' + String(i + 1).padStart(2, '0'), points: a.points })) };
        sim = String(report.similarity) + '%';
      } else if (colour) {
        const tracePng = PREPROCESS[f] ? await preprocessShot(png, PREPROCESS[f]) : png;
        const { level } = await traceLevel(tracePng, nextId, CELL[f] ? { cell: CELL[f] } : {});
        const rawOrder = solve(level.arrows, level.gridW, level.gridH);
        const rawValid = !!rawOrder && rawOrder.length === level.arrows.length && cellsDisjoint(level.arrows);
        let arrows;
        if (rawValid) {                       // pristine trace already solvable + overlap-free → keep faithful
          arrows = level.arrows.map((a, i) => ({ id: 'a' + String(i + 1).padStart(2, '0'), points: a.points }));
        } else {                              // clean to guaranteed solvable + overlap-free
          const d = designSolvable(level.arrows.map((a, i) => ({ id: 't' + i, points: a.points })), level.gridW, level.gridH, { saMs: 300 });
          arrows = d.arrows.map((a, i) => ({ id: 'a' + String(i + 1).padStart(2, '0'), points: a.points }));
        }
        lv = { id: nextId, gridW: level.gridW, gridH: level.gridH, arrows };
        sim = '—';
      } else {
        const { level, report } = await buildLevel(png, nextId);   // auto-detects grid (id > 100)
        lv = { id: nextId, gridW: level.gridW, gridH: level.gridH, arrows: level.arrows.map((a, i) => ({ id: 'a' + String(i + 1).padStart(2, '0'), points: a.points })) };
        sim = String(report.similarity) + '%';
      }
      const order = solve(lv.arrows, lv.gridW, lv.gridH);
      const solvable = !!order && order.length === lv.arrows.length;
      const overlap = !cellsDisjoint(lv.arrows);
      const ok = solvable && !overlap && lv.arrows.length > 0;
      rows.push(`${String(nextId).padEnd(4)} ${(folder + '/' + f).padEnd(18)} ${lv.gridW}x${lv.gridH}`.padEnd(36) + ` ${String(lv.arrows.length).padStart(3)}a  sim ${String(sim).padStart(5)}  ${ok ? 'ok✓' : 'INVALID' + (solvable ? '' : ' unsolv') + (overlap ? ' overlap' : '')}`);
      if (ok) { added.push(lv); nextId++; }
    } catch (e) { rows.push(`---  ${folder}/${f}  ERROR ${String(e.message || e).slice(0, 70)}`); }
  }
}

console.log(rows.join('\n'));
const all = base.concat(added);
console.log(`\noriginal ${base.length} + added ${added.length} = ${all.length} reserve levels (new ids ${KEEP + 1}–${KEEP + added.length})`);
const bad = rows.filter((r) => /INVALID|ERROR/.test(r)).length;
if (bad) console.log(`⚠ ${bad} screenshot(s) skipped (not solvable/clean) — see above.`);

if (dry) { console.log('\n--dry: not writing.'); process.exit(0); }
if (existsSync(OUT)) copyFileSync(OUT, OUT + '.bak');
const blocks = all.map(levelToBlock).join('\n');
writeFileSync(OUT,
`// reserveLevels.js — ${all.length} reserve levels (ids 1–${KEEP} colour-traced from sub1-50; ${KEEP + 1}+ traced from app/Screenshots/reserve/).
// Same shape as LEVELS in arrowLevels.js; each verified solvable + overlap-free at build time.
// A held-back pool, SEPARATE from the main progression — swap any into the campaign from the dashboard.
export const RESERVE_LEVELS = [
${blocks}
];
`);
console.log(`✓ wrote ${all.length} reserve levels to ${OUT} (backup ${OUT}.bak)`);
