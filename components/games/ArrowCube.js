'use client';
/**
 * Arrow Cube — the Arrow puzzle rebuilt on the surface of a rotatable 3D cube.
 *
 * Rendering: six face divs positioned with matrix3d (columns = the face's
 * eu/ev/n bases from arrowCubeCore, so logic coords and pixels never drift).
 * Arrows are SVG polylines per face; a body that wraps an edge is split into
 * per-face runs that meet exactly at the cube edge. Tap = launch: the whole
 * body slides forward along its own path, straightens onto the tip face's
 * plane and flies off (the flight ray is tangent to that face, so drawing it
 * as an off-viewBox extension of the tip face's SVG is 3D-correct for free).
 *
 * Escape animations are imperative (rAF + setAttribute on dedicated path
 * elements) so 60fps never touches React state.
 */
import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { sounds, vibrate } from '@/lib/sounds';
import { FACES, expandArrow, checkEscape } from '@/lib/arrowCubeCore';
import { LEVELS, getLevel } from '@/lib/arrowCubeLevels';

const PROGRESS_KEY = 'arrow-cube-progress';
const MAX_HEARTS = 3;
const INK = '#26262e';
const RED = '#e23b3b';
const HOME_RX = -26, HOME_RY = -36;

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const dir2 = (d, face) => [dot(d, face.eu), dot(d, face.ev)];

// ─── Track: the arrow's body polyline + flight extension, per-face ───
function buildTrack(arrow, G, cellPx) {
  const { cells, tip } = expandArrow(arrow, G);
  const C = (c) => [(c.u + 0.5) * cellPx, (c.v + 0.5) * cellPx];
  const segs = [];
  const folds = []; // {f, pt} on BOTH faces of each fold — welded visually
  let total = 0;
  const push = (f, p0, p1) => {
    const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    segs.push({ f, p0, p1, s0: total, s1: total + len });
    total += len;
  };
  for (let i = 1; i < cells.length; i++) {
    const prev = cells[i - 1], cur = cells[i];
    if (cur.f === prev.f) {
      push(cur.f, C(prev), C(cur));
    } else {
      // Fold: pre-fold step dir is the new face's normal; post-fold dir is
      // minus the old face's normal. Both half-steps meet at the cube edge.
      const d2p = dir2(FACES[cur.f].n, FACES[prev.f]);
      const nA = FACES[prev.f].n;
      const d2c = dir2([-nA[0], -nA[1], -nA[2]], FACES[cur.f]);
      const a = C(prev), b = C(cur);
      const exitEnd = [a[0] + 0.5 * cellPx * d2p[0], a[1] + 0.5 * cellPx * d2p[1]];
      const recvStart = [b[0] - 0.5 * cellPx * d2c[0], b[1] - 0.5 * cellPx * d2c[1]];
      push(prev.f, a, exitEnd);
      push(cur.f, recvStart, b);
      folds.push({ f: prev.f, pt: exitEnd }, { f: cur.f, pt: recvStart });
    }
  }
  const bodyLen = total;
  const d2t = dir2(tip.d, FACES[tip.f]);
  const tipPt = C(cells[cells.length - 1]);
  const extLen = cellPx * (G * 2 + 10);
  push(tip.f, tipPt, [tipPt[0] + d2t[0] * extLen, tipPt[1] + d2t[1] * extLen]);
  return { segs, folds, total, bodyLen, tipFace: tip.f };
}

// Sample the body window [a,b] of a track into per-face polyline runs.
function sampleWindow(track, a, b) {
  const runs = [];
  a = Math.max(a, 0); b = Math.min(b, track.total);
  if (b <= a) return runs;
  for (const seg of track.segs) {
    if (seg.s1 <= a || seg.s0 >= b) continue;
    const len = seg.s1 - seg.s0;
    const t0 = (Math.max(a, seg.s0) - seg.s0) / len;
    const t1 = (Math.min(b, seg.s1) - seg.s0) / len;
    const P = (t) => [
      seg.p0[0] + (seg.p1[0] - seg.p0[0]) * t,
      seg.p0[1] + (seg.p1[1] - seg.p0[1]) * t,
    ];
    const last = runs[runs.length - 1];
    if (last && last.f === seg.f) last.pts.push(P(t1));
    else runs.push({ f: seg.f, pts: [P(t0), P(t1)] });
  }
  return runs;
}

