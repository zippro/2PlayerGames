'use client';
/**
 * Chameleon Cube — Chameleon Out's creatures, posted into their holes on the
 * surface of a rotatable 3D cube.
 *
 * Grab a chameleon by the HEAD or the TAIL and drag: the end you hold follows
 * your finger one cell at a time and the body pours along behind it. Reach a
 * hole of your own colour and the creature is swallowed a cell per step. A hole
 * of any OTHER colour is a wall — that is the whole puzzle, and on a cube the
 * wall may be around an edge you cannot currently see.
 *
 * Rendering: six face divs positioned with matrix3d (columns = each face's
 * eu/ev/n basis from arrowCubeCore, so logic coordinates and pixels can never
 * drift apart). A body that wraps an edge is split into per-face runs meeting
 * exactly ON the cube edge, with a weld dot on both sides — without it the
 * corner reads as two broken fragments.
 *
 * Input is pure geometry, never a DOM hit-test: 3D-transformed faces make
 * elementFromPoint lie. Grabbing projects the head/tail of each creature through
 * the cube's live transform matrix and takes the nearest one facing the camera;
 * steering then only ever compares the four NEIGHBOURS of the end you hold, so
 * dragging around a cube edge is the same gesture as dragging across a face.
 */
import { useState, useEffect, useRef, useCallback, useMemo, useReducer } from 'react';
import { sounds, vibrate } from '@/lib/sounds';
import { FACES } from '@/lib/arrowCubeCore';
import {
  CHAMELEON_COLORS, WILDCARD, HEAD, TAIL,
  ck, neighborSteps, cellCenter, createState, isSolved, activeWorms,
  stepWorm, endCell, postableMoves, faceRuns, endHeading,
  cellPointOn, cellNormalOn,
} from '@/lib/chameleonCubeCore';
import { getLevel, LEVEL_COUNT } from '@/lib/chameleonCubeLevels';
import ChameleonBallBoard from './ChameleonBallBoard';

const PROGRESS_KEY = 'chameleon-cube-progress';
const INK = '#26262e';
const HOME_RX = -26, HOME_RY = -36;
const BACK_FACE_OPACITY = 0.14;

const mat3d = (face, S) => {
  const { eu, ev, n } = face;
  const h = S / 2;
  return `matrix3d(${eu[0]},${eu[1]},${eu[2]},0,${ev[0]},${ev[1]},${ev[2]},0,${n[0]},${n[1]},${n[2]},0,${n[0] * h},${n[1] * h},${n[2] * h},1)`;
};

/**
 * The rotation that brings a cell round to face the camera.
 *
 * Solved from the cell's own outward normal rather than looked up per face, so
 * it is right on a ball too — where every cell faces a slightly different way
 * and a table of six entries would mean nothing.
 */
function homeRotFor(cell, G, shape) {
  const n = cellNormalOn(cell, G, shape);
  const deg = 180 / Math.PI;
  return {
    ry: Math.atan2(-n[0], n[2]) * deg,
    rx: Math.atan2(n[1], Math.hypot(n[0], n[2])) * deg,
  };
}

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

const toD = (pts) => 'M' + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L');

const loadProgress = () => {
  try { return Math.max(1, parseInt(localStorage.getItem(PROGRESS_KEY) || '1', 10) || 1); }
  catch { return 1; }
};
const saveProgress = (n) => {
  // Progress is monotonic — a saved level never moves backwards, whatever a
  // stale render or a resumed session thinks the current level is.
  try { if (n > loadProgress()) localStorage.setItem(PROGRESS_KEY, String(n)); } catch {}
};

// Radius and set-back of the beads that taper a tail off past its last cell.
const TAIL_BEADS = [[0.86, 0.35], [0.6, 0.95], [0.32, 1.4]];

const DIFF_COLORS = { easy: '#3aa76d', medium: '#3b82d6', hard: '#e23b3b' };
const BG_BY_DIFF = { easy: '#f4f4f7', medium: '#eef2f9', hard: '#fbeff1' };

const HINTS = {
  1: 'Drag a chameleon by its head or tail into the matching hole.',
  2: 'Either end works — pull whichever one is closer.',
  3: 'Bodies bend right over the cube’s edges.',
  5: 'Drag the background to spin the cube — holes hide on every side.',
  9: 'A hole of the wrong colour is a wall. Order matters.',
  13: 'Stuck? ✨ shows you one that can go now.',
};

