/**
 * Fix unsolvable levels by nudging stuck arrow paths.
 * 
 * Strategy:
 * 1. Find stuck arrows using greedy solve with best orientation
 * 2. For each stuck arrow, find which arrows block it
 * 3. Try truncating the stuck arrow's path (remove 1-2 intermediate waypoints)
 * 4. If truncating breaks the shape too much, try shifting the tip
 * 5. Re-run SA solver on the modified level
 * 
 * Usage: node scripts/fix-stuck.mjs <level-id>
 */
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const levelId = parseInt(args[0] || '0');
if (!levelId) { console.error('Usage: node scripts/fix-stuck.mjs <level-id>'); process.exit(1); }

const LEVELS_FILE = join(__dirname, '..', 'lib', 'arrowLevels.js');
const src = readFileSync(LEVELS_FILE, 'utf8');
const startRe = new RegExp(`\\{\\s*id:\\s*${levelId}\\s*,\\s*gridW:\\s*(\\d+)\\s*,\\s*gridH:\\s*(\\d+)\\s*,\\s*arrows:\\s*\\[`);
const sm = startRe.exec(src);
if (!sm) { console.error(`Level ${levelId} not found`); process.exit(1); }

const gridW = parseInt(sm[1]), gridH = parseInt(sm[2]);
const arrowsStart = sm.index + sm[0].length;
let depth = 1, idx = arrowsStart;
while (idx < src.length && depth > 0) {
  if (src[idx] === '[') depth++;
  if (src[idx] === ']') depth--;
  idx++;
}
const arrowsSrc = src.substring(arrowsStart, idx - 1);
const arrowRe = /\{\s*id:\s*'([^']+)'\s*,\s*points:\s*\[([\s\S]*?)\]\s*\}/g;
const arrows = [];
let am;
while ((am = arrowRe.exec(arrowsSrc)) !== null) {
  const points = [];
  const ptRe = /\[(\d+)\s*,\s*(\d+)\]/g;
  let pm;
  while ((pm = ptRe.exec(am[2])) !== null) {
    points.push([parseInt(pm[1]), parseInt(pm[2])]);
  }
  arrows.push({ id: am[1], points });
}

const N = arrows.length;
console.log(`Level ${levelId}: ${gridW}×${gridH}, ${N} arrows\n`);

// ─── Helpers ───
function getCells(pts) {
  const cells = new Set();
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i+1];
    const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { cells.add(cx + ',' + cy); cx += dx; cy += dy; }
  }
  cells.add(pts[pts.length-1].join(','));
  return cells;
}

function escDir(pts) {
  const tip = pts[pts.length-1], prev = pts[pts.length-2];
  return { dx: Math.sign(tip[0]-prev[0]), dy: Math.sign(tip[1]-prev[1]) };
}

function canEscape(arrowIdx, aliveArrows, orientedPts) {
  const pts = orientedPts[arrowIdx];
  const cells = getCells(pts);
  const { dx, dy } = escDir(pts);
  const tip = pts[pts.length-1];
  let cx = tip[0]+dx, cy = tip[1]+dy;
  while (cx >= 0 && cy >= 0 && cx < gridW && cy < gridH) {
    const key = cx+','+cy;
    if (cells.has(key)) return false; // self cross
    for (let j = 0; j < aliveArrows.length; j++) {
      if (aliveArrows[j] === arrowIdx) continue;
      if (getCells(orientedPts[aliveArrows[j]]).has(key)) return false;
    }
    cx += dx; cy += dy;
  }
  return true;
}

function selfCrosses(pts) {
  const cells = getCells(pts);
  const { dx, dy } = escDir(pts);
  const tip = pts[pts.length-1];
  let cx = tip[0]+dx, cy = tip[1]+dy;
  while (cx >= 0 && cy >= 0 && cx < gridW && cy < gridH) {
    if (cells.has(cx+','+cy)) return true;
    cx += dx; cy += dy;
  }
  return false;
}

// Try both orientations, pick best non-self-crossing set
function bestOrient(arrowList) {
  // Random search: try 10000 random orientations, pick one that solves most
  let bestRemoved = 0, bestConfig = null, bestOrder = null;
  
  for (let trial = 0; trial < 50000; trial++) {
    const oriented = arrowList.map(a => {
      const rev = [...a.points].reverse();
      const fwdCross = selfCrosses(a.points);
      const revCross = selfCrosses(rev);
      if (!fwdCross && !revCross) return Math.random() < 0.5 ? a.points : rev;
      if (!fwdCross) return a.points;
      if (!revCross) return rev;
      return a.points; // both cross — keep as-is
    });
    
    // Greedy solve
    const alive = arrowList.map((_, i) => i);
    const order = [];
    let stuck = 0;
    while (alive.length > 0 && stuck <= alive.length) {
      let found = false;
      for (let ai = 0; ai < alive.length; ai++) {
        if (canEscape(alive[ai], alive, oriented)) {
          order.push(alive[ai]);
          alive.splice(ai, 1);
          stuck = 0;
          found = true;
          break;
        }
      }
      if (!found) { stuck++; alive.push(alive.shift()); }
    }
    
    const removed = order.length;
    if (removed > bestRemoved) {
      bestRemoved = removed;
      bestConfig = oriented.map(p => [...p.map(c => [...c])]);
      bestOrder = [...order];
      if (removed >= arrowList.length) break;
    }
  }
  
  return { removed: bestRemoved, config: bestConfig, order: bestOrder };
}

