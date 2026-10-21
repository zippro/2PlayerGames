'use client';
/**
 * Chameleon Ball — the same board, rendered on a sphere.
 *
 * The cube's six grids ARE the ball: every cell keeps its face, its (u, v) and
 * its four neighbours, and only its position in space changes (see cellPointOn
 * in chameleonCubeCore). So the engine, the solver and the whole campaign are
 * untouched — a level plays identically on either shape.
 *
 * What cannot carry over is the renderer. A cube is six flat planes, which CSS
 * 3D can place directly; a sphere has no flat piece, so this draws the board
 * itself — rotate, project, sort by depth, paint. Everything lands in ONE svg
 * rather than six, and the front hemisphere is all that is drawn: on a ball
 * there is no fold to break a body at, only a horizon to disappear over.
 */
import { useMemo } from 'react';
import {
  CHAMELEON_COLORS, WILDCARD, HEAD, TAIL, ck, cellPointOn, cellNormalOn,
  ballRadius, endCell, activeWorms, endHeading,
} from '@/lib/chameleonCubeCore';

const darken = (hex, amt) => {
  const n = parseInt(hex.slice(1), 16);
  const f = 1 - amt;
  return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map((c) => Math.round(c * f).toString(16).padStart(2, '0')).join('');
};
const lighten = (hex, amt) => {
  const n = parseInt(hex.slice(1), 16);
  return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map((c) => Math.round(c + (255 - c) * amt).toString(16).padStart(2, '0')).join('');
};

/** Rotate by rotateY then rotateX, matching the order the cube's CSS uses. */
function makeRotate(rx, ry) {
  const rad = Math.PI / 180;
  const cx = Math.cos(rx * rad), sx = Math.sin(rx * rad);
  const cy = Math.cos(ry * rad), sy = Math.sin(ry * rad);
  return (p) => {
    const x = p[0] * cy + p[2] * sy;
    const z1 = -p[0] * sy + p[2] * cy;
    const y = p[1];
    return [x, y * cx - z1 * sx, y * sx + z1 * cx];
  };
}

// A point is drawn only once it is properly over the horizon. Slightly inside
// the true silhouette, because a cell edge-on to the camera is a sliver of noise.
const VISIBLE = 0.12;