export default function ChameleonCube({ onGameEnd }) {
  const [levelNum, setLevelNum] = useState(() => loadProgress());
  const [phase, setPhase] = useState('playing');
  const [cubePx, setCubePx] = useState(300);
  const [hint, setHint] = useState(null);     // { wormId, cells } — the route ✨ found
  const [shape, setShape] = useState('cube'); // 'cube' | 'ball' — same board either way
  // The engine state is mutated in place, so its identity never changes — this
  // counter is what tells React (and the draw memo below) that it moved.
  const [tick, force] = useReducer((x) => x + 1, 0);

  const level = useMemo(() => getLevel(levelNum), [levelNum]);
  const G = level.grid;
  const cellPx = cubePx / G;
  const S = cubePx;

  // The engine state is mutated in place (the component and the solver share it),
  // so re-renders are driven explicitly rather than by replacing the object.
  const [state, setState] = useState(() => createState(level));

  // What the board is drawn from. Rotation is a REF while a drag is in flight —
  // sixty writes a second must not each be a React update — but the ball is
  // drawn rather than CSS-transformed, so it needs the angles as a rendered
  // value; these mirror the refs for that.
  const [rotView, setRotView] = useState({ rx: HOME_RX, ry: HOME_RY });
  const [held, setHeld] = useState(null);

  const sceneRef = useRef(null);
  const cubeRef = useRef(null);
  const faceRefs = useRef([]);
  const rotRef = useRef({ rx: HOME_RX, ry: HOME_RY });
  const dragRef = useRef(null);
  const grabRef = useRef(null);
  // applyRot runs from pointer handlers, so it reads the shape from a ref rather
  // than closing over the state value and going stale after a toggle.
  const shapeRef = useRef(shape);
  useEffect(() => { shapeRef.current = shape; }, [shape]);

  useEffect(() => {
    const size = () => {
      // A rotated cube is far wider on screen than one face: at the opening
      // angles its silhouette is about 1.4 sides across, and the perspective
      // magnifies the near face by another ~1.16. Sizing off the face alone is
      // what pushed the board off both edges of a phone.
      const SPREAD = 1.7;
      const s = Math.floor(Math.min(
        (window.innerWidth * 0.94) / SPREAD,
        (window.innerHeight * 0.52) / SPREAD,
      ));
      setCubePx(Math.max(150, Math.min(300, s)));
    };
    size();
    window.addEventListener('resize', size);
    return () => window.removeEventListener('resize', size);
  }, []);

  // ── Rotation + depth-aware face opacity ────────────────────────────────────
  // A uniformly see-through cube turns a busy board into unreadable chaos, so
  // each face's opacity follows its own transformed normal: facing the camera is
  // solid, facing away is a faint silhouette you can still plan against.
  const applyRot = useCallback((animate = false) => {
    // The ball is redrawn rather than transformed: its geometry is computed per
    // frame, so a rotation is a re-render, not a style write.
    if (shapeRef.current === 'ball') { setRotView({ ...rotRef.current }); return; }
    const cube = cubeRef.current;
    if (!cube) return;
    const { rx, ry } = rotRef.current;
    cube.style.transition = animate ? 'transform 520ms cubic-bezier(.22,.61,.36,1)' : 'none';
    cube.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
    const rad = Math.PI / 180;
    const cx = Math.cos(rx * rad), sx = Math.sin(rx * rad);
    const cy = Math.cos(ry * rad), sy = Math.sin(ry * rad);
    FACES.forEach((face, f) => {
      const [nx, ny, nz] = face.n;
      // rotateY then rotateX, matching the CSS transform order.
      const z1 = -nx * sy + nz * cy;
      const z = ny * sx + z1 * cx;
      const el = faceRefs.current[f];
      if (el) el.style.opacity = z > 0.06 ? '1' : String(BACK_FACE_OPACITY);
    });
  }, []);

  useEffect(() => { applyRot(); }, [applyRot, level, shape]);

  // ── Projection ──────────────────────────────────────────────────────────────
  // Shared by the renderer and by input, and driven by rotRef rather than by
  // reading back the CSS matrix: the ball has no CSS transform to read, and one
  // projection for both shapes means the finger and the picture can never
  // disagree about where a cell is.
  const projector = useCallback(() => {
    const scene = sceneRef.current;
    if (!scene) return null;
    const r = scene.getBoundingClientRect();
    const ox = r.left + r.width / 2;
    const oy = r.top + r.height / 2;
    const P = S * 3.6;                       // must match the scene's perspective
    const { rx, ry } = rotRef.current;
    const rad = Math.PI / 180;
    const cx = Math.cos(rx * rad), sx = Math.sin(rx * rad);
    const cy = Math.cos(ry * rad), sy = Math.sin(ry * rad);
    // rotateY then rotateX, the order the cube's own CSS applies.
    const rot = (p) => {
      const x = p[0] * cy + p[2] * sy;
      const z1 = -p[0] * sy + p[2] * cy;
      return [x, p[1] * cx - z1 * sx, p[1] * sx + z1 * cx];
    };
    return {
      cell(c) {
        const w = rot(cellPointOn(c, G, shape));
        const k = P / (P - w[2] * cellPx);
        return [ox + w[0] * cellPx * k, oy + w[1] * cellPx * k];
      },
      /** How square-on to the camera the surface is AT THIS CELL. */
      facing(c) { return rot(cellNormalOn(c, G, shape))[2]; },
      /** A world direction as it reads on screen (x, y). */
      dir(d) { const w = rot(d); return [w[0], w[1]]; },
    };
  }, [G, cellPx, S, shape]);

  // ── Win check ──────────────────────────────────────────────────────────────
  const checkWin = useCallback(() => {
    if (!isSolved(state)) return;
    setPhase('won');
    sounds.win();
    vibrate([40, 30, 60]);
    saveProgress(Math.min(LEVEL_COUNT, levelNum + 1));
  }, [state, levelNum]);

  // ── Grab / steer / rotate ──────────────────────────────────────────────────
  const onPointerDown = useCallback((e) => {
    if (phase !== 'playing') return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    setHint(null);

    const proj = projector();
    if (proj) {
      let best = null;
      for (const w of activeWorms(state)) {
        for (const end of [HEAD, TAIL]) {
          const c = endCell(w, end);
          if (proj.facing(c) <= 0.1) continue;       // over the horizon — not grabbable
          const p = proj.cell(c);
          const d = Math.hypot(p[0] - e.clientX, p[1] - e.clientY);
          if (!best || d < best.d) best = { d, wormId: w.id, end };
        }
      }
      if (best && best.d < cellPx * 0.9) {
        grabRef.current = { ...best, id: e.pointerId };
        setHeld({ wormId: best.wormId, end: best.end });
        sounds.tap();
        return;
      }
    }
    dragRef.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  }, [phase, projector, state, cellPx]);

  const onPointerMove = useCallback((e) => {
    const grab = grabRef.current;
    if (grab && grab.id === e.pointerId) {
      // Steering compares only the four neighbours of the end being held, so a
      // step around a cube edge is the same gesture as a step across a face: the
      // creature simply goes to whichever neighbour the finger is now nearest.
      //
      // And the cube TURNS UNDER THE DRAG. Walk a creature toward an edge and
      // the face it is heading for rolls into view, so you can steer a body all
      // the way around the cube in one gesture instead of letting go, spinning,
      // and picking it up again on the other side.
      let moved = false;
      for (let guard = 0; guard < 3; guard++) {
        // Re-read the transform each step: the auto-turn below moves the board
        // under the finger, so a projection cached before it is already stale.
        const proj = projector();
        if (!proj) break;
        const w = state.worms.get(grab.wormId);
        if (!w || !w.active) break;
        const cur = endCell(w, grab.end);
        const curPt = proj.cell(cur);
        const pullX = e.clientX - curPt[0];
        const pullY = e.clientY - curPt[1];
        const pull = Math.hypot(pullX, pullY);
        if (pull < cellPx * 0.5) break;              // finger still on the held cell

        // Rank the four neighbours by how well the direction they are REACHED BY
        // lines up with the way the finger is pulling. Ranking by their projected
        // positions instead cannot wrap the cube at all: a face angled away has
        // its cells projected back INSIDE the silhouette, so dragging outward —
        // the natural way to ask for the cell round the edge — moves away from
        // where that cell appears, and the creature just stops at the border.
        let best = null;
        for (const nb of neighborSteps(cur, G)) {
          const [sx, sy] = proj.dir(nb.d);
          const len = Math.hypot(sx, sy);
          if (len < 1e-6) continue;                  // edge-on: no direction to read
          const align = (pullX * sx + pullY * sy) / (pull * len);
          if (!best || align > best.align) best = { nb, align };
        }
        if (!best || best.align < 0.4) break;        // no clear direction asked for
        const res = stepWorm(state, grab.wormId, grab.end, best.nb);
        if (!res.ok) break;
        moved = true;
        if (res.done) {
          sounds.score(); vibrate(30);
          grabRef.current = null;
          setHeld(null);
          force();
          checkWin();
          return;
        }
        if (res.swallowed) { sounds.put(); vibrate(12); }
        else sounds.pop();

        // Keep the held end in view. Only once it is off the camera's shoulder,
        // and only a fraction of the way each step, so the cube rolls with the
        // drag rather than snapping to a face.
        const at = endCell(state.worms.get(grab.wormId), grab.end);
        if (proj.facing(at) < 0.55) {
          const home = homeRotFor(at, G, shape);
          const r = rotRef.current;
          const ry = home.ry + 360 * Math.round((r.ry - home.ry) / 360);
          rotRef.current = { rx: r.rx + (home.rx - r.rx) * 0.34, ry: r.ry + (ry - r.ry) * 0.34 };
          applyRot();
        }
      }
      if (moved) force();
      return;
    }

    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    rotRef.current.ry += (e.clientX - d.x) * 0.38;
    rotRef.current.rx = Math.max(-85, Math.min(85, rotRef.current.rx - (e.clientY - d.y) * 0.38));
    d.x = e.clientX; d.y = e.clientY;
    applyRot();
  }, [projector, state, G, cellPx, shape, applyRot, checkWin]);

  const onPointerUp = useCallback(() => {
    if (grabRef.current) { grabRef.current = null; setHeld(null); }
    dragRef.current = null;
  }, []);

  // ── Controls ───────────────────────────────────────────────────────────────
  // One door in and out of a board, so a level change can never leave the engine
  // state, the phase and a half-finished hint disagreeing about which level it is.
  const loadLevel = useCallback((n) => {
    const num = Math.max(1, Math.min(LEVEL_COUNT, n));
    setLevelNum(num);
    setState(createState(getLevel(num)));
    setPhase('playing');
    setHint(null);
    setHeld(null);
    grabRef.current = null;
  }, []);
  const goLevel = useCallback((n) => { sounds.tap(); loadLevel(n); }, [loadLevel]);
  const restart = useCallback(() => { sounds.tap(); loadLevel(levelNum); }, [loadLevel, levelNum]);
  const resetView = useCallback(() => {
    sounds.tap();
    rotRef.current = { rx: HOME_RX, ry: HOME_RY };
    applyRot(true);
  }, [applyRot]);

  /**
   * ✨ — show one creature that can be posted right now, and the route it would
   * take. The cube turns to the hole's face on a CSS transition (never rAF: a
   * hint that fires while the app is backgrounded must still land somewhere sane).
   */
  const showHint = useCallback(() => {
    if (phase !== 'playing') return;
    sounds.tap();
    const moves = postableMoves(state);
    if (!moves.length) return;
    const m = moves[0];
    setHint({ wormId: m.wormId, end: m.end, cells: m.path });
    const target = m.path[m.path.length - 1];
    const home = homeRotFor(target, G, shape);
    const cur = rotRef.current;
    rotRef.current = { rx: home.rx, ry: home.ry + 360 * Math.round((cur.ry - home.ry) / 360) };
    applyRot(true);
    setTimeout(() => setHint(null), 3200);
  }, [phase, state, G, shape, applyRot]);

  // ── Draw model ─────────────────────────────────────────────────────────────
  const bodyW = Math.max(6, cellPx * 0.58);
  // How far the shading is offset. One light direction (up-left) for all six
  // faces — per-face lighting would make the cube look like six pictures.
  const lift = Math.max(1.2, cellPx * 0.055);

  const draw = useMemo(() => {
    const byFace = Array.from({ length: 6 }, () => ({ bodies: [], welds: [], marks: [] }));

    for (const w of activeWorms(state)) {
      const { runs, welds } = faceRuns(w.cells, cellPx);
      const color = CHAMELEON_COLORS[w.color];
      const dim = hint && hint.wormId !== w.id ? 0.45 : 1;
      for (const r of runs) {
        if (r.pts.length < 2) {
          // A one-cell stub still has to be drawn, or the last body cell before a
          // creature is swallowed vanishes early.
          byFace[r.f].welds.push({ pt: r.pts[0], color, r: cellPx * 0.3, o: dim });
        } else {
          byFace[r.f].bodies.push({ d: toD(r.pts), color, o: dim, id: w.id });
        }
      }
      for (const wd of welds) byFace[wd.f].welds.push({ pt: wd.pt, color, r: cellPx * 0.3, o: dim });

      // Head (eyes) and tail (a soft tip), each on its own face.
      for (const end of [HEAD, TAIL]) {
        const c = endCell(w, end);
        const pt = [(c.u + 0.5) * cellPx, (c.v + 0.5) * cellPx];
        byFace[c.f].marks.push({
          kind: end, pt, color, heading: endHeading(w.cells, end), o: dim,
          held: !!held && held.wormId === w.id && held.end === end,
        });
      }
    }

    const hintRuns = hint ? faceRuns(hint.cells, cellPx) : null;
    return { byFace, hintRuns };
    // `tick` is the dependency that matters and the one a linter cannot see: the
    // engine state is mutated in place, so its identity never changes and this
    // counter is the only signal that the board moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, tick, cellPx, hint, held]);

  const remaining = activeWorms(state).length;
  const diff = level.diff;

  return (
    <div style={{
      position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column',
      background: BG_BY_DIFF[diff] || '#f4f4f7', color: INK,
      userSelect: 'none', WebkitUserSelect: 'none', overflow: 'hidden', zIndex: 10,
    }}>
      {/* ── HUD ── */}
      <div style={{ display: 'flex', alignItems: 'center', padding: '14px 16px 0', gap: 10 }}>
        <button onClick={() => onGameEnd && onGameEnd(1, 0)} aria-label="Exit" style={hudBtn}>←</button>
        <div style={{ flex: 1, textAlign: 'center' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <button onClick={() => goLevel(levelNum - 1)} style={navBtn} aria-label="Previous level">‹</button>
            <div>
              <div style={{ fontWeight: 800, fontSize: 18, letterSpacing: 0.3 }}>Level {level.id}</div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'capitalize', color: DIFF_COLORS[diff] }}>
                {diff}
              </div>
            </div>
            <button onClick={() => goLevel(levelNum + 1)} style={navBtn} aria-label="Next level">›</button>
          </div>
        </div>
        <div style={{
          display: 'flex', alignItems: 'center', gap: 5, background: '#fff',
          border: `2px solid ${INK}`, borderRadius: 12, padding: '5px 12px',
          fontWeight: 800, fontSize: 16, boxShadow: '0 2px 0 rgba(0,0,0,0.12)',
        }}>
          <span style={{ color: DIFF_COLORS[diff] }}>🦎</span>{remaining}
        </div>
      </div>

      {/* ── Scene ── */}
      <div
        ref={sceneRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{
          flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
          perspective: S * 3.6, touchAction: 'none', cursor: 'grab',
        }}
      >
        {shape === 'ball' ? (
          <ChameleonBallBoard
            state={state} level={level} G={G} cellPx={cellPx} size={S}
            rot={rotView} grab={held} hint={hint}
          />
        ) : (
        // NEVER wrap the cube in a sizing div — inside a flex child it collapses
        // to 0x0 and throws the whole board off-screen.
        <div ref={cubeRef} style={{
          width: S, height: S, position: 'relative', transformStyle: 'preserve-3d',
          transform: `rotateX(${HOME_RX}deg) rotateY(${HOME_RY}deg)`,
        }}>
          {FACES.map((face, f) => (
            <div
              key={f}
              ref={(el) => { faceRefs.current[f] = el; }}
              style={{
                position: 'absolute', inset: 0, transform: mat3d(face, S),
                background: 'rgba(253,252,248,0.93)', border: '1.5px solid #cfc7b8',
                pointerEvents: 'none', transition: 'opacity 120ms linear',
              }}
            >
              <svg width={S} height={S} viewBox={`0 0 ${S} ${S}`}
                style={{ display: 'block', overflow: 'hidden', pointerEvents: 'none' }}>
                {/* floor */}
                {Array.from({ length: G }, (_, u) => Array.from({ length: G }, (_, v) => {
                  const c = { f, u, v };
                  const k = ck(c);
                  if (level.holes.has(k) || level.rocks.has(k)) return null;
                  return (
                    <rect key={`${u},${v}`}
                      x={u * cellPx + 1.5} y={v * cellPx + 1.5}
                      width={cellPx - 3} height={cellPx - 3} rx={cellPx * 0.16}
                      fill="#F4EFE2" stroke="#DDD2BE" strokeWidth={1} />
                  );
                }))}

                {/* rocks */}
                {Array.from(level.rocks).map((k) => {
                  const [ff, uv] = k.split(':');
                  if (+ff !== f) return null;
                  const [u, v] = uv.split(',').map(Number);
                  return (
                    <rect key={k} x={u * cellPx + 3} y={v * cellPx + 3}
                      width={cellPx - 6} height={cellPx - 6} rx={cellPx * 0.22}
                      fill="#6B6257" stroke="#4C453C" strokeWidth={1.5} />
                  );
                })}

                {/* holes — a pit in the colour that may enter it */}
                {Array.from(level.holes).map(([k, color]) => {
                  const [ff, uv] = k.split(':');
                  if (+ff !== f) return null;
                  const [u, v] = uv.split(',').map(Number);
                  const cx = u * cellPx + cellPx / 2, cy = v * cellPx + cellPx / 2;
                  const wild = color === WILDCARD;
                  const base = CHAMELEON_COLORS[color];
                  return (
                    <g key={k}>
                      <circle cx={cx} cy={cy} r={cellPx * 0.44} fill={wild ? '#6B5540' : darken(base, 0.3)} />
                      <circle cx={cx} cy={cy} r={cellPx * 0.37} fill={wild ? '#C9C4B4' : base} />
                      <circle cx={cx} cy={cy} r={cellPx * 0.27} fill={wild ? '#2A2018' : darken(base, 0.62)} />
                      <ellipse cx={cx} cy={cy - cellPx * 0.13} rx={cellPx * 0.14} ry={cellPx * 0.05}
                        fill="#fff" opacity={0.18} />
                    </g>
                  );
                })}

                {/* the route ✨ found */}
                {draw.hintRuns && draw.hintRuns.runs.filter((r) => r.f === f && r.pts.length > 1).map((r, i) => (
                  <path key={`h${i}`} d={toD(r.pts)} fill="none" stroke="#2f8f52"
                    strokeWidth={Math.max(3, cellPx * 0.14)} strokeDasharray={`${cellPx * 0.22} ${cellPx * 0.2}`}
                    strokeLinecap="round" opacity={0.9} />
                ))}

                {/* creatures — built up in layers so a body reads as a round
                    animal lying on the surface rather than a strip of tape:
                    a cast shadow, a dark underside, the colour, segment ridges,
                    and a highlight where the light hits. Light is up-left on
                    every face, which is what keeps the six faces looking like
                    one lit object. */}
                {draw.byFace[f].bodies.map((b, i) => (
                  <path key={`s${i}`} d={b.d} fill="none" stroke="#2A2117" opacity={0.2 * b.o}
                    strokeWidth={bodyW} strokeLinecap="round" strokeLinejoin="round"
                    transform={`translate(${lift * 1.1} ${lift * 1.7})`} />
                ))}
                {draw.byFace[f].welds.map((w, i) => (
                  <circle key={`sw${i}`} cx={w.pt[0] + lift * 1.1} cy={w.pt[1] + lift * 1.7}
                    r={bodyW / 2} fill="#2A2117" opacity={0.2 * w.o} />
                ))}

                {draw.byFace[f].bodies.map((b, i) => (
                  <path key={`u${i}`} d={b.d} fill="none" stroke={darken(b.color, 0.46)} opacity={b.o}
                    strokeWidth={bodyW + lift * 1.6} strokeLinecap="round" strokeLinejoin="round" />
                ))}
                {draw.byFace[f].welds.map((w, i) => (
                  <circle key={`uw${i}`} cx={w.pt[0]} cy={w.pt[1]} r={(bodyW + lift * 1.6) / 2}
                    fill={darken(w.color, 0.46)} opacity={w.o} />
                ))}

                {draw.byFace[f].bodies.map((b, i) => (
                  <path key={`b${i}`} d={b.d} fill="none" stroke={b.color} opacity={b.o}
                    strokeWidth={bodyW} strokeLinecap="round" strokeLinejoin="round" />
                ))}
                {draw.byFace[f].welds.map((w, i) => (
                  <circle key={`w${i}`} cx={w.pt[0]} cy={w.pt[1]} r={bodyW / 2}
                    fill={w.color} opacity={w.o} />
                ))}

                {/* Scale ridges. Kept faint and widely spaced on purpose: at full
                    strength the dashes cross a bent body from both directions at
                    once and the creature reads as plaid fabric. */}
                {draw.byFace[f].bodies.map((b, i) => (
                  <path key={`r${i}`} d={b.d} fill="none" stroke={darken(b.color, 0.34)}
                    opacity={0.24 * b.o} strokeWidth={bodyW * 0.8} strokeLinecap="butt"
                    strokeDasharray={`${Math.max(1, cellPx * 0.04)} ${Math.max(5, cellPx * 0.3)}`} />
                ))}

                {draw.byFace[f].bodies.map((b, i) => (
                  <path key={`h${i}`} d={b.d} fill="none" stroke={lighten(b.color, 0.5)}
                    opacity={0.5 * b.o} strokeWidth={bodyW * 0.3} strokeLinecap="round"
                    transform={`translate(${-lift * 0.7} ${-lift * 0.9})`} />
                ))}
                {draw.byFace[f].welds.map((w, i) => (
                  <circle key={`hw${i}`} cx={w.pt[0] - lift * 0.7} cy={w.pt[1] - lift * 0.9}
                    r={bodyW * 0.15} fill={lighten(w.color, 0.5)} opacity={0.5 * w.o} />
                ))}
                {draw.byFace[f].marks.map((m, i) => {
                  const [dx, dy] = m.heading;
                  const px = -dy, py = dx;                 // perpendicular, for the eyes
                  const r = bodyW / 2;
                  const X = m.pt[0], Y = m.pt[1];
                  if (m.kind === TAIL) {
                    // Three shrinking beads past the last cell taper the tail off,
                    // which a single round stroke cap cannot do.
                    return (
                      <g key={`m${i}`} opacity={m.o}>
                        {/* Drawn in three passes — all the shadows, then all the
                            undersides, then all the colour. Per-bead layering
                            paints each outline over the previous bead and the
                            tail comes out as concentric rings, not a taper. */}
                        {TAIL_BEADS.map(([rr, off], k) => (
                          <circle key={`ts${k}`} cx={X - dx * r * off + lift * 1.1}
                            cy={Y - dy * r * off + lift * 1.7} r={r * rr} fill="#2A2117" opacity={0.2} />
                        ))}
                        {TAIL_BEADS.map(([rr, off], k) => (
                          <circle key={`tu${k}`} cx={X - dx * r * off} cy={Y - dy * r * off}
                            r={r * rr + lift * 0.8} fill={darken(m.color, 0.46)} />
                        ))}
                        {TAIL_BEADS.map(([rr, off], k) => (
                          <circle key={`tb${k}`} cx={X - dx * r * off} cy={Y - dy * r * off}
                            r={r * rr} fill={m.color} />
                        ))}
                        <circle cx={X - lift * 0.6} cy={Y - lift * 0.8} r={r * 0.34}
                          fill={lighten(m.color, 0.5)} opacity={0.45} />
                        {m.held && <circle cx={X} cy={Y} r={r * 1.6} fill="none"
                          stroke={INK} strokeWidth={2.5} opacity={0.85} />}
                      </g>
                    );
                  }
                  return (
                    <g key={`m${i}`} opacity={m.o}>
                      <circle cx={X + lift * 1.2} cy={Y + lift * 1.9} r={r * 1.2} fill="#2A2117" opacity={0.22} />
                      <circle cx={X} cy={Y} r={r * 1.2 + lift * 0.9} fill={darken(m.color, 0.46)} />
                      <circle cx={X} cy={Y} r={r * 1.2} fill={m.color} />
                      {/* the lit crown of the head, offset toward the light */}
                      <circle cx={X - lift * 0.9} cy={Y - lift * 1.2} r={r * 0.86}
                        fill={lighten(m.color, 0.42)} opacity={0.5} />
                      {[1, -1].map((sgn) => (
                        <g key={sgn}>
                          <circle cx={X + px * r * 0.6 * sgn} cy={Y + py * r * 0.6 * sgn}
                            r={r * 0.52} fill={darken(m.color, 0.35)} />
                          <circle cx={X + px * r * 0.6 * sgn} cy={Y + py * r * 0.6 * sgn}
                            r={r * 0.42} fill="#fff" />
                          <circle cx={X + px * r * 0.6 * sgn + dx * r * 0.17}
                            cy={Y + py * r * 0.6 * sgn + dy * r * 0.17}
                            r={r * 0.22} fill="#17130E" />
                          <circle cx={X + px * r * 0.6 * sgn - lift * 0.5} cy={Y + py * r * 0.6 * sgn - lift * 0.6}
                            r={r * 0.1} fill="#fff" />
                        </g>
                      ))}
                      {m.held && <circle cx={X} cy={Y} r={r * 1.8} fill="none"
                        stroke={INK} strokeWidth={2.5} opacity={0.85} />}
                    </g>
                  );
                })}
              </svg>
            </div>
          ))}
        </div>
        )}
      </div>

      {/* ── Footer ── */}
      <div style={{ padding: '0 18px 20px', display: 'flex', alignItems: 'flex-end', gap: 8 }}>
        <button onClick={showHint} aria-label="Hint" style={{ ...hudBtn, fontSize: 17 }}>✨</button>
        <button
          onClick={() => { sounds.tap(); setShape((v) => (v === 'cube' ? 'ball' : 'cube')); }}
          aria-label={shape === 'cube' ? 'Switch to ball' : 'Switch to cube'}
          title={shape === 'cube' ? 'Play it on a ball' : 'Play it on a cube'}
          style={{ ...hudBtn, fontSize: 17 }}
        >{shape === 'cube' ? '🔴' : '🧊'}</button>
        <div style={{ flex: 1, textAlign: 'center', fontSize: 13, fontWeight: 600, color: '#6b6b76', minHeight: 22 }}>
          {phase === 'playing' ? (HINTS[levelNum] || '') : ''}
        </div>
        <button onClick={restart} aria-label="Restart" style={{ ...hudBtn, fontSize: 17 }}>↺</button>
        <button onClick={resetView} aria-label="Reset view" style={{ ...hudBtn, fontSize: 17 }}>⟲</button>
      </div>

      {/* ── Overlay ── */}
      {phase === 'won' && (
        <div style={{
          position: 'absolute', inset: 0, display: 'flex', alignItems: 'center',
          justifyContent: 'center', background: 'rgba(250,250,252,0.72)',
          backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)',
        }}>
          <div style={{
            background: '#fff', borderRadius: 22, padding: '28px 34px', textAlign: 'center',
            border: `2.5px solid ${INK}`, boxShadow: '0 6px 0 rgba(0,0,0,0.15)', minWidth: 240,
          }}>
            <div style={{ fontSize: 40, marginBottom: 6 }}>🦎</div>
            <div style={{ fontWeight: 800, fontSize: 22, marginBottom: 4 }}>Level {level.id} clear!</div>
            <div style={{ fontSize: 13, color: '#82828c', marginBottom: 18 }}>
              {levelNum >= LEVEL_COUNT ? 'That was the last one — the cube is empty.' : 'Every chameleon is home.'}
            </div>
            {levelNum < LEVEL_COUNT
              ? <button onClick={() => goLevel(levelNum + 1)} style={bigBtn(DIFF_COLORS[diff])}>Next level →</button>
              : <button onClick={() => onGameEnd && onGameEnd(1, 0)} style={bigBtn('#3aa76d')}>Finish 🏁</button>}
          </div>
        </div>
      )}
    </div>
  );
}

const hudBtn = {
  width: 38, height: 38, borderRadius: 12, border: '2px solid #26262e',
  background: '#fff', fontSize: 19, fontWeight: 800, color: '#26262e',
  cursor: 'pointer', boxShadow: '0 2px 0 rgba(0,0,0,0.12)', lineHeight: 1,
};
const navBtn = {
  width: 26, height: 26, borderRadius: 8, border: '1.5px solid #c9c9d4',
  background: '#fff', fontSize: 15, fontWeight: 800, color: '#82828c',
  cursor: 'pointer', lineHeight: 1, padding: 0,
};
const bigBtn = (bg) => ({
  padding: '13px 30px', borderRadius: 14, border: '2.5px solid #26262e',
  background: bg, color: '#fff', fontWeight: 800, fontSize: 17,
  cursor: 'pointer', boxShadow: '0 4px 0 rgba(0,0,0,0.2)',
});