const runsToD = (runs) => {
  const byFace = new Map();
  for (const r of runs) {
    const d = 'M' + r.pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L');
    byFace.set(r.f, (byFace.get(r.f) || '') + d);
  }
  return byFace;
};

// Position + unit direction at arc position s (for the arrowhead).
function pointAt(track, s) {
  s = Math.min(Math.max(s, 0), track.total - 0.001);
  for (const seg of track.segs) {
    if (s >= seg.s0 && s <= seg.s1) {
      const len = seg.s1 - seg.s0;
      const t = (s - seg.s0) / len;
      return {
        f: seg.f,
        pt: [seg.p0[0] + (seg.p1[0] - seg.p0[0]) * t, seg.p0[1] + (seg.p1[1] - seg.p0[1]) * t],
        dir: [(seg.p1[0] - seg.p0[0]) / len, (seg.p1[1] - seg.p0[1]) / len],
      };
    }
  }
  return null;
}

const headD = (pt, dir, size) => {
  const [dx, dy] = dir;
  const l = [pt[0] - size * (dx * 0.9 - dy * 0.75), pt[1] - size * (dy * 0.9 + dx * 0.75)];
  const r = [pt[0] - size * (dx * 0.9 + dy * 0.75), pt[1] - size * (dy * 0.9 - dx * 0.75)];
  return `M${l[0].toFixed(1)} ${l[1].toFixed(1)}L${pt[0].toFixed(1)} ${pt[1].toFixed(1)}L${r[0].toFixed(1)} ${r[1].toFixed(1)}`;
};

const mat3d = (face, S) => {
  const { eu, ev, n } = face;
  const h = S / 2;
  return `matrix3d(${eu[0]},${eu[1]},${eu[2]},0,${ev[0]},${ev[1]},${ev[2]},0,${n[0]},${n[1]},${n[2]},0,${n[0] * h},${n[1] * h},${n[2] * h},1)`;
};

const loadProgress = () => {
  try { return JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}').level || 1; }
  catch { return 1; }
};
const saveProgress = (level) => {
  try {
    const cur = loadProgress();
    if (level > cur) localStorage.setItem(PROGRESS_KEY, JSON.stringify({ level }));
  } catch {}
};

const DIFF_COLORS = { easy: '#3aa76d', medium: '#3b82d6', hard: '#e23b3b' };
const BG_BY_DIFF = { easy: '#f4f4f7', medium: '#eef2f9', hard: '#fbeff1' };

const HINTS = {
  1: 'Tap the arrow to set it free!',
  2: 'Blocked arrows can’t fly — find the right order.',
  3: 'Arrows can bend over the cube’s edges.',
  5: 'Drag anywhere to spin the cube — arrows hide on every side!',
};

