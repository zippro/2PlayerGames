'use client';

/**
 * JigSort — picture-sort puzzle. DRAG pieces (and fused blocks) to rebuild a
 * scrambled photo. Pieces that are correct relative neighbours fuse into a rigid
 * block (shared border vanishes) and drag together; dropping a block SWAPS it
 * with the region it lands on, displacing those pieces into the vacated cells.
 * Completing a puzzle reveals the finished artwork.
 *
 * Engine lives in lib/jigsortCore.js. Levels come from the bundled Pack 1
 * (lib/jigsortLevels.js); later packs will stream via lib/jigsortPacks.js.
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { sounds, vibrate } from '@/lib/sounds';
import { getLevel, resolveImg, TOTAL_LEVELS } from '@/lib/jigsortPacks';
import {
  makeBoard,
  isSolved,
  tileBgPosition,
  hintMove,
  blockOf,
  mergedRight,
  mergedDown,
  mergeBonds,
  tryMoveBlock,
} from '@/lib/jigsortCore';
import JigSortReveal from './JigSortReveal';
import JigSortMenu from './JigSortMenu';
import { fetchDaily, latestDaily, markDailyDone } from '@/lib/jigsortDaily';
import { addArrows, XP_REWARDS } from '@/lib/leagueSystem';
import JigSortLeague from './JigSortLeague';
import { BulbIcon, Star } from './jigsort/icons';

const PROGRESS_KEY = 'jigsort-progress';
const START_HINTS = 5;
const SET_SIZE = 4;
const REWARD_HINTS = 3;
const GRID_LINE = 'rgba(228,214,186,0.5)';

// Pseudo "like" count that grows with level — flavour, like the reference's 1.4M→2M.
function likeCount(levelId) {
  const m = 1.2 + levelId * 0.062 + ((levelId * 37) % 11) * 0.006;
  return `${m.toFixed(2)}M`;
}

function loadProgress() {
  try {
    const d = JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}');
    return { current: d.current || 0, completed: Array.isArray(d.completed) ? d.completed : [], hints: d.hints };
  } catch {
    return { current: 0, completed: [], hints: undefined };
  }
}
function saveProgress(p) {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(p));
  } catch {}
}

export default function JigSort() {
  const [idx, setIdx] = useState(0);
  const [board, setBoard] = useState([]);
  const [phase, setPhase] = useState('loading'); // loading | playing | reveal | done
  const [hints, setHints] = useState(START_HINTS);
  const [completed, setCompleted] = useState([]);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [level, setLevel] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [leagueOpen, setLeagueOpen] = useState(false);
  const [cbAssist, setCbAssist] = useState(false);
  const [dailyDate, setDailyDate] = useState(null);

  // drag state
  const [dragCells, setDragCells] = useState(null); // Set<cell> being dragged
  const [dragOffset, setDragOffset] = useState({ dx: 0, dy: 0 });
  const dragRef = useRef(null); // { cells:Set, sx, sy, board }
  const offsetRef = useRef({ dx: 0, dy: 0 });

  // sparkle on new fusions
  const [spark, setSpark] = useState(null); // { key, cells:[] }

  const wrapRef = useRef(null);
  const boardElRef = useRef(null);
  const canvasRef = useRef(null);
  const imgRef = useRef(null);
  const lqipRef = useRef(null);
  const [boardPx, setBoardPx] = useState({ w: 320, h: 320 });

  // Load a level by index — pulls its pack (bundled Pack 1, or streamed) on demand.
  const loadLevel = useCallback(async (i) => {
    if (i < 0 || i >= TOTAL_LEVELS) {
      setPhase('done');
      return;
    }
    setPhase('loading');
    const lv = await getLevel(i);
    if (!lv) {
      setPhase('done');
      return;
    }
    setIdx(i);
    setLevel(lv);
    setBoard(makeBoard(lv.gridW, lv.gridH, lv.seed, lv.fixed || []));
    setDragCells(null);
    setSpark(null);
    setPhase('playing');
    // getLevel() prefetches the next pack on its own once we near the end of this one.
  }, []);

  // Daily Puzzle: load a dated one-off (explicit date, else today, else newest).
  const loadDaily = useCallback(async (explicit) => {
    setMenuOpen(false);
    let date = explicit || null;
    let lv = date ? await fetchDaily(date) : null;
    if (!lv) {
      date = new Date().toISOString().slice(0, 10);
      lv = await fetchDaily(date);
    }
    if (!lv) {
      date = await latestDaily();
      lv = date ? await fetchDaily(date) : null;
    }
    if (!lv) return;
    setDailyDate(date);
    setLevel({ ...lv, id: 0 });
    setBoard(makeBoard(lv.gridW, lv.gridH, lv.seed, lv.fixed || []));
    setDragCells(null);
    setSpark(null);
    setPhase('playing');
  }, []);

  const exitDaily = useCallback(() => {
    setDailyDate(null);
    loadLevel(idx);
  }, [idx, loadLevel]);

  // mount: restore progress
  useEffect(() => {
    const p = loadProgress();
    setCompleted(p.completed);
    if (typeof p.hints === 'number') setHints(p.hints);
    try {
      setCbAssist(JSON.parse(localStorage.getItem('2pg_settings') || '{}').colorblind === true);
    } catch {}
    loadLevel(Math.min(p.current, TOTAL_LEVELS - 1));
  }, [loadLevel]);

  // preload full image (and LQIP placeholder) into refs for the canvas renderer
  useEffect(() => {
    if (!level) return;
    setImgLoaded(false);
    imgRef.current = null;
    if (level.lqip) {
      const lq = new window.Image();
      lq.src = level.lqip;
      lqipRef.current = lq;
    }
    const im = new window.Image();
    im.onload = () => {
      imgRef.current = im;
      setImgLoaded(true);
    };
    im.src = resolveImg(level.img);
    return () => {
      im.onload = null;
    };
  }, [level?.img, level?.lqip]);

  // ── canvas board renderer — one surface, so fused tiles have NO inter-tile seam ──
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !level || phase !== 'playing' || !boardPx.w) return;
    const gw = level.gridW, gh = level.gridH;
    const cw = boardPx.w / gw, ch = boardPx.h / gh;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    cv.width = Math.round(boardPx.w * dpr);
    cv.height = Math.round(boardPx.h * dpr);
    cv.style.width = boardPx.w + 'px';
    cv.style.height = boardPx.h + 'px';
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    const img =
      imgLoaded && imgRef.current && imgRef.current.complete
        ? imgRef.current
        : lqipRef.current && lqipRef.current.complete
          ? lqipRef.current
          : null;
    ctx.fillStyle = '#1c1b22';
    ctx.fillRect(0, 0, boardPx.w, boardPx.h);
    if (!img) return;
    const sw = img.naturalWidth / gw, sh = img.naturalHeight / gh;
    const gap = Math.max(1, Math.round(Math.min(cw, ch) * 0.006)); // space between loose tiles
    const radius = Math.max(1, Math.round(Math.min(cw, ch) * 0.02)); // small rounded corners
    const BORDER = 'rgba(224,206,168,0.78)'; // warm gold/tan — matches frame + reference
    const drag = dragCells;

    // A side is "fused" (seamless, no border/gap) only when this cell AND the neighbour
    // are correct relative neighbours AND on the same layer (both static, or both in the dragged block).
    const fusedOf = (cell) => {
      const col = cell % gw, row = Math.floor(cell / gw);
      const same = (a, b) => !!(drag && drag.has(a)) === !!(drag && drag.has(b));
      return {
        l: col > 0 && mergedRight(board, cell - 1, gw) && same(cell - 1, cell),
        r: col < gw - 1 && mergedRight(board, cell, gw) && same(cell + 1, cell),
        t: row > 0 && mergedDown(board, cell - gw, gw) && same(cell - gw, cell),
        b: row < gh - 1 && mergedDown(board, cell, gw) && same(cell + gw, cell),
      };
    };

    const tilePath = (col, row, f, tctx = ctx) => {
      const xL = col * cw + (f.l ? 0 : gap), xR = (col + 1) * cw - (f.r ? 0 : gap);
      const yT = row * ch + (f.t ? 0 : gap), yB = (row + 1) * ch - (f.b ? 0 : gap);
      const rTL = !f.t && !f.l ? radius : 0, rTR = !f.t && !f.r ? radius : 0;
      const rBR = !f.b && !f.r ? radius : 0, rBL = !f.b && !f.l ? radius : 0;
      tctx.beginPath();
      tctx.moveTo(xL + rTL, yT);
      tctx.lineTo(xR - rTR, yT); rTR ? tctx.arcTo(xR, yT, xR, yT + rTR, rTR) : tctx.lineTo(xR, yT);
      tctx.lineTo(xR, yB - rBR); rBR ? tctx.arcTo(xR, yB, xR - rBR, yB, rBR) : tctx.lineTo(xR, yB);
      tctx.lineTo(xL + rBL, yB); rBL ? tctx.arcTo(xL, yB, xL, yB - rBL, rBL) : tctx.lineTo(xL, yB);
      tctx.lineTo(xL, yT + rTL); rTL ? tctx.arcTo(xL, yT, xL + rTL, yT, rTL) : tctx.lineTo(xL, yT);
      tctx.closePath();
      return { xL, xR, yT, yB, rTL, rTR, rBR, rBL };
    };

    // Stroke a thin border ONLY along the non-fused edges (with arcs at free corners).
    const strokeBorder = (f, g, tctx = ctx) => {
      const { xL, xR, yT, yB, rTL, rTR, rBR, rBL } = g;
      tctx.beginPath();
      if (!f.t) { tctx.moveTo(xL + rTL, yT); tctx.lineTo(xR - rTR, yT); if (rTR) tctx.arcTo(xR, yT, xR, yT + rTR, rTR); }
      if (!f.r) { tctx.moveTo(xR, yT + rTR); tctx.lineTo(xR, yB - rBR); if (rBR) tctx.arcTo(xR, yB, xR - rBR, yB, rBR); }
      if (!f.b) { tctx.moveTo(xR - rBR, yB); tctx.lineTo(xL + rBL, yB); if (rBL) tctx.arcTo(xL, yB, xL, yB - rBL, rBL); }
      if (!f.l) { tctx.moveTo(xL, yB - rBL); tctx.lineTo(xL, yT + rTL); if (rTL) tctx.arcTo(xL, yT, xL + rTL, yT, rTL); }
      tctx.lineWidth = 1;
      tctx.strokeStyle = BORDER;
      tctx.lineJoin = 'round';
      tctx.lineCap = 'round';
      tctx.stroke();
    };

    const drawTile = (cell, tctx = ctx) => {
      const p = board[cell];
      const hc = p % gw, hr = Math.floor(p / gw);
      const col = cell % gw, row = Math.floor(cell / gw);
      const f = fusedOf(cell);
      tctx.save();
      const g = tilePath(col, row, f, tctx);
      tctx.clip();
      tctx.drawImage(img, hc * sw, hr * sh, sw, sh, col * cw, row * ch, cw, ch);
      tctx.restore();
      strokeBorder(f, g, tctx);
    };

    for (let cell = 0; cell < board.length; cell++) if (!(drag && drag.has(cell))) drawTile(cell);

    // dragged block on top: render the whole block to an offscreen bitmap ONCE (its tiles
    // are integer-aligned there, so fused edges are perfectly seamless), then lift + pop
    // that single bitmap. Scaling/offsetting one bitmap can't open the sub-pixel gaps that
    // scaling many separately-clipped tiles by 1.05 used to expose between fused pieces.
    if (drag && drag.size) {
      const cells = [...drag];
      let minc = gw, minr = gh, maxc = 0, maxr = 0;
      cells.forEach((c) => {
        const cl = c % gw, rw = Math.floor(c / gw);
        minc = Math.min(minc, cl); maxc = Math.max(maxc, cl);
        minr = Math.min(minr, rw); maxr = Math.max(maxr, rw);
      });
      const bx = minc * cw, by = minr * ch;
      const bw = (maxc - minc + 1) * cw, bh = (maxr - minr + 1) * ch;

      // offscreen surface at device resolution; map board coords so the block lands at (0,0)
      const oc = document.createElement('canvas');
      oc.width = Math.max(1, Math.round(bw * dpr));
      oc.height = Math.max(1, Math.round(bh * dpr));
      const octx = oc.getContext('2d');
      octx.setTransform(dpr, 0, 0, dpr, -bx * dpr, -by * dpr);
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'high';
      cells.forEach((cell) => drawTile(cell, octx));

      const ccx = bx + bw / 2, ccy = by + bh / 2;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 8;
      ctx.translate(dragOffset.dx, dragOffset.dy);
      ctx.translate(ccx, ccy);
      ctx.scale(1.05, 1.05);
      ctx.translate(-ccx, -ccy);
      ctx.drawImage(oc, bx, by, bw, bh);
      ctx.restore();
    }
    // colorblind assist: target-position numbers
    if (cbAssist) {
      ctx.font = '800 12px sans-serif';
      ctx.textBaseline = 'top';
      for (let cell = 0; cell < board.length; cell++) {
        const t = String(board[cell] + 1);
        const tx = (cell % gw) * cw + gap + 3, ty = Math.floor(cell / gw) * ch + gap + 2;
        ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.strokeText(t, tx, ty);
        ctx.fillStyle = '#fff'; ctx.fillText(t, tx, ty);
      }
    }
  }, [board, dragCells, dragOffset, boardPx, imgLoaded, cbAssist, level, phase]);

  // fit board to available space (after the board mounts)
  useEffect(() => {
    if (!level || phase !== 'playing') return;
    const el = wrapRef.current;
    if (!el) return;
    let raf = 0;
    const fit = () => {
      const maxW = el.clientWidth;
      const maxH = el.clientHeight;
      if (maxW < 10 || maxH < 10) {
        raf = requestAnimationFrame(fit);
        return;
      }
      const cell = Math.max(24, Math.floor(Math.min((maxW * 0.97) / level.gridW, (maxH * 0.97) / level.gridH)));
      setBoardPx({ w: cell * level.gridW, h: cell * level.gridH });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [level?.gridW, level?.gridH, phase]);

  const win = useCallback(() => {
    setPhase('reveal');
    setDragCells(null);
    sounds.win();
    vibrate([40, 30, 60]);
    if (dailyDate) markDailyDone(dailyDate);
    else setCompleted((prev) => Array.from(new Set([...prev, level.id])));
    addArrows(dailyDate ? XP_REWARDS.DAILY_CHALLENGE : XP_REWARDS.LEVEL_COMPLETE); // weekly league score
  }, [level, dailyDate]);

  // Apply a resolved board: detect new fusions (sparkle), play sound, check win.
  const applyMove = useCallback(
    (prevBoard, nb, gridW) => {
      const before = mergeBonds(prevBoard, gridW, nb.length / gridW);
      const after = mergeBonds(nb, gridW, nb.length / gridW);
      // A genuinely NEW lock = a fused bond (piece p—p+1) that did not exist before. Keying bonds
      // by piece id (not cell) makes this relocation-proof: dragging an already-locked block re-keys
      // nothing new, so no false trigger; and a move that forms a new bond still registers even if
      // it breaks a bond elsewhere (tryMoveBlock scatters displaced pieces) — no false negative.
      const newBonds = [...after].filter((k) => !before.has(k));
      const newLock = newBonds.length > 0;
      const sparkCells = new Set();
      for (const k of newBonds) {
        const p = parseInt(k.slice(1), 10);
        const cell = nb.indexOf(p);          // where that piece now sits
        if (cell < 0) continue;
        sparkCells.add(cell);
        sparkCells.add(k[0] === 'R' ? cell + 1 : cell + gridW);
      }
      setBoard(nb);
      if (newLock) {
        sounds.put();          // a new tile just locked into place
        setSpark((s) => ({ key: (s?.key || 0) + 1, cells: [...sparkCells] }));
        vibrate(20);
      }
      if (isSolved(nb)) win();
    },
    [win],
  );

  // ── drag lifecycle ──
  const startDrag = useCallback(
    (e, cell) => {
      if (phase !== 'playing' || dragRef.current || !level) return;
      e.preventDefault();
      sounds.swipe();          // touched a tile
      const cells = new Set(blockOf(board, level.gridW, level.gridH, cell));
      dragRef.current = {
        cells,
        sx: e.clientX,
        sy: e.clientY,
        board,
        gridW: level.gridW,
        gridH: level.gridH,
        pointerId: e.pointerId,
      };
      offsetRef.current = { dx: 0, dy: 0 };
      setDragCells(cells);
      setDragOffset({ dx: 0, dy: 0 });
    },
    [phase, level, board],
  );

  useEffect(() => {
    if (!dragCells) return;
    let rafId = null;
    const move = (e) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      offsetRef.current = { dx: e.clientX - d.sx, dy: e.clientY - d.sy };
      // coalesce pointer moves to one redraw per frame (smooth on mobile)
      if (rafId == null) rafId = requestAnimationFrame(() => { rafId = null; setDragOffset(offsetRef.current); });
    };
    const up = (e) => {
      const d = dragRef.current;
      if (!d || e.pointerId !== d.pointerId) return;
      dragRef.current = null;
      setDragCells(null);
      setDragOffset({ dx: 0, dy: 0 });
      const cellW = boardPx.w / d.gridW;
      const cellH = boardPx.h / d.gridH;
      const dCol = Math.round(offsetRef.current.dx / cellW);
      const dRow = Math.round(offsetRef.current.dy / cellH);
      if (!dCol && !dRow) return;
      // board cannot change mid-drag (hint/restart/new-drag are guarded), so the
      // snapshot d.board is still the live board here.
      const nb = tryMoveBlock(d.board, d.gridW, d.gridH, [...d.cells], dCol, dRow);
      if (nb) applyMove(d.board, nb, d.gridW);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      if (rafId != null) cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [dragCells, boardPx, applyMove]);

  const useHint = useCallback(() => {
    if (phase !== 'playing' || hints <= 0 || dragRef.current || !level) return;
    sounds.tap();
    const gw = level.gridW;
    const gh = level.gridH;
    // Prefer a LEGAL move: drag a loose (block-of-one) misplaced piece to its home.
    let from = -1;
    let to = -1;
    for (let t = 0; t < board.length; t++) {
      if (board[t] === t) continue;
      const f = board.indexOf(t);
      if (f >= 0 && blockOf(board, gw, gh, f).length === 1) {
        from = f;
        to = t;
        break;
      }
    }
    let nb = null;
    if (from >= 0) {
      nb = tryMoveBlock(board, gw, gh, [from], (to % gw) - (from % gw), Math.floor(to / gw) - Math.floor(from / gw));
    }
    if (!nb) {
      // rare fallback (no loose misplaced piece): basic swap toward solved
      const mv = hintMove(board);
      if (!mv) return;
      nb = board.slice();
      [nb[mv.from], nb[mv.to]] = [nb[mv.to], nb[mv.from]];
    }
    setHints((h) => h - 1);
    applyMove(board, nb, gw);
  }, [phase, hints, level, board, applyMove]);

  const next = useCallback(() => {
    sounds.tap();
    const ni = idx + 1;
    if (ni >= TOTAL_LEVELS) {
      setPhase('done');
      return;
    }
    loadLevel(ni);
  }, [idx, loadLevel]);

  // claim the end-of-set reward (mult=2 = rewarded-ad double), then continue.
  const claim = useCallback(
    (mult) => {
      sounds.tap();
      setHints((h) => h + REWARD_HINTS * mult);
      next();
    },
    [next],
  );

  // clear sparkle shortly after
  useEffect(() => {
    if (!spark) return;
    const t = setTimeout(() => setSpark(null), 600);
    return () => clearTimeout(t);
  }, [spark]);

  // single source of truth for persistence — avoids save-ordering races.
  // On the reveal/done screen we resume at the NEXT level so a reload doesn't replay it.
  useEffect(() => {
    if (phase === 'loading') return;
    const resume = !dailyDate && (phase === 'reveal' || phase === 'done') ? Math.min(idx + 1, TOTAL_LEVELS - 1) : idx;
    saveProgress({ current: resume, completed, hints });
  }, [idx, phase, completed, hints, dailyDate]);

  if (!level || phase === 'loading') {
    return <div style={S.loading}>LOADING…</div>;
  }

  const { gridW, gridH } = level;
  const src = imgLoaded ? resolveImg(level.img) : level.lqip;
  const cellW = boardPx.w / gridW;
  const cellH = boardPx.h / gridH;

  const completedCount = completed.length;
  const withinSet = ((completedCount - 1 + SET_SIZE) % SET_SIZE) + 1;
  const setComplete = completedCount > 0 && completedCount % SET_SIZE === 0;
  const isLast = idx + 1 >= TOTAL_LEVELS;
  const nextLabel = dailyDate ? 'Done' : isLast ? 'Finish' : `Level ${idx + 2}`;

  return (
    <div style={S.root}>
      <div style={S.header}>
        <div style={S.levelChip}>
          {dailyDate ? 'Daily' : `Level ${level.id}`}
          <span style={S.diff}>· {dailyDate ? dailyDate.slice(5) : level.difficulty}</span>
        </div>
        <button
          className="js-tap"
          style={S.menuBtn}
          onClick={() => {
            sounds.tap();
            setMenuOpen(true);
          }}
          aria-label="Menu"
        >
          ☰
        </button>
      </div>

      <div ref={wrapRef} style={S.boardArea}>
        <div
          ref={boardElRef}
          style={{
            ...S.board,
            width: boardPx.w,
            height: boardPx.h,
            touchAction: 'none',
          }}
        >
          <canvas
            ref={canvasRef}
            className="js-board-canvas"
            onPointerDown={(e) => {
              if (phase !== 'playing' || dragRef.current || !level) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const cw2 = boardPx.w / gridW, ch2 = boardPx.h / gridH;
              const col = Math.floor((e.clientX - rect.left) / cw2);
              const row = Math.floor((e.clientY - rect.top) / ch2);
              if (col < 0 || col >= gridW || row < 0 || row >= gridH) return;
              startDrag(e, row * gridW + col);
            }}
            style={{ display: 'block', width: boardPx.w, height: boardPx.h, touchAction: 'none', cursor: 'grab' }}
          />

          {/* fusion sparkles */}
          {spark &&
            spark.cells.map((c, i) => (
              <span
                key={`${spark.key}-${i}`}
                style={{
                  position: 'absolute',
                  left: (c % gridW) * cellW + cellW / 2 - 7,
                  top: Math.floor(c / gridW) * cellH + cellH / 2 - 7,
                  width: 14,
                  height: 14,
                  pointerEvents: 'none',
                  zIndex: 60,
                  animation: 'jsSpark 0.6s ease-out forwards',
                }}
              >
                <Star />
              </span>
            ))}
        </div>
      </div>

      {/* hint tray */}
      <div style={S.tray}>
        <button
          id="js-restart"
          className="js-tap"
          onClick={() => {
            if (dragRef.current) return;
            sounds.tap();
            loadLevel(idx);
          }}
          style={S.smallBtn}
          aria-label="Restart"
        >
          ↺
        </button>
        <button id="js-hint" className="js-tap" onClick={useHint} style={S.hintBtn} aria-label="Hint" disabled={hints <= 0}>
          <BulbIcon size={34} />
          <span style={S.hintBadge}>{hints}</span>
        </button>
        <div style={S.smallBtn} aria-hidden />
      </div>

      {phase === 'reveal' && (
        <JigSortReveal
          imgSrc={resolveImg(level.img)}
          levelId={level.id}
          grid={`${level.gridW}×${level.gridH}`}
          difficulty={level.difficulty}
          likeStr={likeCount(level.id)}
          withinSet={withinSet}
          setSize={SET_SIZE}
          hints={hints}
          rewardHints={REWARD_HINTS}
          setComplete={dailyDate ? false : setComplete}
          nextLabel={nextLabel}
          onContinue={dailyDate ? exitDaily : next}
          onClaim={claim}
        />
      )}

      {phase === 'done' && (
        <div style={S.revealOverlay}>
          <div style={S.revealCard}>
            <div style={S.revealTitle}>More puzzles coming soon!</div>
            <div style={{ ...S.revealTitle, fontSize: 16, opacity: 0.7, marginTop: 8 }}>
              You finished all {TOTAL_LEVELS} levels.
            </div>
            <button id="js-replay" onClick={() => { sounds.tap(); loadLevel(0); }} style={S.nextBtn}>
              Replay from Start
            </button>
          </div>
        </div>
      )}

      <JigSortMenu
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        onDaily={() => loadDaily()}
        onLeague={() => {
          setMenuOpen(false);
          setLeagueOpen(true);
        }}
        onSkip={dailyDate ? exitDaily : next}
        onRestart={dailyDate ? () => loadDaily(dailyDate) : () => loadLevel(idx)}
        onPrefsChange={(p) => setCbAssist(p.colorblind === true)}
      />

      <JigSortLeague open={leagueOpen} onClose={() => setLeagueOpen(false)} />
    </div>
  );
}

