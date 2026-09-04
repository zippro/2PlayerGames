/**
 * Constraint Propagation Solver for Arrow Puzzle levels.
 * 
 * Uses AC-3 arc consistency + backtracking with MCV heuristic.
 * Each arrow has 2 possible orientations (forward/reverse).
 * Constraints: all arrows must be removable in some sequential order
 * (each arrow's escape path must be clear of other arrows' bodies).
 *
 * Key insight: Instead of checking full sequential removal, we use
 * pairwise constraints — if arrow A blocks arrow B in ALL removal orders,
 * those orientations are incompatible.
 *
 * Usage: node scripts/cp-solve.mjs <level-id> [--timeout 600]
 */
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const levelId = parseInt(args.find(a => !a.startsWith('--')) || '0');
let timeout = 600;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--timeout' && args[i+1]) timeout = parseInt(args[i+1]);
}

if (!levelId) {
  console.error('Usage: node scripts/cp-solve.mjs <level-id> [--timeout 600]');
  process.exit(1);
}

// ─── Parse level ───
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

function getEscapePathCells(escInfo) {
  const cells = new Set();
  let cx = escInfo.tipX + escInfo.dx;
  let cy = escInfo.tipY + escInfo.dy;
  while (cx >= 0 && cy >= 0 && cx < gridW && cy < gridH) {
    cells.add(cy * gridW + cx);
    cx += escInfo.dx;
    cy += escInfo.dy;
  }
  return cells;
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

// Precompute both orientations for each arrow
const arrowData = arrows.map(a => {
  const fwd = a.points;
  const rev = [...a.points].reverse();
  const fwdCells = computeCells(fwd);
  const revCells = computeCells(rev);
  const fwdEsc = getEscapeInfo(fwd);
  const revEsc = getEscapeInfo(rev);
  const fwdSelfCross = selfCrosses(fwdEsc, fwdCells);
  const revSelfCross = selfCrosses(revEsc, revCells);
  const fwdEscPath = fwdSelfCross ? null : getEscapePathCells(fwdEsc);
  const revEscPath = revSelfCross ? null : getEscapePathCells(revEsc);
  return {
    id: a.id,
    fwdCells, revCells, fwdEsc, revEsc,
    fwdSelfCross, revSelfCross,
    fwdEscPath, revEscPath,
    fwdPoints: fwd, revPoints: rev,
  };
});

// ─── Build conflict data ───
// For each pair (i, oi) and (j, oj): does j's body block i's escape path?
// blocks[i][oi][j] = set of j-orientations that block i
console.log('🔧 Building constraint graph...');

// Pre-check: which orientations are valid (no self-crossing)
const validOrients = arrowData.map(ad => {
  const v = [];
  if (!ad.fwdSelfCross) v.push(0);
  if (!ad.revSelfCross) v.push(1);
  return v;
});

// Check for arrows with zero valid orientations
for (let i = 0; i < n; i++) {
  if (validOrients[i].length === 0) {
    console.log(`  ⛔ Arrow ${arrowData[i].id} self-crosses in BOTH orientations — level may be unsolvable`);
  }
}

// blocks[i][oi] = map from j -> set of j-orientations where j's body overlaps i's escape path
const blocks = Array.from({ length: n }, () => [new Map(), new Map()]);

for (let i = 0; i < n; i++) {
  for (const oi of validOrients[i]) {
    const escPath = oi === 0 ? arrowData[i].fwdEscPath : arrowData[i].revEscPath;
    if (!escPath) continue;
    
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      for (const oj of validOrients[j]) {
        const jCells = oj === 0 ? arrowData[j].fwdCells : arrowData[j].revCells;
        // Does j's body intersect i's escape path?
        let intersects = false;
        for (const c of escPath) {
          if (jCells.has(c)) { intersects = true; break; }
        }
        if (intersects) {
          if (!blocks[i][oi].has(j)) blocks[i][oi].set(j, new Set());
          blocks[i][oi].get(j).add(oj);
        }
      }
    }
  }
}

// Also check for cell overlaps between arrows (same cell occupied by two arrows)
// cellOverlap[i][oi][j] = set of j-orientations where cells overlap
const cellOverlap = Array.from({ length: n }, () => [new Map(), new Map()]);

for (let i = 0; i < n; i++) {
  for (const oi of validOrients[i]) {
    const iCells = oi === 0 ? arrowData[i].fwdCells : arrowData[i].revCells;
    for (let j = i + 1; j < n; j++) {
      for (const oj of validOrients[j]) {
        const jCells = oj === 0 ? arrowData[j].fwdCells : arrowData[j].revCells;
        let overlap = false;
        for (const c of iCells) {
          if (jCells.has(c)) { overlap = true; break; }
        }
        if (overlap) {
          if (!cellOverlap[i][oi].has(j)) cellOverlap[i][oi].set(j, new Set());
          cellOverlap[i][oi].get(j).add(oj);
          if (!cellOverlap[j][oj].has(i)) cellOverlap[j][oj].set(i, new Set());
          cellOverlap[j][oj].get(i).add(oi);
        }
      }
    }
  }
}

