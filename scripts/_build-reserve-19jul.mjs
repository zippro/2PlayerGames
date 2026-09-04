// Trace ~/Desktop/51-120 into PERFECT-CLEAN reserve levels for folder "19jul26new".
// Quality bar (user): NO 1-cell arrows, NO 1-cell head-turns (last segment must be >=2),
// solvable + overlap-free + no self-block, varied (dedup identical), and exclude anything
// that can't be made clean. Prefer STRAIGHTEN (recover the real arrow) over DROP.
import { buildLevel } from './lib/build-level.mjs';
import { createRequire } from 'module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { canArrowEscape, getArrowCells, getEscapeDir } = require('../lib/arrowLevels.js');

const SRC = path.join(os.homedir(), 'Desktop', '51-120');
const OUT = process.env.OUT || '/tmp/reserve-19jul.json';
const IDS = [];
for (let n = 51; n <= 100; n++) IDS.push(n);
for (let n = 111; n <= 120; n++) IDS.push(n);

// ── geometry helpers ──
const segLens = (pts) => { const s = []; for (let i = 0; i < pts.length - 1; i++) s.push(Math.abs(pts[i+1][0]-pts[i][0]) + Math.abs(pts[i+1][1]-pts[i][1])); return s; };
const totalLen = (pts) => segLens(pts).reduce((a,b)=>a+b,0);
const lastSeg = (pts) => { const s = segLens(pts); return s.length ? s[s.length-1] : 0; };
const isBad = (a) => totalLen(a.points) < 2 || lastSeg(a.points) < 2;   // 1-grid arrow OR 1-grid head-turn
// straighten: drop trailing 1-cell turns until the head segment is >=2 (or too short)
function straighten(pts) {
  let p = pts.map(c => [...c]);
  while (p.length > 2 && lastSeg(p) < 2) p = p.slice(0, p.length - 1);
  return p;
}
// extend: lengthen the head segment to >=2 by pushing the tip outward (keeps the arrow's direction
// + reach — the FAITHFUL fix). Returns null if it would leave the board.
function extend(pts, gw, gh) {
  const p = pts.map(c => [...c]); const n = p.length;
  const tip = p[n-1], prev = p[n-2];
  const dx = Math.sign(tip[0]-prev[0]), dy = Math.sign(tip[1]-prev[1]);
  const need = 2 - lastSeg(p);
  const nt = [tip[0] + dx*need, tip[1] + dy*need];
  if (nt[0] < 0 || nt[1] < 0 || nt[0] >= gw || nt[1] >= gh) return null;
  p[n-1] = nt;
  return p;
}
// also lengthen a 1-cell STRAIGHT arrow (2 points, 1 step) by pushing the tip out
function extendStraight(pts, gw, gh) { return extend(pts, gw, gh); }
// ── validity (game rule) ──
function solvable(arrows, gw, gh) {
  let a = arrows.map(x => ({ id: x.id, points: x.points.map(p => [...p]) }));
  let prog = true;
  while (prog) { prog = false; for (let i = 0; i < a.length; i++) { if (canArrowEscape(a[i], a, gw, gh)) { a.splice(i,1); prog = true; i--; } } }
  return a.length === 0;
}
function overlapFree(arrows) { const o = {}; for (const a of arrows) for (const k of getArrowCells(a)) { if (o[k] != null && o[k] !== a.id) return false; o[k] = a.id; } return true; }
function selfBlocks(a, gw, gh) { const c = getArrowCells(a), tip = a.points[a.points.length-1], { dx, dy } = getEscapeDir(a); let x = tip[0]+dx, y = tip[1]+dy; while (x>=0 && x<gw && y>=0 && y<gh) { if (c.has(x+','+y)) return true; x+=dx; y+=dy; } return false; }
const selfBlockFree = (arrows, gw, gh) => arrows.every(a => !selfBlocks(a, gw, gh));
const clean = (arrows, gw, gh) => arrows.length > 0 && overlapFree(arrows) && selfBlockFree(arrows, gw, gh) && solvable(arrows, gw, gh);

function cleanLevel(level) {
  const gw = level.gridW, gh = level.gridH;
  let arrows = level.arrows.map(a => ({ id: a.id, points: a.points.map(p => [...p]) }));
  let straightened = 0, extended = 0;
  // Phase 1 — fix short-head/1-cell arrows while keeping the whole level clean.
  //   Prefer EXTEND (keeps direction + reach = faithful), then STRAIGHTEN (drops the tiny turn).
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < arrows.length; i++) {
      const a = arrows[i];
      if (!isBad(a)) continue;
      const cands = [ ['ext', extend(a.points, gw, gh)], ['str', straighten(a.points)] ];
      for (const [kind, np] of cands) {
        if (!np || np.length < 2 || lastSeg(np) < 2 || totalLen(np) < 2) continue;
        const trial = arrows.map((x, j) => j === i ? { id: x.id, points: np } : x);
        if (clean(trial, gw, gh)) { arrows = trial; if (kind === 'ext') extended++; else straightened++; changed = true; break; }
      }
    }
  }
  // Phase 2 — drop any still-bad arrows (dropping always preserves solvability)
  const before = arrows.length;
  arrows = arrows.filter(a => !isBad(a));
  const dropped = before - arrows.length;
  // renumber arrow ids
  arrows = arrows.map((a, i) => ({ id: 'a' + String(i+1).padStart(2,'0'), points: a.points }));
  return { arrows, straightened, extended, dropped };
}

const sig = (l) => JSON.stringify(l.arrows.map(a => a.points));
const seen = new Set();
const out = [];
const rows = [];
for (const n of IDS) {
  const ref = path.join(SRC, `${n}.png`);
  if (!fs.existsSync(ref)) { rows.push(`${n}\tMISSING`); continue; }
  try {
    const { level, report } = await buildLevel(ref, n);
    const { arrows, straightened, extended, dropped } = cleanLevel(level);
    const gw = level.gridW, gh = level.gridH;
    const bad = arrows.filter(isBad).length;
    const ok = bad === 0 && clean(arrows, gw, gh) && arrows.length >= 3;
    const dupKey = sig({ arrows });
    const isDup = seen.has(dupKey);
    let verdict;
    if (!ok) verdict = bad ? 'FAIL(bad-remain)' : (arrows.length < 3 ? 'FAIL(too-sparse)' : 'FAIL(unclean)');
    else if (isDup) verdict = 'FAIL(dup)';
    else { verdict = 'PASS'; seen.add(dupKey); out.push({ src: n, gridW: gw, gridH: gh, arrows }); }
    rows.push(`${n}\t${gw}x${gh}\traw ${report.finalArrows}\t-> ${arrows.length} arr\text ${extended}\tstr ${straightened}\tdrop ${dropped}\tbad ${bad}\t${verdict}`);
  } catch (e) { rows.push(`${n}\tERROR ${e.message}`); }
}
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(rows.join('\n'));
console.log(`\n=== ${out.length}/${IDS.length} PASS (perfect-clean) → ${OUT} ===`);
const fails = rows.filter(r => r.includes('FAIL')).length;
console.log(`fails: ${fails} · avg arrows/level: ${out.length ? (out.reduce((s,l)=>s+l.arrows.length,0)/out.length).toFixed(1) : 0}`);