export default function ChameleonBallBoard({ state, level, G, cellPx, rot, grab, hint, size }) {
  const R = ballRadius(G);
  const Rpx = R * cellPx;
  const P = size * 3.6;
  // The apparent edge of a sphere under perspective is its tangent circle, a
  // shade wider than its radius — the board is drawn and clipped to THAT, not to
  // R, or the outline sits inside the content it is meant to contain.
  const silhouette = Rpx * (P / Math.sqrt(P * P - Rpx * Rpx));
  const half = silhouette * 1.06;               // viewBox half-extent

  const scene = useMemo(() => {
    const rotate = makeRotate(rot.rx, rot.ry);
    // Perspective divide. Points are in cell units; the camera distance is in px.
    const project = (p) => {
      const w = rotate(p);
      const k = P / (P - w[2] * cellPx);
      return { x: w[0] * cellPx * k, y: w[1] * cellPx * k, z: w[2] };
    };
    const visible = (c, ou, ov) => rotate(cellNormalOn(c, G, 'ball', ou, ov))[2] > VISIBLE;
    const pt = (c, ou, ov) => project(cellPointOn(c, G, 'ball', ou, ov));

    // ── tiles ──
    // Each cell is drawn as a quad whose edges are subdivided, so the tile bends
    // with the surface instead of cutting a chord across it.
    const STEPS = 3;
    const INSET = 0.07;
    const lo = INSET, hi = 1 - INSET;
    const tiles = [];
    for (let f = 0; f < 6; f++) {
      for (let u = 0; u < G; u++) {
        for (let v = 0; v < G; v++) {
          const c = { f, u, v };
          if (!visible(c, 0.5, 0.5)) continue;
          const k = ck(c);
          if (level.holes.has(k)) continue;
          const edge = [];
          for (let i = 0; i < STEPS; i++) edge.push([lo + (hi - lo) * (i / STEPS), lo]);
          for (let i = 0; i < STEPS; i++) edge.push([hi, lo + (hi - lo) * (i / STEPS)]);
          for (let i = 0; i < STEPS; i++) edge.push([hi - (hi - lo) * (i / STEPS), hi]);
          for (let i = 0; i < STEPS; i++) edge.push([lo, hi - (hi - lo) * (i / STEPS)]);
          const pts = edge.map(([a, b]) => pt(c, a, b));
          const depth = pt(c, 0.5, 0.5).z;
          tiles.push({
            key: k,
            rock: level.rocks.has(k),
            depth,
            d: 'M' + pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L') + 'Z',
          });
        }
      }
    }
    tiles.sort((a, b) => a.depth - b.depth);

    // ── holes ──
    const holes = [];
    for (const [k, color] of level.holes) {
      const i = k.indexOf(':');
      const j = k.indexOf(',', i);
      const c = { f: +k.slice(0, i), u: +k.slice(i + 1, j), v: +k.slice(j + 1) };
      if (!visible(c, 0.5, 0.5)) continue;
      const p = pt(c, 0.5, 0.5);
      // Foreshortening: a hole near the horizon is seen at an angle, so scale it
      // by how square-on the surface is. Drawn as a circle, not an ellipse — at
      // this size the difference is invisible and the ellipse needs an angle.
      const n = makeRotate(rot.rx, rot.ry)(cellNormalOn(c, G, 'ball'));
      holes.push({ key: k, color, x: p.x, y: p.y, z: p.z, s: 0.55 + 0.45 * Math.min(1, n[2]) });
    }
    holes.sort((a, b) => a.z - b.z);

    // ── creatures ──
    // A body is walked at four points per cell step and re-seated on the surface,
    // so it follows the curve instead of cutting through the ball; the polyline
    // then breaks wherever it goes over the horizon.
    const SUB = 4;
    const bodies = [];
    const marks = [];
    for (const w of activeWorms(state)) {
      const color = CHAMELEON_COLORS[w.color];
      const dim = hint && hint.wormId !== w.id ? 0.45 : 1;
      const path = [];
      for (let i = 0; i < w.cells.length; i++) {
        const a = cellPointOn(w.cells[i], G, 'ball');
        path.push(a);
        if (i + 1 < w.cells.length) {
          const b = cellPointOn(w.cells[i + 1], G, 'ball');
          for (let t = 1; t < SUB; t++) {
            const f = t / SUB;
            const m = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
            const l = Math.hypot(m[0], m[1], m[2]) || 1;
            path.push([m[0] / l * R, m[1] / l * R, m[2] / l * R]);
          }
        }
      }
      let run = [];
      let depth = -Infinity;
      const flush = () => {
        if (run.length > 1) bodies.push({ id: w.id, color, dim, depth, pts: run });
        run = [];
        depth = -Infinity;
      };
      for (const p of path) {
        const l = Math.hypot(p[0], p[1], p[2]) || 1;
        const n = makeRotate(rot.rx, rot.ry)([p[0] / l, p[1] / l, p[2] / l]);
        if (n[2] <= VISIBLE) { flush(); continue; }
        const q = project(p);
        run.push([q.x, q.y]);
        depth = Math.max(depth, q.z);
      }
      flush();

      for (const end of [HEAD, TAIL]) {
        const c = endCell(w, end);
        if (!visible(c, 0.5, 0.5)) continue;
        const p = pt(c, 0.5, 0.5);
        // The heading has to be read on screen, not in the cell's own grid: on a
        // ball the grid axes swing round as the surface turns away.
        const ahead = endHeading(w.cells, end);
        const nb = pt(c, 0.5 + ahead[0] * 0.5, 0.5 + ahead[1] * 0.5);
        const dx = nb.x - p.x, dy = nb.y - p.y;
        const l = Math.hypot(dx, dy) || 1;
        marks.push({
          key: w.id + end, kind: end, color, dim, x: p.x, y: p.y, z: p.z,
          dir: [dx / l, dy / l],
          held: grab && grab.wormId === w.id && grab.end === end,
        });
      }
    }
    bodies.sort((a, b) => a.depth - b.depth);
    marks.sort((a, b) => a.z - b.z);

    // ── the route ✨ found ──
    let hintRuns = [];
    if (hint) {
      let run = [];
      for (const c of hint.cells) {
        if (!visible(c, 0.5, 0.5)) { if (run.length > 1) hintRuns.push(run); run = []; continue; }
        const p = pt(c, 0.5, 0.5);
        run.push([p.x, p.y]);
      }
      if (run.length > 1) hintRuns.push(run);
    }

    return { tiles, holes, bodies, marks, hintRuns };
  }, [state, level, G, cellPx, rot.rx, rot.ry, grab, hint, P, R]);

  const bodyW = Math.max(6, cellPx * 0.58);
  const lift = Math.max(1.2, cellPx * 0.055);
  const D = (pts) => 'M' + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L');

  return (
    // Width must match the viewBox extent, not the cube's side: anything else
    // silently scales the whole board, and a ball drawn at 0.6 scale just looks
    // like a small ball rather than like a bug.
    <svg
      width={half * 2} height={half * 2}
      viewBox={`${-half} ${-half} ${half * 2} ${half * 2}`}
      style={{ display: 'block', overflow: 'visible', pointerEvents: 'none' }}
    >
      <defs>
        <radialGradient id="ballSkin" cx="34%" cy="28%" r="78%">
          <stop offset="0%" stopColor="#FFFDF7" />
          <stop offset="62%" stopColor="#F0E9DA" />
          <stop offset="100%" stopColor="#C9BEA6" />
        </radialGradient>
        <clipPath id="ballEdge">
          <circle cx={0} cy={0} r={silhouette} />
        </clipPath>
      </defs>

      {/* the ball itself, lit from the same up-left as the creatures */}
      <circle cx={0} cy={0} r={silhouette} fill="url(#ballSkin)" />

      {/* Everything on the surface is clipped to that edge. A creature is as
          thick as it is, so at the horizon half its body would otherwise hang in
          the air beside the ball — it has to be cut off by the ball's own edge,
          the way it disappears round the back. */}
      <g clipPath="url(#ballEdge)">
      {scene.tiles.map((t) => (
        <path key={t.key} d={t.d}
          fill={t.rock ? '#6B6257' : '#F4EFE2'}
          stroke={t.rock ? '#4C453C' : '#DDD2BE'} strokeWidth={1} strokeLinejoin="round" />
      ))}

      {scene.holes.map((h) => {
        const wild = h.color === WILDCARD;
        const base = CHAMELEON_COLORS[h.color];
        const r = cellPx * 0.44 * h.s;
        return (
          <g key={h.key}>
            <circle cx={h.x} cy={h.y} r={r} fill={wild ? '#6B5540' : darken(base, 0.3)} />
            <circle cx={h.x} cy={h.y} r={r * 0.84} fill={wild ? '#C9C4B4' : base} />
            <circle cx={h.x} cy={h.y} r={r * 0.61} fill={wild ? '#2A2018' : darken(base, 0.62)} />
          </g>
        );
      })}

      {scene.hintRuns.map((run, i) => (
        <path key={`h${i}`} d={D(run)} fill="none" stroke="#2f8f52"
          strokeWidth={Math.max(3, cellPx * 0.14)} strokeLinecap="round"
          strokeDasharray={`${cellPx * 0.22} ${cellPx * 0.2}`} opacity={0.9} />
      ))}

      {/* creatures, in the same five layers as on the cube */}
      {scene.bodies.map((b, i) => (
        <g key={`b${i}`} opacity={b.dim}>
          <path d={D(b.pts)} fill="none" stroke="#2A2117" opacity={0.2}
            strokeWidth={bodyW} strokeLinecap="round" strokeLinejoin="round"
            transform={`translate(${lift * 1.1} ${lift * 1.7})`} />
          <path d={D(b.pts)} fill="none" stroke={darken(b.color, 0.46)}
            strokeWidth={bodyW + lift * 1.6} strokeLinecap="round" strokeLinejoin="round" />
          <path d={D(b.pts)} fill="none" stroke={b.color}
            strokeWidth={bodyW} strokeLinecap="round" strokeLinejoin="round" />
          <path d={D(b.pts)} fill="none" stroke={darken(b.color, 0.34)} opacity={0.24}
            strokeWidth={bodyW * 0.8} strokeLinecap="butt"
            strokeDasharray={`${Math.max(1, cellPx * 0.04)} ${Math.max(5, cellPx * 0.3)}`} />
          <path d={D(b.pts)} fill="none" stroke={lighten(b.color, 0.5)} opacity={0.5}
            strokeWidth={bodyW * 0.3} strokeLinecap="round"
            transform={`translate(${-lift * 0.7} ${-lift * 0.9})`} />
        </g>
      ))}

      {scene.marks.map((m) => {
        const r = bodyW / 2;
        const [dx, dy] = m.dir;
        const px = -dy, py = dx;
        if (m.kind === TAIL) {
          return (
            <g key={m.key} opacity={m.dim}>
              {[[0.86, 0.35], [0.6, 0.95], [0.32, 1.4]].map(([rr, off], k) => (
                <circle key={`u${k}`} cx={m.x - dx * r * off} cy={m.y - dy * r * off}
                  r={r * rr + lift * 0.8} fill={darken(m.color, 0.46)} />
              ))}
              {[[0.86, 0.35], [0.6, 0.95], [0.32, 1.4]].map(([rr, off], k) => (
                <circle key={`c${k}`} cx={m.x - dx * r * off} cy={m.y - dy * r * off}
                  r={r * rr} fill={m.color} />
              ))}
              {m.held && <circle cx={m.x} cy={m.y} r={r * 1.6} fill="none"
                stroke="#26262e" strokeWidth={2.5} opacity={0.85} />}
            </g>
          );
        }
        return (
          <g key={m.key} opacity={m.dim}>
            <circle cx={m.x} cy={m.y} r={r * 1.2 + lift * 0.9} fill={darken(m.color, 0.46)} />
            <circle cx={m.x} cy={m.y} r={r * 1.2} fill={m.color} />
            <circle cx={m.x - lift * 0.9} cy={m.y - lift * 1.2} r={r * 0.86}
              fill={lighten(m.color, 0.42)} opacity={0.5} />
            {[1, -1].map((sgn) => (
              <g key={sgn}>
                <circle cx={m.x + px * r * 0.6 * sgn} cy={m.y + py * r * 0.6 * sgn}
                  r={r * 0.52} fill={darken(m.color, 0.35)} />
                <circle cx={m.x + px * r * 0.6 * sgn} cy={m.y + py * r * 0.6 * sgn}
                  r={r * 0.42} fill="#fff" />
                <circle cx={m.x + px * r * 0.6 * sgn + dx * r * 0.17}
                  cy={m.y + py * r * 0.6 * sgn + dy * r * 0.17} r={r * 0.22} fill="#17130E" />
              </g>
            ))}
            {m.held && <circle cx={m.x} cy={m.y} r={r * 1.8} fill="none"
              stroke="#26262e" strokeWidth={2.5} opacity={0.85} />}
          </g>
        );
      })}
      </g>

      <circle cx={0} cy={0} r={silhouette} fill="none" stroke="#B6A98E" strokeWidth={1.5} />
    </svg>
  );
}
