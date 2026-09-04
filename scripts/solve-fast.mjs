#!/usr/bin/env node
/**
 * HIGH-PERFORMANCE single-level solver
 * Uses bitfields for cell tracking, incremental simulation
 * Usage: node scripts/solve-fast.mjs <level-id> [timeout-sec]
 */
import { execSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = join(dirname(__filename), '..');
const LEVEL_ID = parseInt(process.argv[2] || '100');
const TIMEOUT_SEC = parseInt(process.argv[3] || '120');

console.log(`\n🎯 FAST SOLVER for Level ${LEVEL_ID} (${TIMEOUT_SEC}s)\n`);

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

// ─── Precompute cell lists and escape info for BOTH orientations ───
function getCells(pts) {
  const cells = [];
  const seen = new Set();
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1,y1] = pts[i], [x2,y2] = pts[i+1];
    const dx = Math.sign(x2-x1), dy = Math.sign(y2-y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) {
      const k = cy * W + cx;
      if (!seen.has(k)) { seen.add(k); cells.push(k); }
      cx += dx; cy += dy;
    }
  }
  const last = pts[pts.length-1];
  const k = last[1] * W + last[0];
  if (!seen.has(k)) { seen.add(k); cells.push(k); }
  return cells;
}

function getSmartDir(pts) {
  for (let i = pts.length - 1; i > 0; i--) {
    const dx = pts[i][0] - pts[i-1][0], dy = pts[i][1] - pts[i-1][1];
    if (Math.abs(dx) + Math.abs(dy) >= 2) return { dx: Math.sign(dx), dy: Math.sign(dy) };
  }
  const last = pts[pts.length-1], prev = pts[pts.length-2];
  return { dx: Math.sign(last[0]-prev[0]), dy: Math.sign(last[1]-prev[1]) };
}

function getPathIndexMap(pts) {
  const map = new Map();
  let idx = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1,y1] = pts[i], [x2,y2] = pts[i+1];
    const dx = Math.sign(x2-x1), dy = Math.sign(y2-y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) {
      const k = cy * W + cx;
      if (!map.has(k)) map.set(k, idx);
      cx += dx; cy += dy; idx++;
    }
  }
  const last = pts[pts.length-1];
  const k = last[1] * W + last[0];
  if (!map.has(k)) map.set(k, idx);
  return map;
}

// Escape path: list of cells the head will travel through
function getEscapePath(pts) {
  const dir = getSmartDir(pts);
  const tip = pts[pts.length - 1];
  const path = [];
  let sx = tip[0] + dir.dx, sy = tip[1] + dir.dy;
  while (sx >= 0 && sy >= 0 && sx < W && sy < H) {
    path.push(sy * W + sx);
    sx += dir.dx; sy += dir.dy;
  }
  return path;
}

// For each arrow, precompute both orientations
const arrowData = arrows.map((a, i) => {
  const fwd = a.points;
  const rev = [...a.points].reverse();
  
  const fwdCells = getCells(fwd);
  const revCells = getCells(rev);
  
  const fwdEscPath = getEscapePath(fwd);
  const revEscPath = getEscapePath(rev);
  
  const fwdPathIdx = getPathIndexMap(fwd);
  const revPathIdx = getPathIndexMap(rev);
  
  return {
    id: a.id, idx: i,
    fwd: { pts: fwd, cells: fwdCells, escPath: fwdEscPath, pathIdx: fwdPathIdx },
    rev: { pts: rev, cells: revCells, escPath: revEscPath, pathIdx: revPathIdx },
  };
});

// ─── Fast simulation using Uint8Array grid ───
function simulate(orientations) {
  // orientations[i] = 0 (fwd) or 1 (rev)
  const grid = new Uint8Array(W * H); // cell -> count of arrows occupying it
  const active = new Uint8Array(N); // 1 = still in play
  
  // Place all arrows
  for (let i = 0; i < N; i++) {
    active[i] = 1;
    const data = orientations[i] === 0 ? arrowData[i].fwd : arrowData[i].rev;
    for (const c of data.cells) grid[c]++;
  }
  
  let totalEscaped = 0;
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < N; i++) {
      if (!active[i]) continue;
      const data = orientations[i] === 0 ? arrowData[i].fwd : arrowData[i].rev;
      
      // Remove own cells temporarily
      for (const c of data.cells) grid[c]--;
      
      // Check escape path with tail retraction
      let canEsc = true;
      const pathIdx = data.pathIdx;
      for (let d = 0; d < data.escPath.length; d++) {
        const cell = data.escPath[d];
        const dist = d + 1;
        // Other arrows block
        if (grid[cell] > 0) { canEsc = false; break; }
        // Self-crossing with tail retraction
        if (pathIdx.has(cell) && pathIdx.get(cell) >= dist) { canEsc = false; break; }
      }
      
      if (canEsc) {
        // Arrow escapes — leave cells removed
        active[i] = 0;
        totalEscaped++;
        changed = true;
      } else {
        // Arrow stays — put cells back
        for (const c of data.cells) grid[c]++;
      }
    }
  }
  return totalEscaped;
}

// ─── Solve ───
const deadline = Date.now() + TIMEOUT_SEC * 1000;
let bestOrient = new Uint8Array(N); // all forward
let bestScore = simulate(bestOrient);
console.log(`Initial: ${bestScore}/${N} escaped (${N - bestScore} stuck)\n`);

