#!/usr/bin/env node
import { execSync } from 'child_process';
import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const ROOT = join(dirname(__filename), '..');
const LEVEL_ID = parseInt(process.argv[2] || '100');
const TIMEOUT_SEC = parseInt(process.argv[3] || '60');

console.log(`\n🎯 REBUILDING LEVEL ${LEVEL_ID} (timeout: ${TIMEOUT_SEC}s)\n`);

// ─── Step 1: Trace ───
const refImg = join(ROOT, 'public', `level${LEVEL_ID}-ref.png`);
const traceOut = execSync(`node scripts/fast-trace.mjs "${refImg}" --id ${LEVEL_ID} --no-solve`, { encoding: 'utf8', cwd: ROOT });

const gridMatch = traceOut.match(/gridW:\s*(\d+),\s*gridH:\s*(\d+)/);
const W = parseInt(gridMatch[1]), H = parseInt(gridMatch[2]);

// Parse arrows line by line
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
console.log(`Traced: ${W}×${H}, ${arrows.length} arrows`);

// ─── Helpers ───
function getSmartEscapeDir(pts) {
  for (let i = pts.length - 1; i > 0; i--) {
    const dx = pts[i][0] - pts[i-1][0], dy = pts[i][1] - pts[i-1][1];
    if (Math.abs(dx) + Math.abs(dy) >= 2) return { dx: Math.sign(dx), dy: Math.sign(dy) };
  }
  const last = pts[pts.length - 1], prev = pts[pts.length - 2];
  return { dx: Math.sign(last[0] - prev[0]), dy: Math.sign(last[1] - prev[1]) };
}

function buildPathIndexMap(pts) {
  const map = new Map();
  let idx = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1,y1] = pts[i], [x2,y2] = pts[i+1];
    const dx = Math.sign(x2-x1), dy = Math.sign(y2-y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { const k = `${cx},${cy}`; if (!map.has(k)) map.set(k, idx); cx += dx; cy += dy; idx++; }
  }
  const l = pts[pts.length-1]; const k = `${l[0]},${l[1]}`; if (!map.has(k)) map.set(k, idx);
  return map;
}

