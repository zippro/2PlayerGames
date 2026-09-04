#!/usr/bin/env node
/**
 * SIMULATED ANNEALING solver for arrow puzzle
 * Can accept worse solutions temporarily to escape local optima
 */
import { execSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = join(dirname(__filename), '..');
const LEVEL_ID = parseInt(process.argv[2] || '100');
const TIMEOUT_SEC = parseInt(process.argv[3] || '120');

console.log(`\n🎯 ANNEALING SOLVER for Level ${LEVEL_ID} (${TIMEOUT_SEC}s)\n`);

// ─── Trace ───
const refImg = join(ROOT, 'public', `level${LEVEL_ID}-ref.png`);
const traceOut = execSync(`node scripts/fast-trace.mjs "${refImg}" --id ${LEVEL_ID} --no-solve`, { encoding: 'utf8', cwd: ROOT });
const gridMatch = traceOut.match(/gridW:\s*(\d+),\s*gridH:\s*(\d+)/);
const W = parseInt(gridMatch[1]), H = parseInt(gridMatch[2]);

const arrows = [];
for (const line of traceOut.split('\n')) {
  const idM = line.match(/id:\s*'(a\d+)'/);
  if (!idM) continue;
  const pts = [];
  const ptRe = /\[(\d+),\s*(\d+)\]/g;
  let pm;
  while ((pm = ptRe.exec(line)) !== null) pts.push([parseInt(pm[1]), parseInt(pm[2])]);
  if (pts.length >= 2) arrows.push({ id: idM[1], points: pts });
}
const N = arrows.length;
console.log(`Traced: ${W}×${H}, ${N} arrows\n`);

// ─── Precompute ───
function getCells(pts) {
  const cells = [];
  const seen = new Set();
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1,y1] = pts[i], [x2,y2] = pts[i+1];
    const dx = Math.sign(x2-x1), dy = Math.sign(y2-y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { const k = cy*W+cx; if (!seen.has(k)) { seen.add(k); cells.push(k); } cx += dx; cy += dy; }
  }
  const l = pts[pts.length-1]; const k = l[1]*W+l[0]; if (!seen.has(k)) { seen.add(k); cells.push(k); }
  return cells;
}

function getSmartDir(pts) {
  for (let i = pts.length - 1; i > 0; i--) {
    const dx = pts[i][0]-pts[i-1][0], dy = pts[i][1]-pts[i-1][1];
    if (Math.abs(dx)+Math.abs(dy) >= 2) return { dx: Math.sign(dx), dy: Math.sign(dy) };
  }
  const l = pts[pts.length-1], p = pts[pts.length-2];
  return { dx: Math.sign(l[0]-p[0]), dy: Math.sign(l[1]-p[1]) };
}

function getEscapePath(pts) {
  const dir = getSmartDir(pts);
  const tip = pts[pts.length-1];
  const path = [];
  let sx = tip[0]+dir.dx, sy = tip[1]+dir.dy;
  while (sx >= 0 && sy >= 0 && sx < W && sy < H) { path.push(sy*W+sx); sx += dir.dx; sy += dir.dy; }
  return path;
}

function getPathIndexMap(pts) {
  const map = new Map();
  let idx = 0;
  for (let i = 0; i < pts.length-1; i++) {
    const [x1,y1] = pts[i], [x2,y2] = pts[i+1];
    const dx = Math.sign(x2-x1), dy = Math.sign(y2-y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { const k = cy*W+cx; if (!map.has(k)) map.set(k, idx); cx += dx; cy += dy; idx++; }
  }
  const l = pts[pts.length-1]; const k = l[1]*W+l[0]; if (!map.has(k)) map.set(k, idx);
  return map;
}

const arrowData = arrows.map((a, i) => {
  const fwd = a.points, rev = [...a.points].reverse();
  return {
    id: a.id, idx: i,
    fwd: { pts: fwd, cells: getCells(fwd), escPath: getEscapePath(fwd), pathIdx: getPathIndexMap(fwd) },
    rev: { pts: rev, cells: getCells(rev), escPath: getEscapePath(rev), pathIdx: getPathIndexMap(rev) },
  };
});

// ─── Simulation ───
function simulate(orient) {
  const grid = new Int16Array(W * H);
  const active = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    active[i] = 1;
    const d = orient[i] === 0 ? arrowData[i].fwd : arrowData[i].rev;
    for (const c of d.cells) grid[c]++;
  }
  let escaped = 0;
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < N; i++) {
      if (!active[i]) continue;
      const d = orient[i] === 0 ? arrowData[i].fwd : arrowData[i].rev;
      for (const c of d.cells) grid[c]--;
      let ok = true;
      for (let j = 0; j < d.escPath.length; j++) {
        const cell = d.escPath[j];
        if (grid[cell] > 0) { ok = false; break; }
        if (d.pathIdx.has(cell) && d.pathIdx.get(cell) >= j+1) { ok = false; break; }
      }
      if (ok) { active[i] = 0; escaped++; changed = true; }
      else { for (const c of d.cells) grid[c]++; }
    }
  }
  return escaped;
}