console.log(`  Constraint graph built for ${n} arrows`);

// ─── Greedy removal verification ───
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

function verifyGreedy(orientations) {
  const cells = orientations.map((o, i) => o ? arrowData[i].revCells : arrowData[i].fwdCells);
  const escs = orientations.map((o, i) => o ? arrowData[i].revEsc : arrowData[i].fwdEsc);
  
  // Check for cell overlaps first
  const occupiedCells = new Set();
  let totalCells = 0;
  for (let i = 0; i < n; i++) {
    for (const c of cells[i]) occupiedCells.add(c);
    totalCells += cells[i].size;
  }
  if (totalCells !== occupiedCells.size) return null; // cell overlap
  
  const remaining = new Set(Array.from({ length: n }, (_, i) => i));
  const order = [];
  
  while (remaining.size > 0) {
    // Find ALL escapable arrows, pick the one that unblocks the most
    let best = -1, bestUnblocks = -1;
    for (const ai of remaining) {
      if (canEscape(escs[ai], cells[ai], occupiedCells)) {
        // Count how many arrows this unblocks
        let unblocks = 0;
        for (const c of cells[ai]) {
          for (const bj of remaining) {
            if (bj === ai) continue;
            const bjEscPath = orientations[bj] === 0 ? arrowData[bj].fwdEscPath : arrowData[bj].revEscPath;
            if (bjEscPath && bjEscPath.has(c)) unblocks++;
          }
        }
        if (unblocks > bestUnblocks) {
          bestUnblocks = unblocks;
          best = ai;
        }
      }
    }
    if (best === -1) return null;
    for (const c of cells[best]) occupiedCells.delete(c);
    order.push(best);
    remaining.delete(best);
  }
  return order;
}

// ─── Backtracking with constraint propagation ───
const t0 = Date.now();
let exploredNodes = 0;
let bestSoFar = 0;

function solve() {
  // domains[i] = set of valid orientations for arrow i
  const domains = validOrients.map(v => new Set(v));
  
  // Propagate initial constraints
  if (!propagate(domains)) {
    console.log('  ❌ Initial propagation failed');
    return null;
  }
  
  return backtrack(domains, 0);
}

function propagate(domains) {
  // Queue-based arc consistency (AC-3 style)
  // Use cell overlaps as hard constraints: if (i,oi) and (j,oj) overlap cells, 
  // they can't both be chosen
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < n; i++) {
      if (domains[i].size === 0) return false;
      if (domains[i].size === 1) {
        const oi = [...domains[i]][0];
        // This arrow is fixed. Remove incompatible orientations from neighbors.
        for (let j = 0; j < n; j++) {
          if (i === j || domains[j].size === 0) continue;
          // Cell overlap constraint
          const overlaps = cellOverlap[i][oi].get(j);
          if (overlaps) {
            for (const oj of overlaps) {
              if (domains[j].has(oj)) {
                domains[j].delete(oj);
                changed = true;
              }
            }
          }
        }
      }
    }
  }
  return true;
}

function backtrack(domains, depth) {
  if (Date.now() - t0 > timeout * 1000) return null;
  exploredNodes++;
  
  if (exploredNodes % 10000 === 0) {
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    process.stderr.write(`  ${exploredNodes} nodes explored (${elapsed}s), best: ${bestSoFar}/${n}\r`);
  }
  
  // Check if all domains have exactly 1 value
  let allFixed = true;
  for (let i = 0; i < n; i++) {
    if (domains[i].size === 0) return null;
    if (domains[i].size > 1) { allFixed = false; break; }
  }
  
  if (allFixed) {
    // All assigned — verify with greedy removal
    const orientations = domains.map(d => [...d][0]);
    const order = verifyGreedy(orientations);
    if (order) {
      return { orientations, order };
    }
    // Greedy failed — this orientation set doesn't allow sequential removal
    // BUT: try harder with random removal order
    for (let t = 0; t < 20; t++) {
      const order2 = verifyGreedyRandom(orientations);
      if (order2) return { orientations, order: order2 };
    }
    return null;
  }
  
  // Pick the most constrained variable (smallest domain > 1)
  let bestVar = -1, bestSize = Infinity;
  for (let i = 0; i < n; i++) {
    if (domains[i].size > 1 && domains[i].size < bestSize) {
      bestSize = domains[i].size;
      bestVar = i;
    }
  }
  
  if (bestVar === -1) return null;
  
  // Try each value
  const values = [...domains[bestVar]];
  for (const val of values) {
    // Clone domains
    const newDomains = domains.map(d => new Set(d));
    newDomains[bestVar] = new Set([val]);
    
    // Propagate
    if (propagate(newDomains)) {
      const result = backtrack(newDomains, depth + 1);
      if (result) return result;
    }
  }
  
  return null;
}

