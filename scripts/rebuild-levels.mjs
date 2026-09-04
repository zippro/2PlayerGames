/**
 * Rebuild arrowLevels.js with all verified-solvable levels 1-60
 * Reads existing good levels, replaces broken ones, adds new ones
 */

import { readFileSync, writeFileSync } from 'fs';

// Core utility functions (these go at the top of the file)
const HEADER = `/**
 * Arrow Escape — Level Data + Solver + Generator
 * 
 * Arrows are LINE segments with a tail and an arrowhead tip.
 * Each arrow is defined by waypoints: [[col,row], [col,row], ...]
 * The first point is the tail, the last is the arrowhead.
 * The arrow "escapes" by flying in the direction of its last segment.
 * 
 * It can only escape if no other arrow's cells block the path
 * from the tip to the edge of the board in that direction.
 */

// ─── Get all grid cells an arrow occupies ───
export function getArrowCells(arrow) {
  const cells = new Set();
  const pts = arrow.points;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[i + 1];
    const dx = Math.sign(x2 - x1);
    const dy = Math.sign(y2 - y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) {
      cells.add(\`\${cx},\${cy}\`);
      cx += dx;
      cy += dy;
    }
    cells.add(\`\${x2},\${y2}\`);
  }
  return cells;
}

// ─── Get escape direction (direction of last segment) ───
export function getEscapeDir(arrow) {
  const pts = arrow.points;
  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  return {
    dx: Math.sign(last[0] - prev[0]),
    dy: Math.sign(last[1] - prev[1]),
  };
}

// ─── Check if arrow can escape ───
export function canArrowEscape(arrow, allArrows, gridW, gridH) {
  const otherCells = new Set();
  for (const a of allArrows) {
    if (a.id !== arrow.id) {
      for (const c of getArrowCells(a)) otherCells.add(c);
    }
  }
  const tip = arrow.points[arrow.points.length - 1];
  const { dx, dy } = getEscapeDir(arrow);
  let cx = tip[0] + dx;
  let cy = tip[1] + dy;
  while (cx >= 0 && cy >= 0 && cx < gridW && cy < gridH) {
    if (otherCells.has(\`\${cx},\${cy}\`)) return false;
    cx += dx;
    cy += dy;
  }
  return true;
}

// ─── Solver ───
export function solve(arrows, gridW, gridH) {
  if (arrows.length === 0) return [];
  for (const arrow of arrows) {
    if (canArrowEscape(arrow, arrows, gridW, gridH)) {
      const rest = arrows.filter(a => a.id !== arrow.id);
      const sub = solve(rest, gridW, gridH);
      if (sub !== null) return [arrow, ...sub];
    }
  }
  return null;
}

// ─── Get legal moves ───
export function getLegalMoves(arrows, gridW, gridH) {
  return arrows.filter(a => canArrowEscape(a, arrows, gridW, gridH));
}

// ═══════════════════════════════════════════════════
// ─── LEVEL DATA ───
// 60 levels of increasing difficulty
// Hard levels: every x0 and x6 (10, 16, 20, 26, 30, 36, 40, 46, 50, 56, 60)
// ═══════════════════════════════════════════════════

export const LEVELS = [
`;

// ─── Good existing levels (verified solvable) ───
const GOOD_LEVELS = {
  1: `  // ── Level 1: 3 parallel UP arrows ──
  {
    id: 1, gridW: 5, gridH: 7,
    arrows: [
      { id: 'a', points: [[1, 5], [1, 1]] },
      { id: 'b', points: [[2, 6], [2, 2]] },
      { id: 'c', points: [[3, 5], [3, 1]] },
    ],
  }`,

  2: `  // ── Level 2: L-shaped staircase ──
  {
    id: 2, gridW: 5, gridH: 7,
    arrows: [
      { id: 'a', points: [[0, 5], [0, 2], [1, 2]] },
      { id: 'b', points: [[2, 5], [2, 2], [3, 2]] },
      { id: 'c', points: [[4, 4], [4, 1]] },
    ],
  }`,

  3: `  // ── Level 3: Loop ──
  {
    id: 3, gridW: 5, gridH: 6,
    arrows: [
      { id: 'a', points: [[3, 0], [1, 0]] },
      { id: 'b', points: [[1, 0], [1, 4]] },
      { id: 'c', points: [[1, 4], [3, 4]] },
      { id: 'd', points: [[3, 4], [3, 0]] },
    ],
  }`,

  4: `  // ── Level 4: Crossroads ──
  {
    id: 4, gridW: 7, gridH: 7,
    arrows: [
      { id: 'a', points: [[0, 3], [3, 3]] },
      { id: 'b', points: [[3, 6], [3, 3]] },
      { id: 'c', points: [[6, 3], [3, 3], [3, 0]] },
      { id: 'd', points: [[1, 1], [1, 0]] },
      { id: 'e', points: [[5, 5], [5, 6]] },
    ],
  }`,
};

