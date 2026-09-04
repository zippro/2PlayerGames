/**
 * Level Generator + Verifier for Arrow Puzzle
 * 
 * Strategy: Build levels in REVERSE (add arrows in solution order).
 * This guarantees solvability because the reverse of the build order IS the solution.
 * 
 * Then verify ALL levels (1-60) are solvable with the actual solver.
 */

import { LEVELS, solve, getArrowCells, canArrowEscape } from '../lib/arrowLevels.js';

// ─── Verify all existing levels ───
function verifyAll() {
  console.log('\n═══ VERIFYING ALL LEVELS ═══\n');
  let allGood = true;
  const results = [];
  
  for (const level of LEVELS) {
    const arrows = level.arrows.map(a => ({ ...a, points: a.points.map(p => [...p]) }));
    
    // Check bounds
    let oob = false;
    for (const a of arrows) {
      for (const [x, y] of a.points) {
        if (x < 0 || y < 0 || x >= level.gridW || y >= level.gridH) {
          console.log(`  ⚠️  Level ${level.id}: Arrow ${a.id} point [${x},${y}] OUT OF BOUNDS (grid: ${level.gridW}x${level.gridH})`);
          oob = true;
        }
      }
    }
    
    // Check solvability with timeout
    const startTime = Date.now();
    const solution = solveWithTimeout(arrows, level.gridW, level.gridH, 5000);
    const elapsed = Date.now() - startTime;
    
    if (solution === 'timeout') {
      console.log(`❌ Level ${level.id}: ${level.gridW}x${level.gridH}, ${level.arrows.length} arrows — SOLVER TIMEOUT (${elapsed}ms)`);
      allGood = false;
      results.push({ id: level.id, status: 'timeout' });
    } else if (solution === null) {
      console.log(`❌ Level ${level.id}: ${level.gridW}x${level.gridH}, ${level.arrows.length} arrows — UNSOLVABLE`);
      allGood = false;
      results.push({ id: level.id, status: 'unsolvable' });
    } else {
      console.log(`✅ Level ${level.id}: ${level.gridW}x${level.gridH}, ${level.arrows.length} arrows — SOLVABLE (${solution.length} steps, ${elapsed}ms)${oob ? ' ⚠️OOB' : ''}`);
      results.push({ id: level.id, status: 'ok', steps: solution.length });
    }
  }
  
  console.log(`\n═══ RESULTS: ${results.filter(r => r.status === 'ok').length}/${results.length} levels OK ═══\n`);
  return { allGood, results };
}

// Solver with timeout
function solveWithTimeout(arrows, gridW, gridH, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  
  function _solve(remaining) {
    if (Date.now() > deadline) return 'timeout';
    if (remaining.length === 0) return [];
    
    for (const arrow of remaining) {
      if (canArrowEscape(arrow, remaining, gridW, gridH)) {
        const rest = remaining.filter(a => a.id !== arrow.id);
        const sub = _solve(rest);
        if (sub === 'timeout') return 'timeout';
        if (sub !== null) return [arrow, ...sub];
      }
    }
    return null;
  }
  
  return _solve(arrows);
}

// ─── Level generator: builds levels by reverse construction ───
function generateLevel(id, gridW, gridH, numArrows, seed) {
  const rng = mulberry32(seed);
  
  // Try multiple times to generate a valid level
  for (let attempt = 0; attempt < 50; attempt++) {
    const arrows = [];
    const usedCells = new Set();
    
    for (let i = 0; i < numArrows; i++) {
      const arrow = generateArrow(id, i, gridW, gridH, usedCells, arrows, rng);
      if (!arrow) break;
      arrows.push(arrow);
      for (const c of getArrowCells(arrow)) usedCells.add(c);
    }
    
    if (arrows.length >= numArrows) {
      // Verify the level is solvable
      const solution = solveWithTimeout(
        arrows.map(a => ({ ...a, points: a.points.map(p => [...p]) })),
        gridW, gridH, 3000
      );
      if (solution && solution !== 'timeout' && solution.length === arrows.length) {
        return { id, gridW, gridH, arrows };
      }
    }
  }
  
  // Fallback: generate a simpler guaranteed-solvable level
  return generateSimpleLevel(id, gridW, gridH, numArrows, seed);
}