// Greedy removal with random order attempts
function verifyGreedyRandom(orientations) {
  const cells = orientations.map((o, i) => o ? arrowData[i].revCells : arrowData[i].fwdCells);
  const escs = orientations.map((o, i) => o ? arrowData[i].revEsc : arrowData[i].fwdEsc);
  
  const occupiedCells = new Set();
  for (let i = 0; i < n; i++) {
    for (const c of cells[i]) occupiedCells.add(c);
  }
  
  const remaining = [...Array(n).keys()];
  // Shuffle
  for (let i = remaining.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
  }
  
  const rem = new Set(remaining);
  const order = [];
  
  while (rem.size > 0) {
    let removed = false;
    for (const ai of rem) {
      if (canEscape(escs[ai], cells[ai], occupiedCells)) {
        for (const c of cells[ai]) occupiedCells.delete(c);
        order.push(ai);
        rem.delete(ai);
        removed = true;
        break;
      }
    }
    if (!removed) {
      if (order.length > bestSoFar) bestSoFar = order.length;
      return null;
    }
  }
  return order;
}

// ─── HYBRID: CP + random restarts ───
console.log(`🔍 Constraint Propagation solver (${timeout}s timeout)...`);

// Phase 1: Pure CP + backtracking
console.log('  Phase 1: CP + backtracking...');
let found = solve();

if (!found) {
  // Phase 2: Random orientation starts with greedy verification
  console.log('\n  Phase 2: Random restarts with greedy verification...');
  const phase2Start = Date.now();
  let attempts = 0;
  
  while (Date.now() - t0 < timeout * 1000) {
    attempts++;
    
    // Generate random orientation respecting self-cross constraints
    const orientations = arrowData.map((ad, i) => {
      if (ad.fwdSelfCross && !ad.revSelfCross) return 1;
      if (!ad.fwdSelfCross && ad.revSelfCross) return 0;
      return Math.random() < 0.5 ? 0 : 1;
    });
    
    // Quick greedy check
    const order = verifyGreedy(orientations);
    if (order) {
      found = { orientations, order };
      break;
    }
    
    // Try variants: flip each stuck arrow
    const cells = orientations.map((o, i) => o ? arrowData[i].revCells : arrowData[i].fwdCells);
    const escs = orientations.map((o, i) => o ? arrowData[i].revEsc : arrowData[i].fwdEsc);
    const occupiedCells = new Set();
    for (let i = 0; i < n; i++) for (const c of cells[i]) occupiedCells.add(c);
    
    // Find which arrows CAN'T escape
    const stuck = [];
    for (let i = 0; i < n; i++) {
      if (!canEscape(escs[i], cells[i], occupiedCells)) stuck.push(i);
    }
    
    // Local search: flip stuck arrows one at a time
    for (let flip = 0; flip < Math.min(stuck.length, 10); flip++) {
      if (Date.now() - t0 > timeout * 1000) break;
      const fi = stuck[Math.floor(Math.random() * stuck.length)];
      if (arrowData[fi].fwdSelfCross || arrowData[fi].revSelfCross) {
        // Only flip if both orientations are valid
        if (arrowData[fi].fwdSelfCross || arrowData[fi].revSelfCross) continue;
      }
      const flipped = [...orientations];
      flipped[fi] ^= 1;
      const order2 = verifyGreedy(flipped);
      if (order2) {
        found = { orientations: flipped, order: order2 };
        break;
      }
    }
    if (found) break;
    
    // Simulated annealing style: multi-flip with greedy
    if (attempts % 100 === 0) {
      const multiFlip = [...orientations];
      const numFlips = 2 + Math.floor(Math.random() * 5);
      for (let f = 0; f < numFlips; f++) {
        const fi = Math.floor(Math.random() * n);
        if (validOrients[fi].length === 2) multiFlip[fi] ^= 1;
      }
      const order3 = verifyGreedy(multiFlip);
      if (order3) {
        found = { orientations: multiFlip, order: order3 };
        break;
      }
    }
    
    if (attempts % 5000 === 0) {
      const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
      process.stderr.write(`  ${attempts} random restarts (${elapsed}s), best greedy: ${bestSoFar}/${n}\n`);
    }
  }
}

if (!found) {
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n❌ No solution found in ${elapsed}s (${exploredNodes} nodes, best: ${bestSoFar}/${n})`);
  process.exit(1);
}

const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`\n✅ SOLVABLE (${elapsed}s, ${exploredNodes} nodes)!`);
console.log(`Order: ${found.order.map(i => arrows[i].id).join(' → ')}`);

// Output
const solvedArrows = arrows.map((a, i) => ({
  id: a.id,
  points: found.orientations[i] ? [...a.points].reverse() : a.points
}));

console.log(`\n${'═'.repeat(60)}`);
console.log(`LEVEL CODE:`);
console.log(`${'═'.repeat(60)}\n`);

console.log(`  // ── Level ${levelId} — ${gridW}×${gridH}, ${solvedArrows.length} arrows ──`);
console.log(`  { id: ${levelId}, gridW: ${gridW}, gridH: ${gridH}, arrows: [`);
for (const a of solvedArrows) {
  const pts = a.points.map(p => `[${p[0]},${p[1]}]`).join(',');
  console.log(`    { id: '${a.id}', points: [${pts}] },`);
}
console.log(`  ]},`);
console.log(`\n${'═'.repeat(60)}`);