if (bestScore === N) {
  console.log('✅ Already solved!');
} else {
  // Phase 1: greedy single flips
  console.log('Phase 1: greedy flips...');
  let improved = true;
  let passes = 0;
  while (improved && Date.now() < deadline) {
    improved = false;
    passes++;
    for (let i = 0; i < N && Date.now() < deadline; i++) {
      const test = new Uint8Array(bestOrient);
      test[i] = 1 - test[i]; // flip
      const score = simulate(test);
      if (score > bestScore) {
        bestOrient = test;
        bestScore = score;
        improved = true;
        process.stdout.write(`  flip ${arrowData[i].id}: ${score}/${N}\n`);
        if (score === N) break;
      }
    }
    if (bestScore === N) break;
  }
  
  // Phase 2: pair flips for the stuck set
  if (bestScore < N && Date.now() < deadline) {
    console.log(`\nPhase 2: pair flips (${N - bestScore} stuck)...`);
    // Find which arrows are stuck
    const stuckIdx = [];
    {
      const grid = new Uint8Array(W * H);
      const active = new Uint8Array(N);
      for (let i = 0; i < N; i++) {
        active[i] = 1;
        const data = bestOrient[i] === 0 ? arrowData[i].fwd : arrowData[i].rev;
        for (const c of data.cells) grid[c]++;
      }
      let changed = true;
      while (changed) {
        changed = false;
        for (let i = 0; i < N; i++) {
          if (!active[i]) continue;
          const data = bestOrient[i] === 0 ? arrowData[i].fwd : arrowData[i].rev;
          for (const c of data.cells) grid[c]--;
          let canEsc = true;
          for (let d = 0; d < data.escPath.length; d++) {
            const cell = data.escPath[d];
            if (grid[cell] > 0) { canEsc = false; break; }
            if (data.pathIdx.has(cell) && data.pathIdx.get(cell) >= d+1) { canEsc = false; break; }
          }
          if (canEsc) { active[i] = 0; changed = true; }
          else { for (const c of data.cells) grid[c]++; }
        }
      }
      for (let i = 0; i < N; i++) if (active[i]) stuckIdx.push(i);
    }
    
    for (let ii = 0; ii < stuckIdx.length && Date.now() < deadline; ii++) {
      for (let jj = ii + 1; jj < stuckIdx.length && Date.now() < deadline; jj++) {
        const test = new Uint8Array(bestOrient);
        test[stuckIdx[ii]] = 1 - test[stuckIdx[ii]];
        test[stuckIdx[jj]] = 1 - test[stuckIdx[jj]];
        const score = simulate(test);
        if (score > bestScore) {
          bestOrient = test;
          bestScore = score;
          process.stdout.write(`  pair ${arrowData[stuckIdx[ii]].id}+${arrowData[stuckIdx[jj]].id}: ${score}/${N}\n`);
          if (score === N) break;
        }
      }
      if (bestScore === N) break;
    }
  }
  
  // Phase 3: random restarts with hill climbing
  if (bestScore < N && Date.now() < deadline) {
    console.log(`\nPhase 3: hill climbing (${N - bestScore} stuck)...`);
    let attempts = 0;
    while (Date.now() < deadline && bestScore < N) {
      attempts++;
      // Random restart
      const trial = new Uint8Array(N);
      for (let i = 0; i < N; i++) trial[i] = Math.random() < 0.5 ? 0 : 1;
      let trialScore = simulate(trial);
      
      // Hill climb
      let hcImproved = true;
      while (hcImproved && Date.now() < deadline) {
        hcImproved = false;
        for (let i = 0; i < N && Date.now() < deadline; i++) {
          trial[i] = 1 - trial[i];
          const s = simulate(trial);
          if (s > trialScore) { trialScore = s; hcImproved = true; }
          else { trial[i] = 1 - trial[i]; } // undo
        }
      }
      
      if (trialScore > bestScore) {
        bestScore = trialScore;
        bestOrient.set(trial);
        process.stdout.write(`  HC#${attempts}: ${trialScore}/${N}\n`);
      }
      
      if (attempts % 10 === 0) {
        process.stdout.write(`  ... attempt ${attempts}, best ${bestScore}/${N}\n`);
      }
    }
  }
}

console.log(`\n✅ Result: ${bestScore}/${N} escaped (${N - bestScore} stuck)\n`);

// ─── Build final arrow data ───
const finalArrows = arrowData.map((ad, i) => ({
  id: ad.id,
  points: bestOrient[i] === 0 ? ad.fwd.pts : ad.rev.pts,
}));

// ─── Write to arrowLevels.js ───
const levelsFile = join(ROOT, 'lib', 'arrowLevels.js');
let src = readFileSync(levelsFile, 'utf8');

const arrowLines = finalArrows.map(a =>
  `    { id: '${a.id}', points: [${a.points.map(p => `[${p[0]},${p[1]}]`).join(', ')}] }`
).join(',\n');
const newLevel = `  { id: ${LEVEL_ID}, gridW: ${W}, gridH: ${H}, arrows: [\n${arrowLines},\n  ]}`;

const levelRe = new RegExp(`  \\{ id: ${LEVEL_ID},.*?\\]\\}`, 's');
if (levelRe.test(src)) {
  src = src.replace(levelRe, newLevel);
  writeFileSync(levelsFile, src);
  console.log(`📝 Replaced level ${LEVEL_ID} in arrowLevels.js`);
} else {
  console.log(`⚠️ Level ${LEVEL_ID} not found in arrowLevels.js`);
}
