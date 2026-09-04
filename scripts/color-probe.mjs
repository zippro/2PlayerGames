// Color probe: validate that each arrow separates cleanly by colour.
// For each test image: find background, list distinct foreground colours, and for each colour
// count connected components (each component ≈ one arrow) and their pixel sizes.
import sharp from 'sharp';

async function probe(path) {
  const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H, channels: C } = info;
  const at = (x, y) => { const i = (y * W + x) * C; return [data[i], data[i + 1], data[i + 2]]; };
  // background = average of the 4 corners
  const corners = [at(2, 2), at(W - 3, 2), at(2, H - 3), at(W - 3, H - 3)];
  const bg = [0, 1, 2].map(k => Math.round(corners.reduce((s, c) => s + c[k], 0) / 4));
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  // quantize foreground colours to coarse bins
  const Q = 48;
  const binOf = (r, g, b) => `${Math.round(r / Q) * Q},${Math.round(g / Q) * Q},${Math.round(b / Q) * Q}`;
  const hist = new Map();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const p = at(x, y);
    if (d2(p, bg) < 2200) continue; // background
    const k = binOf(...p); hist.set(k, (hist.get(k) || 0) + 1);
  }
  const top = [...hist.entries()].sort((a, b) => b[1] - a[1]).filter(e => e[1] > W * H * 0.0008).slice(0, 14);
  console.log(`\n=== ${path}  (${W}x${H}, bg≈${bg.join(',')}) ===`);
  console.log('colour(bin)      px     comps (sizes>40px)');
  for (const [bin, count] of top) {
    const [br, bg2, bb] = bin.split(',').map(Number);
    // mask: pixels in this bin
    const inBin = (x, y) => { const p = at(x, y); return Math.abs(p[0] - br) <= Q && Math.abs(p[1] - bg2) <= Q && Math.abs(p[2] - bb) <= Q && d2(p, bg) >= 2200; };
    // connected components (4-conn) via flood fill on a visited grid
    const seen = new Uint8Array(W * H);
    const comps = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (seen[y * W + x] || !inBin(x, y)) continue;
      let n = 0; const st = [[x, y]]; seen[y * W + x] = 1;
      while (st.length) { const [cx, cy] = st.pop(); n++;
        for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) { const nx = cx + dx, ny = cy + dy;
          if (nx>=0&&ny>=0&&nx<W&&ny<H&&!seen[ny*W+nx]&&inBin(nx,ny)) { seen[ny*W+nx]=1; st.push([nx,ny]); } } }
      if (n > 40) comps.push(n);
    }
    comps.sort((a,b)=>b-a);
    console.log(`${bin.padEnd(15)} ${String(count).padStart(6)}   ${comps.length} [${comps.slice(0,8).join(', ')}]`);
  }
}

for (const id of [1, 6, 15]) await probe(`app/Screenshots/sub1-50/${id}.png`);
