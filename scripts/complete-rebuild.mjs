#!/usr/bin/env node
/**
 * COMPLETE REBUILD: Traces all 100 levels, solves orientations in memory,
 * writes a clean arrowLevels.js in one pass. No regex patching.
 */
import { execSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const LEVELS_FILE = join(ROOT, 'lib', 'arrowLevels.js');
const SOLVE_TIMEOUT = 120; // seconds per level

// ─── Extract header (functions) from current file ───
const currentSrc = readFileSync(LEVELS_FILE, 'utf8');
const headerEnd = currentSrc.indexOf('export const LEVELS');
const header = currentSrc.substring(0, headerEnd).replace(/\n{3,}/g, '\n\n').trim();

// ─── Helper: parse arrow code from tracer output ───
function parseTraceOutput(out) {
  const codeMatch = out.match(/LEVEL CODE[^\n]*\n═+\n\n([\s\S]*?)\n\n═+/);
  if (!codeMatch) return null;
  
  const gridMatch = out.match(/Grid: (\d+)×(\d+)/);
  const arrowMatch = out.match(/Traced (\d+) arrows/);
  
  let code = codeMatch[1].trim();
  if (code.endsWith(',')) code = code.slice(0, -1);
  
  return {
    code,
    gridW: gridMatch ? parseInt(gridMatch[1]) : 0,
    gridH: gridMatch ? parseInt(gridMatch[2]) : 0,
    arrowCount: arrowMatch ? parseInt(arrowMatch[1]) : 0
  };
}

// ─── Helper: parse arrows from level code string ───
const MIN_ARROW_CELLS = 4;      // Minimum total cells per arrow (removes 1-2 cell tracing artifacts)

function countCells(pts) {
  const cells = new Set();
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
    const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { cells.add(`${cx},${cy}`); cx += dx; cy += dy; }
    cells.add(`${x2},${y2}`);
  }
  return cells.size;
}

function parseArrows(code) {
  const arrows = [];
  const lines = code.split('\n');
  for (const line of lines) {
    const idMatch = line.match(/id:\s*'(a\d+)'/);
    if (!idMatch) continue;
    const id = idMatch[1];
    const pts = [];
    const ptRe = /\[(\d+),\s*(\d+)\]/g;
    let pm;
    while ((pm = ptRe.exec(line)) !== null) {
      pts.push([parseInt(pm[1]), parseInt(pm[2])]);
    }
    if (pts.length >= 2 && countCells(pts) >= MIN_ARROW_CELLS) {
      arrows.push({ id, points: pts });
    }
  }
  // Renumber arrow IDs sequentially
  return arrows.map((a, i) => ({ ...a, id: `a${String(i + 1).padStart(2, '0')}` }));
}

// ─── Helper: get cells an arrow occupies (cached) ───
const _cellCache = new Map();
function getArrowCells(arrow) {
  const key = arrow.id + ':' + arrow.points.map(p=>p.join(',')).join(';');
  if (_cellCache.has(key)) return _cellCache.get(key);
  const cells = new Set();
  const pts = arrow.points;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
    const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { cells.add(`${cx},${cy}`); cx += dx; cy += dy; }
    cells.add(`${x2},${y2}`);
  }
  _cellCache.set(key, cells);
  return cells;
}

// ─── Helper: can arrow escape? (optimized with pre-built cell set) ───
// Smart escape direction: use longest final segment ≥ 2 cells
function getSmartEscapeDir(pts) {
  for (let i = pts.length - 1; i > 0; i--) {
    const dx = pts[i][0] - pts[i-1][0];
    const dy = pts[i][1] - pts[i-1][1];
    if (Math.abs(dx) + Math.abs(dy) >= 2) return { dx: Math.sign(dx), dy: Math.sign(dy) };
  }
  const last = pts[pts.length - 1], prev = pts[pts.length - 2];
  return { dx: Math.sign(last[0] - prev[0]), dy: Math.sign(last[1] - prev[1]) };
}

