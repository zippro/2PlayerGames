/**
 * Smart orientation solver for large arrow levels.
 * Uses a constructive approach: for each arrow, pick the orientation that
 * maximizes escapability, then verify with backtracking.
 * 
 * Usage: node scripts/smart-solve.mjs <level-id> [--timeout 120]
 */
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const levelId = parseInt(args.find(a => !a.startsWith('--')) || '0');
let timeout = 120;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--timeout' && args[i+1]) timeout = parseInt(args[i+1]);
}

if (!levelId) {
  console.error('Usage: node scripts/smart-solve.mjs <level-id> [--timeout 120]');
  process.exit(1);
}

// Parse level from arrowLevels.js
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

const n = arrows.length;
console.log(`📐 Level ${levelId}: ${gridW}×${gridH}, ${n} arrows`);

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

function selfCrosses(escInfo, ownCells) {
  let cx = escInfo.tipX + escInfo.dx;
  let cy = escInfo.tipY + escInfo.dy;
  while (cx >= 0 && cy >= 0 && cx < gridW && cy < gridH) {
    if (ownCells.has(cy * gridW + cx)) return true;
    cx += escInfo.dx; cy += escInfo.dy;
  }
  return false;
}

// Precompute both orientations
const arrowData = arrows.map(a => {
  const fwd = a.points;
  const rev = [...a.points].reverse();
  const fwdCells = computeCells(fwd);
  const revCells = computeCells(rev);
  const fwdEsc = getEscapeInfo(fwd);
  const revEsc = getEscapeInfo(rev);
  return {
    id: a.id,
    fwdCells, revCells, fwdEsc, revEsc, fwdPoints: fwd, revPoints: rev,
    fwdSelfCross: selfCrosses(fwdEsc, fwdCells),
    revSelfCross: selfCrosses(revEsc, revCells),
  };
});

// Check for arrows that self-cross in BOTH directions (unsolvable)
let fixedCount = 0;
for (const ad of arrowData) {
  if (ad.fwdSelfCross && ad.revSelfCross) {
    console.log(`  ⛔ ${ad.id}: self-crosses in both orientations (${ad.fwdCells.size} cells)`);
  } else if (ad.fwdSelfCross) {
    fixedCount++;
  } else if (ad.revSelfCross) {
    fixedCount++;
  }
}

function canEscape(escInfo, ownCells, occupiedCells) {
  let cx = escInfo.tipX + escInfo.dx;
  let cy = escInfo.tipY + escInfo.dy;
  while (cx >= 0 && cy >= 0 && cx < gridW && cy < gridH) {
    const key = cy * gridW + cx;
    if (occupiedCells.has(key) || ownCells.has(key)) return false;
    cx += escInfo.dx; cy += escInfo.dy;
  }
  return true;
}

// ─── STRATEGY 1: Greedy constructive solver ───
// For each arrow, pick the orientation that doesn't self-cross.
// Then greedily remove escapable arrows. Repeat until solved or stuck.
function greedySolve(orientations, maxRetries = 50000) {
  const deadline = Date.now() + timeout * 1000;
  let best = 0;
  
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    if (Date.now() > deadline) break;
    
    const cells = orientations.map((o, i) => o ? arrowData[i].revCells : arrowData[i].fwdCells);
    const escs = orientations.map((o, i) => o ? arrowData[i].revEsc : arrowData[i].fwdEsc);
    
    // Check for cell overlaps
    const occupiedCells = new Set();
    let totalCells = 0;
    for (let i = 0; i < n; i++) {
      for (const c of cells[i]) occupiedCells.add(c);
      totalCells += cells[i].size;
    }
    if (totalCells !== occupiedCells.size) {
      // Overlap — try random flip
      orientations[Math.floor(Math.random() * n)] ^= 1;
      continue;
    }
    
    // Greedy removal
    const remaining = new Set(Array.from({ length: n }, (_, i) => i));
    const order = [];
    let stuck = false;
    
    while (remaining.size > 0) {
      let removed = false;
      for (const ai of remaining) {
        if (canEscape(escs[ai], cells[ai], occupiedCells)) {
          for (const c of cells[ai]) occupiedCells.delete(c);
          order.push(ai);
          remaining.delete(ai);
          removed = true;
          break; // restart scan after removal
        }
      }
      if (!removed) { stuck = true; break; }
    }
    
    if (!stuck && order.length === n) {
      return { orientations: [...orientations], order };
    }
    
    if (order.length > best) {
      best = order.length;
      if (attempt % 1000 === 0) {
        process.stderr.write(`  ${attempt} attempts, best: ${best}/${n} (${((Date.now() - Date.now() + timeout*1000)/1000).toFixed(0)}s left)...\n`);
      }
    }
    
    // Smart mutation: flip one of the stuck arrows
    const stuckArrows = [...remaining];
    if (stuckArrows.length > 0) {
      // Flip a random stuck arrow
      const flipIdx = stuckArrows[Math.floor(Math.random() * stuckArrows.length)];
      orientations[flipIdx] ^= 1;
      // Also sometimes flip a random arrow for diversity
      if (Math.random() < 0.3) {
        orientations[Math.floor(Math.random() * n)] ^= 1;
      }
    } else {
      orientations[Math.floor(Math.random() * n)] ^= 1;
    }
    
    if (attempt % 2000 === 0 && attempt > 0) {
      const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
      process.stderr.write(`  ${attempt} attempts (${elapsed}s), best: ${best}/${n}\n`);
    }
  }
  return null;
}

// ─── Start solving ───
const t0 = Date.now();
console.log(`🔍 Smart solver (${timeout}s timeout, ${n} arrows)...`);

// Initial orientations: prefer non-self-crossing
const initOrient = arrowData.map(ad => {
  if (ad.fwdSelfCross && !ad.revSelfCross) return 1; // use reverse
  if (!ad.fwdSelfCross && ad.revSelfCross) return 0; // use forward
  return Math.random() < 0.5 ? 0 : 1; // either works or neither works
});

// Try multiple starting configurations
let found = null;
const strategies = [
  () => [...initOrient], // smart initial
  () => arrowData.map(() => 0), // all forward
  () => arrowData.map(() => 1), // all reverse
];

// Add random starts
for (let i = 0; i < 20; i++) {
  strategies.push(() => arrowData.map(ad => {
    if (ad.fwdSelfCross && !ad.revSelfCross) return 1;
    if (!ad.fwdSelfCross && ad.revSelfCross) return 0;
    return Math.random() < 0.5 ? 0 : 1;
  }));
}

for (let si = 0; si < strategies.length; si++) {
  if (Date.now() - t0 > timeout * 1000) break;
  
  const orient = strategies[si]();
  const remaining = Math.max(1000, Math.floor((timeout * 1000 - (Date.now() - t0)) / (strategies.length - si)));
  const result = greedySolve(orient, 100000);
  
  if (result) {
    found = result;
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(`\n✅ SOLVABLE (strategy ${si+1}, ${elapsed}s)!`);
    console.log(`Order: ${result.order.map(i => arrows[i].id).join(' → ')}`);
    break;
  }
}

if (!found) {
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n❌ No solution found in ${elapsed}s`);
  process.exit(1);
}

// Output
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