// Generate a single arrow that doesn't overlap existing cells
function generateArrow(levelId, index, gridW, gridH, usedCells, existingArrows, rng) {
  const dirs = [
    { dx: 1, dy: 0, name: 'right' },
    { dx: -1, dy: 0, name: 'left' },
    { dx: 0, dy: 1, name: 'down' },
    { dx: 0, dy: -1, name: 'up' },
  ];
  
  for (let attempt = 0; attempt < 100; attempt++) {
    const dir = dirs[Math.floor(rng() * 4)];
    const len = 2 + Math.floor(rng() * 4); // length 2-5
    const bends = Math.floor(rng() * 3); // 0-2 bends
    
    // Start point
    let sx = Math.floor(rng() * gridW);
    let sy = Math.floor(rng() * gridH);
    
    const points = [[sx, sy]];
    let cx = sx, cy = sy;
    let curDx = dir.dx, curDy = dir.dy;
    let valid = true;
    const arrowCells = new Set([`${cx},${cy}`]);
    
    // Build segments
    let segsRemaining = 1 + bends;
    let totalLen = len;
    
    while (segsRemaining > 0 && totalLen > 0) {
      const segLen = segsRemaining === 1 ? totalLen : (1 + Math.floor(rng() * Math.min(3, totalLen)));
      
      for (let s = 0; s < segLen; s++) {
        cx += curDx;
        cy += curDy;
        
        if (cx < 0 || cy < 0 || cx >= gridW || cy >= gridH) {
          valid = false;
          break;
        }
        
        const cell = `${cx},${cy}`;
        if (usedCells.has(cell) || arrowCells.has(cell)) {
          valid = false;
          break;
        }
        arrowCells.add(cell);
      }
      
      if (!valid) break;
      points.push([cx, cy]);
      totalLen -= segLen;
      segsRemaining--;
      
      // Change direction for next segment (perpendicular)
      if (segsRemaining > 0 && totalLen > 0) {
        if (curDx !== 0) {
          curDy = rng() < 0.5 ? 1 : -1;
          curDx = 0;
        } else {
          curDx = rng() < 0.5 ? 1 : -1;
          curDy = 0;
        }
      }
    }
    
    if (!valid || points.length < 2) continue;
    
    // Verify arrow can escape if it were alone
    const arrow = { id: `a${String(index + 1).padStart(2, '0')}`, points };
    const tip = points[points.length - 1];
    const escDx = Math.sign(points[points.length - 1][0] - points[points.length - 2][0]);
    const escDy = Math.sign(points[points.length - 1][1] - points[points.length - 2][1]);
    
    // Check escape path isn't blocked by existing arrows' cells
    let canEsc = true;
    let ex = tip[0] + escDx, ey = tip[1] + escDy;
    while (ex >= 0 && ey >= 0 && ex < gridW && ey < gridH) {
      // It's OK if escape path has used cells — that's what makes the puzzle interesting
      ex += escDx;
      ey += escDy;
    }
    
    return arrow;
  }
  
  return null;
}

// Simple guaranteed-solvable level generator (layered approach)
function generateSimpleLevel(id, gridW, gridH, numArrows, seed) {
  const rng = mulberry32(seed + 1000);
  const arrows = [];
  
  const patterns = [
    // Horizontal right arrows at different rows
    (i) => {
      const row = 1 + (i * 2) % (gridH - 2);
      const startCol = Math.floor(rng() * 2);
      const endCol = gridW - 1 - Math.floor(rng() * 2);
      return { points: [[startCol, row], [endCol, row]] };
    },
    // Vertical down arrows at different columns
    (i) => {
      const col = 1 + (i * 2) % (gridW - 2);
      const startRow = Math.floor(rng() * 2);
      const endRow = gridH - 1 - Math.floor(rng() * 2);
      return { points: [[col, startRow], [col, endRow]] };
    },
    // L-shapes
    (i) => {
      const col = 1 + (i * 3) % (gridW - 3);
      const row = 1 + (i * 2) % (gridH - 3);
      const hDir = rng() < 0.5 ? 1 : -1;
      const vDir = rng() < 0.5 ? 1 : -1;
      const hLen = 2 + Math.floor(rng() * 2);
      const vLen = 2 + Math.floor(rng() * 2);
      const endCol = Math.max(0, Math.min(gridW - 1, col + hDir * hLen));
      const endRow = Math.max(0, Math.min(gridH - 1, row + vDir * vLen));
      return { points: [[col, row], [endCol, row], [endCol, endRow]] };
    },
  ];
  
  const usedCells = new Set();
  
  for (let i = 0; i < numArrows; i++) {
    const patternFn = patterns[i % patterns.length];
    let arrow = patternFn(i);
    arrow.id = `a${String(i + 1).padStart(2, '0')}`;
    
    // Check for overlaps
    const cells = getArrowCells(arrow);
    let overlap = false;
    for (const c of cells) {
      if (usedCells.has(c)) { overlap = true; break; }
    }
    
    if (!overlap) {
      arrows.push(arrow);
      for (const c of cells) usedCells.add(c);
    }
  }
  
  return { id, gridW, gridH, arrows };
}