// Build path index map for tail retraction
function buildPathIndexMap(pts) {
  const map = new Map();
  let idx = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
    const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) {
      const key = `${cx},${cy}`;
      if (!map.has(key)) map.set(key, idx);
      cx += dx; cy += dy; idx++;
    }
  }
  const last = pts[pts.length - 1];
  if (!map.has(`${last[0]},${last[1]}`)) map.set(`${last[0]},${last[1]}`, idx);
  return map;
}

function canEscapeFast(arrow, otherCellSet, gridW, gridH) {
  const pts = arrow.points;
  if (pts.length < 2) return false;
  const { dx, dy } = getSmartEscapeDir(pts);
  if (dx === 0 && dy === 0) return false;
  const tip = pts[pts.length - 1];
  // Only check 1 cell ahead — matches game behavior
  const sx = tip[0] + dx, sy = tip[1] + dy;
  if (sx < 0 || sy < 0 || sx >= gridW || sy >= gridH) return true;
  return !otherCellSet.has(`${sx},${sy}`);
}

function canEscape(arrow, allArrows, gridW, gridH) {
  const otherCells = new Set();
  for (const a of allArrows) {
    if (a.id !== arrow.id) for (const c of getArrowCells(a)) otherCells.add(c);
  }
  return canEscapeFast(arrow, otherCells, gridW, gridH);
}

// ─── Helper: sequential removal depth (optimized: remove ALL escapable per round) ───
function solveDepth(arrows, W, H, maxMs = 300) {
  const N = arrows.length;
  let remaining = [...arrows];
  let depth = 0;
  const deadline = Date.now() + maxMs;
  while (remaining.length > 0 && Date.now() < deadline) {
    // Build combined cell set once per round
    const allCells = new Map(); // arrowId -> cells
    const combined = new Set();
    for (const a of remaining) {
      const cells = getArrowCells(a);
      allCells.set(a.id, cells);
      for (const c of cells) combined.add(c);
    }
    // Find ALL escapable arrows this round
    const escapable = [];
    for (const a of remaining) {
      const otherCells = new Set(combined);
      for (const c of allCells.get(a.id)) otherCells.delete(c);
      if (canEscapeFast(a, otherCells, W, H)) escapable.push(a.id);
    }
    if (escapable.length === 0) break;
    const escSet = new Set(escapable);
    remaining = remaining.filter(a => !escSet.has(a.id));
    depth += escapable.length;
  }
  return remaining.length === 0 ? N : depth;
}

// ─── Helper: full solve check ───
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

// ─── Helper: simulate game and return stuck arrows ───
function simulateGame(arrows, W, H) {
  let remaining = [...arrows];
  while (true) {
    const allCells = new Map();
    const combined = new Set();
    for (const a of remaining) {
      const cells = getArrowCells(a);
      allCells.set(a.id, cells);
      for (const c of cells) combined.add(c);
    }
    const escapable = [];
    for (const a of remaining) {
      const otherCells = new Set(combined);
      for (const c of allCells.get(a.id)) otherCells.delete(c);
      if (canEscapeFast(a, otherCells, W, H)) escapable.push(a.id);
    }
    if (escapable.length === 0) break;
    const escSet = new Set(escapable);
    remaining = remaining.filter(a => !escSet.has(a.id));
  }
  return remaining; // stuck arrows
}

// ─── Helper: find what blocks each stuck arrow ───
function findBlockers(stuckArrows, W, H) {
  const blockers = new Map(); // arrowId -> Set of blocker arrowIds
  for (const a of stuckArrows) {
    const dir = getSmartEscapeDir(a.points);
    const tip = a.points[a.points.length - 1];
    const pathIdx = buildPathIndexMap(a.points);
    let sx = tip[0] + dir.dx, sy = tip[1] + dir.dy, dist = 1;
    const myBlockers = new Set();
    
    while (sx >= 0 && sy >= 0 && sx < W && sy < H) {
      const key = `${sx},${sy}`;
      // Check other stuck arrows
      for (const o of stuckArrows) {
        if (o.id !== a.id && getArrowCells(o).has(key)) {
          myBlockers.add(o.id);
        }
      }
      // Check self-crossing
      if (pathIdx.has(key) && pathIdx.get(key) >= dist) {
        myBlockers.add(a.id + ':self');
      }
      if (myBlockers.size > 0) break;
      sx += dir.dx; sy += dir.dy; dist++;
    }
    blockers.set(a.id, myBlockers);
  }
  return blockers;
}

