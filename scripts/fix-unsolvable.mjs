#!/usr/bin/env node
/**
 * Fix unsolvable levels by:
 * 1. Finding self-crossing arrows (blocked in BOTH orientations)
 * 2. Trimming their last point to remove the problematic loop
 * 3. Re-solving orientations with hill-climbing
 * 4. Writing fixed levels back to file
 */
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const LEVELS_FILE = join(ROOT, 'lib', 'arrowLevels.js');
const SOLVE_TIMEOUT = 300; // seconds per level (longer for difficult ones)

// ─── Helpers (self-contained, no require) ───

function getArrowCells(arrow) {
  const cells = new Set();
  const pts = arrow.points;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
    const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { cells.add(`${cx},${cy}`); cx += dx; cy += dy; }
    cells.add(`${x2},${y2}`);
  }
  return cells;
}

function canEscape(arrow, allArrows, gridW, gridH) {
  const otherCells = new Set();
  for (const a of allArrows) {
    if (a.id !== arrow.id) for (const c of getArrowCells(a)) otherCells.add(c);
  }
  const ownCells = getArrowCells(arrow);
  const pts = arrow.points;
  if (pts.length < 2) return false;
  const tip = pts[pts.length - 1], prev = pts[pts.length - 2];
  const dx = Math.sign(tip[0] - prev[0]), dy = Math.sign(tip[1] - prev[1]);
  if (dx === 0 && dy === 0) return false;
  let sx = tip[0] + dx, sy = tip[1] + dy, dist = 1;
  while (sx >= 0 && sy >= 0 && sx < gridW && sy < gridH) {
    const key = `${sx},${sy}`;
    if (otherCells.has(key)) return false;
    if (dist >= 4 && ownCells.has(key)) return false;
    sx += dx; sy += dy; dist++;
  }
  return true;
}

function selfCrossesInDir(arrow, gridW, gridH) {
  const cells = getArrowCells(arrow);
  const pts = arrow.points;
  if (pts.length < 2) return true;
  const tip = pts[pts.length - 1], prev = pts[pts.length - 2];
  const dx = Math.sign(tip[0] - prev[0]), dy = Math.sign(tip[1] - prev[1]);
  if (dx === 0 && dy === 0) return true;
  let sx = tip[0] + dx, sy = tip[1] + dy, dist = 1;
  while (sx >= 0 && sy >= 0 && sx < gridW && sy < gridH) {
    if (dist >= 4 && cells.has(`${sx},${sy}`)) return true;
    sx += dx; sy += dy; dist++;
  }
  return false;
}

function solveDepth(arrows, W, H, maxMs = 500) {
  const N = arrows.length;
  let remaining = [...arrows];
  let depth = 0;
  const deadline = Date.now() + maxMs;
  while (remaining.length > 0 && Date.now() < deadline) {
    const esc = remaining.filter(a => canEscape(a, remaining, W, H));
    if (esc.length === 0) break;
    remaining = remaining.filter(a => a.id !== esc[0].id);
    depth++;
  }
  return remaining.length === 0 ? N : depth;
}

function fullSolve(arrows, W, H, deadlineMs = 10000) {
  if (arrows.length === 0) return true;
  const deadline = Date.now() + deadlineMs;
  for (const a of arrows) {
    if (Date.now() > deadline) return false;
    if (canEscape(a, arrows, W, H)) {
      const rest = arrows.filter(b => b.id !== a.id);
      if (fullSolve(rest, W, H, deadline - Date.now())) return true;
    }
  }
  return false;
}

function solveOrientations(arrows, W, H, timeoutSec) {
  const N = arrows.length;
  const timeLimit = Date.now() + timeoutSec * 1000;
  let bestDepth = 0, bestConfig = null, solved = false;
  
  while (Date.now() < timeLimit && !solved) {
    let current = arrows.map(a => ({
      ...a,
      points: Math.random() < 0.5 ? a.points.map(p => [...p]) : [...a.points].reverse().map(p => [...p])
    }));
    let currentDepth = solveDepth(current, W, H);
    
    let improved = true;
    while (improved && Date.now() < timeLimit && !solved) {
      improved = false;
      const order = [...Array(N).keys()].sort(() => Math.random() - 0.5);
      for (const i of order) {
        if (Date.now() >= timeLimit) break;
        const flipped = current.map((a, j) =>
          j === i ? { ...a, points: [...a.points].reverse().map(p => [...p]) } : { ...a, points: a.points.map(p => [...p]) }
        );
        const fd = solveDepth(flipped, W, H);
        if (fd > currentDepth) {
          current = flipped;
          currentDepth = fd;
          improved = true;
          if (fd > bestDepth) {
            bestDepth = fd;
            bestConfig = current.map(a => ({ id: a.id, points: a.points.map(p => [...p]) }));
          }
          if (fd === N && fullSolve(current, W, H, 10000)) {
            solved = true;
            bestConfig = current.map(a => ({ id: a.id, points: a.points.map(p => [...p]) }));
            break;
          }
        }
      }
    }
    if (currentDepth > bestDepth && !solved) {
      bestDepth = currentDepth;
      bestConfig = current.map(a => ({ id: a.id, points: a.points.map(p => [...p]) }));
    }
  }
  return { solved, bestDepth, bestConfig };
}

// ─── Parse levels from file ───

