// Measure real geometry: vivid mask, stroke width (mode run), and stroke-center positions
// per axis, so we can deduce the true cell size for these large-cell colour screenshots.
import sharp from 'sharp';

async function measure(path) {
  const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H, channels: C } = info;
  const rgb = (x, y) => { const i = (y * W + x) * C; return [data[i], data[i + 1], data[i + 2]]; };
  const corners = [rgb(2, 2), rgb(W - 3, 2), rgb(2, H - 3), rgb(W - 3, H - 3)];
  const bg = [0, 1, 2].map(k => Math.round(corners.reduce((s, c) => s + c[k], 0) / 4));
  const vivid = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [r, g, b] = rgb(x, y); const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const v = mx / 255, s = mx > 0 ? (mx - mn) / mx : 0;
    if (s > 0.35 && v > 0.42) vivid[y * W + x] = 1;
  }
  // stroke width: mode of thin run-lengths
  const runs = new Map();
  const addRun = r => { if (r > 0 && r < 40) runs.set(r, (runs.get(r) || 0) + 1); };
  for (let y = 0; y < H; y += 1) { let r = 0; for (let x = 0; x < W; x++) { if (vivid[y * W + x]) r++; else { addRun(r); r = 0; } } addRun(r); }
  for (let x = 0; x < W; x += 1) { let r = 0; for (let y = 0; y < H; y++) { if (vivid[y * W + x]) r++; else { addRun(r); r = 0; } } addRun(r); }
  let sw = 0, swc = 0; for (const [r, c] of runs) if (c > swc) { swc = c; sw = r; }
  // projections → stroke-center positions
  const colP = new Int32Array(W), rowP = new Int32Array(H);
  let nv = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (vivid[y * W + x]) { colP[x]++; rowP[y]++; nv++; }
  const centers = (P, n) => { const mx = Math.max(...P); const th = mx * 0.22; const cs = []; let s = -1;
    for (let i = 0; i < n; i++) { if (P[i] >= th) { if (s < 0) s = i; } else { if (s >= 0) { cs.push(Math.round((s + i - 1) / 2)); s = -1; } } }
    if (s >= 0) cs.push(Math.round((s + n - 1) / 2)); return cs; };
  const xc = centers(colP, W), yc = centers(rowP, H);
  const diffs = a => a.slice(1).map((v, i) => v - a[i]);
  console.log(`\n=== ${path} (${W}x${H}) bg=${bg.join(',')} vivid=${nv} strokeW=${sw} ===`);
  console.log(`X centers (${xc.length}): ${xc.join(' ')}`);
  console.log(`  X diffs: ${diffs(xc).join(' ')}`);
  console.log(`Y centers (${yc.length}): ${yc.join(' ')}`);
  console.log(`  Y diffs: ${diffs(yc).join(' ')}`);
}
for (const id of [1, 6]) await measure(`app/Screenshots/sub1-50/${id}.png`);