const S = {
  loading: {
    height: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'rgba(255,255,255,0.5)',
    fontFamily: 'var(--font-display)',
    letterSpacing: 2,
  },
  root: {
    position: 'relative',
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    background: '#23222b',
    color: '#fff',
    overflow: 'hidden',
    // mobile hardening: no text selection, callout, or scroll chaining during drags
    userSelect: 'none',
    WebkitUserSelect: 'none',
    WebkitTouchCallout: 'none',
    WebkitTapHighlightColor: 'transparent',
    overscrollBehavior: 'contain',
    touchAction: 'manipulation',
  },
  header: { display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px 4px' },
  levelChip: { fontFamily: 'var(--font-display)', fontSize: 18, whiteSpace: 'nowrap' },
  diff: { fontSize: 12, opacity: 0.6, marginLeft: 4, fontFamily: 'var(--font-body)' },
  menuBtn: {
    marginLeft: 'auto',
    width: 40,
    height: 40,
    borderRadius: 12,
    border: '1px solid rgba(255,255,255,0.12)',
    background: 'rgba(255,255,255,0.06)',
    color: '#fff',
    fontSize: 18,
    cursor: 'pointer',
  },
  cbNum: {
    position: 'absolute',
    top: 2,
    left: 4,
    fontSize: 11,
    fontWeight: 800,
    color: '#fff',
    textShadow: '0 0 3px #000, 0 0 3px #000',
    pointerEvents: 'none',
  },
  progressWrap: {
    position: 'relative',
    flex: 1,
    height: 22,
    borderRadius: 11,
    background: 'rgba(0,0,0,0.35)',
    overflow: 'hidden',
  },
  progressFill: {
    position: 'absolute',
    inset: 0,
    right: 'auto',
    background: 'linear-gradient(90deg,#34D058,#22c55e)',
    transition: 'width 0.35s ease',
  },
  progressText: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 12,
    fontWeight: 800,
    textShadow: '0 1px 2px rgba(0,0,0,0.5)',
  },
  boardArea: {
    flex: 1,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 0,
    overflow: 'hidden',
    padding: 8,
  },
  board: {
    position: 'relative',
    display: 'grid',
    boxSizing: 'content-box', // grid area = exactly cell×grid (whole px) so fused tiles have no sub-pixel seam
    borderRadius: 12,
    overflow: 'hidden',
    border: '3px solid rgba(222,206,176,0.85)',
    boxShadow: '0 12px 40px rgba(0,0,0,0.55)',
    background: '#1c1b22',
  },
  tray: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    padding: '10px 26px max(14px, env(safe-area-inset-bottom))',
  },
  smallBtn: {
    width: 48,
    height: 48,
    borderRadius: 14,
    border: '1px solid rgba(255,255,255,0.12)',
    background: 'rgba(255,255,255,0.06)',
    color: '#fff',
    fontSize: 20,
    cursor: 'pointer',
  },
  hintBtn: {
    position: 'relative',
    width: 72,
    height: 72,
    borderRadius: '50%',
    border: '3px solid rgba(216,196,158,0.4)',
    background: 'radial-gradient(circle at 50% 38%, #3c3d49, #2a2a34)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    boxShadow: '0 6px 16px rgba(0,0,0,0.4)',
  },
  hintBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 24,
    height: 24,
    padding: '0 5px',
    borderRadius: 12,
    background: '#2563eb',
    color: '#fff',
    fontSize: 13,
    fontWeight: 800,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: '2px solid #23222b',
  },
  revealOverlay: {
    position: 'absolute',
    inset: 0,
    background: 'rgba(0,0,0,0.78)',
    backdropFilter: 'blur(6px)',
    WebkitBackdropFilter: 'blur(6px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    zIndex: 80,
  },
  revealCard: {
    width: '100%',
    maxWidth: 360,
    background: 'linear-gradient(180deg,#2a2440,#1c1830)',
    borderRadius: 24,
    padding: 22,
    textAlign: 'center',
    border: '1px solid rgba(255,255,255,0.1)',
    boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
    animation: 'jsPop 0.3s ease',
  },
  revealTitle: { fontFamily: 'var(--font-display)', fontSize: 24, color: '#fff' },
  frame: {
    marginTop: 16,
    borderRadius: 16,
    overflow: 'hidden',
    border: '4px solid #fff',
    boxShadow: '0 10px 30px rgba(0,0,0,0.5)',
  },
  revealImg: { display: 'block', width: '100%', height: 'auto' },
  social: { display: 'flex', justifyContent: 'center', gap: 12, marginTop: 16 },
  socialBtn: {
    height: 44,
    padding: '0 16px',
    borderRadius: 22,
    border: '1px solid rgba(255,255,255,0.14)',
    background: 'rgba(255,255,255,0.07)',
    color: '#fff',
    fontSize: 16,
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  socialCount: { fontSize: 13, fontWeight: 700, opacity: 0.85 },
  nextBtn: {
    marginTop: 18,
    width: '100%',
    height: 56,
    borderRadius: 18,
    border: 'none',
    background: 'linear-gradient(135deg,#FFB830,#FF8A3D)',
    color: '#fff',
    fontFamily: 'var(--font-display)',
    fontSize: 20,
    letterSpacing: 1,
    cursor: 'pointer',
    boxShadow: '0 8px 22px rgba(255,138,61,0.45)',
  },
};
