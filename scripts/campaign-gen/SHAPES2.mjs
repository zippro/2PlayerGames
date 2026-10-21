// Silhouette library v2 — one shape per level, never repeated (owner, 2026-09-07: "hep kalp gibi
// şekiller dönüp duruyor … bir şekli birden fazla kullanma").
//
// Two sources:
//   1. PROCEDURAL pictograms and geometric figures, each drawn as a short CSG list in its own box
//      (x in [0, ar], y in [0, 1], y down). The box is fitted into the board ("contain"), so a
//      shape keeps its proportions whatever the board is; the caller picks a board whose aspect
//      matches (see boardForShape).
//   2. RESERVE silhouettes — the pictures traced from the real game (spider, cactus, truck…),
//      lifted from reserve-working-2026-09-05.json, holes closed, scaled to the target board.
//
// shapeMask2(name, W, H) → { mask, cells } or null. Masks are cleaned with a 2x2 opening (no
// one-cell-wide filaments — the generator cannot fill those) and reduced to their largest piece.
import fs from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
const HERE = dirname(fileURLToPath(import.meta.url));

// ── primitives (membership tests in box units) ──────────────────────────────────────────
const circle = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const ellipse = (cx, cy, rx, ry) => (x, y) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1;
const rect = (x0, y0, x1, y1) => (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
const poly = (pts) => (x, y) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const reg = (cx, cy, r, n, rot = -Math.PI / 2) =>
  poly(Array.from({ length: n }, (_, i) => [cx + r * Math.cos(rot + i * 2 * Math.PI / n), cy + r * Math.sin(rot + i * 2 * Math.PI / n)]));
const star = (cx, cy, ro, ri, n, rot = -Math.PI / 2) =>
  poly(Array.from({ length: 2 * n }, (_, i) => { const r = i % 2 ? ri : ro, a = rot + i * Math.PI / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }));
const rotRect = (cx, cy, w, h, ang) => {   // rectangle w×h centred at (cx,cy), rotated by ang
  const c = Math.cos(ang), s = Math.sin(ang);
  return poly([[-w/2,-h/2],[w/2,-h/2],[w/2,h/2],[-w/2,h/2]].map(([px,py]) => [cx + px*c - py*s, cy + px*s + py*c]));
};

const S = {};
const def = (name, ar, ops) => { S[name] = { ar, ops }; };
const A = (p) => ['+', p], D = (p) => ['-', p], I = (p) => ['&', p];

// ── geometric ───────────────────────────────────────────────────────────────────────────
def('triangle',      0.9, [A(poly([[0.45,0.02],[0.88,0.98],[0.02,0.98]]))]);
def('triangle_down', 0.9, [A(poly([[0.02,0.02],[0.88,0.02],[0.45,0.98]]))]);
def('pentagon',      0.95,[A(reg(0.475,0.52,0.5,5))]);
def('hexagon',       0.87,[A(reg(0.435,0.5,0.5,6))]);
def('star5',         1,   [A(star(0.5,0.54,0.52,0.23,5))]);
def('star6',         1,   [A(star(0.5,0.5,0.5,0.3,6))]);
def('star8',         1,   [A(star(0.5,0.5,0.5,0.34,8))]);
def('sparkle',       1,   [A(star(0.5,0.5,0.5,0.25,4))]);
def('plus',          1,   [A(rect(0.32,0,0.68,1)), A(rect(0,0.32,1,0.68))]);
def('xcross',        1,   [A(rotRect(0.5,0.5,0.34,1.3,Math.PI/4)), A(rotRect(0.5,0.5,0.34,1.3,-Math.PI/4))]);
def('ring',          1,   [A(circle(0.5,0.5,0.5)), D(circle(0.5,0.5,0.24))]);
def('target',        1,   [A(circle(0.5,0.5,0.5)), D(circle(0.5,0.5,0.34)), A(circle(0.5,0.5,0.19))]);
def('crescent',      0.85,[A(circle(0.45,0.5,0.45)), D(circle(0.7,0.42,0.38))]);
def('drop',          0.7, [A(circle(0.35,0.66,0.34)), A(poly([[0.35,0.0],[0.67,0.6],[0.03,0.6]]))]);
def('egg',           0.75,[A(ellipse(0.375,0.56,0.375,0.44)), A(ellipse(0.375,0.42,0.3,0.42))]);
def('kite',          0.7, [A(poly([[0.35,0],[0.7,0.36],[0.35,1],[0,0.36]]))]);
def('trapezoid',     1,   [A(poly([[0.25,0.04],[0.75,0.04],[1,0.96],[0,0.96]]))]);
def('parallelogram', 1,   [A(poly([[0.32,0.04],[1,0.04],[0.68,0.96],[0,0.96]]))]);
def('arrow_up',      0.8, [A(poly([[0.4,0],[0.8,0.42],[0.58,0.42],[0.58,1],[0.22,1],[0.22,0.42],[0,0.42]]))]);
def('arrow_right',   1.1, [A(poly([[0,0.3],[0.6,0.3],[0.6,0.04],[1.1,0.5],[0.6,0.96],[0.6,0.7],[0,0.7]]))]);
def('chevron',       1,   [A(poly([[0,0.42],[0.5,0.04],[1,0.42],[1,0.96],[0.5,0.58],[0,0.96]]))]);
def('diamond',       0.8, [A(poly([[0.4,0],[0.8,0.5],[0.4,1],[0,0.5]]))]);
def('heart',         1,   [A(circle(0.28,0.3,0.28)), A(circle(0.72,0.3,0.28)), A(poly([[0.02,0.42],[0.98,0.42],[0.5,1]]))]);
def('bowtie',        1.1, [A(poly([[0,0],[0.55,0.4],[1.1,0],[1.1,1],[0.55,0.6],[0,1]]))]);
def('hourglass',     0.8, [A(poly([[0,0],[0.8,0],[0.5,0.5],[0.8,1],[0,1],[0.3,0.5]]))]);
def('pill',          0.6, [A(circle(0.3,0.3,0.3)), A(circle(0.3,0.7,0.3)), A(rect(0,0.3,0.6,0.7))]);
def('hexnut',        0.87,[A(reg(0.435,0.5,0.5,6)), D(circle(0.435,0.5,0.19))]);
def('eight',         0.62,[A(circle(0.31,0.27,0.27)), A(circle(0.31,0.69,0.31)), D(circle(0.31,0.27,0.1)), D(circle(0.31,0.69,0.13))]);
def('dice',          1,   [A(rect(0,0,1,1)), D(circle(0.25,0.25,0.08)), D(circle(0.75,0.25,0.08)), D(circle(0.5,0.5,0.08)), D(circle(0.25,0.75,0.08)), D(circle(0.75,0.75,0.08))]);
def('gem',           1,   [A(poly([[0.2,0.04],[0.8,0.04],[1,0.35],[0.5,0.98],[0,0.35]]))]);
def('lightning',     0.7, [A(poly([[0.38,0],[0.7,0],[0.42,0.4],[0.7,0.4],[0.12,1],[0.3,0.55],[0.02,0.55]]))]);

// ── pictograms ──────────────────────────────────────────────────────────────────────────
def('bell',       0.85,[A(ellipse(0.425,0.5,0.33,0.46)), A(rect(0.03,0.64,0.82,0.82)), A(circle(0.425,0.9,0.1)), A(rect(0.36,0.02,0.49,0.16))]);
def('shield',     0.8, [A(poly([[0,0],[0.8,0],[0.8,0.55],[0.4,1],[0,0.55]]))]);
def('house',      0.9, [A(poly([[0.45,0],[0.9,0.42],[0,0.42]])), A(rect(0.1,0.42,0.8,1)), A(rect(0.64,0.1,0.76,0.36)), D(rect(0.37,0.72,0.53,1))]);
def('pine',       0.75,[A(poly([[0.375,0],[0.65,0.36],[0.1,0.36]])), A(poly([[0.375,0.2],[0.72,0.62],[0.03,0.62]])), A(poly([[0.375,0.45],[0.75,0.86],[0,0.86]])), A(rect(0.29,0.86,0.46,1))]);
def('tree',       0.8, [A(circle(0.4,0.32,0.32)), A(circle(0.22,0.5,0.22)), A(circle(0.58,0.5,0.22)), A(rect(0.32,0.6,0.48,1))]);
def('mushroom',   0.9, [A(ellipse(0.45,0.5,0.45,0.48)), D(rect(0,0.5,0.9,1)), A(rect(0.25,0.5,0.65,1))]);
def('apple',      0.9, [A(circle(0.31,0.55,0.3)), A(circle(0.59,0.55,0.3)), A(rect(0.31,0.3,0.59,0.85)), A(rect(0.42,0.05,0.5,0.3)), A(ellipse(0.64,0.17,0.15,0.08))]);
def('pear',       0.75,[A(circle(0.375,0.7,0.3)), A(circle(0.375,0.36,0.2)), A(poly([[0.2,0.36],[0.55,0.36],[0.67,0.72],[0.08,0.72]])), A(rect(0.34,0.04,0.42,0.2))]);
def('strawberry', 0.85,[A(poly([[0.04,0.3],[0.81,0.3],[0.425,1]])), A(ellipse(0.425,0.34,0.38,0.2)), A(poly([[0.425,0.0],[0.62,0.22],[0.23,0.22]]))]);
def('flower',     1,   [...[0,1,2,3,4].map(i => A(circle(0.5+0.3*Math.cos(-Math.PI/2+i*2*Math.PI/5), 0.5+0.3*Math.sin(-Math.PI/2+i*2*Math.PI/5), 0.2))), A(circle(0.5,0.5,0.17))]);
def('sun',        1,   [A(circle(0.5,0.5,0.29)), ...[0,1,2,3,4,5,6,7].map(i => A(rotRect(0.5+0.37*Math.cos(i*Math.PI/4), 0.5+0.37*Math.sin(i*Math.PI/4), 0.24, 0.13, i*Math.PI/4)))]);
def('cloud',      1.3, [A(circle(0.33,0.62,0.28)), A(circle(0.62,0.44,0.33)), A(circle(0.97,0.62,0.28)), A(rect(0.2,0.62,1.1,0.9))]);
def('umbrella',   1,   [A(circle(0.5,0.55,0.5)), D(rect(0,0.55,1,1.1)), A(rect(0.45,0.55,0.55,0.9)), A(circle(0.62,0.88,0.12)), D(circle(0.62,0.88,0.04)), D(rect(0.5,0.72,0.8,0.88))]);
def('fish',       1.2, [A(ellipse(0.5,0.5,0.46,0.3)), A(poly([[0.84,0.5],[1.2,0.18],[1.2,0.82]]))]);
def('bone',       0.6, [A(circle(0.19,0.12,0.13)), A(circle(0.41,0.12,0.13)), A(circle(0.19,0.88,0.13)), A(circle(0.41,0.88,0.13)), A(rect(0.19,0.12,0.41,0.88))]);
def('dumbbell',   0.7, [A(rect(0.04,0.02,0.66,0.22)), A(rect(0.04,0.78,0.66,0.98)), A(rect(0.27,0.22,0.43,0.78))]);
def('key',        0.6, [A(circle(0.3,0.22,0.22)), D(circle(0.3,0.22,0.09)), A(rect(0.22,0.4,0.38,0.98)), A(rect(0.38,0.74,0.56,0.83)), A(rect(0.38,0.88,0.5,0.96))]);
def('padlock',    0.8, [A(circle(0.4,0.28,0.28)), D(circle(0.4,0.28,0.15)), A(rect(0.04,0.42,0.76,1)), D(circle(0.4,0.66,0.07)), D(rect(0.37,0.66,0.43,0.83))]);   // shackle ring overlaps the body → one piece
def('trophy',     0.8, [A(rect(0.1,0.02,0.7,0.3)), A(ellipse(0.4,0.3,0.3,0.26)), A(circle(0.1,0.15,0.1)), D(circle(0.1,0.15,0.05)), A(circle(0.7,0.15,0.1)), D(circle(0.7,0.15,0.05)), A(rect(0.33,0.5,0.47,0.8)), A(rect(0.14,0.8,0.66,0.96))]);
def('crown',      1,   [A(poly([[0.02,0.22],[0.25,0.55],[0.5,0.12],[0.75,0.55],[0.98,0.22],[0.92,0.96],[0.08,0.96]]))]);
def('bulb',       0.7, [A(circle(0.35,0.35,0.34)), A(rect(0.2,0.5,0.5,0.78)), A(rect(0.24,0.8,0.46,0.96))]);
def('pin',        0.7, [A(circle(0.35,0.33,0.33)), A(poly([[0.06,0.5],[0.64,0.5],[0.35,1]])), D(circle(0.35,0.33,0.12))]);
def('bubble',     1.1, [A(ellipse(0.55,0.42,0.54,0.41)), A(poly([[0.2,0.7],[0.48,0.78],[0.12,0.98]]))]);
def('mug',        1,   [A(circle(0.72,0.5,0.26)), D(circle(0.72,0.5,0.14)), A(rect(0.02,0.08,0.68,0.96))]);
def('bottle',     0.5, [A(rect(0.17,0,0.33,0.2)), A(poly([[0.17,0.2],[0.33,0.2],[0.46,0.36],[0.04,0.36]])), A(rect(0.04,0.36,0.46,0.98))]);
def('icecream',   0.7, [A(circle(0.22,0.2,0.19)), A(circle(0.48,0.2,0.19)), A(circle(0.35,0.32,0.26)), A(poly([[0.05,0.46],[0.65,0.46],[0.35,1]]))]);
def('pizza',      0.9, [A(poly([[0.45,1],[0.02,0.25],[0.88,0.25]])), A(ellipse(0.45,0.25,0.44,0.2)), D(circle(0.45,0.45,0.06)), D(circle(0.3,0.3,0.05)), D(circle(0.6,0.3,0.05)), D(circle(0.45,0.66,0.05))]);
def('bear',       1,   [A(circle(0.5,0.56,0.42)), A(circle(0.15,0.2,0.15)), A(circle(0.85,0.2,0.15))]);
def('rabbit',     0.75,[A(circle(0.375,0.72,0.28)), A(ellipse(0.24,0.3,0.11,0.3)), A(ellipse(0.51,0.3,0.11,0.3))]);
def('butterfly',  1.1, [A(ellipse(0.28,0.35,0.28,0.34)), A(ellipse(0.82,0.35,0.28,0.34)), A(ellipse(0.32,0.72,0.22,0.26)), A(ellipse(0.78,0.72,0.22,0.26)), A(rect(0.5,0.08,0.6,0.96))]);
def('gear',       1,   [A(circle(0.5,0.5,0.37)), ...[0,1,2,3,4,5,6,7].map(i => A(rotRect(0.5+0.4*Math.cos(i*Math.PI/4), 0.5+0.4*Math.sin(i*Math.PI/4), 0.2, 0.17, i*Math.PI/4))), D(circle(0.5,0.5,0.13))]);
def('car',        1.3, [A(rect(0.04,0.45,1.26,0.8)), A(poly([[0.3,0.45],[0.45,0.15],[0.95,0.15],[1.1,0.45]])), A(circle(0.35,0.82,0.15)), A(circle(0.95,0.82,0.15))]);
def('plane',      1,   [A(ellipse(0.5,0.5,0.11,0.48)), A(poly([[0,0.62],[0.4,0.42],[0.6,0.42],[1,0.62],[1,0.74],[0,0.74]])), A(poly([[0.22,0.98],[0.44,0.84],[0.56,0.84],[0.78,0.98]]))]);
def('snowman',    0.65,[A(circle(0.325,0.16,0.15)), A(circle(0.325,0.45,0.21)), A(circle(0.325,0.76,0.24))]);
def('tshirt',     1,   [A(rect(0.2,0.2,0.8,0.98)), A(poly([[0.2,0.2],[0.35,0.02],[0.65,0.02],[0.8,0.2],[1,0.35],[0.85,0.5],[0.15,0.5],[0,0.35]])), D(ellipse(0.5,0.02,0.16,0.1))]);
def('tophat',     0.9, [A(rect(0.2,0.02,0.7,0.75)), A(rect(0.0,0.75,0.9,0.98))]);
def('pumpkin',    1,   [A(ellipse(0.5,0.56,0.5,0.43)), A(rect(0.44,0.04,0.56,0.2)), D(poly([[0.28,0.48],[0.42,0.48],[0.35,0.34]])), D(poly([[0.58,0.48],[0.72,0.48],[0.65,0.34]])), D(rect(0.3,0.68,0.7,0.76))]);
def('camera',     1.2, [A(rect(0.02,0.25,1.18,0.95)), A(rect(0.4,0.1,0.8,0.25)), D(circle(0.6,0.6,0.22)), A(circle(0.6,0.6,0.1))]);
def('lollipop',   0.6, [A(circle(0.3,0.3,0.3)), D(circle(0.3,0.3,0.12)), A(circle(0.3,0.3,0.05)), A(rect(0.25,0.6,0.35,1))]);
def('balloon',    0.65,[A(ellipse(0.325,0.33,0.32,0.33)), A(poly([[0.325,0.6],[0.42,0.72],[0.23,0.72]])), A(rect(0.29,0.72,0.36,1))]);
def('gift',       0.9, [A(circle(0.3,0.17,0.14)), D(circle(0.3,0.17,0.06)), A(circle(0.6,0.17,0.14)), D(circle(0.6,0.17,0.06)), A(rect(0.02,0.3,0.88,0.98))]);
def('pawn',       0.6, [A(circle(0.3,0.17,0.15)), A(poly([[0.18,0.3],[0.42,0.3],[0.52,0.78],[0.08,0.78]])), A(rect(0.02,0.78,0.58,0.98))]);
def('mountain',   1.3, [A(poly([[0,0.98],[0.45,0.12],[0.75,0.6],[0.92,0.38],[1.3,0.98]]))]);
def('tent',       1.1, [A(poly([[0.55,0.04],[1.1,0.98],[0,0.98]])), D(poly([[0.55,0.55],[0.75,0.98],[0.35,0.98]]))]);
def('castle',     1,   [A(rect(0.04,0.35,0.96,0.98)), A(rect(0.04,0.12,0.2,0.35)), A(rect(0.3,0.12,0.45,0.35)), A(rect(0.55,0.12,0.7,0.35)), A(rect(0.8,0.12,0.96,0.35)), D(rect(0.4,0.65,0.6,0.98))]);
def('ufo',        1.3, [A(ellipse(0.65,0.6,0.65,0.2)), A(ellipse(0.65,0.42,0.3,0.26)), A(ellipse(0.65,0.76,0.4,0.12))]);
def('alien',      0.8, [A(ellipse(0.4,0.45,0.4,0.45)), A(poly([[0.14,0.6],[0.66,0.6],[0.4,0.98]])), D(ellipse(0.26,0.42,0.09,0.14)), D(ellipse(0.54,0.42,0.09,0.14))]);
def('snail',      1.2, [A(circle(0.75,0.45,0.4)), D(circle(0.75,0.45,0.15)), A(ellipse(0.5,0.84,0.5,0.14)), A(rect(0.08,0.35,0.22,0.86)), A(circle(0.15,0.3,0.1))]);
def('ladybug',    0.85,[A(circle(0.425,0.56,0.42)), A(circle(0.425,0.13,0.13)), D(circle(0.27,0.45,0.07)), D(circle(0.58,0.45,0.07)), D(circle(0.31,0.74,0.07)), D(circle(0.54,0.74,0.07))]);
def('jellyfish',  1,   [A(circle(0.5,0.36,0.36)), D(rect(0,0.36,1,1)), A(rect(0.14,0.36,0.86,0.5)), A(rect(0.1,0.5,0.22,0.98)), A(rect(0.32,0.5,0.44,0.98)), A(rect(0.56,0.5,0.68,0.98)), A(rect(0.78,0.5,0.9,0.98))]);
def('whale',      1.3, [A(ellipse(0.55,0.6,0.55,0.32)), A(poly([[1.0,0.55],[1.3,0.22],[1.3,0.75]]))]);
def('duck',       1,   [A(ellipse(0.48,0.68,0.46,0.28)), A(circle(0.7,0.3,0.2)), A(poly([[0.86,0.24],[1.0,0.32],[0.86,0.42]]))]);
def('penguin',    0.7, [A(ellipse(0.35,0.56,0.34,0.44)), A(circle(0.35,0.2,0.2)), D(ellipse(0.35,0.6,0.15,0.28))]);
def('turtle',     1.2, [A(ellipse(0.6,0.48,0.46,0.32)), A(circle(1.06,0.45,0.14)), A(rect(0.24,0.7,0.4,0.9)), A(rect(0.8,0.7,0.96,0.9)), A(rect(0.24,0.08,0.4,0.28)), A(rect(0.8,0.08,0.96,0.28))]);
def('owl',        0.75,[A(ellipse(0.375,0.55,0.36,0.44)), A(poly([[0.04,0.24],[0.18,0.02],[0.32,0.24]])), A(poly([[0.43,0.24],[0.57,0.02],[0.71,0.24]])), D(circle(0.26,0.4,0.07)), D(circle(0.49,0.4,0.07))]);
def('hand',       0.8, [A(rect(0.1,0.5,0.7,0.98)), A(rect(0.1,0.16,0.22,0.5)), A(rect(0.26,0.04,0.38,0.5)), A(rect(0.42,0.08,0.54,0.5)), A(rect(0.58,0.18,0.7,0.5)), A(rotRect(0.06,0.6,0.13,0.3,0.5))]);

// ── letters ─────────────────────────────────────────────────────────────────────────────
def('letter_T', 1,   [A(rect(0,0,1,0.3)), A(rect(0.35,0.3,0.65,1))]);
def('letter_H', 0.9, [A(rect(0,0,0.28,1)), A(rect(0.62,0,0.9,1)), A(rect(0.28,0.37,0.62,0.63))]);
def('letter_U', 0.9, [A(rect(0,0,0.28,0.6)), A(rect(0.62,0,0.9,0.6)), A(ellipse(0.45,0.6,0.45,0.4)), D(ellipse(0.45,0.55,0.17,0.25)), D(rect(0.28,0,0.62,0.55))]);
def('letter_L', 0.8, [A(rect(0,0,0.3,1)), A(rect(0,0.72,0.8,1))]);
def('letter_Z', 0.9, [A(rect(0,0,0.9,0.25)), A(rect(0,0.75,0.9,1)), A(poly([[0.58,0.25],[0.9,0.25],[0.32,0.75],[0,0.75]]))]);
def('letter_E', 0.85,[A(rect(0,0,0.28,1)), A(rect(0,0,0.85,0.24)), A(rect(0,0.38,0.75,0.62)), A(rect(0,0.76,0.85,1))]);
def('letter_C', 0.9, [A(ellipse(0.45,0.5,0.45,0.5)), D(ellipse(0.45,0.5,0.2,0.26)), D(poly([[0.45,0.5],[1,0.2],[1,0.8]]))]);
def('letter_Y', 1,   [A(poly([[0,0],[0.28,0],[0.5,0.38],[0.72,0],[1,0],[0.64,0.55],[0.64,1],[0.36,1],[0.36,0.55]]))]);

// ── DAILY-ONLY silhouettes (owner, 2026-09-07: "şekiller oyunla aynı oldu") ─────────────
// A second pool that the campaign never uses, so a daily never repeats a campaign silhouette.
const DL = {};
const ddef = (name, ar, ops) => { DL[name] = { ar, ops }; };
// digits
ddef('digit_2',  0.8, [A(circle(0.4,0.26,0.26)), D(circle(0.4,0.26,0.12)), D(rect(0,0.26,0.34,0.5)), A(poly([[0.62,0.34],[0.66,0.44],[0.2,0.78],[0.02,0.78],[0.02,0.7],[0.46,0.33]])), A(rect(0.02,0.78,0.78,0.98))]);
ddef('digit_3',  0.8, [A(circle(0.42,0.26,0.26)), D(circle(0.42,0.26,0.12)), D(rect(0,0.26,0.36,0.5)), A(circle(0.42,0.72,0.28)), D(circle(0.42,0.72,0.13)), D(rect(0,0.5,0.34,0.74))]);
ddef('digit_4',  0.8, [A(rect(0.5,0,0.72,1)), A(poly([[0.5,0],[0.72,0],[0.2,0.66],[0.02,0.66]])), A(rect(0.02,0.56,0.8,0.74))]);
ddef('digit_5',  0.8, [A(rect(0.06,0,0.76,0.2)), A(rect(0.06,0,0.28,0.5)), A(rect(0.06,0.36,0.5,0.56)), A(circle(0.46,0.7,0.3)), D(circle(0.46,0.7,0.13)), D(rect(0,0.5,0.32,0.72))]);
ddef('digit_7',  0.8, [A(rect(0.02,0,0.78,0.2)), A(poly([[0.56,0.2],[0.78,0.2],[0.38,1],[0.14,1]]))]);
// letters not in the campaign
ddef('letter_A', 1,   [A(poly([[0.36,0],[0.64,0],[1,1],[0.74,1],[0.5,0.3],[0.26,1],[0,1]])), A(rect(0.22,0.62,0.78,0.8))]);
ddef('letter_D', 0.9, [A(rect(0,0,0.3,1)), A(ellipse(0.3,0.5,0.6,0.5)), D(ellipse(0.3,0.5,0.3,0.26)), D(rect(0,0.24,0.3,0.76)), A(rect(0,0,0.3,1))]);
ddef('letter_F', 0.8, [A(rect(0,0,0.28,1)), A(rect(0,0,0.8,0.24)), A(rect(0,0.4,0.66,0.62))]);
ddef('letter_J', 0.8, [A(rect(0.5,0,0.78,0.66)), A(circle(0.4,0.66,0.38)), D(circle(0.4,0.66,0.12)), D(rect(0,0.28,0.8,0.66)), A(rect(0.5,0,0.78,0.7)), A(rect(0.2,0,0.8,0.22))]);
ddef('letter_M', 1.1, [A(rect(0,0,0.26,1)), A(rect(0.84,0,1.1,1)), A(poly([[0,0],[0.26,0],[0.55,0.5],[0.84,0],[1.1,0],[0.68,0.7],[0.42,0.7]]))]);
ddef('letter_N', 1,   [A(rect(0,0,0.26,1)), A(rect(0.74,0,1,1)), A(poly([[0,0],[0.26,0],[1,1],[0.74,1]]))]);
ddef('letter_P', 0.85,[A(rect(0,0,0.28,1)), A(ellipse(0.4,0.3,0.45,0.3)), D(ellipse(0.4,0.3,0.2,0.12)), D(rect(0,0.18,0.28,0.42)), A(rect(0,0,0.28,1))]);
ddef('letter_R', 0.9, [A(rect(0,0,0.28,1)), A(ellipse(0.4,0.3,0.45,0.3)), D(ellipse(0.4,0.3,0.2,0.12)), A(rect(0,0,0.28,1)), A(poly([[0.36,0.56],[0.62,0.56],[0.9,1],[0.62,1]]))]);
ddef('letter_S', 0.85,[A(circle(0.425,0.27,0.27)), D(circle(0.425,0.27,0.12)), D(poly([[0.425,0.27],[0.85,0.27],[0.85,0.6],[0.425,0.6]])), A(circle(0.425,0.73,0.27)), D(circle(0.425,0.73,0.12)), D(poly([[0,0.4],[0.425,0.4],[0.425,0.73],[0,0.73]])), A(rect(0.3,0.15,0.55,0.4)), A(rect(0.3,0.6,0.55,0.85))]);
ddef('letter_V', 1,   [A(poly([[0,0],[0.3,0],[0.5,0.68],[0.7,0],[1,0],[0.64,1],[0.36,1]]))]);
ddef('letter_W', 1.2, [A(poly([[0,0],[0.24,0],[0.36,0.66],[0.52,0.1],[0.68,0.1],[0.84,0.66],[0.96,0],[1.2,0],[0.96,1],[0.74,1],[0.6,0.5],[0.46,1],[0.24,1]]))]);
// nature / weather
ddef('snowflake', 1,  [...[0,1,2].map(i => A(rotRect(0.5,0.5,0.14,0.98,i*Math.PI/3))), ...[0,1,2,3,4,5].map(i => A(rotRect(0.5+0.36*Math.cos(i*Math.PI/3),0.5+0.36*Math.sin(i*Math.PI/3),0.2,0.24,i*Math.PI/3)))]);
ddef('saturn',    1.4, [A(circle(0.7,0.5,0.32)), A(ellipse(0.7,0.55,0.7,0.16)), D(ellipse(0.7,0.55,0.55,0.09)), A(circle(0.7,0.5,0.32))]);
ddef('tornado',   0.7, [A(poly([[0,0],[0.7,0],[0.62,0.22],[0.5,0.42],[0.45,0.62],[0.42,0.8],[0.4,1],[0.24,1],[0.22,0.8],[0.16,0.62],[0.1,0.42],[0.06,0.22]]))]);
ddef('volcano',   1.2, [A(poly([[0.35,0.2],[0.85,0.2],[1.2,1],[0,1]])), A(ellipse(0.6,0.16,0.22,0.16)), D(rect(0.45,0.2,0.75,0.42))]);
ddef('rainbow',   1.6, [A(circle(0.8,1,0.8)), D(circle(0.8,1,0.48)), D(rect(0,1,1.6,1.5))]);
ddef('comet',     1.3, [A(circle(0.3,0.5,0.3)), A(poly([[0.4,0.22],[1.3,0.06],[0.62,0.4],[1.3,0.5],[0.62,0.6],[1.3,0.94],[0.4,0.78]]))]);
ddef('palm',      0.9, [A(rect(0.4,0.42,0.52,1)), ...[[-0.35,0.2],[0.35,0.2],[-0.42,0.44],[0.42,0.44],[0,0.12]].map(([dx,dy]) => A(ellipse(0.46+dx*0.9,0.2+dy*0.9,0.18,0.09)))]);
ddef('clover',    1,   [A(circle(0.5,0.28,0.24)), A(circle(0.28,0.52,0.24)), A(circle(0.72,0.52,0.24)), A(circle(0.5,0.72,0.2)), A(rect(0.46,0.7,0.56,1))]);
ddef('tulip',     0.75,[A(poly([[0.1,0.05],[0.32,0.2],[0.375,0.05],[0.43,0.2],[0.65,0.05],[0.62,0.5],[0.13,0.5]])), A(ellipse(0.375,0.5,0.25,0.12)), A(rect(0.33,0.58,0.42,1)), A(ellipse(0.2,0.8,0.12,0.06))]);
ddef('acorn',     0.8, [A(ellipse(0.4,0.3,0.4,0.22)), A(rect(0,0.3,0.8,0.42)), A(ellipse(0.4,0.42,0.34,0.5)), D(rect(0,0,0.8,0.42)), A(ellipse(0.4,0.3,0.4,0.22)), A(rect(0.36,0,0.44,0.12))]);
ddef('pineapple', 0.7, [A(ellipse(0.35,0.66,0.32,0.34)), A(poly([[0.35,0],[0.5,0.34],[0.2,0.34]])), A(poly([[0.1,0.08],[0.35,0.36],[0.02,0.36]])), A(poly([[0.6,0.08],[0.68,0.36],[0.35,0.36]]))]);
ddef('grapes',    0.85,[A(rect(0.4,0,0.48,0.16)), ...[[0.25,0.28],[0.6,0.28],[0.14,0.5],[0.42,0.5],[0.7,0.5],[0.28,0.72],[0.56,0.72],[0.42,0.9]].map(([x,y]) => A(circle(x,y,0.14)))]);
ddef('banana',    1.3, [A(circle(0.65,0.05,0.75)), D(circle(0.65,-0.2,0.72)), D(rect(0,-1,1.3,0.1)), D(circle(0.65,0.05,0.42))]);
ddef('carrot',    0.55,[A(poly([[0.1,0.3],[0.45,0.3],[0.3,1],[0.25,1]])), A(ellipse(0.275,0.3,0.18,0.1)), A(poly([[0.275,0],[0.36,0.26],[0.19,0.26]])), A(poly([[0.05,0.06],[0.3,0.26],[0.12,0.3]])), A(poly([[0.5,0.06],[0.43,0.3],[0.25,0.26]]))]);
ddef('cheese',    1.1, [A(poly([[0,0.3],[1.1,0.3],[1.1,1],[0,1]])), A(poly([[0,0.3],[0.55,0.02],[1.1,0.3]])), D(circle(0.3,0.6,0.09)), D(circle(0.75,0.5,0.07)), D(circle(0.6,0.82,0.08)), D(circle(0.95,0.78,0.06))]);
ddef('cupcake',   0.85,[A(circle(0.3,0.3,0.2)), A(circle(0.55,0.3,0.2)), A(circle(0.425,0.18,0.17)), A(rect(0.06,0.34,0.79,0.46)), A(poly([[0.04,0.46],[0.81,0.46],[0.7,1],[0.15,1]]))]);
ddef('candy',     1.4, [A(circle(0.7,0.5,0.34)), A(poly([[0.38,0.3],[0.02,0.06],[0.02,0.94],[0.38,0.7]])), A(poly([[1.02,0.3],[1.38,0.06],[1.38,0.94],[1.02,0.7]]))]);
ddef('popsicle',  0.55,[A(circle(0.275,0.24,0.27)), A(rect(0.005,0.24,0.545,0.7)), A(rect(0.2,0.7,0.35,1)), D(circle(0.2,0.3,0.04)), D(circle(0.36,0.48,0.04))]);
// animals
ddef('frog',      1.1, [A(ellipse(0.55,0.58,0.55,0.4)), A(circle(0.22,0.2,0.18)), A(circle(0.88,0.2,0.18)), D(circle(0.22,0.2,0.07)), D(circle(0.88,0.2,0.07)), D(ellipse(0.55,0.72,0.3,0.06))]);
ddef('pig',       1,   [A(circle(0.5,0.55,0.44)), A(poly([[0.1,0.3],[0.2,0.02],[0.4,0.2]])), A(poly([[0.9,0.3],[0.8,0.02],[0.6,0.2]])), D(ellipse(0.5,0.62,0.18,0.12)), A(circle(0.42,0.62,0.04)), A(circle(0.58,0.62,0.04)), D(circle(0.34,0.42,0.05)), D(circle(0.66,0.42,0.05))]);
ddef('dog',       0.95,[A(ellipse(0.475,0.5,0.34,0.42)), A(ellipse(0.12,0.5,0.12,0.34)), A(ellipse(0.83,0.5,0.12,0.34)), D(circle(0.36,0.4,0.05)), D(circle(0.59,0.4,0.05)), D(ellipse(0.475,0.66,0.09,0.06))]);
ddef('elephant',  1.1, [A(circle(0.55,0.4,0.36)), A(ellipse(0.12,0.4,0.14,0.3)), A(ellipse(0.98,0.4,0.14,0.3)), A(rect(0.44,0.6,0.66,1)), D(circle(0.44,0.32,0.05)), D(circle(0.66,0.32,0.05))]);
ddef('dove',      1.3, [A(ellipse(0.6,0.62,0.45,0.25)), A(circle(1.0,0.45,0.15)), A(poly([[1.12,0.42],[1.3,0.5],[1.12,0.52]])), A(poly([[0.4,0.45],[0.75,0.45],[0.55,0.05]])), A(poly([[0.18,0.7],[0.0,0.5],[0.0,0.95],[0.22,0.82]]))]);
ddef('bat',       1.6, [A(circle(0.8,0.5,0.18)), A(poly([[0.62,0.45],[0.02,0.1],[0.08,0.5],[0.3,0.42],[0.34,0.7],[0.62,0.6]])), A(poly([[0.98,0.45],[1.58,0.1],[1.52,0.5],[1.3,0.42],[1.26,0.7],[0.98,0.6]])), A(poly([[0.7,0.34],[0.66,0.18],[0.78,0.3]])), A(poly([[0.9,0.34],[0.94,0.18],[0.82,0.3]]))]);
ddef('snake',     0.8, [A(circle(0.4,0.26,0.26)), D(circle(0.4,0.26,0.12)), D(rect(0,0.26,0.4,0.52)), A(circle(0.4,0.6,0.26)), D(circle(0.4,0.6,0.12)), D(rect(0.4,0.34,0.8,0.6)), A(circle(0.38,0.86,0.14)), A(rect(0.14,0.72,0.42,0.84)), A(circle(0.14,0.12,0.12)), A(poly([[0.14,0.02],[0.02,0.06],[0.1,0.16]]))]);
ddef('crab',      1.5, [A(ellipse(0.75,0.55,0.45,0.28)), A(circle(0.25,0.22,0.15)), A(circle(1.25,0.22,0.15)), D(circle(0.25,0.22,0.06)), D(circle(1.25,0.22,0.06)), A(rect(0.3,0.3,0.4,0.6)), A(rect(1.1,0.3,1.2,0.6)), ...[0.4,0.6,0.9,1.1].map(x => A(rotRect(x < 0.75 ? x-0.15 : x+0.15, 0.82, 0.1, 0.3, x < 0.75 ? 0.5 : -0.5)))]);
ddef('squid',     0.7, [A(ellipse(0.35,0.3,0.3,0.3)), A(poly([[0.35,0],[0.66,0.34],[0.04,0.34]])), ...[0.1,0.22,0.35,0.48,0.6].map(x => A(rect(x-0.05,0.5,x+0.05,1))), A(rect(0.05,0.5,0.65,0.62))]);
ddef('seahorse',  0.6, [A(circle(0.35,0.16,0.15)), A(poly([[0.2,0.2],[0.0,0.14],[0.18,0.1]])), A(ellipse(0.35,0.5,0.22,0.3)), A(circle(0.3,0.82,0.17)), D(circle(0.3,0.82,0.07)), A(rect(0.3,0.72,0.5,0.82)), D(rect(0.36,0.12,0.44,0.2))]);
ddef('chicken',   0.9, [A(ellipse(0.5,0.62,0.4,0.32)), A(circle(0.68,0.26,0.18)), A(poly([[0.84,0.24],[0.9,0.3],[0.84,0.36]])), A(poly([[0.56,0.1],[0.62,0.02],[0.7,0.1],[0.78,0.04],[0.8,0.14]])), A(rect(0.36,0.9,0.42,1)), A(rect(0.56,0.9,0.62,1))]);
ddef('paw',       1,   [A(ellipse(0.5,0.68,0.3,0.26)), A(circle(0.17,0.42,0.12)), A(circle(0.39,0.2,0.12)), A(circle(0.61,0.2,0.12)), A(circle(0.83,0.42,0.12))]);
ddef('footprint', 0.6, [A(ellipse(0.3,0.66,0.26,0.32)), A(circle(0.1,0.24,0.08)), A(circle(0.24,0.16,0.07)), A(circle(0.38,0.14,0.07)), A(circle(0.51,0.2,0.06)), A(ellipse(0.32,0.36,0.24,0.14))]);
// objects
ddef('flag',      0.9, [A(rect(0.04,0,0.16,1)), A(poly([[0.16,0.02],[0.86,0.12],[0.7,0.32],[0.86,0.52],[0.16,0.62]]))]);
ddef('sword',     0.5, [A(poly([[0.25,0],[0.4,0.14],[0.4,0.6],[0.1,0.6],[0.1,0.14]])), A(rect(0.0,0.6,0.5,0.68)), A(rect(0.18,0.68,0.32,0.94)), A(circle(0.25,0.94,0.06))]);
ddef('hammer',    0.9, [A(rect(0.4,0.3,0.52,1)), A(rect(0.1,0.02,0.85,0.3)), A(circle(0.1,0.16,0.14))]);
ddef('wrench',    0.6, [A(circle(0.3,0.2,0.2)), D(rect(0.2,0,0.4,0.16)), A(rect(0.2,0.3,0.4,0.98)), A(circle(0.3,0.9,0.1))]);
ddef('scissors',  0.8, [A(circle(0.2,0.8,0.17)), D(circle(0.2,0.8,0.08)), A(circle(0.6,0.8,0.17)), D(circle(0.6,0.8,0.08)), A(rotRect(0.32,0.38,0.1,0.7,0.35)), A(rotRect(0.48,0.38,0.1,0.7,-0.35))]);
ddef('magnifier', 0.8, [A(circle(0.35,0.35,0.34)), D(circle(0.35,0.35,0.22)), A(rotRect(0.64,0.76,0.14,0.42,-Math.PI/4))]);
ddef('glasses',   1.8, [A(circle(0.45,0.5,0.42)), D(circle(0.45,0.5,0.28)), A(circle(1.35,0.5,0.42)), D(circle(1.35,0.5,0.28)), A(rect(0.8,0.4,1.0,0.5))]);
ddef('necktie',   0.45,[A(poly([[0.08,0],[0.37,0],[0.3,0.14],[0.15,0.14]])), A(poly([[0.15,0.14],[0.3,0.14],[0.45,0.8],[0.225,1],[0,0.8]]))]);
ddef('ribbon',    1.3, [A(poly([[0.65,0.4],[0.02,0.02],[0.02,0.78],[0.65,0.55]])), A(poly([[0.65,0.4],[1.28,0.02],[1.28,0.78],[0.65,0.55]])), A(circle(0.65,0.47,0.12)), A(poly([[0.55,0.55],[0.3,1],[0.5,1],[0.65,0.7],[0.8,1],[1.0,1],[0.75,0.55]]))]);
ddef('sock',      0.8, [A(rect(0.3,0,0.68,0.5)), A(circle(0.3,0.72,0.28)), A(poly([[0.3,0.44],[0.68,0.5],[0.58,0.98],[0.06,0.9]]))]);
ddef('boot',      0.9, [A(rect(0.2,0,0.55,0.55)), A(ellipse(0.55,0.78,0.35,0.22)), A(rect(0.2,0.5,0.55,0.94)), A(rect(0.02,0.86,0.9,0.98))]);
ddef('cap',       1.3, [A(circle(0.55,0.5,0.45)), D(rect(0,0.5,1.3,1)), A(rect(0.1,0.42,1.3,0.62)), A(ellipse(1.0,0.56,0.3,0.1))]);
ddef('dress',     0.8, [A(poly([[0.2,0],[0.6,0],[0.62,0.3],[0.18,0.3]])), A(poly([[0.18,0.3],[0.62,0.3],[0.8,1],[0,1]])), D(ellipse(0.4,0,0.14,0.1))]);
ddef('bus',       1.5, [A(rect(0.02,0.1,1.48,0.82)), D(rect(0.12,0.22,0.5,0.46)), D(rect(0.62,0.22,1.0,0.46)), D(rect(1.12,0.22,1.38,0.46)), A(circle(0.35,0.84,0.14)), A(circle(1.15,0.84,0.14))]);
ddef('bicycle',   1.7, [A(circle(0.38,0.65,0.36)), D(circle(0.38,0.65,0.24)), A(circle(1.32,0.65,0.36)), D(circle(1.32,0.65,0.24)), A(rotRect(0.62,0.5,0.1,0.6,-0.6)), A(rotRect(1.05,0.45,0.1,0.55,0.55)), A(rect(0.55,0.28,1.0,0.38)), A(rect(0.4,0.6,0.85,0.7))]);
ddef('helicopter',1.6, [A(ellipse(0.75,0.6,0.42,0.26)), A(rect(0.7,0.08,0.8,0.36)), A(rect(0.1,0.06,1.4,0.16)), A(rect(1.1,0.55,1.6,0.65)), A(rect(1.45,0.4,1.55,0.7)), A(rect(0.4,0.86,1.1,0.94)), D(circle(0.9,0.55,0.08))]);
ddef('submarine', 1.6, [A(ellipse(0.8,0.6,0.7,0.24)), A(rect(0.6,0.28,0.95,0.4)), A(rect(0.74,0.14,0.8,0.3)), A(poly([[1.45,0.6],[1.6,0.42],[1.6,0.78]])), D(circle(0.45,0.6,0.06)), D(circle(0.75,0.6,0.06)), D(circle(1.05,0.6,0.06))]);
ddef('lighthouse',0.55,[A(poly([[0.17,0.3],[0.38,0.3],[0.48,1],[0.07,1]])), A(rect(0.12,0.2,0.43,0.3)), A(rect(0.17,0.06,0.38,0.2)), A(poly([[0.275,0],[0.42,0.06],[0.13,0.06]])), D(rect(0.22,0.1,0.33,0.18))]);
ddef('igloo',     1.4, [A(circle(0.7,0.98,0.68)), D(rect(0,0.98,1.4,1.5)), D(ellipse(0.7,0.98,0.2,0.28)), A(rect(1.2,0.7,1.4,0.98))]);
ddef('candle',    0.5, [A(rect(0.1,0.34,0.4,1)), A(rect(0.23,0.24,0.27,0.34)), A(ellipse(0.25,0.14,0.08,0.13))]);
ddef('lantern',   0.7, [A(rect(0.3,0,0.4,0.1)), A(rect(0.12,0.1,0.58,0.2)), A(ellipse(0.35,0.55,0.3,0.34)), A(rect(0.12,0.86,0.58,0.96)), D(ellipse(0.35,0.55,0.1,0.14))]);
ddef('witch_hat', 1,   [A(poly([[0.5,0],[0.75,0.7],[0.25,0.7]])), A(ellipse(0.5,0.78,0.5,0.14))]);
ddef('cauldron',  1,   [A(ellipse(0.5,0.55,0.48,0.4)), D(rect(0,0,1,0.3)), A(rect(0.06,0.28,0.94,0.4)), A(rect(0.2,0.9,0.32,1)), A(rect(0.68,0.9,0.8,1)), A(rect(0.12,0.18,0.24,0.3)), A(rect(0.76,0.18,0.88,0.3))]);
ddef('latin_cross',0.7,[A(rect(0.24,0,0.46,1)), A(rect(0,0.24,0.7,0.44))]);
ddef('yinyang',   1,   [A(circle(0.5,0.5,0.5)), D(rect(0,0,0.5,1)), A(circle(0.5,0.25,0.25)), D(circle(0.5,0.75,0.25)), A(circle(0.5,0.75,0.09)), D(circle(0.5,0.25,0.09))]);
ddef('peace',     1,   [A(circle(0.5,0.5,0.5)), D(circle(0.5,0.5,0.4)), A(rect(0.44,0.05,0.56,0.95)), A(rotRect(0.34,0.68,0.1,0.42,Math.PI/4)), A(rotRect(0.66,0.68,0.1,0.42,-Math.PI/4))]);
ddef('no_sign',   1,   [A(circle(0.5,0.5,0.5)), D(circle(0.5,0.5,0.36)), A(rotRect(0.5,0.5,0.14,0.9,Math.PI/4))]);
ddef('check',     1.2, [A(poly([[0.02,0.55],[0.2,0.4],[0.46,0.66],[1.0,0.05],[1.18,0.2],[0.46,0.98]]))]);
ddef('question',  0.7, [A(circle(0.35,0.28,0.28)), D(circle(0.35,0.28,0.13)), D(rect(0,0.28,0.35,0.6)), A(rect(0.28,0.4,0.42,0.7)), A(circle(0.35,0.88,0.09))]);
ddef('exclaim',   0.4, [A(poly([[0.05,0],[0.35,0],[0.28,0.68],[0.12,0.68]])), A(circle(0.2,0.88,0.1))]);
ddef('music_note',0.8, [A(ellipse(0.24,0.82,0.24,0.16)), A(rect(0.4,0.04,0.5,0.82)), A(poly([[0.4,0.04],[0.8,0.2],[0.8,0.42],[0.5,0.28]]))]);
ddef('envelope',  1.4, [A(rect(0.02,0.14,1.38,0.9)), D(poly([[0.02,0.14],[1.38,0.14],[0.7,0.6]])), A(poly([[0.1,0.14],[1.3,0.14],[0.7,0.52]]))]);
ddef('handset',   1.2, [A(circle(0.22,0.25,0.2)), A(circle(0.98,0.25,0.2)), A(circle(0.6,0.55,0.5)), D(circle(0.6,0.5,0.4)), D(rect(0,0,1.2,0.3)), A(circle(0.22,0.25,0.2)), A(circle(0.98,0.25,0.2))]);
ddef('smiley',    1,   [A(circle(0.5,0.5,0.5)), D(circle(0.34,0.36,0.07)), D(circle(0.66,0.36,0.07)), D(circle(0.5,0.55,0.32)), A(circle(0.5,0.45,0.32)), A(circle(0.5,0.5,0.5)), D(circle(0.34,0.36,0.07)), D(circle(0.66,0.36,0.07)), D(circle(0.5,0.58,0.3)), A(circle(0.5,0.5,0.3)), D(circle(0.5,0.58,0.3)), A(circle(0.5,0.5,0.5)), D(circle(0.34,0.36,0.07)), D(circle(0.66,0.36,0.07)), D(circle(0.5,0.62,0.28)), A(circle(0.5,0.54,0.28))]);
ddef('eye',       1.8, [A(circle(0.9,-0.15,0.95)), I(circle(0.9,1.15,0.95)), D(circle(0.9,0.5,0.24)), A(circle(0.9,0.5,0.1))]);
ddef('skull',     0.85,[A(circle(0.425,0.4,0.4)), A(rect(0.16,0.6,0.69,0.92)), D(circle(0.28,0.4,0.1)), D(circle(0.57,0.4,0.1)), D(poly([[0.425,0.5],[0.48,0.62],[0.37,0.62]])), D(rect(0.3,0.76,0.34,0.92)), D(rect(0.41,0.76,0.45,0.92)), D(rect(0.52,0.76,0.56,0.92))]);
ddef('infinity',  1.9, [A(circle(0.5,0.5,0.48)), D(circle(0.5,0.5,0.24)), A(circle(1.4,0.5,0.48)), D(circle(1.4,0.5,0.24))]);

export const DAILY_NAMES = Object.keys(DL);

// ── reserve silhouettes (traced from the real game) ─────────────────────────────────────
const RESERVE = {
  flame: 60, cat: 70, lion: 80, runner: 86, puzzle: 103, wheel: 104, spider: 116, medal: 121,
  cactus: 125, truck: 128, sprout: 130, windmill: 2950, moon_cloud: 2951, rocket: 2953, anchor: 2955,
  sailboat: 2957, robot: 2959, ghost: 2961, chick: 2962, cherries: 2963,   // face_hat (2984) dropped: the opening leaves only the hat
};
let reserveMasks = null;
function loadReserve() {
  if (reserveMasks) return reserveMasks;
  const R = JSON.parse(fs.readFileSync(join(HERE, 'reserve-working-2026-09-05.json'), 'utf8'));
  const byId = new Map((R.levels || R).map(l => [l.id, l]));
  reserveMasks = {};
  for (const [name, id] of Object.entries(RESERVE)) {
    const l = byId.get(id); if (!l) continue;
    const W = l.gridW, H = l.gridH, m = new Uint8Array(W * H);
    for (const a of l.arrows) for (let i = 1; i < a.points.length; i++) {
      const [px, py] = a.points[i-1], [cx, cy] = a.points[i]; let x = px, y = py; m[py*W+px] = 1;
      while (x !== cx || y !== cy) { x += Math.sign(cx-x); y += Math.sign(cy-y); m[y*W+x] = 1; }
    }
    // close the small holes the tracer left (background pockets not touching the border, ≤ 40 cells)
    const seen = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) {
      if (m[i] || seen[i]) continue;
      const q = [i]; seen[i] = 1; const comp = []; let border = false;
      while (q.length) { const c = q.pop(); comp.push(c); const x = c % W, y = (c / W) | 0;
        if (x === 0 || y === 0 || x === W-1 || y === H-1) border = true;
        for (const [nx, ny] of [[x+1,y],[x-1,y],[x,y+1],[x,y-1]]) { if (nx<0||ny<0||nx>=W||ny>=H) continue; const j = ny*W+nx; if (!m[j] && !seen[j]) { seen[j] = 1; q.push(j); } } }
      if (!border && comp.length <= 40) for (const c of comp) m[c] = 1;
    }
    reserveMasks[name] = { W, H, m };
  }
  return reserveMasks;
}

