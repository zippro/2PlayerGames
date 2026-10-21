// Silhouette masks for the campaign boards.
//
// The band this continues is not all rectangles: about one level in nine is a SHAPE, and
// that is what makes its empty space read as deliberate instead of as gaps the generator
// gave up on. A mask marks which cells may hold arrows; everything outside is simply not
// part of the board. Escape rays still pass through masked-out cells freely — a ray is only
// blocked by another ARROW — so masking costs nothing in solvability.

const shapes = {
  // Rounded blob — a disc with the corners eaten away.
  disc: (W, H, x, y) => {
    const cx = (W - 1) / 2, cy = (H - 1) / 2;
    const rx = W / 2, ry = H / 2;
    const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
    return d <= 1.02;
  },
  diamond: (W, H, x, y) => {
    const cx = (W - 1) / 2, cy = (H - 1) / 2;
    return Math.abs(x - cx) / (W / 2) + Math.abs(y - cy) / (H / 2) <= 1.02;
  },
  cross: (W, H, x, y) => {
    const aw = Math.round(W * 0.42), ah = Math.round(H * 0.42);
    const x0 = (W - aw) >> 1, y0 = (H - ah) >> 1;
    return (x >= x0 && x < x0 + aw) || (y >= y0 && y < y0 + ah);
  },
  ring: (W, H, x, y) => {
    const cx = (W - 1) / 2, cy = (H - 1) / 2;
    const d = ((x - cx) / (W / 2)) ** 2 + ((y - cy) / (H / 2)) ** 2;
    return d <= 1.02 && d >= 0.20;
  },
  arch: (W, H, x, y) => {
    const cx = (W - 1) / 2;
    if (y > H * 0.55) return Math.abs(x - cx) <= W * 0.5;
    const d = ((x - cx) / (W / 2)) ** 2 + ((y - H * 0.55) / (H * 0.55)) ** 2;
    return d <= 1.02;
  },
  hourglass: (W, H, x, y) => {
    const cy = (H - 1) / 2, cx = (W - 1) / 2;
    const t = Math.abs(y - cy) / (H / 2);          // 0 at the waist, 1 at top/bottom
    const half = W * (0.18 + 0.32 * t);
    return Math.abs(x - cx) <= half;
  },
  heart: (W, H, x, y) => {
    const nx = (x - (W - 1) / 2) / (W / 2) * 1.15;
    const ny = -((y - (H - 1) / 2) / (H / 2)) * 1.15 + 0.30;
    const a = nx * nx + ny * ny - 1;
    return a * a * a - nx * nx * ny * ny * ny <= 0;
  },
  star: (W, H, x, y) => {
    const cx = (W - 1) / 2, cy = (H - 1) / 2;
    const dx = (x - cx) / (W / 2), dy = (y - cy) / (H / 2);
    const r = Math.hypot(dx, dy);
    if (r < 0.001) return true;
    const th = Math.atan2(dy, dx);
    // Inner radius 0.24 of the outer made the arms so thin that a star board came out with a
    // 767-cell hole and 85 arrows, against 106-149 for every other shape — it read as sparse
    // and ragged next to its neighbours rather than as a star. A chunky star fills like one.
    const k = 0.78 + 0.22 * Math.cos(5 * th);      // five points, thick arms
    return r <= k;
  },
  bowtie: (W, H, x, y) => {
    const cx = (W - 1) / 2, cy = (H - 1) / 2;
    const t = Math.abs(x - cx) / (W / 2);
    return Math.abs(y - cy) <= H * (0.16 + 0.34 * t);
  },
  goblet: (W, H, x, y) => {
    const cx = (W - 1) / 2;
    if (y < H * 0.52) { const d = ((x-cx)/(W/2))**2 + ((y - H*0.52)/(H*0.52))**2; return d <= 1.02; }
    if (y < H * 0.82) return Math.abs(x - cx) <= W * 0.13;
    return Math.abs(x - cx) <= W * 0.40;
  },
  // The daily rota (build-daily-v2) also cycles a hexagon and an octagon; same formulas.
  hexagon: (W, H, x, y) => {
    const dx = (x - (W - 1) / 2) / (W / 2), dy = (y - (H - 1) / 2) / (H / 2);
    return Math.abs(dy) + 0.5 * Math.abs(dx) <= 1.02;
  },
  octagon: (W, H, x, y) => {
    const dx = (x - (W - 1) / 2) / (W / 2), dy = (y - (H - 1) / 2) / (H / 2);
    return Math.abs(dx) + Math.abs(dy) <= 1.45;
  },
  ellipse: (W, H, x, y) => shapes.disc(W, H, x, y),
};

export const SHAPE_NAMES = Object.keys(shapes);

// Returns { mask, cells } or null if the shape came out too small or too broken up.
export function shapeMask(name, W, H) {
  const f = shapes[name];
  if (!f) return null;
  const mask = new Uint8Array(W * H);
  let cells = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (f(W, H, x, y)) { mask[y * W + x] = 1; cells++; }
  }
  if (cells < W * H * 0.30) return null;

  // Keep only the largest connected piece — a mask that falls into islands plays as
  // several tiny boards rather than one.
  const seen = new Uint8Array(W * H);
  let best = null, bestN = 0;
  for (let i = 0; i < W * H; i++) {
    if (!mask[i] || seen[i]) continue;
    const q = [i]; seen[i] = 1; const comp = [];
    while (q.length) {
      const c = q.pop(); comp.push(c);
      const x = c % W, y = (c / W) | 0;
      for (const [nx, ny] of [[x+1,y],[x-1,y],[x,y+1],[x,y-1]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (mask[j] && !seen[j]) { seen[j] = 1; q.push(j); }
      }
    }
    if (comp.length > bestN) { bestN = comp.length; best = comp; }
  }
  if (!best || bestN < W * H * 0.30) return null;
  const out = new Uint8Array(W * H);
  for (const c of best) out[c] = 1;
  return { mask: out, cells: bestN };
}
