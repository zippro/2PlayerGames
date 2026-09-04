/**
 * Generate guaranteed-solvable Arrow Puzzle levels v2.
 * 
 * Strategy: Build in reverse — start with empty grid and ADD arrows one by one.
 * Each new arrow is placed so it CAN escape given the current state.
 * Uses longer, serpentine paths for dense grids.
 * 
 * Usage: node scripts/generate-level.mjs <level-id> [--arrows N] [--gridW W] [--gridH H]
 */
import { readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const levelId = parseInt(args.find(a => !a.startsWith('--')) || '0');
let targetArrows = 42, gw = 18, gh = 26;

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--arrows' && args[i+1]) targetArrows = parseInt(args[i+1]);
  if (args[i] === '--gridW' && args[i+1]) gw = parseInt(args[i+1]);
  if (args[i] === '--gridH' && args[i+1]) gh = parseInt(args[i+1]);
}

if (!levelId) { console.error('Usage: node scripts/generate-level.mjs <level-id> [--arrows N] [--gridW W] [--gridH H]'); process.exit(1); }

console.log(`Generating Level ${levelId}: ${gw}×${gh}, target ${targetArrows} arrows`);

const LEVELS_FILE = join(__dirname, '..', 'lib', 'arrowLevels.js');

// ─── Helpers ───
function rand(n) { return Math.floor(Math.random() * n); }
function shuffle(arr) { for (let i = arr.length - 1; i > 0; i--) { const j = rand(i + 1); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; }

function getCells(pts) {
  const cells = new Set();
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i+1];
    const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
    if (dx === 0 && dy === 0) continue;
    let cx = x1, cy = y1;
    let safe = 0;
    while ((cx !== x2 || cy !== y2) && safe < 500) { cells.add(cx + ',' + cy); cx += dx; cy += dy; safe++; }
  }
  cells.add(pts[pts.length-1].join(','));
  return cells;
}

function getEscDir(pts) {
  const tip = pts[pts.length-1], prev = pts[pts.length-2];
  return { dx: Math.sign(tip[0]-prev[0]), dy: Math.sign(tip[1]-prev[1]) };
}

function canEscape(arrowPts, otherCells) {
  const { dx, dy } = getEscDir(arrowPts);
  if (dx === 0 && dy === 0) return false;
  const tip = arrowPts[arrowPts.length-1];
  let cx = tip[0]+dx, cy = tip[1]+dy;
  while (cx >= 0 && cy >= 0 && cx < gw && cy < gh) {
    if (otherCells.has(cx+','+cy)) return false;
    cx += dx; cy += dy;
  }
  return true;
}

// Generate arrow path with segments (waypoints connected by axis-aligned lines)
function generatePath(occupied, minCells, maxCells) {
  const dirs = [[1,0],[-1,0],[0,1],[0,-1]];
  
  // Find a free starting cell
  let sx, sy;
  for (let attempt = 0; attempt < 100; attempt++) {
    sx = rand(gw); sy = rand(gh);
    if (!occupied.has(sx+','+sy)) break;
  }
  if (occupied.has(sx+','+sy)) return null;
  
  const pts = [[sx, sy]];
  const cellsUsed = new Set([sx+','+sy]);
  const targetLen = minCells + rand(maxCells - minCells + 1);
  
  let curX = sx, curY = sy;
  
  for (let seg = 0; seg < 20 && cellsUsed.size < targetLen; seg++) {
    // Pick a random direction
    const shuffled = shuffle([...dirs]);
    let extended = false;
    
    for (const [dx, dy] of shuffled) {
      // Try extending 1-6 cells in this direction
      const maxExt = Math.min(6, targetLen - cellsUsed.size);
      let bestLen = 0;
      
      for (let len = 1; len <= maxExt; len++) {
        const nx = curX + dx * len;
        const ny = curY + dy * len;
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) break;
        const key = nx + ',' + ny;
        if (occupied.has(key) || cellsUsed.has(key)) break;
        bestLen = len;
      }
      
      if (bestLen > 0) {
        const segLen = 1 + rand(bestLen);
        const endX = curX + dx * segLen;
        const endY = curY + dy * segLen;
        
        // Add all cells along this segment
        for (let s = 1; s <= segLen; s++) {
          cellsUsed.add((curX + dx*s) + ',' + (curY + dy*s));
        }
        
        pts.push([endX, endY]);
        curX = endX;
        curY = endY;
        extended = true;
        break;
      }
    }
    
    if (!extended) break;
  }
  
  return pts.length >= 2 && cellsUsed.size >= 3 ? pts : null;
}