export const RESERVE_NAMES = Object.keys(RESERVE);
export const PROC_NAMES = Object.keys(S);
export const SHAPE2_NAMES = [...PROC_NAMES, ...RESERVE_NAMES];

// Natural aspect (w/h) of a shape — used to pick a board that fits it.
export function shapeAspect(name) {
  if (S[name]) return S[name].ar;
  if (DL[name]) return DL[name].ar;
  const r = loadReserve()[name]; return r ? r.W / r.H : 1;
}
// A board for the shape: width w (given), height from the aspect, clamped to the band's range.
export function boardForShape(name, w) {
  const ar = shapeAspect(name);
  let W = w, H = Math.round(W / ar);
  if (H > 62) { H = 62; W = Math.max(24, Math.round(H * ar)); }
  if (H < 26) { H = 26; W = Math.min(44, Math.round(H * ar)); }
  return [W, H];
}

function clean(mask, W, H, minFrac) {
  // 2x2 opening: a cell survives only inside some fully-masked 2x2 block
  const keep = new Uint8Array(W * H);
  for (let y = 0; y + 1 < H; y++) for (let x = 0; x + 1 < W; x++) {
    const i = y * W + x;
    if (mask[i] && mask[i+1] && mask[i+W] && mask[i+W+1]) { keep[i] = keep[i+1] = keep[i+W] = keep[i+W+1] = 1; }
  }
  // largest 4-connected piece
  const seen = new Uint8Array(W * H); let best = null, bestN = 0;
  for (let i = 0; i < W * H; i++) {
    if (!keep[i] || seen[i]) continue;
    const q = [i]; seen[i] = 1; const comp = [];
    while (q.length) { const c = q.pop(); comp.push(c); const x = c % W, y = (c / W) | 0;
      for (const [nx, ny] of [[x+1,y],[x-1,y],[x,y+1],[x,y-1]]) { if (nx<0||ny<0||nx>=W||ny>=H) continue; const j = ny*W+nx; if (keep[j] && !seen[j]) { seen[j] = 1; q.push(j); } } }
    if (comp.length > bestN) { bestN = comp.length; best = comp; }
  }
  if (!best || bestN < W * H * minFrac) return null;
  const out = new Uint8Array(W * H); for (const c of best) out[c] = 1;
  return { mask: out, cells: bestN };
}