// ─── CYCLE-BREAKING SOLVER ───
// Instead of random search, this solver:
// 1. Simulates the game to find stuck arrows
// 2. Builds a dependency graph (who blocks whom)
// 3. Tries flipping stuck arrows to break cycles
// 4. Picks the flip that frees the most arrows
// 5. Repeats until solved or no improvement
function solveOrientations(arrows, W, H, timeoutSec) {
  const N = arrows.length;
  const timeLimit = Date.now() + timeoutSec * 1000;
  
  // Start with default orientations
  let current = arrows.map(a => ({ ...a, points: a.points.map(p => [...p]) }));
  let stuck = simulateGame(current, W, H);
  
  if (stuck.length === 0) {
    return { solved: true, bestDepth: N, bestConfig: current };
  }
  
  let bestStuck = stuck.length;
  let bestConfig = current.map(a => ({ id: a.id, points: a.points.map(p => [...p]) }));
  
  // Phase 1: Try flipping each stuck arrow individually
  let improved = true;
  let passes = 0;
  while (improved && Date.now() < timeLimit && stuck.length > 0) {
    improved = false;
    passes++;
    const stuckIds = new Set(stuck.map(a => a.id));
    
    for (const sa of stuck) {
      if (Date.now() >= timeLimit) break;
      
      // Try flipping this stuck arrow
      const flipped = current.map(a => 
        a.id === sa.id 
          ? { ...a, points: [...a.points].reverse().map(p => [...p]) }
          : { ...a, points: a.points.map(p => [...p]) }
      );
      const newStuck = simulateGame(flipped, W, H);
      
      if (newStuck.length < stuck.length) {
        current = flipped;
        stuck = newStuck;
        improved = true;
        if (newStuck.length < bestStuck) {
          bestStuck = newStuck.length;
          bestConfig = current.map(a => ({ id: a.id, points: a.points.map(p => [...p]) }));
        }
        if (newStuck.length === 0) {
          return { solved: true, bestDepth: N, bestConfig };
        }
        break; // restart the loop with new stuck set
      }
    }
  }
  
  // Phase 2: Try flipping PAIRS of stuck arrows (for mutual blocks)
  stuck = simulateGame(current, W, H);
  if (stuck.length > 0 && stuck.length <= 30 && Date.now() < timeLimit) {
    for (let i = 0; i < stuck.length && Date.now() < timeLimit; i++) {
      for (let j = i + 1; j < stuck.length && Date.now() < timeLimit; j++) {
        const flipped = current.map(a => {
          if (a.id === stuck[i].id || a.id === stuck[j].id) {
            return { ...a, points: [...a.points].reverse().map(p => [...p]) };
          }
          return { ...a, points: a.points.map(p => [...p]) };
        });
        const newStuck = simulateGame(flipped, W, H);
        if (newStuck.length < bestStuck) {
          bestStuck = newStuck.length;
          current = flipped;
          stuck = newStuck;
          bestConfig = current.map(a => ({ id: a.id, points: a.points.map(p => [...p]) }));
          if (newStuck.length === 0) {
            return { solved: true, bestDepth: N, bestConfig };
          }
        }
      }
    }
  }
  
  // Phase 3: Random hill-climbing with remaining time (fallback)
  while (Date.now() < timeLimit && bestStuck > 0) {
    let trial = bestConfig.map(a => ({
      ...a,
      points: Math.random() < 0.5 ? [...a.points].map(p=>[...p]) : [...a.points].reverse().map(p=>[...p])
    }));
    let trialStuck = simulateGame(trial, W, H);
    
    // Hill climb from this random start
    let hcImproved = true;
    while (hcImproved && Date.now() < timeLimit) {
      hcImproved = false;
      const order = [...Array(N).keys()].sort(() => Math.random() - 0.5);
      for (const idx of order) {
        if (Date.now() >= timeLimit) break;
        const flipped = trial.map((a, j) =>
          j === idx ? { ...a, points: [...a.points].reverse().map(p=>[...p]) } : { ...a, points: a.points.map(p=>[...p]) }
        );
        const fs = simulateGame(flipped, W, H);
        if (fs.length < trialStuck.length) {
          trial = flipped;
          trialStuck = fs;
          hcImproved = true;
          if (fs.length < bestStuck) {
            bestStuck = fs.length;
            bestConfig = trial.map(a => ({ id: a.id, points: a.points.map(p => [...p]) }));
            if (fs.length === 0) return { solved: true, bestDepth: N, bestConfig };
          }
        }
      }
    }
  }
  
  return { solved: bestStuck === 0, bestDepth: N - bestStuck, bestConfig };
}

