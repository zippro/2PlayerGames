/**
 * Game-logic solver v3 — OPTIMIZED
 * Uses Set-based cell lookups, more greedy trials, better SA params.
 * No self-crossing check (matches actual game).
 * 
 * Usage: node scripts/game-solve.mjs <level-id> [--timeout 120]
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
if (!levelId) { console.error('Usage: node scripts/game-solve.mjs <level-id> [--timeout 120]'); process.exit(1); }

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
  while ((pm = ptRe.exec(am[2])) !== null) { points.push([parseInt(pm[1]), parseInt(pm[2])]); }
  arrows.push({ id: am[1], points });
}

const N = arrows.length;
const GS = gridW * gridH;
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

function computeEscRay(pts) {
  const tip = pts[pts.length-1], prev = pts[pts.length-2];
  const dx = Math.sign(tip[0] - prev[0]), dy = Math.sign(tip[1] - prev[1]);
  const ray = [];
  let cx = tip[0]+dx, cy = tip[1]+dy;
  while (cx >= 0 && cy >= 0 && cx < gridW && cy < gridH) {
    ray.push(cy * gridW + cx);
    cx += dx; cy += dy;
  }
  return ray;
}

// Both orientations: [fwd, rev] using Sets for O(1) lookup
const cellSets = []; // [i][orient] = Set of cells
const raySets = []; // [i][orient] = escape ray array
for (let i = 0; i < N; i++) {
  const fp = arrows[i].points;
  const rp = [...fp].reverse();
  cellSets.push([computeCells(fp), computeCells(rp)]);
  raySets.push([computeEscRay(fp), computeEscRay(rp)]);
}

// ─── Greedy solve — game-accurate ───
function greedySolve(orient, randomize) {
  // Build cell→arrow index map (handles overlaps)
  const cellToArrows = new Map(); // cell → Set of arrow indices
  for (let i = 0; i < N; i++) {
    for (const c of cellSets[i][orient[i]]) {
      if (!cellToArrows.has(c)) cellToArrows.set(c, new Set());
      cellToArrows.get(c).add(i);
    }
  }

  const alive = new Uint8Array(N).fill(1);
  let removed = 0;
  const order = [];

  for (let round = 0; round < N; round++) {
    const escapable = [];
    
    // Check which arrows can escape
    const indices = randomize ? shuffle([...Array(N).keys()]) : [...Array(N).keys()];
    for (const i of indices) {
      if (!alive[i]) continue;
      const ray = raySets[i][orient[i]];
      let blocked = false;
      for (const cell of ray) {
        const occupants = cellToArrows.get(cell);
        if (occupants) {
          for (const j of occupants) {
            if (j !== i && alive[j]) { blocked = true; break; }
          }
        }
        if (blocked) break;
      }
      if (!blocked) escapable.push(i);
    }
    
    if (escapable.length === 0) break;
    const pick = randomize ? escapable[Math.floor(Math.random() * escapable.length)] : escapable[0];
    alive[pick] = 0;
    // Remove this arrow's cells from the map
    for (const c of cellSets[pick][orient[pick]]) {
      const occupants = cellToArrows.get(c);
      if (occupants) {
        occupants.delete(pick);
        if (occupants.size === 0) cellToArrows.delete(c);
      }
    }
    order.push(pick);
    removed++;
  }
  return { removed, order };
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ─── SA ───
const deadline = Date.now() + timeout * 1000;
const startTime = Date.now();

let bestOrient = new Uint8Array(N);
let bestScore = 0;

// Initial: try 500 random starts
for (let t = 0; t < 500; t++) {
  const o = new Uint8Array(N);
  for (let i = 0; i < N; i++) o[i] = Math.random() < 0.5 ? 0 : 1;
  const r = greedySolve(o, true);
  if (r.removed > bestScore) {
    bestScore = r.removed;
    bestOrient = new Uint8Array(o);
    if (bestScore >= N) break;
  }
}
console.log(`Initial best: ${bestScore}/${N}`);

let currentOrient = new Uint8Array(bestOrient);
let currentScore = bestScore;
let bestOrder = [];
let iter = 0;

while (Date.now() < deadline && bestScore < N) {
  iter++;
  
  const elapsed = (Date.now() - startTime) / 1000;
  const temp = Math.max(0.05, 8.0 * (1 - elapsed / timeout));
  
  // Flip 1-3 random arrows
  const newOrient = new Uint8Array(currentOrient);
  const numFlips = 1 + Math.floor(Math.random() * 3);
  for (let f = 0; f < numFlips; f++) {
    const ri = Math.floor(Math.random() * N);
    newOrient[ri] = 1 - newOrient[ri];
  }
  
  // Evaluate: best of 5 random greedy trials
  let score = 0, order = [];
  for (let t = 0; t < 5; t++) {
    const r = greedySolve(newOrient, true);
    if (r.removed > score) { score = r.removed; order = r.order; }
  }
  
  if (score >= N) {
    bestOrient = newOrient;
    bestScore = N;
    bestOrder = order;
    break;
  }
  
  const delta = score - currentScore;
  if (delta > 0 || Math.random() < Math.exp(delta / temp)) {
    currentOrient = newOrient;
    currentScore = score;
    if (score > bestScore) {
      bestOrient = new Uint8Array(newOrient);
      bestScore = score;
      bestOrder = order;
    }
  }
  
  if (iter % 2000 === 0) {
    process.stdout.write(`\r  ${(iter/1000).toFixed(0)}k iters (${elapsed.toFixed(1)}s), best: ${bestScore}/${N}, temp: ${temp.toFixed(2)}  `);
  }
  
  // Restart from best if diverged badly
  if (iter % 5000 === 0 && currentScore < bestScore - 3) {
    currentOrient = new Uint8Array(bestOrient);
    currentScore = bestScore;
  }
  
  // Random restart
  if (iter % 50000 === 0 && bestScore < N) {
    for (let i = 0; i < N; i++) currentOrient[i] = Math.random() < 0.5 ? 0 : 1;
    currentScore = greedySolve(currentOrient, true).removed;
  }
}

const elapsed2 = ((Date.now() - startTime) / 1000).toFixed(1);
console.log(`\nDone: ${bestScore}/${N} in ${elapsed2}s, ${iter} iterations`);

if (bestScore >= N) {
  console.log(`\n✅ SOLVABLE`);
  
  const outArrows = [];
  for (let i = 0; i < N; i++) {
    const pts = bestOrient[i] === 0 ? arrows[i].points : [...arrows[i].points].reverse();
    outArrows.push(`    { id: '${arrows[i].id}', points: [${pts.map(p => `[${p}]`).join(',')}] }`);
  }
  const code = `  // ── Level ${levelId} — ${gridW}×${gridH}, ${N} arrows ──\n  { id: ${levelId}, gridW: ${gridW}, gridH: ${gridH}, arrows: [\n${outArrows.join(',\n')}\n  ]},`;
  console.log('\n' + code);
  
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
  console.log(`\n❌ Best: ${bestScore}/${N}`);
}