const _cc = new Map();
function getArrowCells(a) {
  const ck = a.id + ':' + a.points.map(p => p.join(',')).join(';');
  if (_cc.has(ck)) return _cc.get(ck);
  const cells = new Set();
  for (let i = 0; i < a.points.length - 1; i++) {
    const [x1,y1] = a.points[i], [x2,y2] = a.points[i+1];
    const dx = Math.sign(x2-x1), dy = Math.sign(y2-y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { cells.add(`${cx},${cy}`); cx += dx; cy += dy; }
  }
  cells.add(a.points[a.points.length-1].join(','));
  _cc.set(ck, cells);
  return cells;
}

function canEscape(arrow, otherCellSet) {
  const pts = arrow.points;
  const { dx, dy } = getSmartEscapeDir(pts);
  if (dx === 0 && dy === 0) return false;
  const tip = pts[pts.length - 1];
  const sx = tip[0] + dx, sy = tip[1] + dy;
  if (sx < 0 || sy < 0 || sx >= W || sy >= H) return true;
  return !otherCellSet.has(`${sx},${sy}`);
}

function simulateGame(arrs) {
  let rem = [...arrs];
  while (true) {
    const combined = new Set();
    const cellMap = new Map();
    for (const a of rem) { const c = getArrowCells(a); cellMap.set(a.id, c); for (const cc of c) combined.add(cc); }
    const esc = [];
    for (const a of rem) {
      const ot = new Set(combined);
      for (const c of cellMap.get(a.id)) ot.delete(c);
      if (canEscape(a, ot)) esc.push(a.id);
    }
    if (esc.length === 0) break;
    const es = new Set(esc);
    rem = rem.filter(a => !es.has(a.id));
  }
  return rem;
}

// ─── Step 2: Solve ───
console.log('\nSolving...');
const deadline = Date.now() + TIMEOUT_SEC * 1000;
let current = arrows.map(a => ({ ...a, points: a.points.map(p => [...p]) }));
let stuck = simulateGame(current);
let bestStuck = stuck.length;
let bestConfig = current.map(a => ({ id: a.id, points: a.points.map(p => [...p]) }));
console.log(`Initial: ${stuck.length}/${arrows.length} stuck`);

// Phase 1: targeted single flips
let improved = true;
while (improved && Date.now() < deadline && stuck.length > 0) {
  improved = false;
  for (const sa of stuck) {
    if (Date.now() >= deadline) break;
    const fl = current.map(a => a.id === sa.id
      ? { ...a, points: [...a.points].reverse().map(p => [...p]) }
      : { ...a, points: a.points.map(p => [...p]) });
    _cc.clear();
    const ns = simulateGame(fl);
    if (ns.length < stuck.length) {
      current = fl; stuck = ns; improved = true;
      if (ns.length < bestStuck) { bestStuck = ns.length; bestConfig = current.map(a => ({ id: a.id, points: a.points.map(p => [...p]) })); }
      process.stdout.write(`  flip ${sa.id} → ${ns.length} stuck\n`);
      if (ns.length === 0) break;
      break;
    }
  }
}

// Phase 2: pair flips
stuck = simulateGame(bestConfig.map(a => ({ ...a })));
if (stuck.length > 0 && stuck.length <= 40) {
  console.log(`Phase 2: ${stuck.length} stuck, trying pairs...`);
  for (let i = 0; i < stuck.length && Date.now() < deadline; i++) {
    for (let j = i + 1; j < stuck.length && Date.now() < deadline; j++) {
      const fl = bestConfig.map(a => {
        if (a.id === stuck[i].id || a.id === stuck[j].id) return { ...a, points: [...a.points].reverse().map(p => [...p]) };
        return { ...a, points: a.points.map(p => [...p]) };
      });
      _cc.clear();
      const ns = simulateGame(fl);
      if (ns.length < bestStuck) {
        bestStuck = ns.length; bestConfig = fl.map(a => ({ id: a.id, points: a.points.map(p => [...p]) }));
        current = fl; stuck = simulateGame(bestConfig.map(a => ({ ...a })));
        process.stdout.write(`  pair → ${ns.length} stuck\n`);
        if (ns.length === 0) break;
      }
    }
    if (bestStuck === 0) break;
  }
}

// Phase 3: random hill climbing
if (bestStuck > 0) {
  console.log(`Phase 3: hill climbing (${bestStuck} stuck)...`);
  let attempts = 0;
  while (Date.now() < deadline && bestStuck > 0) {
    attempts++;
    let trial = bestConfig.map(a => ({ ...a, points: Math.random() < 0.5 ? a.points.map(p => [...p]) : [...a.points].reverse().map(p => [...p]) }));
    _cc.clear();
    let ts = simulateGame(trial);
    let hi = true;
    while (hi && Date.now() < deadline) {
      hi = false;
      for (let k = 0; k < trial.length && Date.now() < deadline; k++) {
        const fl = trial.map((a, j) => j === k ? { ...a, points: [...a.points].reverse().map(p => [...p]) } : { ...a, points: a.points.map(p => [...p]) });
        _cc.clear();
        const ns = simulateGame(fl);
        if (ns.length < ts.length) {
          trial = fl; ts = ns; hi = true;
          if (ns.length < bestStuck) { bestStuck = ns.length; bestConfig = trial.map(a => ({ id: a.id, points: a.points.map(p => [...p]) })); process.stdout.write(`  HC#${attempts}: ${ns.length} stuck\n`); }
          if (ns.length === 0) break;
        }
      }
      if (bestStuck === 0) break;
    }
  }
}

console.log(`\n✅ Result: ${bestStuck === 0 ? 'SOLVED' : bestStuck + ' stuck'}  (${arrows.length} arrows)`);

// ─── Step 3: Insert into arrowLevels.js ───
const levelsFile = join(ROOT, 'lib', 'arrowLevels.js');
let src = readFileSync(levelsFile, 'utf8');

// Build new level code
const arrowLines = bestConfig.map(a => `    { id: '${a.id}', points: [${a.points.map(p => `[${p[0]},${p[1]}]`).join(', ')}] }`).join(',\n');
const newLevel = `  { id: ${LEVEL_ID}, gridW: ${W}, gridH: ${H}, arrows: [\n${arrowLines},\n  ]}`;

// Replace existing level
const levelRe = new RegExp(`  \\{ id: ${LEVEL_ID},.*?\\]\\}`, 's');
if (levelRe.test(src)) {
  src = src.replace(levelRe, newLevel);
  writeFileSync(levelsFile, src);
  console.log(`\n📝 Replaced level ${LEVEL_ID} in arrowLevels.js`);
} else {
  console.log(`\n⚠️ Could not find level ${LEVEL_ID} to replace!`);
}

// Final verification
if (bestStuck > 0) {
  const finalStuck = simulateGame(bestConfig.map(a => ({ ...a })));
  console.log('\nStuck arrows:');
  finalStuck.forEach(a => {
    const d = getSmartEscapeDir(a.points);
    console.log(`  ${a.id}: dir=(${d.dx},${d.dy}) pts=${JSON.stringify(a.points)}`);
  });
}