// Read the current file to extract good levels 5-9, 13, 15, 20-35
const currentFile = readFileSync('../lib/arrowLevels.js', 'utf-8');

// Extract level blocks by regex
function extractLevel(content, id) {
  // Find the level block
  const patterns = [
    new RegExp(`(\\s*//[^\\n]*Level ${id}[^\\n]*\\n\\s*\\{[\\s\\S]*?id:\\s*${id}[\\s\\S]*?\\],\\n\\s*\\})`, 'm'),
    new RegExp(`(\\s*//[^\\n]*Level ${id}[^\\n]*\\n\\s*\\{\\s*id:\\s*${id}[\\s\\S]*?\\]\\s*\\})`, 'm'),
  ];
  
  // More robust: find line by line
  const lines = content.split('\n');
  let startLine = -1;
  let braceDepth = 0;
  let inLevel = false;
  let endLine = -1;
  
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(`id: ${id},`) && lines[i].includes('gridW')) {
      // Find the comment above
      startLine = i;
      for (let j = i - 1; j >= 0; j--) {
        if (lines[j].trim().startsWith('//')) {
          startLine = j;
          break;
        } else if (lines[j].trim() === '' || lines[j].trim() === '{') {
          startLine = j + 1;
        } else {
          break;
        }
      }
      inLevel = true;
      braceDepth = 0;
    }
    
    if (inLevel) {
      for (const ch of lines[i]) {
        if (ch === '{') braceDepth++;
        if (ch === '}') braceDepth--;
      }
      if (braceDepth <= 0 && i > startLine) {
        endLine = i;
        break;
      }
    }
  }
  
  if (startLine >= 0 && endLine >= 0) {
    return lines.slice(startLine, endLine + 1).join('\n');
  }
  return null;
}

