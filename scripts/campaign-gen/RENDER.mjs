const PALETTE = ['#ef4444','#f97316','#f59e0b','#eab308','#84cc16','#22c55e','#10b981','#14b8a6',
  '#06b6d4','#0ea5e9','#3b82f6','#6366f1','#8b5cf6','#a855f7','#d946ef','#ec4899','#f43f5e'];
export function svgBoard(level, cell = 11, title = '') {
  const { gridW: W, gridH: H, arrows } = level;
  const pad = 6, w = W * cell + pad * 2, h = H * cell + pad * 2 + (title ? 18 : 0);
  const top = pad + (title ? 18 : 0);
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;
  out += `<rect width="${w}" height="${h}" fill="#12161d"/>`;
  if (title) out += `<text x="${pad}" y="13" font-family="ui-monospace,monospace" font-size="11" fill="#9ab">${title}</text>`;
  for (let y = 0; y <= H; y++) out += `<line x1="${pad}" y1="${top+y*cell}" x2="${pad+W*cell}" y2="${top+y*cell}" stroke="#1e2530" stroke-width="1"/>`;
  for (let x = 0; x <= W; x++) out += `<line x1="${pad+x*cell}" y1="${top}" x2="${pad+x*cell}" y2="${top+H*cell}" stroke="#1e2530" stroke-width="1"/>`;
  arrows.forEach((a, i) => {
    const col = PALETTE[i % PALETTE.length];
    const pts = a.points.map(([x, y]) => `${pad + x*cell + cell/2},${top + y*cell + cell/2}`).join(' ');
    out += `<polyline points="${pts}" fill="none" stroke="${col}" stroke-width="${cell*0.62}" stroke-linecap="round" stroke-linejoin="round" opacity="0.95"/>`;
    const n = a.points.length;
    const [tx, ty] = a.points[n-1], [px, py] = a.points[n-2];
    const dx = Math.sign(tx-px), dy = Math.sign(ty-py);
    const cx = pad + tx*cell + cell/2, cy = top + ty*cell + cell/2, s = cell * 0.46;
    out += `<polygon points="${cx + dx*s},${cy + dy*s} ${cx - dx*s + dy*s*0.85},${cy - dy*s + dx*s*0.85} ${cx - dx*s - dy*s*0.85},${cy - dy*s - dx*s*0.85}" fill="#fff" opacity="0.9"/>`;
    const [bx, by] = a.points[0];
    out += `<circle cx="${pad+bx*cell+cell/2}" cy="${top+by*cell+cell/2}" r="${cell*0.16}" fill="#0b0e13" opacity="0.7"/>`;
  });
  return out + '</svg>';
}
export function sheet(boards, cell, cols, file, fs) {
  const parts = boards.map(b => ({ svg: svgBoard(b.level, cell, b.title), w: b.level.gridW, h: b.level.gridH }));
  const CW = Math.max(...parts.map(p => p.w)) * cell + 14, CH = Math.max(...parts.map(p => p.h)) * cell + 32;
  const rn = Math.ceil(parts.length / cols);
  let out = `<svg xmlns="http://www.w3.org/2000/svg" width="${CW*cols+30}" height="${CH*rn+30}"><rect width="100%" height="100%" fill="#0b0e13"/>`;
  parts.forEach((p, i) => { out += `<g transform="translate(${10+(i%cols)*(CW+6)},${10+Math.floor(i/cols)*(CH+6)})">` + p.svg.replace(/^<svg[^>]*>/,'').replace(/<\/svg>$/,'') + '</g>'; });
  fs.writeFileSync(file, out + '</svg>');
}