export default function ArrowCube({ onGameEnd }) {
  const [levelNum, setLevelNum] = useState(1);
  const [arrows, setArrows] = useState([]);          // logical (still on board)
  const [animatingIds, setAnimatingIds] = useState(() => new Set()); // hidden in static layer
  const [hearts, setHearts] = useState(MAX_HEARTS);
  const [phase, setPhase] = useState('playing');     // playing | won | failed
  const [cubePx, setCubePx] = useState(300);

  const level = useMemo(() => getLevel(levelNum), [levelNum]);
  const G = level.grid;
  const cellPx = cubePx / G;

  const sceneRef = useRef(null);
  const cubeRef = useRef(null);
  const faceFxRefs = useRef([]);                     // fx <g> element per face
  const rotRef = useRef({ rx: HOME_RX, ry: HOME_RY });
  const dragRef = useRef(null);
  const pendingAnims = useRef(0);
  const fxLive = useRef(new Set());                  // in-flight animation records
  const arrowsRef = useRef(arrows);
  arrowsRef.current = arrows;
  const heartsRef = useRef(hearts);
  heartsRef.current = hearts;

  // ── Mount: restore progress, size the cube ──
  useEffect(() => {
    setLevelNum(loadProgress());
    const size = () => {
      const s = Math.min(340, Math.floor(Math.min(window.innerWidth * 0.72, window.innerHeight * 0.4)));
      setCubePx(Math.max(220, s));
    };
    size();
    window.addEventListener('resize', size);
    return () => window.removeEventListener('resize', size);
  }, []);

  const applyRot = useCallback(() => {
    if (cubeRef.current) {
      const { rx, ry } = rotRef.current;
      cubeRef.current.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
    }
  }, []);

  // Kill every in-flight fly/bounce animation and scrub the fx layers.
  // Without this, an interrupted rAF chain (hidden pane, level jump mid-flight)
  // leaves half-flown arrow paths frozen in the air next to the cube.
  const clearFx = useCallback(() => {
    for (const rec of fxLive.current) {
      rec.done = true;
      if (rec.raf) cancelAnimationFrame(rec.raf);
      if (rec.to) clearTimeout(rec.to);
    }
    fxLive.current.clear();
    pendingAnims.current = 0;
    for (const g of faceFxRefs.current) {
      if (g) while (g.firstChild) g.removeChild(g.firstChild);
    }
  }, []);

  // ── Level load: reset board + intro spin ──
  useEffect(() => {
    clearFx();
    setArrows(level.arrows.map((a) => ({ ...a })));
    setAnimatingIds(new Set());
    setHearts(MAX_HEARTS);
    setPhase('playing');
    rotRef.current = { rx: HOME_RX, ry: HOME_RY - 46 };
    applyRot();
    const t0 = performance.now();
    let raf;
    const spin = (now) => {
      const t = Math.min(1, (now - t0) / 750);
      const e = 1 - Math.pow(1 - t, 3);
      rotRef.current.ry = HOME_RY - 46 * (1 - e);
      applyRot();
      if (t < 1) raf = requestAnimationFrame(spin);
    };
    raf = requestAnimationFrame(spin);
    return () => { cancelAnimationFrame(raf); clearFx(); };
  }, [level, applyRot, clearFx]);

  // ── Static geometry for all idle arrows, grouped per face ──
  const staticByFace = useMemo(() => {
    const byFace = Array.from({ length: 6 }, () => []);
    for (const a of arrows) {
      const track = buildTrack(a, G, cellPx);
      const bodyD = runsToD(sampleWindow(track, 0, track.bodyLen));
      const head = pointAt(track, track.bodyLen - 0.001);
      for (const [f, d] of bodyD) {
        byFace[f].push({
          id: a.id, d, color: a.c ? RED : INK,
          headD: head && head.f === f ? headD(head.pt, head.dir, cellPx * 0.42) : null,
          welds: track.folds.filter((w) => w.f === f).map((w) => w.pt),
        });
      }
      if (head && !bodyD.has(head.f)) {
        byFace[head.f].push({ id: a.id, d: '', color: a.c ? RED : INK, headD: headD(head.pt, head.dir, cellPx * 0.42), welds: [] });
      }
    }
    return byFace;
  }, [arrows, G, cellPx]);

  // ── Imperative fly-off / bounce animation ──
  const animate = useCallback((arrow, escape) => {
    const track = buildTrack(arrow, G, cellPx);
    const color = arrow.c ? RED : INK;
    const w = Math.max(5, cellPx * 0.3);
    const touched = [...new Set(track.segs.map((s) => s.f))];
    const els = new Map();
    for (const f of touched) {
      const g = faceFxRefs.current[f];
      if (!g) continue;
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke', escape.free ? color : RED);
      p.setAttribute('stroke-width', w);
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
      g.appendChild(p);
      els.set(f, p);
    }
    const headEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    headEl.setAttribute('fill', 'none');
    headEl.setAttribute('stroke', escape.free ? color : RED);
    headEl.setAttribute('stroke-width', w);
    headEl.setAttribute('stroke-linecap', 'round');
    headEl.setAttribute('stroke-linejoin', 'round');
    faceFxRefs.current[track.tipFace]?.appendChild(headEl);

    const draw = (b, fade = 1) => {
      const byFace = runsToD(sampleWindow(track, b - track.bodyLen, b));
      for (const [f, el] of els) {
        el.setAttribute('d', byFace.get(f) || '');
        el.setAttribute('opacity', fade);
      }
      const h = pointAt(track, b);
      if (h) {
        headEl.setAttribute('d', headD(h.pt, h.dir, cellPx * 0.42));
        headEl.setAttribute('opacity', fade);
      }
    };

    // Lifecycle record: finish() is idempotent and also fired by a timeout
    // fallback, so a stalled rAF chain (hidden pane, backgrounded tab) can
    // never strand a half-flown arrow in the air.
    const rec = { done: false, raf: 0, to: 0 };
    fxLive.current.add(rec);
    pendingAnims.current++;
    const finish = (onDone) => {
      if (rec.done) return;
      rec.done = true;
      if (rec.raf) cancelAnimationFrame(rec.raf);
      if (rec.to) clearTimeout(rec.to);
      fxLive.current.delete(rec);
      for (const el of els.values()) el.remove();
      headEl.remove();
      pendingAnims.current = Math.max(0, pendingAnims.current - 1);
      onDone && onDone();
    };

    const t0 = performance.now();
    if (escape.free) {
      sounds.ignis();
      const dist = track.total; // tail fully exits exactly at t=1
      const dur = Math.max(420, Math.min(720, dist * 0.55));
      const onDone = () => {
        if (arrowsRef.current.length === 0 && pendingAnims.current === 0) {
          saveProgress(levelNum + 1);
          sounds.score();
          setTimeout(() => { setPhase('won'); sounds.win(); vibrate([40, 30, 60]); }, 350);
        } else {
          sounds.pop();
        }
      };
      const tick = (now) => {
        if (rec.done) return;
        const t = Math.min(1, (now - t0) / dur);
        const e = t * t * (1.7 - 0.7 * t); // ease-in-ish
        draw(track.bodyLen + dist * e, t > 0.82 ? 1 - (t - 0.82) / 0.18 : 1);
        if (t < 1) rec.raf = requestAnimationFrame(tick);
        else finish(onDone);
      };
      rec.to = setTimeout(() => finish(onDone), dur + 600);
      rec.raf = requestAnimationFrame(tick);
    } else {
      sounds.miss();
      vibrate(40);
      const amp = (escape.dist + 0.45) * cellPx;
      const dur = 420;
      const onDone = () => {
        setAnimatingIds((prev) => { const s = new Set(prev); s.delete(arrow.id); return s; });
        if (heartsRef.current <= 0) setTimeout(() => { setPhase('failed'); sounds.lose(); }, 250);
      };
      const tick = (now) => {
        if (rec.done) return;
        const t = Math.min(1, (now - t0) / dur);
        draw(track.bodyLen + amp * Math.sin(Math.PI * t));
        if (t < 1) rec.raf = requestAnimationFrame(tick);
        else finish(onDone);
      };
      rec.to = setTimeout(() => finish(onDone), dur + 600);
      rec.raf = requestAnimationFrame(tick);
    }
  }, [G, cellPx, levelNum]);

  const fireArrow = useCallback((id) => {
    if (phase !== 'playing') return;
    const cur = arrowsRef.current;
    const arrow = cur.find((a) => a.id === id);
    if (!arrow || animatingIds.has(id)) return;
    const esc = checkEscape(arrow, cur, G);
    if (esc.free) {
      setArrows(cur.filter((a) => a.id !== id));
      animate(arrow, esc);
    } else {
      setAnimatingIds((prev) => new Set(prev).add(id));
      if (levelNum >= 6) setHearts((h) => Math.max(0, h - 1));
      animate(arrow, esc);
    }
  }, [phase, animatingIds, G, animate, levelNum]);

  // ── Pointer: drag rotates, small-movement tap fires ──
  const onPointerDown = useCallback((e) => {
    dragRef.current = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
  }, []);
  const onPointerMove = useCallback((e) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 7) return;
    d.moved = true;
    rotRef.current.ry += dx * 0.38;
    rotRef.current.rx = Math.max(-85, Math.min(85, rotRef.current.rx - dy * 0.38));
    d.x = e.clientX; d.y = e.clientY;
    applyRot();
  }, [applyRot]);
  const onPointerUp = useCallback((e) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d || d.moved) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const hit = el && el.closest ? el.closest('[data-arrow-id]') : null;
    if (hit) fireArrow(hit.getAttribute('data-arrow-id'));
  }, [fireArrow]);

  const nextLevel = useCallback(() => {
    sounds.tap();
    setLevelNum((n) => Math.min(LEVELS.length, n + 1));
  }, []);
  const retry = useCallback(() => {
    sounds.tap();
    clearFx();
    setArrows(level.arrows.map((a) => ({ ...a })));
    setAnimatingIds(new Set());
    setHearts(MAX_HEARTS);
    setPhase('playing');
  }, [level, clearFx]);
  const jumpLevel = useCallback((delta) => {
    sounds.tap();
    setLevelNum((n) => Math.max(1, Math.min(LEVELS.length, n + delta)));
  }, []);
  const resetView = useCallback(() => {
    sounds.tap();
    rotRef.current = { rx: HOME_RX, ry: HOME_RY };
    applyRot();
  }, [applyRot]);

  const remaining = arrows.length;
  const heartsOn = levelNum >= 6;
  const hint = HINTS[levelNum];
  const S = cubePx;

  return (
    <div style={{
      position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column',
      background: BG_BY_DIFF[level.diff] || '#f4f4f7', color: INK,
      userSelect: 'none', WebkitUserSelect: 'none', overflow: 'hidden', zIndex: 10,
    }}>
      {/* ── HUD ── */}
      <div style={{ display: 'flex', alignItems: 'center', padding: '14px 16px 0', gap: 10 }}>
        <button onClick={() => onGameEnd && onGameEnd(1, 0)} aria-label="Exit"
          style={hudBtn}>←</button>
        <div style={{ flex: 1, textAlign: 'center' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <button onClick={() => jumpLevel(-1)} style={navBtn} aria-label="Previous level">‹</button>
            <div>
              <div style={{ fontWeight: 800, fontSize: 18, letterSpacing: 0.3 }}>Level {level.id}</div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'capitalize', color: DIFF_COLORS[level.diff] }}>
                {level.diff}
              </div>
            </div>
            <button onClick={() => jumpLevel(1)} style={navBtn} aria-label="Next level">›</button>
          </div>
        </div>
        <div style={{
          display: 'flex', alignItems: 'center', gap: 5, background: '#fff',
          border: `2px solid ${INK}`, borderRadius: 12, padding: '5px 12px',
          fontWeight: 800, fontSize: 16, boxShadow: '0 2px 0 rgba(0,0,0,0.12)',
        }}>
          <span style={{ color: DIFF_COLORS[level.diff] }}>↑</span>{remaining}
        </div>
      </div>

      {/* ── Hearts ── */}
      <div style={{ height: 26, textAlign: 'center', marginTop: 6 }}>
        {heartsOn && Array.from({ length: MAX_HEARTS }, (_, i) => (
          <span key={i} style={{
            fontSize: 18, margin: '0 3px',
            filter: i < hearts ? 'none' : 'grayscale(1) opacity(0.35)',
            transition: 'filter 0.25s',
          }}>❤️</span>
        ))}
      </div>

      {/* ── Scene ── */}
      <div
        ref={sceneRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        style={{
          flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
          perspective: S * 3.6, touchAction: 'none', cursor: 'grab',
        }}
      >
        <div ref={cubeRef} style={{
          width: S, height: S, position: 'relative',
          transformStyle: 'preserve-3d',
          transform: `rotateX(${HOME_RX}deg) rotateY(${HOME_RY}deg)`,
        }}>
          {/* faint wireframe so the far silhouette reads through */}
          {FACES.map((face, f) => (
            <div key={`w${f}`} style={{
              position: 'absolute', inset: 0, transform: mat3d(face, S),
              border: '1.5px solid #d4d4de', opacity: 0.55, pointerEvents: 'none',
            }} />
          ))}
          {FACES.map((face, f) => (
            <div key={f} style={{
              position: 'absolute', inset: 0, transform: mat3d(face, S),
              background: 'rgba(253,253,255,0.94)',
              border: '1.5px solid #c9c9d4',
              backfaceVisibility: 'hidden',
              pointerEvents: 'none',
              backgroundImage: 'radial-gradient(circle, #e4e4ec 1px, transparent 1.2px)',
              backgroundSize: `${cellPx}px ${cellPx}px`,
              backgroundPosition: `${cellPx / 2}px ${cellPx / 2}px`,
            }}>
              <svg width={S} height={S} viewBox={`0 0 ${S} ${S}`}
                style={{ overflow: 'visible', display: 'block', pointerEvents: 'none' }}>
                {/* static arrows on this face */}
                {staticByFace[f].map((p) => !animatingIds.has(p.id) && (
                  <g key={p.id}>
                    {p.d && <path d={p.d} fill="none" stroke={p.color}
                      strokeWidth={Math.max(5, cellPx * 0.3)} strokeLinecap="round" strokeLinejoin="round" />}
                    {/* weld dots pin fold corners to the edge on both faces */}
                    {p.welds && p.welds.map((w, wi) => (
                      <circle key={wi} cx={w[0]} cy={w[1]} r={Math.max(5, cellPx * 0.3) / 2} fill={p.color} />
                    ))}
                    {p.headD && <path d={p.headD} fill="none" stroke={p.color}
                      strokeWidth={Math.max(5, cellPx * 0.3)} strokeLinecap="round" strokeLinejoin="round" />}
                    {p.d && <path d={p.d} data-arrow-id={p.id} fill="none" stroke="rgba(0,0,0,0)"
                      strokeWidth={cellPx * 0.85} strokeLinecap="round"
                      style={{ pointerEvents: 'stroke', cursor: 'pointer' }} />}
                  </g>
                ))}
                {/* fx layer for flying/bouncing arrows */}
                <g ref={(el) => { faceFxRefs.current[f] = el; }} />
              </svg>
            </div>
          ))}
        </div>
      </div>

      {/* ── Footer ── */}
      <div style={{ padding: '0 18px 20px', display: 'flex', alignItems: 'flex-end' }}>
        <div style={{ flex: 1, textAlign: 'center', fontSize: 14, fontWeight: 600, color: '#6b6b76', minHeight: 22 }}>
          {phase === 'playing' ? (hint || '') : ''}
        </div>
        <button onClick={resetView} aria-label="Reset view" style={{ ...hudBtn, fontSize: 17 }}>⟲</button>
      </div>

      {/* ── Overlays ── */}
      {phase !== 'playing' && (
        <div style={{
          position: 'absolute', inset: 0, display: 'flex', alignItems: 'center',
          justifyContent: 'center', background: 'rgba(250,250,252,0.72)',
          backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)',
        }}>
          <div style={{
            background: '#fff', borderRadius: 22, padding: '28px 34px', textAlign: 'center',
            border: `2.5px solid ${INK}`, boxShadow: '0 6px 0 rgba(0,0,0,0.15)', minWidth: 240,
          }}>
            <div style={{ fontSize: 40, marginBottom: 6 }}>{phase === 'won' ? '🎉' : '💔'}</div>
            <div style={{ fontWeight: 800, fontSize: 22, marginBottom: 4 }}>
              {phase === 'won' ? `Level ${level.id} clear!` : 'Out of hearts!'}
            </div>
            <div style={{ fontSize: 13, color: '#82828c', marginBottom: 18 }}>
              {phase === 'won'
                ? (levelNum >= LEVELS.length ? 'That was the last one — you beat the cube!' : 'The cube is empty. Onwards!')
                : 'Watch which way each arrow points.'}
            </div>
            {phase === 'won' && levelNum < LEVELS.length && (
              <button onClick={nextLevel} style={bigBtn(DIFF_COLORS[level.diff])}>Next level →</button>
            )}
            {phase === 'won' && levelNum >= LEVELS.length && (
              <button onClick={() => onGameEnd && onGameEnd(1, 0)} style={bigBtn('#3aa76d')}>Finish 🏁</button>
            )}
            {phase === 'failed' && (
              <button onClick={retry} style={bigBtn(RED)}>Try again</button>
            )}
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