// ═══════════════════════════════════════════
// MAIN
// ═══════════════════════════════════════════

console.log('\n🚀 COMPLETE REBUILD of all 100 levels\n');

const allLevels = []; // { id, gridW, gridH, arrows: [{id, points}] }

// ─── Phase 1: Trace all 100 levels ───
console.log('═══ PHASE 1: TRACING ALL 100 LEVELS ═══\n');

for (let id = 1; id <= 100; id++) {
  const refImg = join(ROOT, 'public', `level${id}-ref.png`);
  process.stdout.write(`L${String(id).padStart(3)}: `);
  
  try {
    const out = execSync(
      `node scripts/fast-trace.mjs "${refImg}" --id ${id} --no-solve`,
      { cwd: ROOT, encoding: 'utf8', timeout: 30000 }
    );
    
    const result = parseTraceOutput(out);
    if (result) {
      const arrows = parseArrows(result.code);
      allLevels.push({ id, gridW: result.gridW, gridH: result.gridH, arrows });
      console.log(`${result.gridW}×${result.gridH} ${arrows.length}arr ✓`);
    } else {
      console.log('❌ no code');
    }
  } catch (e) {
    console.log(`❌ trace failed`);
  }
}

console.log(`\n📊 Traced: ${allLevels.length}/100\n`);

// ─── Phase 2: Solve orientations ───
console.log('═══ PHASE 2: SOLVING ORIENTATIONS ═══\n');

let solvedCount = 0, unsolvableList = [];

for (const level of allLevels) {
  const { id, gridW: W, gridH: H, arrows } = level;
  const N = arrows.length;
  
  // Quick check if already solvable
  if (fullSolve(arrows, W, H, 3000)) {
    solvedCount++;
    process.stdout.write(`L${String(id).padStart(3)}: ✅ already\n`);
    continue;
  }
  
  process.stdout.write(`L${String(id).padStart(3)} (${N}arr): `);
  const result = solveOrientations(arrows, W, H, SOLVE_TIMEOUT);
  
  if (result.solved) {
    level.arrows = result.bestConfig;
    solvedCount++;
    console.log(`✅ SOLVED`);
  } else {
    if (result.bestConfig) level.arrows = result.bestConfig;
    unsolvableList.push(id);
    console.log(`⚠️ best ${result.bestDepth}/${N}`);
  }
}

console.log(`\n📊 Solved: ${solvedCount}/${allLevels.length}`);
if (unsolvableList.length > 0) console.log(`⚠️ Unsolvable: ${unsolvableList.join(', ')}`);

// ─── Phase 3: Write clean file ───
console.log('\n═══ PHASE 3: WRITING CLEAN FILE ═══\n');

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

// ─── Phase 4: Verify ───
console.log('\n═══ PHASE 4: VERIFICATION ═══\n');

// Verify by re-reading the file
let verifyOk = 0, verifyBad = [];
for (const level of allLevels) {
  if (fullSolve(level.arrows, level.gridW, level.gridH, 10000)) {
    verifyOk++;
  } else {
    verifyBad.push(level.id);
  }
}

console.log(`✅ Solvable: ${verifyOk}/${allLevels.length}`);
if (verifyBad.length > 0) console.log(`❌ Unsolvable: ${verifyBad.join(', ')}`);

// Check missing
const ids = new Set(allLevels.map(l => l.id));
const missing = [];
for (let i = 1; i <= 100; i++) if (!ids.has(i)) missing.push(i);
if (missing.length > 0) console.log(`⚠️ Missing: ${missing.join(', ')}`);

console.log('\n✅ REBUILD COMPLETE');
