/**
 * Simulated Annealing solver v2 for Arrow Puzzle orientation selection.
 * 
 * Key improvements over v1:
 * - Randomized greedy evaluation (shuffles escapable arrows per round)
 * - Bitset-based cell tracking for O(1) lookups
 * - Multiple greedy trials per SA step for noisy but more accurate scoring
 * 
 * Usage: node scripts/sa-solve.mjs <level-id> [--timeout 300]
 */
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const levelId = parseInt(args.find(a => !a.startsWith('--')) || '0');
let timeout = 300;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--timeout' && args[i+1]) timeout = parseInt(args[i+1]);
}

if (!levelId) { console.error('Usage: node scripts/sa-solve.mjs <level-id> [--timeout 300]'); process.exit(1); }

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

const N = arrows.length;
console.log(`Level ${levelId}: ${gridW}×${gridH}, ${N} arrows`);

// ─── Precompute ───
function computeCells(pts) {
  const cells = new Set();
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i+1];
    const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { cells.add(cy * gridW + cx); cx += dx; cy += dy; }
  }
  cells.add(pts[pts.length-1][1] * gridW + pts[pts.length-1][0]);
  return cells;
}

function escDir(pts) {
  const tip = pts[pts.length - 1], prev = pts[pts.length - 2];
  return { dx: Math.sign(tip[0] - prev[0]), dy: Math.sign(tip[1] - prev[1]) };
}

function selfCrosses(pts, cells) {
  const { dx, dy } = escDir(pts);
  const tip = pts[pts.length - 1];
  let cx = tip[0] + dx, cy = tip[1] + dy;
  while (cx >= 0 && cy >= 0 && cx < gridW && cy < gridH) {
    if (cells.has(cy * gridW + cx)) return true;
    cx += dx; cy += dy;
  }
  return false;
}

// Precompute both orientations for each arrow
const fwd = [], rev = [];
for (let i = 0; i < N; i++) {
  const fp = arrows[i].points;
  const rp = [...fp].reverse();
  const fc = computeCells(fp), rc = computeCells(rp);
  fwd.push({ pts: fp, cells: fc, dir: escDir(fp), tip: fp[fp.length-1], selfCross: selfCrosses(fp, fc) });
  rev.push({ pts: rp, cells: rc, dir: escDir(rp), tip: rp[rp.length-1], selfCross: selfCrosses(rp, rc) });
}

// Valid orientations per arrow
const validOrient = [];
for (let i = 0; i < N; i++) {
  const v = [];
  if (!fwd[i].selfCross) v.push(0);
  if (!rev[i].selfCross) v.push(1);
  if (v.length === 0) {
    console.error(`⛔ Arrow ${arrows[i].id} crosses self in BOTH directions`);
    process.exit(1);
  }
  validOrient.push(v);
}

// Precompute escape ray cells for each orientation
function getEscRay(dir, tip) {
  const cells = [];
  let cx = tip[0] + dir.dx, cy = tip[1] + dir.dy;
  while (cx >= 0 && cy >= 0 && cx < gridW && cy < gridH) {
    cells.push(cy * gridW + cx);
    cx += dir.dx; cy += dir.dy;
  }
  return cells;
}

const fwdRay = fwd.map(f => getEscRay(f.dir, f.tip));
const revRay = rev.map(r => getEscRay(r.dir, r.tip));

// ─── Fast greedy solve with RANDOM removal order ───
function greedySolve(orient, randomize) {
  // Build occupied grid (flat array for speed)
  const grid = new Int16Array(gridW * gridH).fill(-1); // -1 = empty, or arrow index
  // Track which cells each arrow occupies (as arrays for fast iteration)
  const arrowCellArrays = [];
  const arrowRays = [];
  
  for (let i = 0; i < N; i++) {
    const o = orient[i] === 0 ? fwd[i] : rev[i];
    const ray = orient[i] === 0 ? fwdRay[i] : revRay[i];
    const cellArr = [...o.cells];
    arrowCellArrays.push(cellArr);
    arrowRays.push(ray);
    for (const c of cellArr) {
      grid[c] = grid[c] === -1 ? i : -2; // -2 = overlapping (shouldn't happen)
    }
  }
  
  const alive = new Uint8Array(N).fill(1);
  let removed = 0;
  const order = [];
  
  for (let round = 0; round < N; round++) {
    // Find all escapable arrows
    const escapable = [];
    for (let i = 0; i < N; i++) {
      if (!alive[i]) continue;
      const ray = arrowRays[i];
      let blocked = false;
      for (const cell of ray) {
        const occupant = grid[cell];
        if (occupant >= 0 && occupant !== i) { blocked = true; break; }
        if (occupant === -2) { blocked = true; break; }
      }
      if (!blocked) escapable.push(i);
    }
    
    if (escapable.length === 0) break;
    
    // Pick one (random if randomize, else first)
    const pick = randomize ? escapable[Math.floor(Math.random() * escapable.length)] : escapable[0];
    
    // Remove it from grid
    alive[pick] = 0;
    for (const c of arrowCellArrays[pick]) {
      if (grid[c] === pick) grid[c] = -1;
    }
    order.push(pick);
    removed++;
  }
  
  return { removed, order };
}

// ─── Simulated Annealing ───
const deadline = Date.now() + timeout * 1000;
const startTime = Date.now();
let bestOrient = new Array(N);
for (let i = 0; i < N; i++) {
  bestOrient[i] = validOrient[i][Math.floor(Math.random() * validOrient[i].length)];
}

