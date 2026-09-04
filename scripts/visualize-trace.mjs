/**
 * Visualize traced arrows for a level — outputs an HTML file
 * that shows the traced grid overlaid with arrow paths,
 * arrowheads marked, and issues highlighted.
 * 
 * Usage: node scripts/visualize-trace.mjs <levelId>
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { LEVELS, getArrowCells, getEscapeDir } = require('../lib/arrowLevels.js');
import fs from 'fs';

const levelId = parseInt(process.argv[2] || '100');
const level = LEVELS.find(l => l.id === levelId);
if (!level) { console.error(`Level ${levelId} not found`); process.exit(1); }

const { gridW, gridH, arrows } = level;
const CELL = 14; // pixel size per cell
const PAD = 20;
const W = gridW * CELL + PAD * 2;
const H = gridH * CELL + PAD * 2;

// Generate distinct colors for arrows
function arrowColor(idx, total) {
  const hue = (idx / total) * 360;
  return `hsl(${hue}, 80%, 50%)`;
}

let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<rect width="${W}" height="${H}" fill="#1a1a2e"/>
`;

// Draw grid
for (let x = 0; x <= gridW; x++) {
  svg += `<line x1="${PAD + x * CELL}" y1="${PAD}" x2="${PAD + x * CELL}" y2="${PAD + gridH * CELL}" stroke="#333" stroke-width="0.5"/>`;
}
for (let y = 0; y <= gridH; y++) {
  svg += `<line x1="${PAD}" y1="${PAD + y * CELL}" x2="${PAD + gridW * CELL}" y2="${PAD + y * CELL}" stroke="#333" stroke-width="0.5"/>`;
}

// Draw each arrow
let issues = [];
arrows.forEach((a, idx) => {
  const color = arrowColor(idx, arrows.length);
  const pts = a.points;
  
  // Compute all cells
  const cells = new Set();
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1,y1] = pts[i], [x2,y2] = pts[i+1];
    const dx = Math.sign(x2-x1), dy = Math.sign(y2-y1);
    let cx = x1, cy = y1;
    while (cx !== x2 || cy !== y2) { cells.add(`${cx},${cy}`); cx += dx; cy += dy; }
  }
  cells.add(`${pts[pts.length-1][0]},${pts[pts.length-1][1]}`);
  
  // Draw cells
  for (const c of cells) {
    const [cx, cy] = c.split(',').map(Number);
    svg += `<rect x="${PAD + cx * CELL + 1}" y="${PAD + cy * CELL + 1}" width="${CELL - 2}" height="${CELL - 2}" fill="${color}" opacity="0.5"/>`;
  }
  
  // Draw path line (waypoints)
  const pathStr = pts.map(p => `${PAD + p[0] * CELL + CELL/2},${PAD + p[1] * CELL + CELL/2}`).join(' ');
  svg += `<polyline points="${pathStr}" fill="none" stroke="${color}" stroke-width="1.5" opacity="0.9"/>`;
  
  // Mark arrowhead (last point) with a triangle
  const tip = pts[pts.length - 1];
  const tipX = PAD + tip[0] * CELL + CELL/2;
  const tipY = PAD + tip[1] * CELL + CELL/2;
  svg += `<circle cx="${tipX}" cy="${tipY}" r="4" fill="red" stroke="white" stroke-width="1"/>`;
  
  // Mark tail (first point)
  const tail = pts[0];
  const tailX = PAD + tail[0] * CELL + CELL/2;
  const tailY = PAD + tail[1] * CELL + CELL/2;
  svg += `<circle cx="${tailX}" cy="${tailY}" r="3" fill="lime" stroke="white" stroke-width="0.5"/>`;
  
  // Check for turning tip (last segment = 1 cell, direction changes)
  if (pts.length > 2) {
    const last = pts[pts.length-1], prev = pts[pts.length-2], prev2 = pts[pts.length-3];
    const lastSegLen = Math.abs(last[0]-prev[0]) + Math.abs(last[1]-prev[1]);
    const prevSegDir = prev[0] !== prev2[0] ? 'H' : 'V';
    const lastSegDir = last[0] !== prev[0] ? 'H' : 'V';
    if (lastSegLen === 1 && prevSegDir !== lastSegDir) {
      // This is a turning tip!
      svg += `<circle cx="${tipX}" cy="${tipY}" r="6" fill="none" stroke="yellow" stroke-width="2"/>`;
      svg += `<text x="${tipX + 8}" y="${tipY - 4}" fill="yellow" font-size="8" font-family="monospace">${a.id}</text>`;
      issues.push({ id: a.id, type: 'turning_tip', cells: cells.size, points: pts });
    }
  }
  
  // Check for short arrows
  if (cells.size < 4) {
    svg += `<circle cx="${tipX}" cy="${tipY}" r="7" fill="none" stroke="orange" stroke-width="2"/>`;
    issues.push({ id: a.id, type: 'short', cells: cells.size, points: pts });
  }
});

svg += `</svg>`;

// Write SVG
const outPath = `public/level${levelId}-trace-viz.svg`;
fs.writeFileSync(outPath, svg);
console.log(`✅ Wrote ${outPath}`);
console.log(`Grid: ${gridW}×${gridH}, ${arrows.length} arrows`);
console.log(`\nIssues found: ${issues.length}`);
for (const iss of issues) {
  console.log(`  ${iss.id}: ${iss.type} (${iss.cells} cells) → ${JSON.stringify(iss.points)}`);
}

// Also write a simple HTML overlay with the reference image + SVG
const htmlPath = `public/level${levelId}-trace-overlay.html`;
const html = `<!DOCTYPE html>
<html>
<head>
<title>Level ${levelId} Trace Overlay</title>
<style>
body { margin: 0; background: #111; color: #fff; font-family: monospace; display: flex; flex-direction: column; align-items: center; }
h1 { margin: 20px; }
.container { display: flex; gap: 20px; flex-wrap: wrap; justify-content: center; }
.panel { text-align: center; }
.panel img, .panel object { max-width: 600px; border: 2px solid #444; }
.legend { margin: 20px; padding: 10px; background: #222; border-radius: 8px; }
.legend span { margin-right: 20px; }
</style>
</head>
<body>
<h1>Level ${levelId} — Trace Visualization</h1>
<div class="legend">
  <span>🟢 Green = tail</span>
  <span>🔴 Red = arrowhead (tip)</span>
  <span>🟡 Yellow circle = TURNING TIP (1-cell corner segment)</span>
  <span>🟠 Orange circle = SHORT arrow (&lt;4 cells)</span>
</div>
<div class="container">
  <div class="panel">
    <h2>Reference Screenshot</h2>
    <img src="level${levelId}-ref.png" alt="Reference">
  </div>
  <div class="panel">
    <h2>Traced Arrows (${arrows.length} arrows, ${gridW}×${gridH})</h2>
    <object data="level${levelId}-trace-viz.svg" type="image/svg+xml" width="${W}" height="${H}"></object>
  </div>
</div>
<h2>Issues (${issues.length} total)</h2>
<pre>${issues.map(i => `${i.id}: ${i.type} (${i.cells} cells) → ${JSON.stringify(i.points)}`).join('\n')}</pre>
</body>
</html>`;
fs.writeFileSync(htmlPath, html);
console.log(`✅ Wrote ${htmlPath}`);
