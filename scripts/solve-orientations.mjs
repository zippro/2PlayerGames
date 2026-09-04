/**
 * Dedicated orientation solver for large arrow levels.
 * Usage: node scripts/solve-orientations.mjs <level-id> [--timeout 60]
 * 
 * Uses FULL BACKTRACKING solver (not greedy) to guarantee solvability.
 * Reads the level from arrowLevels.js, tries random orientations
 * with backtracking, and outputs the solvable version.
 */
import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const levelId = parseInt(args.find(a => !a.startsWith('--')) || '0');
let timeout = 60;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--timeout' && args[i+1]) timeout = parseInt(args[i+1]);
}

if (!levelId) {
  console.error('Usage: node scripts/solve-orientations.mjs <level-id> [--timeout 60]');
  process.exit(1);
}

// Parse level from arrowLevels.js
const src = readFileSync(join(__dirname, '..', 'lib', 'arrowLevels.js'), 'utf8');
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

console.log(`📐 Level ${levelId}: ${gridW}×${gridH}, ${arrows.length} arrows`);

// ─── Precompute ───
function computeCells(points) {
  const c = new Set();
  for (let i = 0; i < points.length - 1; i++) {
    const [x1, y1] = points[i], [x2, y2] = points[i + 1];
    const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { c.add(cy * gridW + cx); cx += dx; cy += dy; }
    c.add(y2 * gridW + x2);
  }
  return c;
}

function getEscapeInfo(points) {
  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  return { tipX: last[0], tipY: last[1], dx: Math.sign(last[0] - prev[0]), dy: Math.sign(last[1] - prev[1]) };
}

// Precompute both orientations for each arrow
const arrowData = arrows.map(a => {
  const fwd = a.points;
  const rev = [...a.points].reverse();
  return {
    id: a.id,
    fwdCells: computeCells(fwd), revCells: computeCells(rev),
    fwdEsc: getEscapeInfo(fwd), revEsc: getEscapeInfo(rev),
    fwdPoints: fwd, revPoints: rev,
  };
});

// ─── BACKTRACKING Solver ───
// This tries ALL possible removal orders, not just the first escapable arrow
function canEscape(escInfo, ownCells, occupiedCells) {
  let cx = escInfo.tipX + escInfo.dx;
  let cy = escInfo.tipY + escInfo.dy;
  while (cx >= 0 && cy >= 0 && cx < gridW && cy < gridH) {
    const key = cy * gridW + cx;
    if (occupiedCells.has(key) || ownCells.has(key)) return false;
    cx += escInfo.dx;
    cy += escInfo.dy;
  }
  return true;
}

function backtrackSolve(remaining, cells, escs, occupiedCells, order, deadline) {
  if (remaining.length === 0) return order;
  if (Date.now() > deadline) return null;
  
  // Find all escapable arrows
  for (let ri = 0; ri < remaining.length; ri++) {
    const ai = remaining[ri];
    if (canEscape(escs[ai], cells[ai], occupiedCells)) {
      // Remove this arrow's cells
      for (const c of cells[ai]) occupiedCells.delete(c);
      
      // Recurse
      const newRemaining = remaining.filter((_, i) => i !== ri);
      order.push(ai);
      const result = backtrackSolve(newRemaining, cells, escs, occupiedCells, order, deadline);
      if (result) return result;
      order.pop();
      
      // Restore this arrow's cells
      for (const c of cells[ai]) occupiedCells.add(c);
    }
  }
  
  return null; // No solution from this state
}

// ─── Search ───
const deadline = Date.now() + timeout * 1000;
let found = null, attempts = 0;
const t0 = Date.now();
const n = arrows.length;

console.log(`🔍 Searching with BACKTRACKING solver (${timeout}s timeout, ${n} arrows)...`);

while (Date.now() < deadline) {
  attempts++;
  
  // Random orientation: 0 = forward, 1 = reversed
  const orientations = arrows.map(() => Math.random() < 0.5 ? 1 : 0);
  const cells = orientations.map((o, i) => o ? arrowData[i].revCells : arrowData[i].fwdCells);
  const escs = orientations.map((o, i) => o ? arrowData[i].revEsc : arrowData[i].fwdEsc);
  
  // Build occupied cells
  const occupiedCells = new Set();
  for (let i = 0; i < n; i++) {
    for (const c of cells[i]) occupiedCells.add(c);
  }
  
  // Check for cell overlaps (two arrows sharing a cell = invalid)
  let totalCells = 0;
  for (let i = 0; i < n; i++) totalCells += cells[i].size;
  if (totalCells !== occupiedCells.size) continue; // Skip configs with overlapping cells
  
  const remaining = Array.from({ length: n }, (_, i) => i);
  // Give backtracking solver time proportional to level size
  const solveDeadline = Math.min(Date.now() + Math.max(500, n * 20), deadline);
  const result = backtrackSolve(remaining, cells, escs, occupiedCells, [], solveDeadline);
  
  if (result && result.length === n) {
    found = { orientations, order: result };
    const elapsed = Date.now() - t0;
    console.log(`\n✅ SOLVABLE after ${attempts} attempts (${elapsed}ms)!`);
    console.log(`Order: ${result.map(i => arrows[i].id).join(' → ')}`);
    break;
  }
  
  if (attempts % 500 === 0) {
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    process.stderr.write(`  ${attempts} attempts (${elapsed}s)...\n`);
  }
}

if (!found) {
  console.log(`\n❌ No solvable orientation found in ${attempts} attempts (${timeout}s)`);
  process.exit(1);
}

// Output the solvable level
const solvedArrows = arrows.map((a, i) => ({
  id: a.id,
  points: found.orientations[i] ? [...a.points].reverse() : a.points
}));

console.log(`\n${'═'.repeat(60)}`);
console.log(`LEVEL CODE (paste into arrowLevels.js):`);
console.log(`${'═'.repeat(60)}\n`);

console.log(`  // ── Level ${levelId} — ${gridW}×${gridH}, ${solvedArrows.length} arrows ──`);
console.log(`  { id: ${levelId}, gridW: ${gridW}, gridH: ${gridH}, arrows: [`);
for (const a of solvedArrows) {
  const pts = a.points.map(p => `[${p[0]},${p[1]}]`).join(',');
  console.log(`    { id: '${a.id}', points: [${pts}] },`);
}
console.log(`  ]},`);
console.log(`\n${'═'.repeat(60)}`);