function parseLevels(src) {
  const levels = [];
  const levelRe = /\/\/ ── Level (\d+) — (\d+)×(\d+), (\d+) arrows ──\n\s*\{ id: \d+, gridW: \d+, gridH: \d+, arrows: \[\n([\s\S]*?)\n\s*\]\}/g;
  let m;
  while ((m = levelRe.exec(src)) !== null) {
    const id = parseInt(m[1]);
    const gridW = parseInt(m[2]), gridH = parseInt(m[3]);
    const arrowsSrc = m[5];
    const arrows = [];
    const aRe = /id: '(a\d+)', points: \[([^\]]*(?:\[[^\]]*\])*[^\]]*)\]/g;
    let am;
    // Line-based parsing
    for (const line of arrowsSrc.split('\n')) {
      const idM = line.match(/id:\s*'(a\d+)'/);
      if (!idM) continue;
      const pts = [];
      const ptRe = /\[(\d+),(\d+)\]/g;
      let pm;
      while ((pm = ptRe.exec(line)) !== null) {
        pts.push([parseInt(pm[1]), parseInt(pm[2])]);
      }
      if (pts.length >= 2) arrows.push({ id: idM[1], points: pts });
    }
    levels.push({ id, gridW, gridH, arrows });
  }
  return levels;
}

// ═══ MAIN ═══

const UNSOLVABLE = [26, 38, 44, 78, 90];

console.log(`\n🔧 Fixing ${UNSOLVABLE.length} unsolvable levels\n`);

const src = readFileSync(LEVELS_FILE, 'utf8');
const allLevels = parseLevels(src);
console.log(`Parsed ${allLevels.length} levels from file\n`);

let totalFixed = 0;

for (const targetId of UNSOLVABLE) {
  const level = allLevels.find(l => l.id === targetId);
  if (!level) { console.log(`L${targetId}: NOT FOUND`); continue; }
  
  const { gridW: W, gridH: H } = level;
  let arrows = level.arrows.map(a => ({ id: a.id, points: a.points.map(p => [...p]) }));
  const N = arrows.length;
  
  process.stdout.write(`L${String(targetId).padStart(3)} (${N}arr): `);
  
  // Step 1: Find and fix self-crossing arrows
  let trimmed = 0;
  for (let i = 0; i < arrows.length; i++) {
    const a = arrows[i];
    const fwdCross = selfCrossesInDir(a, W, H);
    const rev = { ...a, points: [...a.points].reverse().map(p => [...p]) };
    const revCross = selfCrossesInDir(rev, W, H);
    
    if (fwdCross && revCross && a.points.length > 3) {
      // Trim last point
      arrows[i] = { ...a, points: a.points.slice(0, -1).map(p => [...p]) };
      trimmed++;
      
      // Check again after trim
      const t = arrows[i];
      const tFwd = selfCrossesInDir(t, W, H);
      const tRev = selfCrossesInDir({ ...t, points: [...t.points].reverse() }, W, H);
      if (tFwd && tRev && t.points.length > 3) {
        arrows[i] = { ...t, points: t.points.slice(0, -1).map(p => [...p]) };
        trimmed++;
      }
    }
  }
  
  // Filter out arrows that became too short
  arrows = arrows.filter(a => {
    const cells = getArrowCells(a);
    return cells.size >= 5;
  });
  
  // Renumber
  arrows = arrows.map((a, i) => ({ ...a, id: `a${String(i + 1).padStart(2, '0')}` }));
  
  if (trimmed > 0) process.stdout.write(`trimmed ${trimmed}, `);
  
  // Step 2: Solve orientations
  const result = solveOrientations(arrows, W, H, SOLVE_TIMEOUT);
  
  if (result.solved) {
    level.arrows = result.bestConfig;
    totalFixed++;
    console.log(`✅ SOLVED (${arrows.length}arr)`);
  } else {
    if (result.bestConfig) level.arrows = result.bestConfig;
    else level.arrows = arrows;
    console.log(`⚠️ best ${result.bestDepth}/${arrows.length}`);
  }
}

console.log(`\n📊 Fixed: ${totalFixed}/${UNSOLVABLE.length}`);

// ─── Rewrite file ───
console.log('\n═══ WRITING FILE ═══\n');

// Extract header
const headerEnd = src.indexOf('export const LEVELS');
const header = src.substring(0, headerEnd).replace(/\n{3,}/g, '\n\n').trim();

const levelBlocks = allLevels
  .sort((a, b) => a.id - b.id)
  .map(level => {
    const arrowCode = level.arrows.map(a =>
      `    { id: '${a.id}', points: [${a.points.map(p => `[${p[0]},${p[1]}]`).join(', ')}] }`
    ).join(',\n');
    return `  // ── Level ${level.id} — ${level.gridW}×${level.gridH}, ${level.arrows.length} arrows ──\n  { id: ${level.id}, gridW: ${level.gridW}, gridH: ${level.gridH}, arrows: [\n${arrowCode},\n  ]}`;
  });

const output = `${header}

// ─── LEVEL DATA — ${allLevels.length} levels ───
// ═══════════════════════════════════════════════════

export const LEVELS = [
${levelBlocks.join(',\n\n')}
];
`;

writeFileSync(LEVELS_FILE, output);
console.log(`✅ Wrote ${allLevels.length} levels (${output.length} bytes)`);

// ─── Final verification ───
console.log('\n═══ FINAL VERIFICATION ═══\n');
let ok = 0, bad = [];
for (const level of allLevels) {
  if (fullSolve(level.arrows, level.gridW, level.gridH, 10000)) ok++;
  else bad.push(level.id);
}
console.log(`Solvable: ${ok}/${allLevels.length}`);
if (bad.length > 0) console.log(`Still unsolvable: ${bad.join(', ')}`);
console.log('\n✅ DONE');