// ─── Generate level ───
function generateLevel() {
  const arrows = [];
  const allCells = new Set();
  const density = targetArrows / (gw * gh);
  
  // All arrows must be at least 3 cells — no 1 or 2 cell arrows
  const minCells = 3;
  const maxCells = density > 0.08 ? 6 : 8;
  
  for (let attempt = 0; attempt < targetArrows * 50; attempt++) {
    if (arrows.length >= targetArrows) break;
    
    const pts = generatePath(allCells, minCells, maxCells);
    if (!pts || pts.length < 2) continue;
    
    // Check this arrow can escape
    if (!canEscape(pts, allCells)) {
      const rev = [...pts].reverse();
      if (!canEscape(rev, allCells)) continue;
      const cells = getCells(rev);
      for (const c of cells) allCells.add(c);
      arrows.push(rev);
    } else {
      const cells = getCells(pts);
      for (const c of cells) allCells.add(c);
      arrows.push(pts);
    }
  }
  
  return arrows;
}

// Try until we get a solvable level with enough arrows
let bestArrows = null;
let bestCount = 0;
const startTime = Date.now();
const maxTime = 30000; // 30s

for (let trial = 0; trial < 2000 && Date.now() - startTime < maxTime; trial++) {
  const arrows = generateLevel();
  
  // Verify solvability
  let remaining = arrows.map((pts, i) => ({ idx: i, pts }));
  let stuck = 0;
  
  while (remaining.length > 0) {
    let found = false;
    const otherCells = new Set();
    for (const r of remaining) {
      for (const c of getCells(r.pts)) otherCells.add(c);
    }
    
    for (let i = 0; i < remaining.length; i++) {
      const r = remaining[i];
      const myCells = getCells(r.pts);
      const tempOther = new Set(otherCells);
      for (const c of myCells) tempOther.delete(c);
      
      if (canEscape(r.pts, tempOther)) {
        remaining.splice(i, 1);
        found = true;
        stuck = 0;
        break;
      }
    }
    if (!found) {
      stuck++;
      if (stuck > remaining.length) break;
      remaining.push(remaining.shift());
    }
  }
  
  if (remaining.length === 0 && arrows.length > bestCount) {
    bestArrows = arrows;
    bestCount = arrows.length;
    if (bestCount >= targetArrows) break;
  }
  
  if (trial % 50 === 0) process.stdout.write(`\r  Trial ${trial}: best ${bestCount}/${targetArrows}   `);
}

const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
console.log(`\nGenerated: ${bestCount} arrows (target: ${targetArrows}) in ${elapsed}s`);

if (!bestArrows || bestCount < Math.floor(targetArrows * 0.7)) {
  console.error('❌ Could not generate enough arrows. Try smaller grid or fewer arrows.');
  process.exit(1);
}

// Build output
const outArrows = [];
for (let i = 0; i < bestArrows.length; i++) {
  const id = `a${String(i+1).padStart(2,'0')}`;
  outArrows.push(`    { id: '${id}', points: [${bestArrows[i].map(p => `[${p}]`).join(',')}] }`);
}

const code = `  // ── Level ${levelId} — ${gw}×${gh}, ${bestCount} arrows ──\n  { id: ${levelId}, gridW: ${gw}, gridH: ${gh}, arrows: [\n${outArrows.join(',\n')}\n  ]},`;
console.log('\n✅ Level code generated');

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
  writeFileSync(LEVELS_FILE, content.substring(0, last.start) + '\n' + code + content.substring(last.end));
  console.log('✅ Auto-patched arrowLevels.js');
} else {
  console.log('⚠️ Level block not found — paste manually');
}