// Generated replacement levels (from build-levels.mjs output)
const GENERATED = {
  10: `  // ── Level 10 [HARD] — 10x10, 12 arrows ──
  { id: 10, gridW: 10, gridH: 10, arrows: [
    { id: 'a01', points: [[0,8], [1,8], [1,9]] },
    { id: 'a02', points: [[3,7], [0,7]] },
    { id: 'a03', points: [[2,4], [0,4]] },
    { id: 'a04', points: [[9,7], [8,7], [8,9]] },
    { id: 'a05', points: [[2,1], [5,1], [5,0]] },
    { id: 'a06', points: [[7,1], [7,0]] },
    { id: 'a07', points: [[8,3], [8,0]] },
    { id: 'a08', points: [[3,8], [3,9]] },
    { id: 'a09', points: [[8,4], [8,6], [9,6]] },
    { id: 'a10', points: [[5,8], [5,9]] },
    { id: 'a11', points: [[3,5], [0,5]] },
    { id: 'a12', points: [[1,3], [0,3]] },
  ]}`,

  11: `  // ── Level 11 — 8x9, 9 arrows ──
  { id: 11, gridW: 8, gridH: 9, arrows: [
    { id: 'a01', points: [[6,5], [6,3], [7,3]] },
    { id: 'a02', points: [[4,5], [4,8]] },
    { id: 'a03', points: [[3,6], [0,6]] },
    { id: 'a04', points: [[3,3], [3,0]] },
    { id: 'a05', points: [[6,2], [6,1], [7,1]] },
    { id: 'a06', points: [[5,7], [5,8]] },
    { id: 'a07', points: [[1,1], [1,0]] },
    { id: 'a08', points: [[4,1], [4,0]] },
    { id: 'a09', points: [[7,6], [6,6], [6,8]] },
  ]}`,

  12: `  // ── Level 12 — 8x9, 9 arrows ──
  { id: 12, gridW: 8, gridH: 9, arrows: [
    { id: 'a01', points: [[2,3], [0,3]] },
    { id: 'a02', points: [[2,7], [2,8]] },
    { id: 'a03', points: [[4,5], [5,5], [5,8]] },
    { id: 'a04', points: [[2,6], [0,6]] },
    { id: 'a05', points: [[1,7], [1,8]] },
    { id: 'a06', points: [[4,6], [4,8]] },
    { id: 'a07', points: [[4,4], [0,4]] },
    { id: 'a08', points: [[6,3], [6,0]] },
    { id: 'a09', points: [[6,6], [7,6]] },
  ]}`,

  14: `  // ── Level 14 — 8x9, 9 arrows ──
  { id: 14, gridW: 8, gridH: 9, arrows: [
    { id: 'a01', points: [[4,4], [4,5], [7,5]] },
    { id: 'a02', points: [[2,2], [4,2], [4,0]] },
    { id: 'a03', points: [[1,6], [1,8]] },
    { id: 'a04', points: [[1,3], [1,0]] },
    { id: 'a05', points: [[6,6], [7,6]] },
    { id: 'a06', points: [[5,2], [7,2]] },
    { id: 'a07', points: [[3,5], [0,5]] },
    { id: 'a08', points: [[6,7], [7,7]] },
    { id: 'a09', points: [[3,3], [7,3]] },
  ]}`,

  16: `  // ── Level 16 [HARD] — 10x11, 12 arrows ──
  { id: 16, gridW: 10, gridH: 11, arrows: [
    { id: 'a01', points: [[7,1], [6,1], [6,0]] },
    { id: 'a02', points: [[1,6], [0,6]] },
    { id: 'a03', points: [[4,1], [4,0]] },
    { id: 'a04', points: [[6,7], [6,6], [9,6]] },
    { id: 'a05', points: [[6,9], [6,10]] },
    { id: 'a06', points: [[1,3], [1,0]] },
    { id: 'a07', points: [[2,1], [2,0]] },
    { id: 'a08', points: [[8,8], [8,10]] },
    { id: 'a09', points: [[7,7], [7,10]] },
    { id: 'a10', points: [[5,5], [9,5]] },
    { id: 'a11', points: [[1,9], [0,9]] },
    { id: 'a12', points: [[6,2], [6,3], [9,3]] },
  ]}`,

  17: `  // ── Level 17 — 9x10, 10 arrows ──
  { id: 17, gridW: 9, gridH: 10, arrows: [
    { id: 'a01', points: [[7,2], [7,0]] },
    { id: 'a02', points: [[2,7], [0,7]] },
    { id: 'a03', points: [[5,5], [5,9]] },
    { id: 'a04', points: [[3,1], [3,0]] },
    { id: 'a05', points: [[7,8], [8,8]] },
    { id: 'a06', points: [[6,4], [8,4]] },
    { id: 'a07', points: [[1,3], [0,3]] },
    { id: 'a08', points: [[4,1], [4,0]] },
    { id: 'a09', points: [[1,8], [1,9]] },
    { id: 'a10', points: [[2,4], [2,5], [0,5]] },
  ]}`,

  18: `  // ── Level 18 — 9x10, 10 arrows ──
  { id: 18, gridW: 9, gridH: 10, arrows: [
    { id: 'a01', points: [[4,2], [8,2]] },
    { id: 'a02', points: [[2,3], [2,5], [0,5]] },
    { id: 'a03', points: [[3,1], [3,0]] },
    { id: 'a04', points: [[1,6], [1,9]] },
    { id: 'a05', points: [[7,3], [8,3]] },
    { id: 'a06', points: [[4,5], [4,9]] },
    { id: 'a07', points: [[1,2], [0,2]] },
    { id: 'a08', points: [[1,1], [1,0]] },
    { id: 'a09', points: [[7,8], [8,8]] },
    { id: 'a10', points: [[6,8], [6,9]] },
  ]}`,

  19: `  // ── Level 19 — 9x10, 10 arrows ──
  { id: 19, gridW: 9, gridH: 10, arrows: [
    { id: 'a01', points: [[3,1], [3,0]] },
    { id: 'a02', points: [[5,5], [8,5]] },
    { id: 'a03', points: [[7,6], [7,9]] },
    { id: 'a04', points: [[4,3], [4,0]] },
    { id: 'a05', points: [[5,8], [5,9]] },
    { id: 'a06', points: [[3,8], [0,8]] },
    { id: 'a07', points: [[1,4], [0,4]] },
    { id: 'a08', points: [[6,1], [7,1], [7,0]] },
    { id: 'a09', points: [[1,7], [0,7]] },
    { id: 'a10', points: [[4,7], [4,9]] },
  ]}`,
};

// Read the generated code for levels 36-60
const genFile = readFileSync('../scripts/level-code.js', 'utf-8');

// Extract all levels from generated file
function extractGeneratedLevels(content) {
  const levels = {};
  const blocks = content.split(/(?=\s*\/\/ ── Level \d)/);
  for (const block of blocks) {
    const match = block.match(/Level (\d+)/);
    if (match) {
      const id = parseInt(match[1]);
      levels[id] = '  ' + block.trim();
    }
  }
  return levels;
}

const generatedLevels = extractGeneratedLevels(genFile);

// Build the complete levels array
const allLevels = [];

for (let id = 1; id <= 60; id++) {
  // Priority: 1) Manually defined good levels, 2) Generated replacements, 3) Extracted from file
  if (GOOD_LEVELS[id]) {
    allLevels.push(GOOD_LEVELS[id]);
  } else if (GENERATED[id]) {
    allLevels.push(GENERATED[id]);
  } else if (generatedLevels[id]) {
    allLevels.push(generatedLevels[id]);
  } else {
    // Extract from existing file
    const extracted = extractLevel(currentFile, id);
    if (extracted) {
      allLevels.push('  ' + extracted.trim());
    } else {
      console.error(`❌ Level ${id} not found anywhere!`);
    }
  }
}

// Write the output
const output = HEADER + allLevels.join(',\n\n') + ',\n];\n';
writeFileSync('../lib/arrowLevels.js', output);
console.log(`✅ Wrote ${allLevels.length} levels to arrowLevels.js`);