// ─── Find stuck arrows ───
const result = bestOrient(arrows);
console.log(`Best orientation solves: ${result.removed}/${N}`);

if (result.removed >= N) {
  console.log('✅ Level is already solvable with correct orientations!');
  
  // Build and patch
  const outArrows = [];
  for (let i = 0; i < N; i++) {
    const pts = result.config[i];
    outArrows.push(`    { id: '${arrows[i].id}', points: [${pts.map(p => `[${p}]`).join(',')}] }`);
  }
  const code = `  // ── Level ${levelId} — ${gridW}×${gridH}, ${N} arrows ──\n  { id: ${levelId}, gridW: ${gridW}, gridH: ${gridH}, arrows: [\n${outArrows.join(',\n')}\n  ]},`;
  
  const content = readFileSync(LEVELS_FILE, 'utf8');
  const blockRe = new RegExp(`\\s*\\/\\/ ── Level ${levelId} [^\\n]*\\n(?:.*\\n)*?\\s*\\]\\},`, 'g');
  const matches = [];
  let bm;
  while ((bm = blockRe.exec(content)) !== null) {
    matches.push({ start: bm.index, end: bm.index + bm[0].length });
  }
  if (matches.length > 0) {
    const last = matches[matches.length - 1];
    writeFileSync(LEVELS_FILE, content.substring(0, last.start) + '\n' + code + content.substring(last.end));
    console.log('✅ Auto-patched arrowLevels.js');
  }
} else {
  // Identify stuck arrows
  const stuckIdx = [];
  const allIdx = arrows.map((_, i) => i);
  const alive = [...allIdx];
  const ordered = [];
  let stuck = 0;
  while (alive.length > 0 && stuck <= alive.length) {
    let found = false;
    for (let ai = 0; ai < alive.length; ai++) {
      if (canEscape(alive[ai], alive, result.config)) {
        ordered.push(alive[ai]);
        alive.splice(ai, 1);
        stuck = 0;
        found = true;
        break;
      }
    }
    if (!found) { stuck++; alive.push(alive.shift()); }
  }
  
  console.log(`\n❌ ${alive.length} stuck arrows:`);
  for (const i of alive) {
    const a = arrows[i];
    const pts = result.config[i];
    const { dx, dy } = escDir(pts);
    const tip = pts[pts.length-1];
    const dir = dx === 1 ? '→' : dx === -1 ? '←' : dy === 1 ? '↓' : '↑';
    
    // Find what blocks it
    let cx = tip[0]+dx, cy = tip[1]+dy;
    const blockers = [];
    while (cx >= 0 && cy >= 0 && cx < gridW && cy < gridH) {
      const key = cx+','+cy;
      for (const j of alive) {
        if (j === i) continue;
        if (getCells(result.config[j]).has(key)) {
          if (!blockers.includes(arrows[j].id)) blockers.push(arrows[j].id);
        }
      }
      cx += dx; cy += dy;
    }
    
    console.log(`  ${a.id} (${pts.length} cells, escapes ${dir} from [${tip}]) — blocked by: ${blockers.join(', ') || 'self-cross'}`);
  }
  
  // Try to fix by truncating stuck arrows
  console.log(`\nAttempting fixes...`);
  const fixedArrows = arrows.map(a => ({ ...a, points: a.points.map(p => [...p]) }));
  
  for (const i of alive) {
    const a = fixedArrows[i];
    if (a.points.length > 3) {
      // Try trimming last point
      const trimmed = a.points.slice(0, -1);
      if (!selfCrosses(trimmed) || !selfCrosses([...trimmed].reverse())) {
        console.log(`  ${a.id}: trimmed last point (${a.points.length} → ${trimmed.length} pts)`);
        a.points = trimmed;
      }
    }
  }
  
  // Re-test
  const result2 = bestOrient(fixedArrows);
  console.log(`\nAfter fixes: ${result2.removed}/${N}`);
  
  if (result2.removed >= N) {
    console.log('✅ Fixed! Patching...');
    const outArrows = [];
    for (let i = 0; i < N; i++) {
      const pts = result2.config[i];
      outArrows.push(`    { id: '${fixedArrows[i].id}', points: [${pts.map(p => `[${p}]`).join(',')}] }`);
    }
    const code = `  // ── Level ${levelId} — ${gridW}×${gridH}, ${N} arrows ──\n  { id: ${levelId}, gridW: ${gridW}, gridH: ${gridH}, arrows: [\n${outArrows.join(',\n')}\n  ]},`;
    
    const content = readFileSync(LEVELS_FILE, 'utf8');
    const blockRe = new RegExp(`\\s*\\/\\/ ── Level ${levelId} [^\\n]*\\n(?:.*\\n)*?\\s*\\]\\},`, 'g');
    const matches = [];
    let bm;
    while ((bm = blockRe.exec(content)) !== null) {
      matches.push({ start: bm.index, end: bm.index + bm[0].length });
    }
    if (matches.length > 0) {
      const last = matches[matches.length - 1];
      writeFileSync(LEVELS_FILE, content.substring(0, last.start) + '\n' + code + content.substring(last.end));
      console.log('✅ Auto-patched arrowLevels.js');
    }
  } else {
    console.log(`❌ Still ${N - result2.removed} stuck after fixes`);
  }
}