// ─── Phase 1: Smart start — orient arrows toward nearest edge ───
console.log('Phase 1: smart initial orientation...');
const orient = new Uint8Array(N);
for (let i = 0; i < N; i++) {
  // For each arrow, pick orientation where tip is closest to the edge it faces
  const fwdDir = getSmartDir(arrowData[i].fwd.pts);
  const fwdTip = arrowData[i].fwd.pts[arrowData[i].fwd.pts.length-1];
  const revDir = getSmartDir(arrowData[i].rev.pts);
  const revTip = arrowData[i].rev.pts[arrowData[i].rev.pts.length-1];
  
  // Distance to edge in escape direction
  function edgeDist(tip, dir) {
    if (dir.dx === 1) return W - 1 - tip[0];
    if (dir.dx === -1) return tip[0];
    if (dir.dy === 1) return H - 1 - tip[1];
    if (dir.dy === -1) return tip[1];
    return Infinity;
  }
  
  const fwdDist = edgeDist(fwdTip, fwdDir);
  const revDist = edgeDist(revTip, revDir);
  orient[i] = fwdDist <= revDist ? 0 : 1;
}

let bestScore = simulate(orient);
const bestOrient = new Uint8Array(orient);
console.log(`Smart start: ${bestScore}/${N} escaped\n`);

// ─── Phase 2: Greedy improvement ───
console.log('Phase 2: greedy flips...');
let improved = true;
const deadline = Date.now() + TIMEOUT_SEC * 1000;
while (improved && Date.now() < deadline) {
  improved = false;
  for (let i = 0; i < N && Date.now() < deadline; i++) {
    bestOrient[i] = 1 - bestOrient[i];
    const s = simulate(bestOrient);
    if (s > bestScore) { bestScore = s; improved = true; process.stdout.write(`  flip ${arrowData[i].id}: ${s}/${N}\n`); if (s === N) break; }
    else { bestOrient[i] = 1 - bestOrient[i]; }
  }
  if (bestScore === N) break;
}

// ─── Phase 3: Simulated Annealing ───
if (bestScore < N && Date.now() < deadline) {
  console.log(`\nPhase 3: simulated annealing (${N-bestScore} stuck)...`);
  
  const current = new Uint8Array(bestOrient);
  let currentScore = bestScore;
  let T = N * 0.5;  // initial temperature
  const coolingRate = 0.9999;
  const minT = 0.01;
  let iterations = 0;
  
  while (Date.now() < deadline && bestScore < N) {
    // Pick random arrow to flip
    const idx = Math.floor(Math.random() * N);
    current[idx] = 1 - current[idx];
    const newScore = simulate(current);
    
    const delta = newScore - currentScore;
    // Accept if better, or with probability exp(delta/T) if worse
    if (delta > 0 || Math.random() < Math.exp(delta / T)) {
      currentScore = newScore;
      if (newScore > bestScore) {
        bestScore = newScore;
        bestOrient.set(current);
        process.stdout.write(`  SA(T=${T.toFixed(2)}): ${newScore}/${N}\n`);
      }
    } else {
      current[idx] = 1 - current[idx]; // undo
    }
    
    T *= coolingRate;
    if (T < minT) T = N * 0.3; // reheat
    iterations++;
    
    if (iterations % 50000 === 0) {
      process.stdout.write(`  ... ${iterations} iters, T=${T.toFixed(2)}, best ${bestScore}/${N}\n`);
    }
  }
  console.log(`  Total SA iterations: ${iterations}`);
}

console.log(`\n✅ Result: ${bestScore}/${N} escaped (${N-bestScore} stuck)\n`);

// ─── Write ───
const finalArrows = arrowData.map((ad, i) => ({
  id: ad.id,
  points: bestOrient[i] === 0 ? ad.fwd.pts : ad.rev.pts,
}));

const levelsFile = join(ROOT, 'lib', 'arrowLevels.js');
let src = readFileSync(levelsFile, 'utf8');
const arrowLines = finalArrows.map(a => `    { id: '${a.id}', points: [${a.points.map(p => `[${p[0]},${p[1]}]`).join(', ')}] }`).join(',\n');
const newLevel = `  { id: ${LEVEL_ID}, gridW: ${W}, gridH: ${H}, arrows: [\n${arrowLines},\n  ]}`;
const levelRe = new RegExp(`  \\{ id: ${LEVEL_ID},.*?\\]\\}`, 's');
if (levelRe.test(src)) {
  src = src.replace(levelRe, newLevel);
  writeFileSync(levelsFile, src);
  console.log(`📝 Replaced level ${LEVEL_ID} in arrowLevels.js`);
} else {
  console.log(`⚠️ Level ${LEVEL_ID} not found`);
}