// Try multiple random starts to find a good initial config
let bestScore = 0;
for (let trial = 0; trial < 50; trial++) {
  const o = new Array(N);
  for (let i = 0; i < N; i++) o[i] = validOrient[i][Math.floor(Math.random() * validOrient[i].length)];
  const r = greedySolve(o, true);
  if (r.removed > bestScore) {
    bestScore = r.removed;
    bestOrient = [...o];
    if (bestScore >= N) break;
  }
}

let currentOrient = [...bestOrient];
let currentScore = bestScore;
let bestOrder = [];
let iter = 0;
let totalRestarts = 0;

console.log(`Initial best: ${bestScore}/${N}`);

while (Date.now() < deadline && bestScore < N) {
  iter++;
  
  const elapsed = (Date.now() - startTime) / 1000;
  const temp = Math.max(0.05, 4.0 * Math.pow(0.9997, iter));
  
  // Flip 1-4 random arrows (prefer stuck ones)
  const newOrient = [...currentOrient];
  const numFlips = 1 + Math.floor(Math.random() * Math.min(4, Math.ceil(N * 0.1)));
  
  for (let f = 0; f < numFlips; f++) {
    const ri = Math.floor(Math.random() * N);
    if (validOrient[ri].length >= 2) {
      newOrient[ri] = 1 - newOrient[ri];
    }
  }
  
  // Evaluate with randomized greedy (run 2 trials, take best)
  let score = 0;
  let thisOrder = [];
  for (let t = 0; t < 2; t++) {
    const r = greedySolve(newOrient, true);
    if (r.removed > score) { score = r.removed; thisOrder = r.order; }
  }
  
  if (score >= N) {
    bestOrient = newOrient;
    bestScore = N;
    bestOrder = thisOrder;
    break;
  }
  
  const delta = score - currentScore;
  if (delta > 0 || Math.random() < Math.exp(delta / temp)) {
    currentOrient = newOrient;
    currentScore = score;
    if (score > bestScore) {
      bestOrient = [...newOrient];
      bestScore = score;
      bestOrder = thisOrder;
    }
  }
  
  // Log progress
  if (iter % 10000 === 0) {
    process.stdout.write(`\r  ${(iter/1000).toFixed(0)}k iters (${elapsed.toFixed(1)}s), best: ${bestScore}/${N}, temp: ${temp.toFixed(2)}  `);
  }
  
  // Restart from best if diverged too far
  if (iter % 20000 === 0 && currentScore < bestScore - 5) {
    currentOrient = [...bestOrient];
    currentScore = bestScore;
    totalRestarts++;
  }
  
  // Full random restart for diversity
  if (iter % 200000 === 0 && bestScore < N) {
    for (let i = 0; i < N; i++) {
      currentOrient[i] = validOrient[i][Math.floor(Math.random() * validOrient[i].length)];
    }
    currentScore = greedySolve(currentOrient, true).removed;
    totalRestarts++;
  }
}

const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
console.log(`\nDone: ${bestScore}/${N} in ${elapsed}s, ${iter} iters, ${totalRestarts} restarts`);

if (bestScore >= N) {
  // Verify with deterministic solve
  const verify = greedySolve(bestOrient, false);
  if (verify.removed < N) {
    // The randomized solve found it but deterministic didn't — need to find the right removal order
    // Try many deterministic-random solves
    let found = false;
    for (let t = 0; t < 10000; t++) {
      const v = greedySolve(bestOrient, true);
      if (v.removed >= N) {
        bestOrder = v.order;
        found = true;
        break;
      }
    }
    if (!found) {
      console.log(`⚠️ Randomized solve succeeded but couldn't reproduce. Searching more...`);
    }
  } else {
    bestOrder = verify.order;
  }
  
  console.log(`\n✅ SOLVABLE — order: ${bestOrder.map(i => arrows[i].id).join(' → ')}`);
  
  // Build output
  const outArrows = [];
  for (let i = 0; i < N; i++) {
    const pts = bestOrient[i] === 0 ? fwd[i].pts : rev[i].pts;
    outArrows.push(`    { id: '${arrows[i].id}', points: [${pts.map(p => `[${p}]`).join(',')}] }`);
  }
  
  const code = `  // ── Level ${levelId} — ${gridW}×${gridH}, ${N} arrows ──\n  { id: ${levelId}, gridW: ${gridW}, gridH: ${gridH}, arrows: [\n${outArrows.join(',\n')}\n  ]},`;
  console.log('\n' + code);
  
  // Auto-patch
  const content = readFileSync(LEVELS_FILE, 'utf8');
  const blockRe = new RegExp(`\\s*\\/\\/ ── Level ${levelId} [^\\n]*\\n(?:.*\\n)*?\\s*\\]\\},`, 'g');
  const matches = [];
  let bm;
  while ((bm = blockRe.exec(content)) !== null) {
    matches.push({ start: bm.index, end: bm.index + bm[0].length });
  }
  if (matches.length > 0) {
    const last = matches[matches.length - 1];
    const newContent = content.substring(0, last.start) + '\n' + code + content.substring(last.end);
    writeFileSync(LEVELS_FILE, newContent);
    console.log('✅ Auto-patched arrowLevels.js');
  }
} else {
  console.log(`\n❌ Could not solve — best: ${bestScore}/${N}, ${N - bestScore} arrows stuck`);
}
