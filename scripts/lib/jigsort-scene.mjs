/**
 * Synthetic landscape scene renderer — shared by the JigSort sample + daily
 * generators so test content is consistent. Returns an SVG string sized to (w,h);
 * varied deterministically by { hue, seed }. (Real content comes from photos via
 * scripts/build-jigsort-levels.mjs; this is only for bootstrap/test puzzles.)
 */
export const hsl = (h, s, l) => `hsl(${Math.round(h)} ${Math.round(s)}% ${Math.round(l)}%)`;

export function sceneSVG(w, h, { hue, seed }) {
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 0xffffffff);

  const skyTop = hsl(hue, 65, 72);
  const skyBot = hsl((hue + 20) % 360, 70, 86);
  const sunX = w * (0.18 + rnd() * 0.5);
  const sunY = h * (0.12 + rnd() * 0.18);
  const sunR = Math.min(w, h) * (0.07 + rnd() * 0.04);
  const sunColor = hsl((hue + 35) % 360, 90, 70);

  const clouds = Array.from({ length: 2 + Math.floor(rnd() * 3) }, () => {
    const cx = rnd() * w;
    const cy = h * (0.08 + rnd() * 0.32);
    const cr = Math.min(w, h) * (0.05 + rnd() * 0.06);
    return `<g fill="rgba(255,255,255,0.9)">
      <ellipse cx="${cx.toFixed(0)}" cy="${cy.toFixed(0)}" rx="${(cr * 1.8).toFixed(0)}" ry="${cr.toFixed(0)}"/>
      <ellipse cx="${(cx + cr).toFixed(0)}" cy="${(cy - cr * 0.4).toFixed(0)}" rx="${(cr * 1.2).toFixed(0)}" ry="${(cr * 0.8).toFixed(0)}"/>
    </g>`;
  }).join('');

  const hill = (baseFrac, amp, color) => {
    const y0 = h * baseFrac;
    const n = 6;
    let d = `M0 ${h} L0 ${y0.toFixed(0)}`;
    for (let k = 0; k <= n; k++) {
      const x = (w * k) / n;
      const y = y0 + Math.sin(seed + k * 1.3 + baseFrac * 6) * amp - amp * 0.3;
      d += ` L${x.toFixed(0)} ${y.toFixed(0)}`;
    }
    d += ` L${w} ${h} Z`;
    return `<path d="${d}" fill="${color}"/>`;
  };
  const hills =
    hill(0.58, h * 0.05, hsl(110, 35, 55)) +
    hill(0.7, h * 0.06, hsl(125, 42, 42)) +
    hill(0.84, h * 0.05, hsl(140, 48, 30));

  const hx = w * (0.5 + (rnd() - 0.5) * 0.4);
  const hw = Math.min(w, h) * 0.18;
  const hh = hw * 0.8;
  const hy = h * 0.82 - hh;
  const cottage = `<g>
    <rect x="${(hx - hw / 2).toFixed(0)}" y="${hy.toFixed(0)}" width="${hw.toFixed(0)}" height="${hh.toFixed(0)}" fill="${hsl(28, 45, 70)}"/>
    <polygon points="${(hx - hw / 2 - hw * 0.1).toFixed(0)},${hy.toFixed(0)} ${hx.toFixed(0)},${(hy - hh * 0.55).toFixed(0)} ${(hx + hw / 2 + hw * 0.1).toFixed(0)},${hy.toFixed(0)}" fill="${hsl(8, 55, 48)}"/>
    <rect x="${(hx - hw * 0.12).toFixed(0)}" y="${(hy + hh * 0.45).toFixed(0)}" width="${(hw * 0.24).toFixed(0)}" height="${(hh * 0.55).toFixed(0)}" fill="${hsl(28, 40, 35)}"/>
    <rect x="${(hx + hw * 0.18).toFixed(0)}" y="${(hy + hh * 0.2).toFixed(0)}" width="${(hw * 0.18).toFixed(0)}" height="${(hw * 0.18).toFixed(0)}" fill="${hsl(50, 80, 75)}"/>
  </g>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${skyTop}"/><stop offset="1" stop-color="${skyBot}"/>
    </linearGradient></defs>
    <rect width="${w}" height="${h}" fill="url(#sky)"/>
    <circle cx="${sunX.toFixed(0)}" cy="${sunY.toFixed(0)}" r="${sunR.toFixed(0)}" fill="${sunColor}"/>
    ${clouds}
    ${hills}
    ${cottage}
  </svg>`;
}