export function shapeMask2(name, W, H, minFrac = 0.28) {
  const mask = new Uint8Array(W * H);
  if (S[name] || DL[name]) {
    const { ar, ops } = S[name] || DL[name];
    const s = Math.min(W / ar, H);                 // cells per box unit ("contain")
    const ox = (W - ar * s) / 2, oy = (H - s) / 2;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const bx = (x + 0.5 - ox) / s, by = (y + 0.5 - oy) / s;
      let v = false;
      for (const [op, p] of ops) { const t = p(bx, by); if (op === '+') v = v || t; else if (op === '-') v = v && !t; else v = v && t; }
      if (v) mask[y * W + x] = 1;
    }
  } else {
    const r = loadReserve()[name]; if (!r) return null;
    const s = Math.min(W / r.W, H / r.H);           // scale source → board, contain
    const bw = r.W * s, bh = r.H * s, ox = (W - bw) / 2, oy = (H - bh) / 2;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const sx = Math.floor((x + 0.5 - ox) / s), sy = Math.floor((y + 0.5 - oy) / s);
      if (sx < 0 || sy < 0 || sx >= r.W || sy >= r.H) continue;
      if (r.m[sy * r.W + sx]) mask[y * W + x] = 1;
    }
  }
  return clean(mask, W, H, minFrac);
}