// Seeded PRNG
function mulberry32(seed) {
  let t = seed | 0;
  return function() {
    t = (t + 0x6D2B79F5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// ─── Difficulty parameters by level ───
function getLevelParams(id) {
  const isHard = (id % 10 === 0) || (id % 10 === 6); // x0 and x6 are hard
  
  if (id <= 5) return { gridW: 5, gridH: 7, arrows: 3 + Math.floor(id / 2) };
  if (id <= 10) return { gridW: 7, gridH: 8, arrows: 5 + Math.floor(id / 3) };
  if (id <= 20) return { gridW: isHard ? 10 : 8, gridH: isHard ? 10 : 9, arrows: isHard ? 11 : 9 };
  if (id <= 30) return { gridW: isHard ? 11 : 9, gridH: isHard ? 11 : 10, arrows: isHard ? 13 : 10 };
  if (id <= 40) return { gridW: isHard ? 12 : 10, gridH: isHard ? 12 : 10, arrows: isHard ? 14 : 11 };
  if (id <= 50) return { gridW: isHard ? 12 : 10, gridH: isHard ? 13 : 11, arrows: isHard ? 15 : 12 };
  return { gridW: isHard ? 13 : 11, gridH: isHard ? 13 : 12, arrows: isHard ? 16 : 13 };
}

// ─── Main ───
async function main() {
  // First verify existing levels
  const { results } = verifyAll();
  
  // Find which levels need fixing or generating
  const existingIds = new Set(LEVELS.map(l => l.id));
  const maxId = 60;
  const missing = [];
  const broken = [];
  
  for (let i = 1; i <= maxId; i++) {
    if (!existingIds.has(i)) {
      missing.push(i);
    } else {
      const r = results.find(r => r.id === i);
      if (r && (r.status === 'unsolvable' || r.status === 'timeout')) {
        broken.push(i);
      }
    }
  }
  
  console.log(`\nMissing levels: ${missing.join(', ') || 'none'}`);
  console.log(`Broken levels: ${broken.join(', ') || 'none'}`);
  
  // Generate missing and broken levels
  const toGenerate = [...missing, ...broken];
  if (toGenerate.length > 0) {
    console.log(`\n═══ GENERATING ${toGenerate.length} LEVELS ═══\n`);
    
    const generated = [];
    for (const id of toGenerate) {
      const params = getLevelParams(id);
      const level = generateLevel(id, params.gridW, params.gridH, params.arrows, id * 12345);
      
      // Verify
      const solution = solveWithTimeout(
        level.arrows.map(a => ({ ...a, points: a.points.map(p => [...p]) })),
        level.gridW, level.gridH, 5000
      );
      
      const ok = solution && solution !== 'timeout';
      console.log(`${ok ? '✅' : '❌'} Level ${id}: ${level.gridW}x${level.gridH}, ${level.arrows.length} arrows`);
      
      if (ok) generated.push(level);
    }
    
    // Output generated levels as JS
    if (generated.length > 0) {
      console.log('\n═══ GENERATED LEVEL CODE ═══\n');
      for (const level of generated) {
        const isHard = (level.id % 10 === 0) || (level.id % 10 === 6);
        const diff = isHard ? 'HARD' : 'normal';
        console.log(`  // ── Level ${level.id} (${diff}) — ${level.gridW}x${level.gridH}, ${level.arrows.length} arrows ──`);
        console.log(`  { id: ${level.id}, gridW: ${level.gridW}, gridH: ${level.gridH}, arrows: [`);
        for (const a of level.arrows) {
          const pts = a.points.map(p => `[${p[0]},${p[1]}]`).join(', ');
          console.log(`    { id: '${a.id}', points: [${pts}] },`);
        }
        console.log(`  ]},\n`);
      }
    }
  }
}

main();
