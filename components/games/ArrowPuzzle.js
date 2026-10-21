'use client';

import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { sounds, vibrate } from '@/lib/sounds';
import { LEVELS, getEscapableIds, getEscapeDir, getArrowCells, solve, getLegalMoves, getBlockerDistance, getDifficulty } from '@/lib/arrowLevels';
import { hasDailyChallenge, fetchDailyChallenge, CHALLENGE_MONTHS, loadDailyProgress, saveDailyProgress } from '@/lib/dailyChallenges';
import { FLAGS, renderFlag, loadProfile, saveProfile } from '@/lib/leagueProfile';
import { LEAGUE_TIERS, getCurrentWeekId, getWeekTimeRemaining, loadLeagueData, saveLeagueData, addArrows, getLeaderboard } from '@/lib/leagueSystem';

// ─── Constants ───
const PROGRESS_KEY = 'arrow-escape-progress';
const MAX_HEARTS = 3;
const STARTING_HINTS = 3;

// ─── Theme system ───
const THEMES = {
  light: {
    bg: '#F4F1FA',
    fg: '#1a1a2e',
    cardBg: 'rgba(255,255,255,0.85)',
    cardBorder: 'rgba(0,0,0,0.08)',
    subtle: 'rgba(0,0,0,0.03)',
    subtleBorder: 'rgba(0,0,0,0.06)',
    muted: '#6b6b80',
    divider: 'rgba(0,0,0,0.10)',
    dotColor: 'rgba(0,0,0,0.20)',
    buttonBg: 'rgba(74,108,247,0.08)',
    progressBg: 'rgba(0,0,0,0.08)',
    progressFill: 'rgba(74,108,247,0.25)',
    completedBg: 'rgba(80,200,120,0.08)',
    completedBorder: 'rgba(80,200,120,0.30)',
    lockedBg: 'rgba(0,0,0,0.03)',
    lockedBorder: 'rgba(0,0,0,0.06)',
    winTextShadow: '0 2px 20px rgba(75,108,247,0.4), 0 0 40px rgba(123,94,247,0.3)',
    recordCardBg: 'linear-gradient(135deg, rgba(245,240,235,0.95) 0%, rgba(240,235,228,0.9) 100%)',
    recordCardText: '#2d2b3a',
    navInactive: '#8e8ea0',
    sectionTitle: '#5B4CC4',
  },
  dark: {
    bg: '#0f0f1a',
    fg: '#e8e6f0',
    cardBg: 'rgba(26,26,46,0.85)',
    cardBorder: 'rgba(255,255,255,0.08)',
    subtle: 'rgba(255,255,255,0.04)',
    subtleBorder: 'rgba(255,255,255,0.06)',
    muted: '#8e8ea0',
    divider: 'rgba(255,255,255,0.10)',
    dotColor: 'rgba(255,255,255,0.15)',
    buttonBg: 'rgba(255,255,255,0.08)',
    progressBg: 'rgba(255,255,255,0.08)',
    progressFill: 'rgba(255,255,255,0.2)',
    completedBg: 'rgba(80,200,120,0.10)',
    completedBorder: 'rgba(80,200,120,0.30)',
    lockedBg: 'rgba(255,255,255,0.03)',
    lockedBorder: 'rgba(255,255,255,0.05)',
    winTextShadow: '0 2px 30px rgba(75,108,247,0.6), 0 0 60px rgba(123,94,247,0.4)',
    recordCardBg: 'linear-gradient(135deg, rgba(30,30,52,0.95) 0%, rgba(24,24,42,0.9) 100%)',
    recordCardText: '#fff',
    navInactive: '#666680',
    sectionTitle: '#7B5EF7',
  },
};
const THEME_KEY = 'arrow-puzzle-theme';

const ARROW_BLOCKED = '#E74C3C';
const ARROW_HINT = '#FFD700';

// ─── Animation timing constants ───
const EXTRACT_DURATION_MS = 1200;
const INTRO_DURATION_MS = 1000;
const BLOCKED_FLY_MS = 150;
const BLOCKED_PAUSE_MS = 60;
const BLOCKED_RETRACT_MS = 120;
const SHAKE_DURATION_MS = 600;
const HINT_DURATION_MS = 2500;
const CLUE_IDLE_MS = 4000;
const SNAKE_HEAD_SPEED = 1.3;  // head leads by 30%
const SNAKE_TAIL_SPEED = 0.7;  // tail lags by 30%
const GAP = 0.05;              // cell gap at arrow ends (small = longer arrows, covers dots)
const BLOCKER_GAP = 0.3;       // gap before blocker in blocked animation

// ─── Confetti launcher (imperative DOM — persists across React phase changes) ───
function launchConfetti() {
  // Inject keyframes if not already
  if (!document.getElementById('confetti-burst-style')) {
    const style = document.createElement('style');
    style.id = 'confetti-burst-style';
    style.textContent = `
      @keyframes confettiBurstUp {
        0% { opacity: 1; }
        100% { opacity: 0.8; }
      }
    `;
    document.head.appendChild(style);
  }

  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:9999;overflow:hidden;perspective:800px';
  document.body.appendChild(container);

  const colors = ['#FF6B6B','#4ECDC4','#FFE66D','#7B5EF7','#FF8A5C','#50C878','#4A6CF7','#FF4081','#00E5FF','#FFB800'];
  const particles = [];
  const GRAVITY = 350; // px/s²

  for (let i = 0; i < 210; i++) {
    const side = i < 105 ? 'left' : 'right';
    const angle = side === 'left'
      ? (-30 - Math.random() * 60) * (Math.PI / 180)
      : (-90 - Math.random() * 60) * (Math.PI / 180);
    const power = 300 + Math.random() * 400;
    const startXpx = side === 'left'
      ? window.innerWidth * (0.03 + Math.random() * 0.08)
      : window.innerWidth * (0.89 + Math.random() * 0.08);
    const startYpx = window.innerHeight * (0.92 + Math.random() * 0.08);

    const el = document.createElement('div');
    const size = 5 + Math.random() * 8;
    const shape = Math.random() > 0.35 ? 'rect' : 'circle';
    el.style.cssText = `
      position:absolute;left:${startXpx}px;top:${startYpx}px;
      width:${size}px;height:${shape === 'rect' ? size * 1.6 : size}px;
      border-radius:${shape === 'circle' ? '50%' : '2px'};
      background:${colors[Math.floor(Math.random() * colors.length)]};
      transform-style:preserve-3d;opacity:0;will-change:transform,opacity;
    `;
    container.appendChild(el);

    particles.push({
      el,
      x: startXpx, y: startYpx,
      vx: Math.cos(angle) * power,
      vy: Math.sin(angle) * power,
      rx: 0, ry: 0, rz: 0,
      rxSpeed: 200 + Math.random() * 400,
      rySpeed: 200 + Math.random() * 400,
      rzSpeed: 100 + Math.random() * 300,
      delay: Math.random() * 0.3,
      started: false,
      opacity: 1,
    });
  }

  const startTime = performance.now();
  let lastTime = startTime;
  let rafId;

  function tick(now) {
    const elapsed = (now - startTime) / 1000;
    const dt = Math.min((now - lastTime) / 1000, 0.05); // real dt, capped at 50ms
    lastTime = now;
    let anyAlive = false;

    for (const p of particles) {
      if (elapsed < p.delay) { anyAlive = true; continue; }
      if (!p.started) { p.started = true; p.el.style.opacity = '1'; }

      const t = elapsed - p.delay;
      p.vy += GRAVITY * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= (1 - 0.5 * dt); // air resistance

      p.rx += p.rxSpeed * dt;
      p.ry += p.rySpeed * dt;
      p.rz += p.rzSpeed * dt;

      // Fade out: short display then fade
      if (t > 3.5) p.opacity = Math.max(0, 1 - (t - 3.5) / 1.5);

      if (p.y > window.innerHeight + 100 || p.opacity <= 0) {
        p.el.style.display = 'none';
        continue;
      }

      anyAlive = true;
      p.el.style.transform = `translate3d(${p.x - parseFloat(p.el.style.left)}px,${p.y - parseFloat(p.el.style.top)}px,0) rotateX(${p.rx}deg) rotateY(${p.ry}deg) rotateZ(${p.rz}deg)`;
      p.el.style.opacity = String(p.opacity);
    }

    if (anyAlive) {
      rafId = requestAnimationFrame(tick);
    } else {
      container.remove();
    }
  }

  rafId = requestAnimationFrame(tick);

  // Safety cleanup
  setTimeout(() => {
    cancelAnimationFrame(rafId);
    container.remove();
  }, 12000);
}

// ─── Persistence ───
function loadProgress() {
  try {
    const d = localStorage.getItem(PROGRESS_KEY);
    return d ? JSON.parse(d) : { completed: {}, unlocked: 1, hints: STARTING_HINTS };
  } catch { return { completed: {}, unlocked: 1, hints: STARTING_HINTS }; }
}
function saveProgress(p) {
  try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(p)); } catch {}
}


// ─── Build SVG path for arrow body ───
// Points are in grid coordinates; maps to grid DOT positions (x*cs, y*cs)
function buildArrowPath(points, cs, radius) {
  if (points.length < 2) return '';
  const r = Math.min(radius, cs * 0.3);
  const px = points.map(([x, y]) => [x * cs, y * cs]);

  if (px.length === 2) {
    return `M ${px[0][0]} ${px[0][1]} L ${px[1][0]} ${px[1][1]}`;
  }

  let d = `M ${px[0][0]} ${px[0][1]}`;
  for (let i = 1; i < px.length - 1; i++) {
    const prev = px[i - 1], curr = px[i], next = px[i + 1];
    const dx1 = curr[0] - prev[0], dy1 = curr[1] - prev[1];
    const dx2 = next[0] - curr[0], dy2 = next[1] - curr[1];
    const len1 = Math.sqrt(dx1 * dx1 + dy1 * dy1);
    const len2 = Math.sqrt(dx2 * dx2 + dy2 * dy2);
    const rr = Math.min(r, len1 / 2, len2 / 2);
    const bx = curr[0] - (dx1 / len1) * rr;
    const by = curr[1] - (dy1 / len1) * rr;
    const ax = curr[0] + (dx2 / len2) * rr;
    const ay = curr[1] + (dy2 / len2) * rr;
    d += ` L ${bx} ${by} Q ${curr[0]} ${curr[1]} ${ax} ${ay}`;
  }
  d += ` L ${px[px.length - 1][0]} ${px[px.length - 1][1]}`;
  return d;
}

// ─── Path geometry helpers for snake animation ───
function polylineLength(pts) {
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    total += Math.sqrt(dx * dx + dy * dy);
  }
  return total;
}

function slicePolyline(pts, startDist, endDist) {
  if (startDist >= endDist) return [];
  const result = [];
  let cumDist = 0;
  let started = false;
  for (let i = 0; i < pts.length - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dy = pts[i + 1][1] - pts[i][1];
    const segLen = Math.sqrt(dx * dx + dy * dy);
    if (segLen === 0) continue;
    const segEnd = cumDist + segLen;
    if (!started && segEnd > startDist) {
      const t = Math.max(0, (startDist - cumDist) / segLen);
      result.push([pts[i][0] + dx * t, pts[i][1] + dy * t]);
      started = true;
    }
    if (started) {
      if (segEnd >= endDist) {
        const t = Math.min(1, (endDist - cumDist) / segLen);
        result.push([pts[i][0] + dx * t, pts[i][1] + dy * t]);
        break;
      } else {
        result.push([...pts[i + 1]]);
      }
    }
    cumDist = segEnd;
  }
  return result;
}

// ─── Shared helpers ───
function deepCopyArrows(arr) {
  return arr.map(a => ({ ...a, points: a.points.map(p => [...p]) }));
}

// Inset tail point for clean gap at arrow start
function insetTail(vPts) {
  if (vPts.length < 2) return;
  const dx = vPts[1][0] - vPts[0][0];
  const dy = vPts[1][1] - vPts[0][1];
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len > 0.01) {
    const inset = Math.min(0.15, len * 0.3);
    vPts[0] = [vPts[0][0] + (dx / len) * inset, vPts[0][1] + (dy / len) * inset];
  }
}

// Inset tip so stroke path ends at arrowhead base, not tip
function insetTipForArrowhead(vPts, cs, zf = 1, isDaily = false) {
  const ti = vPts.length - 1;
  if (ti < 1) return;
  const dx = vPts[ti][0] - vPts[ti - 1][0];
  const dy = vPts[ti][1] - vPts[ti - 1][1];
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len > 0.01) {
    // Daily levels use bigger heads; regular levels keep their original 0.25 inset.
    const headInset = (isDaily ? Math.min(cs * 0.48, Math.max(3 / zf, cs * 0.34)) : Math.max(5 / zf, cs * 0.25)) / cs;
    vPts[ti] = [vPts[ti][0] - (dx / len) * headInset, vPts[ti][1] - (dy / len) * headInset];
  }
}

// Compute arrowhead polygon points (points along the final drawn segment,
// matching getEscapeDir so the head always shows the true escape direction)
function computeArrowhead(vPts, cs, zf = 1, isDaily = false) {
  const tip = vPts[vPts.length - 1];
  let ndx = 0, ndy = 0;
  if (vPts.length >= 2) {
    const prev = vPts[vPts.length - 2];
    const dx = tip[0] - prev[0];
    const dy = tip[1] - prev[1];
    const len = Math.sqrt(dx * dx + dy * dy);
    ndx = len > 0 ? dx / len : 0;
    ndy = len > 0 ? dy / len : 0;
  }
  const tipX = tip[0] * cs;
  const tipY = tip[1] * cs;
  // Daily: bigger heads (0.34/0.24) so they read on small cells. Regular: original 0.25/0.17.
  const hL = isDaily ? Math.min(cs * 0.50, Math.max(3 / zf, cs * 0.34)) : Math.max(5 / zf, cs * 0.25);
  const hW = isDaily ? Math.min(cs * 0.34, Math.max(2.4 / zf, cs * 0.24)) : Math.max(3.5 / zf, cs * 0.17);
  return {
    tipX, tipY, ndx, ndy, hL, hW,
    points: `${tipX},${tipY} ${tipX - ndx * hL + ndy * hW},${tipY - ndy * hL - ndx * hW} ${tipX - ndx * hL - ndy * hW},${tipY - ndy * hL + ndx * hW}`,
  };
}

// ─── Shared cartoon-hand artwork ───
// Drawn pointing straight UP in a 0 0 200 240 viewBox (clean vertical edges), with the fingertip
// apex at (75, 18). Reused by the tap pointer and the two pinch hands, rotated as needed.
const HAND_SKIN = '#EFC9A1', HAND_LINE = '#7C4A2D', HAND_NAIL = '#F8E8D0';
const HAND_D = 'M 75 18 C 85 14 93 21 93 34 L 93 106 C 105 97 119 98 127 110 C 136 101 150 102 158 114 C 168 107 181 115 183 133 C 188 159 185 185 171 199 C 157 213 131 219 107 217 C 91 216 77 211 67 201 C 61 195 57 187 56 179 C 47 183 37 177 37 166 C 37 155 45 148 55 150 C 61 151 66 151 64 141 C 60 119 58 68 58 44 C 58 30 64 21 75 18 Z';
function HandShape() {
  return (
    <>
      {/* index finger + curled fist + thumb as one outline (no internal seams) */}
      <path fill={HAND_SKIN} stroke={HAND_LINE} strokeWidth="8.5" strokeLinejoin="round" strokeLinecap="round" d={HAND_D} />
      {/* fingernail */}
      <path fill={HAND_NAIL} d="M 75 31 C 84 31 88 41 86 51 C 84 60 70 61 67 51 C 64 42 67 32 75 31 Z" />
      {/* knuckle creases on the curled fingers */}
      <g fill="none" stroke={HAND_LINE} strokeWidth="4.5" strokeLinecap="round" opacity="0.75">
        <path d="M 118 116 q 8 -6 16 1" />
        <path d="M 146 119 q 8 -6 15 2" />
        <path d="M 92 112 q -6 8 1 16" />
      </g>
    </>
  );
}

// ─── Tutorial pointing hand (drawn in board SVG coordinates) ───
// Tan cartoon hand with the index finger pointing up-left (rotated -28° about the fingertip).
// The fingertip sits exactly at (x, y); the fist hangs to the lower-right.
function TapHand({ x, y, cs }) {
  const W = cs * 2.2;
  const H = W * 240 / 200;
  const svgX = x - (75 / 200) * W;
  const svgY = y - (18 / 240) * H;
  return (
    <svg x={svgX} y={svgY} width={W} height={H} viewBox="0 0 200 240"
      style={{ overflow: 'visible', filter: 'drop-shadow(0 5px 5px rgba(0,0,0,0.3))' }}>
      <g transform="rotate(-28 75 18)"><HandShape /></g>
    </svg>
  );
}

// ─── Pinch-to-zoom tutorial (two hands spreading apart along a diagonal) ───
function PinchHands() {
  return (
    <svg width="172" height="158" viewBox="0 0 240 220" style={{ overflow: 'visible' }}>
      {/* lower-left hand, finger pointing up-right toward centre; spreads down-left */}
      <g style={{ animation: 'tutPinchHandA 1.9s ease-in-out infinite' }}>
        <g transform="translate(108 124) rotate(45) scale(0.42) translate(-75 -18)"
          style={{ filter: 'drop-shadow(0 4px 4px rgba(0,0,0,0.3))' }}>
          <HandShape />
        </g>
      </g>
      {/* upper-right hand, finger pointing down-left toward centre; spreads up-right */}
      <g style={{ animation: 'tutPinchHandB 1.9s ease-in-out infinite' }}>
        <g transform="translate(132 96) rotate(225) scale(0.42) translate(-75 -18)"
          style={{ filter: 'drop-shadow(0 4px 4px rgba(0,0,0,0.3))' }}>
          <HandShape />
        </g>
      </g>
    </svg>
  );
}

// ─── Hearts display ───
function HeartsHUD({ hearts, maxHearts, regenTimeLeft }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
      {Array.from({ length: maxHearts }, (_, i) => (
        <svg key={i} width="18" height="18" viewBox="0 0 24 24" style={{
          transition: 'all 0.3s ease',
          transform: i < hearts ? 'scale(1)' : 'scale(0.75)',
          opacity: i < hearts ? 1 : 0.2,
        }}>
          <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"
            fill={i < hearts ? '#E53935' : '#999'} />
        </svg>
      ))}
      {hearts < maxHearts && regenTimeLeft > 0 && (
        <span style={{ fontSize: 9, color: '#999', fontFamily: 'var(--font-display)', marginLeft: 3 }}>
          {Math.floor(regenTimeLeft / 60)}:{String(regenTimeLeft % 60).padStart(2, '0')}
        </span>
      )}
    </div>
  );
}

// ─── Main Component ───
export default function ArrowPuzzle({ mode, difficulty, onGameEnd }) {
  const [themeName, setThemeName] = useState(() => {
    try { return localStorage.getItem(THEME_KEY) || 'dark'; } catch { return 'dark'; }
  });
  const theme = THEMES[themeName];
  const ARROW_COLOR = theme.fg;
  const BG_COLOR = theme.bg;
  const toggleTheme = useCallback(() => {
    setThemeName(prev => {
      const next = prev === 'light' ? 'dark' : 'light';
      try { localStorage.setItem(THEME_KEY, next); } catch {}
      return next;
    });
  }, []);
  const [phase, setPhase] = useState('levelSelect');
  const [progress, setProgress] = useState(loadProgress);
  const [hearts, setHearts] = useState(MAX_HEARTS);
  const [currentLevelId, setCurrentLevelId] = useState(null);
  const [activeDailyDate, setActiveDailyDate] = useState(null); // non-null when playing a daily challenge
  const [dailyLevel, setDailyLevel] = useState(null); // lazily-fetched daily level data
  const [dailyLoading, setDailyLoading] = useState(false); // fetch in progress
  const [dailyProgress, setDailyProgress] = useState(() => loadDailyProgress());
  const [challengeMonthIdx, setChallengeMonthIdx] = useState(() => {
    const now = new Date();
    const idx = CHALLENGE_MONTHS.findIndex(m => m.year === now.getFullYear() && m.month === now.getMonth() + 1);
    return idx >= 0 ? idx : 0;
  });
  const [arrows, setArrows] = useState([]);
  const [flyingId, setFlyingId] = useState(null);
  const [shakeArrow, setShakeArrow] = useState(null);
  const [moveCount, setMoveCount] = useState(0);
  const [heartsLost, setHeartsLost] = useState(0);
  const [undoState, setUndoState] = useState(null);
  const [undoUsed, setUndoUsed] = useState(false);
  const [hintArrowId, setHintArrowId] = useState(null);
  const [levelComplete, setLevelComplete] = useState(false);
  const [winCelebration, setWinCelebration] = useState(false); // board zoom-out phase
  const [winFadeOut, setWinFadeOut] = useState(false); // fade to main screen
  const [cameFromWin, setCameFromWin] = useState(false); // for fade-in on level select
  const [winText, setWinText] = useState(''); // quick flash text
  const [confetti, setConfetti] = useState([]);
  const confettiRafRef = useRef(null);
  const [soundEnabled, setSoundEnabled] = useState(() => {
    try { const s = JSON.parse(localStorage.getItem('2pg_settings') || '{}'); return s.sound !== false; } catch { return true; }
  });
  // ─── Test mode (hidden) ───
  const soundToggleCountRef = useRef(0);
  const soundToggleTimerRef = useRef(null);
  const [showTestPassword, setShowTestPassword] = useState(false);
  const [testMode, setTestMode] = useState(() => {
    try { return localStorage.getItem('arrow-test-mode') === 'true'; } catch { return false; }
  });
  const [showTestPanel, setShowTestPanel] = useState(false);
  const savedProgressRef = useRef(null); // stores real progress while test mode is active

  // ── Test mode: save/restore progress ──
  const enterTestMode = useCallback(() => {
    // Save current real progress
    savedProgressRef.current = loadProgress();
    // Reset to level 1 with all levels unlocked for testing
    const testProgress = { completed: {}, unlocked: 1, hints: 99 };
    setProgress(testProgress);
    setTestMode(true);
    localStorage.setItem('arrow-test-mode', 'true');
  }, []);

  const exitTestMode = useCallback(() => {
    // Restore real progress
    if (savedProgressRef.current) {
      setProgress(savedProgressRef.current);
      savedProgressRef.current = null;
    } else {
      // Fallback: reload from localStorage
      setProgress(loadProgress());
    }
    setTestMode(false);
    setShowTestPanel(false);
    localStorage.removeItem('arrow-test-mode');
    // Stop auto-solver if running
    if (autoSolveRef.current) {
      cancelAnimationFrame(autoSolveRef.current);
      autoSolveRef.current = null;
      setAutoSolving(false);
      setSolveSpeed(1);
      solveSpeedRef.current = 1;
    }
    // Go back to home
    setPhase('levelSelect');
    setSelectTab('home');
  }, []);
  const autoSolveRef = useRef(null);
  const [solveSpeed, setSolveSpeed] = useState(1); // 1x, 2x, 3x
  const solveSpeedRef = useRef(1);
  const [autoSolving, setAutoSolving] = useState(false);

  // ── On mount: if test mode was active from localStorage, save real progress and reset ──
  useEffect(() => {
    if (testMode && !savedProgressRef.current) {
      savedProgressRef.current = loadProgress();
      setProgress({ completed: {}, unlocked: 1, hints: 99 });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [halfwayBadge, setHalfwayBadge] = useState(false);
  const [extractProgress, setExtractProgress] = useState(0);
  const [introProgress, setIntroProgress] = useState(1); // 0→1 entrance anim
  const [blockedFlyId, setBlockedFlyId] = useState(null);
  const [blockedFlyProgress, setBlockedFlyProgress] = useState(0); // 0→1→2 (out then back)
  const [blockedFlyData, setBlockedFlyData] = useState(null); // { escDir, blockerDist }
  const [blockedRedIds, setBlockedRedIds] = useState(new Set()); // arrows that stay red after crash
  const [showClueTicker, setShowClueTicker] = useState(false);
  const lastMoveTimeRef = useRef(Date.now());
  const containerRef = useRef(null);
  const boardWrapRef = useRef(null);
  const [containerSize, setContainerSize] = useState({ w: 350, h: 500 });
  const levelStartTime = useRef(Date.now());
  const extractRafRef = useRef(null);
  const introRafRef = useRef(null);
  const blockedRafRef = useRef(null);
  const shakeTimeoutRef = useRef(null);
  const clueTimeoutRef = useRef(null);
  const cellSizeRef = useRef(40);
  const arrowsRef = useRef([]);
  const flyingIdRef = useRef(null);
  const blockedFlyIdRef = useRef(null);
  // Tracks transient setTimeouts (win sequence, out-of-hearts, badges, hints) so
  // they can be cancelled on level change / unmount — otherwise a stale timer can
  // fire setPhase/setState after the player has already left the level.
  const transientTimersRef = useRef([]);
  const clearTransientTimers = useCallback(() => {
    transientTimersRef.current.forEach(clearTimeout);
    transientTimersRef.current.length = 0; // clear in place (don't reassign .current)
  }, []);


  // ── Cleanup RAFs and timeouts on unmount ──
  useEffect(() => {
    return () => {
      if (extractRafRef.current) cancelAnimationFrame(extractRafRef.current);
      if (introRafRef.current) cancelAnimationFrame(introRafRef.current);
      if (blockedRafRef.current) cancelAnimationFrame(blockedRafRef.current);
      if (levelTransRafRef.current) cancelAnimationFrame(levelTransRafRef.current);
      if (shakeTimeoutRef.current) clearTimeout(shakeTimeoutRef.current);
      if (clueTimeoutRef.current) clearTimeout(clueTimeoutRef.current);
      if (tapTutTimerRef.current) clearTimeout(tapTutTimerRef.current);
      if (zoomTutTimerRef.current) clearTimeout(zoomTutTimerRef.current);
      if (zoomStartTimerRef.current) clearTimeout(zoomStartTimerRef.current);
      transientTimersRef.current.forEach(clearTimeout);
    };
  }, []);

  // Clear the post-win fade-in flag once, in an effect (not during render).
  useEffect(() => {
    if (!cameFromWin) return;
    const t = setTimeout(() => setCameFromWin(false), 50);
    return () => clearTimeout(t);
  }, [cameFromWin]);

  // ── Idle clue ticker: show after CLUE_IDLE_MS of no moves ──
  useEffect(() => {
    if (phase !== 'playing' || levelComplete || arrows.length === 0 || showClueTicker || hintArrowId || flyingId || blockedFlyId) return;
    clueTimeoutRef.current = setTimeout(() => {
      setShowClueTicker(true);
    }, CLUE_IDLE_MS);
    return () => { if (clueTimeoutRef.current) clearTimeout(clueTimeoutRef.current); };
  }, [phase, levelComplete, arrows.length, showClueTicker, hintArrowId, flyingId, blockedFlyId]);

  // ── Zoom state ──
  const [zoom, setZoom] = useState(1);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  // Duration of the CSS transition that animates the board scale. We animate the zoom
  // by changing `zoom` ONCE and letting the compositor tween the transform, instead of
  // re-rendering every arrow each frame — so it stays smooth on 100+ arrow boards.
  const [zoomDurMs, setZoomDurMs] = useState(550);
  // Zoom factor used to size strokes/arrowheads. Kept on a ref (not the live `zoom`) so
  // a zoom/pan gesture never re-renders the arrows — the board is a stable, memoized layer
  // that the compositor simply scales.
  const zoomRenderRef = useRef(1);
  const [loadSeq, setLoadSeq] = useState(0); // bumped on every level (re)load → re-runs the auto-zoom effect
  const zoomAppliedKeyRef = useRef(null);  // which (load, level) the auto-zoom effect has handled
  const zoomStartTimerRef = useRef(null);  // pending "begin auto-zoom" timeout
  const pinchRef = useRef({ active: false, startDist: 0, startZoom: 1 });
  const panRef = useRef({ active: false, startX: 0, startY: 0, startPanX: 0, startPanY: 0 });
  const MIN_ZOOM = 1; // limit zoom-out: never shrink below the full-board (fit) view
  const maxZoomRef = useRef(3); // pinch-in ceiling; raised for dense boards (set from cellSize below)

  // ── Tutorials ──
  const [tapTut, setTapTut] = useState(false);   // pointing-hand "tap an arrow" hint (level 1)
  const [zoomTut, setZoomTut] = useState(false);  // pinch-to-zoom hint (level 6 + first auto-zoom)
  const tapTutTimerRef = useRef(null);
  const zoomTutTimerRef = useRef(null);

  // Show the pinch-to-zoom hint once ever, after `delayMs`. Used by level 6 (post-intro) and by
  // the first board that auto-zooms (post-zoom).
  const showPinchTut = useCallback((delayMs) => {
    const testActive = (() => { try { return localStorage.getItem('arrow-test-mode') === 'true'; } catch { return false; } })();
    const seen = (() => { try { return localStorage.getItem('arrow-zoom-tut') === 'done'; } catch { return true; } })();
    if (testActive || seen) return;
    if (zoomTutTimerRef.current) clearTimeout(zoomTutTimerRef.current);
    zoomTutTimerRef.current = setTimeout(() => {
      setZoomTut(true);
      try { localStorage.setItem('arrow-zoom-tut', 'done'); } catch {}
      zoomTutTimerRef.current = setTimeout(() => setZoomTut(false), 5500);
    }, delayMs);
  }, []);

  // ── Grid overlay toggle ──
  const [showGrid, setShowGrid] = useState(false);
  const [selectTab, setSelectTab] = useState('home');
  const [collectionDetail, setCollectionDetail] = useState(null); // { type, ...data } for detail modal
  // ── League state ──
  const [leagueData, setLeagueData] = useState(() => loadLeagueData());
  const [userProfile, setUserProfile] = useState(() => loadProfile());
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showLeagueInfo, setShowLeagueInfo] = useState(false);
  // Promotion / demotion result from the week that just ended (set by loadLeagueData on a new week)
  const [seasonResult, setSeasonResult] = useState(() => leagueData.lastSeasonResult || null);
  const dismissSeasonResult = useCallback(() => {
    setSeasonResult(null);
    const data = loadLeagueData();
    if (data.lastSeasonResult) {
      delete data.lastSeasonResult;
      saveLeagueData(data);
      setLeagueData({ ...data });
    }
  }, []);

  const [leagueTimeLeft, setLeagueTimeLeft] = useState(() => getWeekTimeRemaining());
  const [levelTransition, setLevelTransition] = useState(null); // { oldLevel, newLevel }
  const [levelTransitionProgress, setLevelTransitionProgress] = useState(0); // 0→1 animation
  const [levelTransitionParticles, setLevelTransitionParticles] = useState([]); // fire/smoke particles
  const levelTransRafRef = useRef(null);
  const [savedGameState, setSavedGameState] = useState(null); // persisted mid-game state

  // ── Soft touch ripple ──
  const [ripples, setRipples] = useState([]);
  const rippleIdRef = useRef(0);
  const handleBoardTap = useCallback((e) => {
    const svg = e.currentTarget;
    const pt = svg.createSVGPoint();
    const rect = svg.getBoundingClientRect();
    pt.x = (e.clientX ?? e.touches?.[0]?.clientX ?? 0);
    pt.y = (e.clientY ?? e.touches?.[0]?.clientY ?? 0);
    const svgPt = pt.matrixTransform(svg.getScreenCTM().inverse());
    const id = ++rippleIdRef.current;
    setRipples(prev => [...prev, { id, x: svgPt.x, y: svgPt.y }]);
    setTimeout(() => setRipples(prev => prev.filter(r => r.id !== id)), 600);
  }, []);

  const currentLevel = currentLevelId ? LEVELS.find(l => l.id === currentLevelId) : (activeDailyDate ? dailyLevel : null);



  // Resize observer
  useEffect(() => {
    const update = () => {
      if (containerRef.current) {
        const r = containerRef.current.getBoundingClientRect();
        setContainerSize({ w: r.width, h: r.height });
      }
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [phase]);

  // Cell size
  const cellSize = useMemo(() => {
    if (!currentLevel) return 40;
    const padding = 28;
    const availW = containerSize.w - padding * 2;
    const availH = containerSize.h - 190;
    return Math.min(
      Math.floor(availW / currentLevel.gridW),
      Math.floor(availH / currentLevel.gridH),
      52
    );
  }, [currentLevel, containerSize]);
  cellSizeRef.current = cellSize;
  // Denser boards (more grids → smaller cells) get a higher pinch-in ceiling so the player can
  // zoom in far enough to read them; sparse boards keep the standard 3×. (~52px ≈ a comfortable
  // fully-zoomed cell.) Zoom-out is floored at 1× (MIN_ZOOM), i.e. the whole board always fits.
  maxZoomRef.current = Math.min(8, Math.max(3, 52 / (cellSize || 40)));

  // ── Auto-zoom for dense grids ──
  // Runs once the board is actually measured (cellSize reflects the real container). We change
  // `zoom` ONE time and let the CSS transition tween the transform on the compositor — smooth on
  // 100+ arrow boards, unlike the old per-frame requestAnimationFrame which re-rendered every
  // arrow each frame. The first dense board the player meets also triggers the pinch/drag hint.
  useEffect(() => {
    if (phase !== 'playing' || !currentLevel || !cellSize) return;
    const isDaily = !!activeDailyDate;
    // Key includes loadSeq so a RESTART of the same level (currentLevelId unchanged) still
    // re-zooms, while a mere cellSize change (resize) does not re-trigger the animation/hint.
    const key = `${loadSeq}:${isDaily ? `d:${activeDailyDate}` : `l:${currentLevelId}`}`;
    // Campaign threshold raised to 12 so cramped-but-fitting boards like level 6 (cells ~10–11px)
    // get a GENTLE zoom that keeps the whole board on screen, while genuinely dense boards still
    // hit the 1.5× cap. With TARGET 12: cell 10 → 1.2×, cell 11 → ~1.1×, cell ≤8 → 1.5×.
    const MIN_COMFORTABLE_CELL = isDaily ? 11 : 12;
    const TARGET_CELL = isDaily ? 13 : 12;
    // Compute the zoom from a given cell size:
    //  • genuinely dense boards (want ≥ 1.5) zoom fully and pan to explore;
    //  • a "gentle" zoom is only applied if the board's ARROW CONTENT can grow while every arrow
    //    — including ones at the very edge (e.g. level 6's far-left pair) — stays fully on-screen
    //    AND tappable, with a comfortable gutter. Heart-style boards whose arrows reach the edge
    //    therefore get NO auto-zoom rather than clipping/untappable edge arrows. Manual pinch is
    //    still available (and the pinch hint teaches it).
    const EDGE_PAD = 18; // px gutter the outermost arrows keep from the screen edge
    const zoomFor = (cs) => {
      if (cs >= MIN_COMFORTABLE_CELL) return 1;
      const want = Math.min(TARGET_CELL / cs, 1.5);
      if (want >= 1.5) return want; // dense: full zoom + pan
      const availW = containerSize.w || 375;
      const contentW = currentLevel.gridW * cs;          // arrows span the full content width
      const fitContent = (availW - 2 * EDGE_PAD) / contentW;
      const z = Math.min(want, fitContent);
      return z > 1.04 ? z : 1; // ignore imperceptible zoom (board already fills the width)
    };
    const targetZoom = zoomFor(cellSize);
    // Keep stroke/arrowhead sizing matched to the settled zoom whenever cellSize settles.
    zoomRenderRef.current = targetZoom;
    if (zoomAppliedKeyRef.current === key) return; // zoom + hint already handled for this level
    zoomAppliedKeyRef.current = key;
    if (targetZoom <= 1) { setZoomDurMs(550); return; }
    const zoomDelay = INTRO_DURATION_MS;  // begin after the entrance draw-in finishes
    const zoomMs = 1300;
    setZoomDurMs(zoomMs);
    // Timeout lives on a ref (cleared on level change/unmount), NOT in this effect's cleanup —
    // cellSize can settle a moment after mount, re-running the effect, and a cleanup here would
    // cancel the pending zoom before it ever fires. Recompute from the SETTLED cell size at fire
    // time so the zoom matches the actually-rendered board (avoids the stale-size overflow bug).
    if (zoomStartTimerRef.current) clearTimeout(zoomStartTimerRef.current);
    zoomStartTimerRef.current = setTimeout(() => {
      const tz = zoomFor(cellSizeRef.current || cellSize);
      zoomRenderRef.current = tz;
      setZoom(tz);
    }, zoomDelay);
    // If a player reaches an auto-zoom board without having seen the pinch hint yet (e.g. they
    // skipped level 6), show it once the zoom settles.
    showPinchTut(zoomDelay + zoomMs + 250);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, currentLevel, currentLevelId, activeDailyDate, cellSize, loadSeq]);

  arrowsRef.current = arrows;
  flyingIdRef.current = flyingId;
  blockedFlyIdRef.current = blockedFlyId;
  const handleArrowTapRef = useRef(null);
  const escapableIdsRef = useRef(new Set());

  // Occupied grid dots — computed from INITIAL level arrows (persists after removal)
  const occupiedDots = useMemo(() => {
    if (!currentLevel) return new Set();
    const dots = new Set();
    for (const arrow of currentLevel.arrows) {
      const cells = getArrowCells(arrow);
      for (const c of cells) dots.add(c);
    }
    return dots;
  }, [currentLevel]);

  // Which arrows can escape — batched O(n·path) check (single occupancy map for the whole board)
  const escapableIds = useMemo(() => {
    if (!currentLevel) return new Set();
    return getEscapableIds(arrows, currentLevel.gridW, currentLevel.gridH);
  }, [arrows, currentLevel]);

  // Cells currently covered by remaining arrows (exclude flying arrow so dots appear instantly)
  const currentArrowCells = useMemo(() => {
    const cells = new Set();
    for (const arrow of arrows) {
      if (arrow.id === flyingId) continue; // dots appear instantly when arrow starts flying
      for (const c of getArrowCells(arrow)) cells.add(c);
    }
    return cells;
  }, [arrows, flyingId]);

  // Load level
  const loadLevel = useCallback((id) => {
    const level = LEVELS.find(l => l.id === id);
    if (!level) return;
    clearTransientTimers(); // cancel any pending win/out-of-hearts/badge timers from the previous level
    setCurrentLevelId(id);
    setArrows(level.arrows.map(a => ({ ...a, points: a.points.map(p => [...p]) })));
    setMoveCount(0);
    setHeartsLost(0);
    setHearts(MAX_HEARTS);
    setFlyingId(null);
    setShakeArrow(null);
    setBlockedFlyId(null);
    setBlockedFlyProgress(0);
    setBlockedFlyData(null);
    setBlockedRedIds(new Set());
    setShowClueTicker(false);
    lastMoveTimeRef.current = Date.now();
    setUndoState(null);
    setUndoUsed(false);
    setHintArrowId(null);
    setLevelComplete(false);
    setWinCelebration(false);
    setConfetti([]);
    setExtractProgress(0);
    // ── Reset zoom; the actual auto-zoom decision is made by an effect once the board is
    // measured (see the auto-zoom effect). Animating it there with a single state change +
    // CSS transition keeps it smooth on 100+ arrow boards (vs. re-rendering every frame). ──
    setZoom(1);
    setPanOffset({ x: 0, y: 0 });
    zoomRenderRef.current = 1;
    setZoomDurMs(550);
    setLoadSeq(s => s + 1); // re-run the auto-zoom effect for this (re)load
    if (zoomStartTimerRef.current) clearTimeout(zoomStartTimerRef.current);
    setTapTut(false);
    setZoomTut(false);
    if (tapTutTimerRef.current) clearTimeout(tapTutTimerRef.current);
    if (zoomTutTimerRef.current) clearTimeout(zoomTutTimerRef.current);
    // First level: show the tap hand once the arrows have drawn in (until the player learns it).
    const testActive = (() => { try { return localStorage.getItem('arrow-test-mode') === 'true'; } catch { return false; } })();
    const seenTapTut = (() => { try { return localStorage.getItem('arrow-tap-tut') === 'done'; } catch { return true; } })();
    if (!testActive && id === 1 && !seenTapTut) {
      tapTutTimerRef.current = setTimeout(() => setTapTut(true), INTRO_DURATION_MS + 250);
    }
    // Level 6 is the first large board (28×24, small cells) — teach pinch-to-zoom here, once.
    if (id === 6) showPinchTut(INTRO_DURATION_MS + 700);
    setShowGrid(false);
    if (extractRafRef.current) cancelAnimationFrame(extractRafRef.current);
    if (blockedRafRef.current) cancelAnimationFrame(blockedRafRef.current);
    if (introRafRef.current) cancelAnimationFrame(introRafRef.current);
    if (shakeTimeoutRef.current) clearTimeout(shakeTimeoutRef.current);
    if (clueTimeoutRef.current) clearTimeout(clueTimeoutRef.current);
    levelStartTime.current = Date.now();
    setPhase('playing');

    // ── Entrance animation: arrows appear with staggered draw-in ──
    setIntroProgress(0);
    const startTime = performance.now();
    const introDuration = INTRO_DURATION_MS;
    const animateIntro = (now) => {
      const t = Math.min(1, (now - startTime) / introDuration);
      setIntroProgress(t);
      if (t < 1) {
        introRafRef.current = requestAnimationFrame(animateIntro);
      } else {
        introRafRef.current = null;
      }
    };
    introRafRef.current = requestAnimationFrame(animateIntro);
  }, [showPinchTut, clearTransientTimers]);

  // ── Load a daily challenge level by date (level data is fetched on demand) ──
  const loadDailyLevel = useCallback(async (dateStr) => {
    if (!hasDailyChallenge(dateStr) || dailyLoading) return;
    setDailyLoading(true);
    const level = await fetchDailyChallenge(dateStr);
    setDailyLoading(false);
    if (!level) return; // fetch failed — stay on the calendar
    setDailyLevel(level);
    setActiveDailyDate(dateStr);
    setCurrentLevelId(null); // not a regular level
    setArrows(level.arrows.map(a => ({ ...a, points: a.points.map(p => [...p]) })));
    setMoveCount(0);
    setHeartsLost(0);
    setHearts(MAX_HEARTS);
    setFlyingId(null);
    setShakeArrow(null);
    setBlockedFlyId(null);
    setBlockedFlyProgress(0);
    setBlockedFlyData(null);
    setBlockedRedIds(new Set());
    setShowClueTicker(false);
    lastMoveTimeRef.current = Date.now();
    setUndoState(null);
    setUndoUsed(false);
    setHintArrowId(null);
    setLevelComplete(false);
    setWinCelebration(false);
    setConfetti([]);
    setExtractProgress(0);
    // Reset zoom; the auto-zoom effect handles the smooth zoom-in once the board is measured.
    setZoom(1);
    setPanOffset({ x: 0, y: 0 });
    zoomRenderRef.current = 1;
    setZoomDurMs(550);
    setLoadSeq(s => s + 1); // re-run the auto-zoom effect for this (re)load
    if (zoomStartTimerRef.current) clearTimeout(zoomStartTimerRef.current);
    setTapTut(false);
    setZoomTut(false);
    if (tapTutTimerRef.current) clearTimeout(tapTutTimerRef.current);
    if (zoomTutTimerRef.current) clearTimeout(zoomTutTimerRef.current);
    setShowGrid(false);
    if (extractRafRef.current) cancelAnimationFrame(extractRafRef.current);
    if (blockedRafRef.current) cancelAnimationFrame(blockedRafRef.current);
    if (introRafRef.current) cancelAnimationFrame(introRafRef.current);
    if (shakeTimeoutRef.current) clearTimeout(shakeTimeoutRef.current);
    if (clueTimeoutRef.current) clearTimeout(clueTimeoutRef.current);
    levelStartTime.current = Date.now();
    setPhase('playing');

    // Entrance animation
    setIntroProgress(0);
    const startTime = performance.now();
    const introDuration = INTRO_DURATION_MS;
    const animateIntro = (now) => {
      const t = Math.min(1, (now - startTime) / introDuration);
      setIntroProgress(t);
      if (t < 1) {
        introRafRef.current = requestAnimationFrame(animateIntro);
      } else {
        introRafRef.current = null;
      }
    };
    introRafRef.current = requestAnimationFrame(animateIntro);
  }, [dailyLoading, containerSize]);
  // ── Pinch-to-zoom touch handlers ──
  const getTouchDist = useCallback((t1, t2) => {
    const dx = t1.clientX - t2.clientX;
    const dy = t1.clientY - t2.clientY;
    return Math.sqrt(dx * dx + dy * dy);
  }, []);

  const handleTouchStart = useCallback((e) => {
    // Any touch on the board dismisses the pinch/drag hint.
    if (zoomTut) { setZoomTut(false); if (zoomTutTimerRef.current) clearTimeout(zoomTutTimerRef.current); }
    if (e.touches.length === 2) {
      e.preventDefault();
      const dist = getTouchDist(e.touches[0], e.touches[1]);
      pinchRef.current = { active: true, startDist: dist, startZoom: zoom };
      panRef.current.active = false;
    } else if (e.touches.length === 1 && zoom > 1) {
      panRef.current = {
        active: true,
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        startPanX: panOffset.x,
        startPanY: panOffset.y,
      };
    }
  }, [getTouchDist, zoom, panOffset, zoomTut]);

  const handleTouchMove = useCallback((e) => {
    if (e.touches.length === 2 && pinchRef.current.active) {
      e.preventDefault();
      const dist = getTouchDist(e.touches[0], e.touches[1]);
      const scale = dist / pinchRef.current.startDist;
      const newZoom = Math.min(maxZoomRef.current, Math.max(MIN_ZOOM, pinchRef.current.startZoom * scale));
      setZoom(newZoom);
    } else if (e.touches.length === 1 && panRef.current.active && zoom > 1) {
      const dx = e.touches[0].clientX - panRef.current.startX;
      const dy = e.touches[0].clientY - panRef.current.startY;
      setPanOffset({
        x: panRef.current.startPanX + dx,
        y: panRef.current.startPanY + dy,
      });
    }
  }, [getTouchDist, zoom]);

  const handleTouchEnd = useCallback((e) => {
    if (e.touches.length < 2) {
      pinchRef.current.active = false;
    }
    if (e.touches.length === 0) {
      panRef.current.active = false;
    }
  }, []);

  // ── Mouse wheel zoom ──
  const handleWheel = useCallback((e) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.1 : 0.1;
      setZoom(z => Math.min(maxZoomRef.current, Math.max(MIN_ZOOM, z + delta)));
    }
  }, []);

  // Reset pan when zoom goes to 1
  useEffect(() => {
    if (zoom <= 1) setPanOffset({ x: 0, y: 0 });
  }, [zoom]);

  // Handle arrow tap
  const handleArrowTap = useCallback((arrowId) => {
    if (flyingId || levelComplete || blockedFlyId) return;
    lastMoveTimeRef.current = Date.now();
    setShowClueTicker(false);
    // First arrow tap dismisses the tap-hand tutorial (and marks it learned for good).
    if (tapTut) {
      setTapTut(false);
      if (tapTutTimerRef.current) clearTimeout(tapTutTimerRef.current);
      try { localStorage.setItem('arrow-tap-tut', 'done'); } catch {}
    }
    const arrow = arrows.find(a => a.id === arrowId);
    if (!arrow) return;

    const canEscape = escapableIds.has(arrowId);

    if (canEscape) {
      // ✅ Successful extraction
      sounds.ignis();
      vibrate(8);
      setHintArrowId(null);
      setUndoState({ arrows: deepCopyArrows(arrows), heartLost: false });
      setUndoUsed(false);
      setFlyingId(arrowId);
      setMoveCount(m => m + 1);

      // Check if this is the LAST arrow — trigger celebration IMMEDIATELY
      const isLastArrow = arrows.filter(a => a.id !== arrowId).length === 0;
      if (isLastArrow) {
        sounds.score();
        vibrate([20, 10, 30, 10, 20]);
        setWinCelebration(true);
        const perfect = heartsLost === 0;
        const expressions = perfect
          ? ['PERFECT!', 'FLAWLESS!', 'BRILLIANT!', 'AMAZING!', 'SUPERB!', 'MASTERFUL!']
          : ['LEVEL COMPLETE!', 'WELL DONE!', 'NICE WORK!', 'CLEARED!', 'GREAT JOB!', 'AWESOME!'];
        setWinText(expressions[Math.floor(Math.random() * expressions.length)]);
        launchConfetti();

        if (activeDailyDate) {
          // ── Daily challenge win ──
          setDailyProgress(prev => {
            const next = { ...prev, [activeDailyDate]: { moves: moveCount + 1, heartsLost } };
            saveDailyProgress(next);
            return next;
          });

          transientTimersRef.current.push(setTimeout(() => setWinFadeOut(true), 2500));
          transientTimersRef.current.push(setTimeout(() => {
            setWinCelebration(false);
            setWinFadeOut(false);
            setWinText('');
            setActiveDailyDate(null);
            setCameFromWin(true);
            setSelectTab('challenges');
            setPhase('levelSelect');
          }, 3500));
        } else {
          // ── Regular level win ──
          setProgress(prev2 => {
            const next = { ...prev2, completed: { ...prev2.completed } };
            next.completed[currentLevelId] = { moves: moveCount + 1, heartsLost };
            next.unlocked = Math.max(next.unlocked, currentLevelId + 1);
            saveProgress(next);
            return next;
          });

          transientTimersRef.current.push(setTimeout(() => setWinFadeOut(true), 2500));
          transientTimersRef.current.push(setTimeout(() => {
            setWinCelebration(false);
            setWinFadeOut(false);
            setWinText('');
            setCameFromWin(true);
            setSelectTab('home');
            setLevelTransition({ oldLevel: currentLevelId, newLevel: currentLevelId + 1 });
            setSavedGameState(null);
            setPhase('levelSelect');
            transientTimersRef.current.push(setTimeout(() => {
              setLevelTransition(null);
            }, 1000));
          }, 3500));
        }
      }

      // Snake extraction animation via requestAnimationFrame
      const startTime = performance.now();
      // Speed up extraction when auto-solving (2x → half duration, 3x → third)
      const speedMult = autoSolving ? solveSpeedRef.current : 1;
      const duration = EXTRACT_DURATION_MS / speedMult;

      const animate = (now) => {
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / duration);
        const eased = t;  // linear — no slowdown, arrows fly off at constant speed
        setExtractProgress(eased);

        // Spawn Ignis spark at tail screen position (1 per frame, subtle)
        if (eased > 0.05 && typeof window !== 'undefined' && window.Ignis) {
          // Clip effects to board area only
          if (window.Ignis.setClip && boardWrapRef.current) {
            const br = boardWrapRef.current.getBoundingClientRect();
            window.Ignis.setClip({ x: br.left, y: br.top, w: br.width, h: br.height });
          }
          const flyArrow = arrowsRef.current.find(a => a.id === arrowId);
          if (flyArrow) {
            const escDir = getEscapeDir(flyArrow);
            const tip = flyArrow.points[flyArrow.points.length - 1];
            const exitDist = Math.max(currentLevel.gridW, currentLevel.gridH) + polylineLength(flyArrow.points) + 5;
            const extPts = [...flyArrow.points];
            extPts.push([tip[0] + escDir.dx * exitDist, tip[1] + escDir.dy * exitDist]);
            const tLen = polylineLength(extPts);
            const tailPos = eased * tLen;
            const tailWorldPts = slicePolyline(extPts, tailPos, tailPos + 0.01);
            if (tailWorldPts.length > 0 && boardWrapRef.current) {
              const [tx, ty] = tailWorldPts[0];
              const cs = cellSizeRef.current || 40;
              // Convert SVG coords to screen coords
              const svg = boardWrapRef.current.querySelector('svg');
              if (svg) {
                const svgRect = svg.getBoundingClientRect();
                const vb = svg.viewBox.baseVal;
                const scaleX = svgRect.width / vb.width;
                const scaleY = svgRect.height / vb.height;
                const screenX = svgRect.left + (tx * cs - vb.x) * scaleX;
                const screenY = svgRect.top + (ty * cs - vb.y) * scaleY;
                let ignisDir;
                if (escDir.dy < 0) ignisDir = 'up';
                else if (escDir.dy > 0) ignisDir = 'down';
                else if (escDir.dx < 0) ignisDir = 'left';
                else ignisDir = 'right';
                if (window.Ignis.spark) window.Ignis.spark(screenX, screenY, ignisDir);
              }
            }
          }
        }

        if (t < 1) {
          extractRafRef.current = requestAnimationFrame(animate);
        } else {
          setExtractProgress(0);
          setFlyingId(null);
          if (typeof window !== 'undefined' && window.Ignis && window.Ignis.clearTrail) window.Ignis.clearTrail();
          // Side effects run exactly once here (RAF completion). They must NOT live
          // inside the setArrows updater — updaters must be pure and React may call
          // them more than once, which would double-count the league score.
          const updated = addArrows(1);
          setLeagueData({ ...updated });
          setArrows(prev => prev.filter(a => a.id !== arrowId));
          // 50% progress badge — exactly one arrow leaves per extraction
          if (currentLevel) {
            const total = currentLevel.arrows.length;
            const removed = total - (arrows.length - 1);
            if (removed === Math.ceil(total / 2) && total >= 10) {
              setHalfwayBadge(true);
              const tid = setTimeout(() => setHalfwayBadge(false), 2000);
              transientTimersRef.current.push(tid);
            }
          }
        }
      };

      extractRafRef.current = requestAnimationFrame(animate);
    } else {
      // ❌ Blocked — fly toward blocker, bounce back, shake, turn red
      const escDir = getEscapeDir(arrow);
      const blockerDist = getBlockerDistance(arrow, arrows, currentLevel.gridW, currentLevel.gridH);
      if (blockerDist <= 0) return; // safety

      sounds.tap();
      vibrate(8);
      setUndoState({ arrows: deepCopyArrows(arrows), heartLost: true });
      setUndoUsed(false);
      setBlockedFlyId(arrowId);
      setBlockedFlyData({ escDir, blockerDist });
      setBlockedFlyProgress(0);

      // Animate: 0→1 = fly out toward blocker, 1→2 = snap back
      const startTime = performance.now();
      const flyOutDuration = BLOCKED_FLY_MS;
      const pauseDuration = BLOCKED_PAUSE_MS;
      const retractDuration = BLOCKED_RETRACT_MS;
      const totalDuration = flyOutDuration + pauseDuration + retractDuration;

      const animateBlocked = (now) => {
        const elapsed = now - startTime;

        if (elapsed < flyOutDuration) {
          // Phase 1: fly out (ease out)
          const t = elapsed / flyOutDuration;
          const eased = 1 - (1 - t) * (1 - t); // ease-out
          setBlockedFlyProgress(eased); // 0→1
        } else if (elapsed < flyOutDuration + pauseDuration) {
          // Phase 2: pause near blocker
          setBlockedFlyProgress(1);
        } else if (elapsed < totalDuration) {
          // Phase 3: retract back (ease in)
          const t = (elapsed - flyOutDuration - pauseDuration) / retractDuration;
          const eased = t * t; // ease-in (accelerate back)
          setBlockedFlyProgress(1 + eased); // 1→2
        } else {
          // Animation complete — shake and turn red
          setBlockedFlyProgress(0);
          setBlockedFlyId(null);
          setBlockedFlyData(null);
          blockedRafRef.current = null;

          vibrate([25, 10, 25]);
          setShakeArrow(arrowId);
          setBlockedRedIds(prev => new Set(prev).add(arrowId));
          setHeartsLost(h => h + 1);
          if (shakeTimeoutRef.current) clearTimeout(shakeTimeoutRef.current);
          shakeTimeoutRef.current = setTimeout(() => setShakeArrow(null), SHAKE_DURATION_MS);

          setHearts(prev => {
            const newCount = Math.max(0, prev - 1);
            if (newCount === 0) transientTimersRef.current.push(setTimeout(() => setPhase('outOfHearts'), 800));
            return newCount;
          });
          return;
        }

        blockedRafRef.current = requestAnimationFrame(animateBlocked);
      };

      blockedRafRef.current = requestAnimationFrame(animateBlocked);
    }
  }, [arrows, escapableIds, flyingId, levelComplete, blockedFlyId, moveCount, heartsLost, currentLevelId, currentLevel, autoSolving, activeDailyDate, tapTut]);
  handleArrowTapRef.current = handleArrowTap;
  escapableIdsRef.current = escapableIds;

  // Undo (first free, refunds heart)
  const handleUndo = useCallback(() => {
    if (!undoState || undoUsed || flyingId) return;
    setArrows(undoState.arrows);
    setBlockedRedIds(new Set()); // clear red on undo
    setUndoUsed(true);
    setMoveCount(m => Math.max(0, m - 1));
    sounds.tap();
    if (undoState.heartLost) {
      setHearts(prev => Math.min(MAX_HEARTS, prev + 1));
      setHeartsLost(h => Math.max(0, h - 1));
    }
  }, [undoState, undoUsed, flyingId]);

  // Restart
  const handleRestart = useCallback(() => {
    if (currentLevelId) loadLevel(currentLevelId);
    sounds.tap();
  }, [currentLevelId, loadLevel]);

  // Hint (solver-powered)
  const handleHint = useCallback(() => {
    if (!currentLevel || progress.hints <= 0 || flyingId) return;
    const solution = solve(
      deepCopyArrows(arrows),
      currentLevel.gridW, currentLevel.gridH
    );
    if (solution && solution.length > 0) {
      setHintArrowId(solution[0].id);
      sounds.tap();
      setProgress(prev => {
        const next = { ...prev, hints: prev.hints - 1 };
        saveProgress(next);
        return next;
      });
      setTimeout(() => setHintArrowId(null), HINT_DURATION_MS);
    }
  }, [currentLevel, arrows, progress.hints, flyingId]);

  // Clue ticker tap — highlight first escapable arrow (instant, no solver needed)
  const handleClueTap = useCallback(() => {
    if (!currentLevel || flyingId || blockedFlyId || hintArrowId) return;
    // Try solver first (fast levels), fall back to first legal move
    const solution = solve(
      deepCopyArrows(arrows),
      currentLevel.gridW, currentLevel.gridH
    );
    let targetId = null;
    if (solution && solution.length > 0) {
      targetId = solution[0].id;
    } else {
      // Solver timed out — just show any escapable arrow
      const legal = getLegalMoves(arrows, currentLevel.gridW, currentLevel.gridH);
      if (legal.length > 0) targetId = legal[0].id;
    }
    if (targetId) {
      setHintArrowId(targetId);
      sounds.tap();
      setShowClueTicker(false);
      lastMoveTimeRef.current = Date.now();
      setTimeout(() => setHintArrowId(null), HINT_DURATION_MS);
    }
  }, [currentLevel, arrows, flyingId, blockedFlyId, hintArrowId]);

  // Next level
  const handleNext = useCallback(() => {
    const nextId = currentLevelId + 1;
    if (nextId <= LEVELS.length) loadLevel(nextId);
    else setPhase('levelSelect');
  }, [currentLevelId, loadLevel]);

  // ─── Render arrow ───
  const renderArrow = (arrow) => {
    const cs = cellSize;
    const isHint = hintArrowId === arrow.id;
    const isFlying = flyingId === arrow.id;
    const isShaking = shakeArrow === arrow.id;
    const isBlockedFlying = blockedFlyId === arrow.id;
    // Lines must stay a CONSTANT proportion of the visible cell at every zoom. The board is
    // CSS-scaled by `zoom`, so the floor is small + divided by zoom → it only binds when cells
    // get truly tiny; otherwise the proportional term (cs*0.18) wins → always ~18%, never fat.
    // Use the settled zoom (ref) — NOT live `zoom` — so pinch/pan/auto-zoom never re-render arrows.
    const zf = Math.max(1, zoomRenderRef.current);
    const isDaily = !!activeDailyDate;
    // Daily levels use a slightly bolder line (22%, capped 30%) to suit their big cells; regular
    // levels keep their original 18% weight so levels 1-200 render exactly as before.
    const strokeW = isDaily
      ? Math.min(cs * 0.30, Math.max(2.5 / zf, cs * 0.22))
      : Math.max(3 / zf, cs * 0.18);
    const cornerR = cs * 0.22;
    const isBlockedRed = blockedRedIds.has(arrow.id);
    const ARROW_FLYING_COLOR = '#FFD700'; // golden yellow when escaping
    const color = isFlying ? ARROW_FLYING_COLOR : (isShaking || isBlockedRed) ? ARROW_BLOCKED : isHint ? ARROW_HINT : ARROW_COLOR;
    const pts = arrow.points;

    // ── Grid-following extraction animation ──
    if (isFlying && extractProgress > 0) {
      const escDir = getEscapeDir(arrow);
      const tip = pts[pts.length - 1];
      const exitDist = Math.max(currentLevel.gridW, currentLevel.gridH) + polylineLength(pts) + 5;
      const extPoints = [...pts];
      extPoints.push([tip[0] + escDir.dx * exitDist, tip[1] + escDir.dy * exitDist]);

      const totalLen = polylineLength(extPoints);
      const origLen = polylineLength(pts);
      const headPos = origLen + extractProgress * (totalLen - origLen);
      const tailPos = Math.max(0, headPos - origLen); // keep arrow at constant original length
      if (tailPos >= headPos) return null;

      const visiblePts = slicePolyline(extPoints, tailPos, headPos);
      if (visiblePts.length < 2) return null;

      const vPts = visiblePts.map(p => [...p]);
      insetTail(vPts);
      insetTipForArrowhead(vPts, cs, zf, isDaily);
      const animPathD = buildArrowPath(vPts, cs, cornerR);
      const head = computeArrowhead(vPts, cs, zf, isDaily);

      // Smoke puffs at the tail
      const tailPt = visiblePts[0];
      const headPt = visiblePts[visiblePts.length - 1];
      const smokeR = cs * 0.3;
      const flameId = `flame-${arrow.id}`;

      // Lerp hex colors: dark → flame as extractProgress goes 0→1
      const lerpHex = (a, b, t) => {
        const pa = [parseInt(a.slice(1,3),16), parseInt(a.slice(3,5),16), parseInt(a.slice(5,7),16)];
        const pb = [parseInt(b.slice(1,3),16), parseInt(b.slice(3,5),16), parseInt(b.slice(5,7),16)];
        const r = Math.round(pa[0] + (pb[0]-pa[0])*t);
        const g = Math.round(pa[1] + (pb[1]-pa[1])*t);
        const bl = Math.round(pa[2] + (pb[2]-pa[2])*t);
        return `rgb(${r},${g},${bl})`;
      };
      // Flame intensity ramps up: 0→0.3 = dark, 0.3→1.0 = transition to flame
      const flameT = Math.max(0, Math.min(1, (extractProgress - 0.15) / 0.55));
      const c1 = lerpHex(ARROW_COLOR, '#FF4500', flameT); // tail: dark → red
      const c2 = lerpHex(ARROW_COLOR, '#FF8C00', flameT); // mid: dark → orange
      const c3 = lerpHex(ARROW_COLOR, '#FFC107', flameT); // upper: dark → amber
      const c4 = lerpHex(ARROW_COLOR, '#FFD700', flameT); // head: dark → gold
      const glowOpacity = flameT * 0.2;
      const smokeOpacity = flameT * 0.3;

      return (
        <g key={arrow.id}>
          {/* Gradient transitions from dark to flame */}
          <defs>
            <linearGradient id={flameId}
              x1={tailPt[0] * cs} y1={tailPt[1] * cs}
              x2={headPt[0] * cs} y2={headPt[1] * cs}
              gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor={c1} />
              <stop offset="40%" stopColor={c2} />
              <stop offset="75%" stopColor={c3} />
              <stop offset="100%" stopColor={c4} />
            </linearGradient>
          </defs>
          {/* Smoke puff circles — fade in with flame */}
          {flameT > 0.2 && (
            <>
              <circle cx={tailPt[0] * cs} cy={tailPt[1] * cs} r={smokeR * (1 + extractProgress)}
                fill="none" stroke={`rgba(255,69,0,${smokeOpacity})`} strokeWidth={1.5}
                style={{ animation: 'smokePuff 0.4s ease-out forwards', transformOrigin: `${tailPt[0]*cs}px ${tailPt[1]*cs}px` }} />
              <circle cx={tailPt[0] * cs + (Math.random()-0.5)*cs*0.3} cy={tailPt[1] * cs + (Math.random()-0.5)*cs*0.3}
                r={smokeR * 0.6} fill={`rgba(255,140,0,${smokeOpacity * 0.5})`}
                style={{ animation: 'smokePuff 0.5s ease-out forwards' }} />
            </>
          )}
          {/* Outer glow — fades in */}
          {glowOpacity > 0.02 && (
            <path d={animPathD} stroke={`rgba(255,140,0,${glowOpacity})`} strokeWidth={strokeW + 5} fill="none"
              strokeLinecap="round" strokeLinejoin="round" />
          )}
          {/* Main path */}
          <path d={animPathD} stroke={`url(#${flameId})`} strokeWidth={strokeW} fill="none"
            strokeLinecap="round" strokeLinejoin="round" />
          <polygon points={head.points} fill={c4} />
        </g>
      );
    }

    // ── Blocked fly animation: snake lunge toward blocker, then retract ──
    if (isBlockedFlying && blockedFlyData && blockedFlyProgress > 0) {
      const { escDir, blockerDist } = blockedFlyData;
      const tip = pts[pts.length - 1];

      const stopDist = Math.max(0.2, blockerDist - BLOCKER_GAP);
      const extPoints = [...pts];
      for (let i = 1; i < blockerDist; i++) {
        if (i < stopDist) {
          extPoints.push([tip[0] + escDir.dx * i, tip[1] + escDir.dy * i]);
        }
      }
      extPoints.push([tip[0] + escDir.dx * stopDist, tip[1] + escDir.dy * stopDist]);

      const totalLen = polylineLength(extPoints);
      const origLen = polylineLength(pts);
      const extLen = totalLen - origLen;

      const slideT = blockedFlyProgress <= 1 ? blockedFlyProgress : 2 - blockedFlyProgress;
      const headT = Math.min(1, slideT * SNAKE_HEAD_SPEED);
      const tailT = Math.max(0, slideT * SNAKE_TAIL_SPEED);

      const headPos = origLen + headT * extLen;
      const tailPos = tailT * extLen;
      if (tailPos >= headPos || headPos > totalLen + 0.01) return null;

      const clampedHead = Math.min(headPos, totalLen);
      const visiblePts = slicePolyline(extPoints, tailPos, clampedHead);
      if (visiblePts.length < 2) return null;

      const vPts = visiblePts.map(p => [...p]);
      insetTail(vPts);
      insetTipForArrowhead(vPts, cs, zf, isDaily);
      const animPathD = buildArrowPath(vPts, cs, cornerR);
      const head = computeArrowhead(vPts, cs, zf, isDaily);

      const nearness = blockedFlyProgress <= 1 ? blockedFlyProgress : (2 - blockedFlyProgress);
      const blockedColor = nearness > 0.5 ? ARROW_BLOCKED : ARROW_COLOR;

      return (
        <g key={arrow.id}>
          <path d={animPathD} stroke={blockedColor} strokeWidth={strokeW} fill="none"
            strokeLinecap="round" strokeLinejoin="round" />
          <polygon points={head.points} fill={blockedColor} />
        </g>
      );
    }

    // ── Normal (static) rendering ──
    // Inset points for clean gap between arrows + arrowhead
    const insetPts = pts.map(p => [...p]);
    const tailDirX = Math.sign(insetPts[1][0] - insetPts[0][0]);
    const tailDirY = Math.sign(insetPts[1][1] - insetPts[0][1]);
    insetPts[0] = [insetPts[0][0] + tailDirX * GAP, insetPts[0][1] + tailDirY * GAP];
    insetTipForArrowhead(insetPts, cs, zf, isDaily); // path ends at arrowhead base
    const bodyPathD = buildArrowPath(insetPts, cs, cornerR);
    const head = computeArrowhead(pts.map(p => [...p]), cs, zf, isDaily);

    // Intro animation
    const arrowIndex = currentLevel ? currentLevel.arrows.findIndex(a => a.id === arrow.id) : 0;
    const arrowCount = currentLevel ? currentLevel.arrows.length : 1;
    const introStart = (arrowIndex / arrowCount) * 0.6;
    const introEnd = introStart + 0.4;
    const arrowIntro = Math.max(0, Math.min(1, (introProgress - introStart) / (introEnd - introStart)));
    if (arrowIntro <= 0 && introProgress < 1) return null;

    const centerX = pts.reduce((s, p) => s + p[0], 0) / pts.length * cs;
    const centerY = pts.reduce((s, p) => s + p[1], 0) / pts.length * cs;
    const introOpacity = introProgress >= 1 ? 1 : arrowIntro;
    const introScale = introProgress >= 1 ? 1 : 0.3 + arrowIntro * 0.7;

    return (
      <g
        key={arrow.id}
        id={`arrow-g-${arrow.id}`}
        onClick={(e) => { e.stopPropagation(); handleArrowTapRef.current?.(arrow.id); }}
        style={{
          cursor: introProgress >= 1 ? 'pointer' : 'default',
          animation: isShaking ? 'arrowShake 0.5s ease' : 'none',
          opacity: introOpacity,
          transform: introScale < 1 ? `scale(${introScale})` : undefined,
          transformOrigin: introScale < 1 ? `${centerX}px ${centerY}px` : undefined,
          pointerEvents: introProgress >= 1 ? 'auto' : 'none',
        }}
      >
        {/* Tap target */}
        <path d={buildArrowPath(pts, cs, cornerR)} stroke="transparent" strokeWidth={cs * 0.45} fill="none" />

        {/* Hint glow */}
        {isHint && (
          <path d={bodyPathD} stroke={ARROW_HINT} strokeWidth={strokeW + 6} fill="none"
            strokeLinecap="round" strokeLinejoin="round" opacity={0.25}>
            <animate attributeName="opacity" values="0.1;0.35;0.1" dur="1s" repeatCount="indefinite" />
          </path>
        )}

        {/* Arrow body */}
        <path d={bodyPathD} stroke={color} strokeWidth={strokeW} fill="none"
          strokeLinecap="round" strokeLinejoin="round" />

        {/* Arrowhead */}
        <polygon points={head.points} fill={color} />
      </g>
    );
  };

  // ── Memoized board layer (dots + arrows + guides) ──
  // This is the expensive part: up to ~230 arrows, each with path geometry. We memoize it on
  // the GAMEPLAY state only — deliberately NOT on `zoom`/`panOffset`. So pinching, panning, and
  // the auto-zoom animation just re-composite this stable layer on the GPU instead of
  // re-rendering every arrow each frame (which is what made zoom stutter on dense boards).
  const cs = cellSize;
  const boardLayer = useMemo(() => {
    if (!currentLevel) return null;
    return (
      <>
        {/* Grid dots — hidden under arrows, appear instantly on removal */}
        {[...occupiedDots].map(key => {
          if (currentArrowCells.has(key)) return null;
          const [x, y] = key.split(',').map(Number);
          return (
            <circle key={`dot-${x}-${y}`} cx={x * cs} cy={y * cs}
              r={Math.max(2.5, cs * 0.045)}
              fill={theme.dotColor} />
          );
        })}
        {/* Arrows */}
        {arrows.map(arrow => renderArrow(arrow))}
        {/* Arrow path guide lines — rendered ON TOP of arrows */}
        {showGrid && arrows.map(arrow => {
          const tip = arrow.points[arrow.points.length - 1];
          const prev = arrow.points[arrow.points.length - 2];
          const dx = Math.sign(tip[0] - prev[0]);
          const dy = Math.sign(tip[1] - prev[1]);
          let ex = tip[0], ey = tip[1];
          if (dx > 0) ex = currentLevel.gridW - 1;
          else if (dx < 0) ex = 0;
          if (dy > 0) ey = currentLevel.gridH - 1;
          else if (dy < 0) ey = 0;
          return (
            <g key={`guide-${arrow.id}`}>
              <line x1={tip[0] * cs} y1={tip[1] * cs} x2={ex * cs} y2={ey * cs}
                stroke="#7B5EF7" strokeWidth={1.5} strokeOpacity={0.35} strokeDasharray="4 3" strokeLinecap="round" />
              <polyline points={arrow.points.map(([x, y]) => `${x * cs},${y * cs}`).join(' ')}
                fill="none" stroke="#7B5EF7" strokeWidth={1.5} strokeOpacity={0.2} strokeLinejoin="round" strokeLinecap="round" />
            </g>
          );
        })}
      </>
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    arrows, cs, currentLevel, showGrid, occupiedDots, currentArrowCells,
    hintArrowId, flyingId, shakeArrow, blockedFlyId, blockedRedIds,
    extractProgress, blockedFlyData, blockedFlyProgress, introProgress,
    activeDailyDate, themeName,
  ]);

  // ── League timer refresh ──
  useEffect(() => {
    if (selectTab !== 'league') return;
    const interval = setInterval(() => setLeagueTimeLeft(getWeekTimeRemaining()), 60000);
    setLeagueTimeLeft(getWeekTimeRemaining());
    return () => clearInterval(interval);
  }, [selectTab]);



  // ═══ Level Select ═══
  if (phase === 'levelSelect') {
    // Compute collections data
    const completedIds = Object.keys(progress.completed).map(Number);
    const totalCompleted = completedIds.length;
    const totalLevels = LEVELS.length;
    const perfectCount = completedIds.filter(id => progress.completed[id]?.heartsLost === 0).length;

    // Streak: longest consecutive completed levels
    let longestStreak = 0, currentStreak = 0;
    for (let i = 1; i <= totalLevels; i++) {
      if (progress.completed[i]) { currentStreak++; longestStreak = Math.max(longestStreak, currentStreak); }
      else currentStreak = 0;
    }

    // Total moves across all completions
    const totalMoves = completedIds.reduce((sum, id) => sum + (progress.completed[id]?.moves || 0), 0);

    // Best level (fewest moves relative to arrow count)
    let bestLevelId = null, bestRatio = Infinity;
    for (const id of completedIds) {
      const level = LEVELS.find(l => l.id === id);
      if (level) {
        const ratio = (progress.completed[id]?.moves || 999) / level.arrows.length;
        if (ratio < bestRatio) { bestRatio = ratio; bestLevelId = id; }
      }
    }

    // ── League / daily derived stats (for profile + collections) ──
    const completionPct = totalLevels > 0 ? Math.round((totalCompleted / totalLevels) * 100) : 0;
    const totalDailies = Object.keys(dailyProgress).length;
    const seasonHistory = (leagueData.seasonHistory || []).slice().reverse(); // newest first
    const bestRank = seasonHistory.length ? Math.min(...seasonHistory.map(s => s.rank)) : null;
    const highestTier = seasonHistory.reduce((m, s) => Math.max(m, s.tierIndex), leagueData.tierIndex);
    const promotionsWon = seasonHistory.filter(s => s.rank <= 5).length;

    // Records data — personal bests across play, league, and dailies
    const records = [
      { icon: <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#FF6B00" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>, label: 'Longest Streak', value: longestStreak, sub: 'consecutive levels' },
      { icon: <svg width="28" height="28" viewBox="0 0 24 24" fill="#FFD700" stroke="#FFD700" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>, label: 'Perfect Games', value: perfectCount, sub: 'no hearts lost' },
      { icon: <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#F59E0B" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5C7 4 7 7 7 7"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5C17 4 17 7 17 7"/><path d="M4 22h16"/><path d="M10 22V8"/><path d="M14 22V8"/><rect x="6" y="8" width="12" height="6" rx="1"/></svg>, label: 'Levels Cleared', value: totalCompleted, sub: `of ${totalLevels}` },
      { icon: <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#4A6CF7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/></svg>, label: 'Best Rank', value: bestRank ? `#${bestRank}` : '—', sub: 'best league finish' },
      { icon: <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#10B981" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><polyline points="9 16 11 18 15 14"/></svg>, label: 'Dailies Solved', value: totalDailies, sub: 'daily challenges' },
      { icon: <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#8B5CF6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>, label: 'Total Moves', value: totalMoves, sub: 'taps made' },
    ];

    // Badges — milestones across levels, perfection, streaks, leagues, dailies
    const badges = [
      { icon: <svg width="26" height="26" viewBox="0 0 24 24" fill="#FFD700" stroke="#E5A000" strokeWidth="1.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>, label: 'First Steps', desc: 'Complete your first level', progress: Math.min(totalCompleted, 1), target: 1 },
      { icon: <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#F59E0B" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>, label: 'Century', desc: 'Complete 100 levels', progress: Math.min(totalCompleted, 100), target: 100 },
      { icon: <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#8B5CF6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="7"/><polyline points="8.21 13.89 7 23 12 20 17 23 15.79 13.88"/></svg>, label: 'Perfect Run', desc: 'Complete a level with no hearts lost', progress: Math.min(perfectCount, 1), target: 1 },
      { icon: <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#06B6D4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3h12l4 6-10 13L2 9z"/><path d="M11 3l1 6h6"/><path d="M2 9h20"/></svg>, label: 'Flawless', desc: 'Earn 25 perfect games', progress: Math.min(perfectCount, 25), target: 25 },
      { icon: <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#FF6B00" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg>, label: 'On Fire', desc: 'Complete 5 levels in a row', progress: Math.min(longestStreak, 5), target: 5 },
      { icon: <svg width="26" height="26" viewBox="0 0 24 24" fill="#C0C0C0" stroke="#A0A0A0" strokeWidth="1.5" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>, label: 'Silver Tier', desc: 'Reach the Silver League', progress: Math.min(highestTier, 1), target: 1 },
      { icon: <svg width="26" height="26" viewBox="0 0 24 24" fill="#FFD700" stroke="#DAA520" strokeWidth="1.5" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>, label: 'Gold Tier', desc: 'Reach the Gold League', progress: Math.min(highestTier, 2), target: 2 },
      { icon: <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#10B981" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><polyline points="9 16 11 18 15 14"/></svg>, label: 'Daily Grinder', desc: 'Solve 7 daily challenges', progress: Math.min(totalDailies, 7), target: 7 },
      { icon: <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#7C3AED" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2a8 8 0 0 0-8 8c0 6 8 12 8 12s8-6 8-12a8 8 0 0 0-8-8z"/><circle cx="12" cy="10" r="3"/></svg>, label: 'Master Mind', desc: `Complete all ${totalLevels} levels`, progress: Math.min(totalCompleted, totalLevels), target: totalLevels },
    ];


    const fadeIn = cameFromWin;

    const currentLvl = LEVELS.find(l => l.id === progress.unlocked) || LEVELS[0];
    const _diff = getDifficulty(currentLvl);
    const diffLabel = _diff.label;
    const diffColor = _diff.color;

    const bottomTabs = [
      { id: 'home', label: 'Home', iconPath: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' },
      { id: 'challenges', label: 'Challenges', iconPath: 'calendar' },
      { id: 'league', label: 'League', iconPath: 'shield' },
      { id: 'collections', label: 'Profile', iconPath: 'person' },
      ];

    const renderBottomIcon = (tab, active) => {
      const color = active ? '#4A6CF7' : theme.navInactive;
      if (tab.id === 'home') return <svg width="22" height="22" viewBox="0 0 24 24" fill={active ? color : 'none'} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>;
      if (tab.id === 'challenges') return <svg width="22" height="22" viewBox="0 0 24 24" fill={active ? color : 'none'} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>;
      if (tab.id === 'league') return <svg width="22" height="22" viewBox="0 0 24 24" fill={active ? color : 'none'} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>;
      if (tab.id === 'collections') return <svg width="22" height="22" viewBox="0 0 24 24" fill={active ? color : 'none'} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>;
      return null;
    };

    return (
      <div style={{
        display: 'flex', flexDirection: 'column', height: '100%', background: BG_COLOR, color: ARROW_COLOR,
        animation: fadeIn ? 'fadeInScreen 0.8s ease-out' : 'none',
        position: 'relative', overflow: 'hidden',
      }}>
        {/* ── Top Bar ── */}
        <div style={{
          padding: 'calc(14px + env(safe-area-inset-top)) 16px 14px', display: 'flex', justifyContent: 'space-between',
          alignItems: 'center', position: 'relative', zIndex: 5,
        }}>
          <button onClick={() => setSelectTab('settings')} style={{
            width: 42, height: 42, borderRadius: 14, background: theme.cardBg,
            border: `1px solid ${theme.cardBorder}`, cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', color: ARROW_COLOR,
            backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
            transition: 'transform 0.15s ease, background 0.2s',
          }}
          onPointerDown={e => e.currentTarget.style.transform = 'scale(0.92)'}
          onPointerUp={e => e.currentTarget.style.transform = 'scale(1)'}
          onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          </button>

          {/* Daily streak — centered over the logo (home only) */}
          {selectTab === 'home' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, pointerEvents: 'none' }}>
              <svg width="30" height="30" viewBox="0 0 24 24" style={{ filter: 'drop-shadow(0 1px 3px rgba(241,85,30,0.5))' }}>
                <path d="M13.5.67s.74 2.65.74 4.8c0 2.06-1.35 3.73-3.41 3.73-2.07 0-3.63-1.67-3.63-3.73l.03-.36C5.21 7.51 4 10.62 4 14c0 4.42 3.58 8 8 8s8-3.58 8-8C20 8.61 17.41 3.8 13.5.67z" fill="#F1551E"/>
                <path d="M11.71 19c-1.78 0-3.22-1.4-3.22-3.14 0-1.62 1.05-2.76 2.81-3.12 1.77-.36 3.6-1.21 4.62-2.58.39 1.29.59 2.65.59 4.04 0 2.65-2.15 4.8-4.8 4.8z" fill="#FF9A4D"/>
              </svg>
              <span style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 900, color: ARROW_COLOR, lineHeight: 1 }}>{currentStreak}</span>
            </div>
          )}

          <button onClick={toggleTheme} style={{
            width: 42, height: 42, borderRadius: 14, background: theme.cardBg,
            border: `1px solid ${theme.cardBorder}`, cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
            transition: 'transform 0.15s ease, background 0.2s',
          }}
          onPointerDown={e => e.currentTarget.style.transform = 'scale(0.92)'}
          onPointerUp={e => e.currentTarget.style.transform = 'scale(1)'}
          onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
          >
            {themeName === 'light' ? <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={ARROW_COLOR} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg> : <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFD700" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>}
          </button>
        </div>

        {/* ── Scrollable Content ── */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          {selectTab === 'home' ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '0 24px', gap: 0 }}>
              {/* Logo */}
              <img
                src={themeName === 'dark' ? '/logo-dark-t.png' : '/logo-light-t.png'}
                alt="Arrow Sort Out"
                style={{ width: '48%', maxWidth: 200, marginBottom: 16, objectFit: 'contain' }}
              />

              {/* Level Info with slide transition */}
              <div style={{ position: 'relative', textAlign: 'center', minHeight: 42, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', width: '100%' }}>
                {levelTransition ? (
                  <>
                    <span key={'old-'+levelTransition.oldLevel} style={{
                      fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 700, color: ARROW_COLOR,
                      position: 'absolute', animation: 'slideOutRight 0.35s ease-in forwards',
                      whiteSpace: 'nowrap',
                    }}>Level {levelTransition.oldLevel}</span>
                    <span key={'new-'+levelTransition.newLevel} style={{
                      fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 700, color: ARROW_COLOR,
                      animation: 'slideInFromLeft 0.4s ease-out forwards',
                      animationDelay: '0.3s',
                      opacity: 0,
                      whiteSpace: 'nowrap',
                    }}>Level {levelTransition.newLevel}</span>
                  </>
                ) : (
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 30, fontWeight: 700, color: ARROW_COLOR, lineHeight: 1.2 }}>Level {progress.unlocked}</span>
                )}
              </div>
              <span style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: diffColor, marginTop: 6, letterSpacing: 1.5, textTransform: 'uppercase' }}>{diffLabel}</span>

              {/* Play Button */}
              <button onClick={() => {
                if (savedGameState && savedGameState.levelId === progress.unlocked) {
                  const s = savedGameState;
                  setCurrentLevelId(s.levelId);
                  setArrows(s.arrows);
                  setHearts(s.hearts);
                  setHeartsLost(s.heartsLost);
                  setMoveCount(s.moveCount);
                  setFlyingId(null);
                  setShakeArrow(null);
                  setBlockedFlyId(null);
                  setBlockedFlyProgress(0);
                  setBlockedFlyData(null);
                  setBlockedRedIds(new Set());
                  setShowClueTicker(false);
                  setUndoState(null);
                  setUndoUsed(false);
                  setHintArrowId(null);
                  setLevelComplete(false);
                  setWinCelebration(false);
                  setConfetti([]);
                  setExtractProgress(0);
                  setZoom(1);
                  setPanOffset({ x: 0, y: 0 });
                  zoomRenderRef.current = 1;
                  setZoomDurMs(550);
                  setLoadSeq(seq => seq + 1); // re-run auto-zoom for the resumed level
                  setShowGrid(false);
                  setIntroProgress(1);
                  setPhase('playing');
                  setSavedGameState(null);
                } else {
                  if (hearts <= 0) { setPhase('outOfHearts'); return; }
                  loadLevel(progress.unlocked);
                  setSavedGameState(null);
                }
              }} style={{
                marginTop: 24, padding: '18px 0', width: '85%', maxWidth: 300,
                borderRadius: 18, border: 'none', cursor: 'pointer',
                background: 'linear-gradient(135deg, #4A6CF7 0%, #7B5EF7 50%, #6C4AF7 100%)',
                color: '#fff', fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 900,
                letterSpacing: 3, boxShadow: '0 8px 32px rgba(74, 108, 247, 0.35), 0 2px 8px rgba(74, 108, 247, 0.2)',
                transition: 'transform 0.15s ease, box-shadow 0.15s ease',
                textTransform: 'uppercase',
              }}
              onPointerDown={e => e.currentTarget.style.transform = 'scale(0.96)'}
              onPointerUp={e => e.currentTarget.style.transform = 'scale(1)'}
              onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
              >{savedGameState && savedGameState.levelId === progress.unlocked ? 'CONTINUE' : 'PLAY'}</button>

              {/* Feature Cards Row (streak moved to the top bar, over the logo) */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', marginTop: 28 }}>
                {/* Leagues Card */}
                <div onClick={() => setSelectTab('league')} style={{
                  flex: 1, borderRadius: 14, padding: '12px 10px',
                  background: theme.cardBg, border: `1px solid ${theme.cardBorder}`,
                  backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
                  display: 'flex', alignItems: 'center', gap: 10,
                  position: 'relative', overflow: 'hidden', cursor: 'pointer',
                  transition: 'transform 0.1s ease',
                }}
                onPointerDown={e => e.currentTarget.style.transform = 'scale(0.97)'}
                onPointerUp={e => e.currentTarget.style.transform = 'scale(1)'}
                onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
                >
                  <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, background: `linear-gradient(90deg, ${LEAGUE_TIERS[leagueData.tierIndex].shieldGrad[0]}, ${LEAGUE_TIERS[leagueData.tierIndex].shieldGrad[1]})` }} />
                  <svg width="28" height="28" viewBox="0 0 72 72">
                    <defs><linearGradient id="home-shield" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={LEAGUE_TIERS[leagueData.tierIndex].shieldGrad[0]} /><stop offset="100%" stopColor={LEAGUE_TIERS[leagueData.tierIndex].shieldGrad[1]} /></linearGradient></defs>
                    <path d="M36 4L8 16v20c0 18 12 28 28 32 16-4 28-14 28-32V16z" fill="url(#home-shield)" />
                    <path d="M36 12L14 22v14c0 14 10 22 22 26 12-4 22-12 22-26V22z" fill="rgba(255,255,255,0.15)" />
                  </svg>
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: 12, fontWeight: 800, color: ARROW_COLOR }}>{LEAGUE_TIERS[leagueData.tierIndex].name.replace(' League', '')}</span>
                    <span style={{ fontSize: 10, fontFamily: 'var(--font-body)', color: theme.muted }}>{leagueData.score || 0} arrows</span>
                  </div>
                </div>

                {/* Daily Challenge Card */}
                <div onClick={() => setSelectTab('challenges')} style={{
                  flex: 1, borderRadius: 14, padding: '12px 10px',
                  background: theme.cardBg, border: `1px solid ${theme.cardBorder}`,
                  backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)',
                  display: 'flex', alignItems: 'center', gap: 10,
                  position: 'relative', overflow: 'hidden', cursor: 'pointer',
                }}>
                  <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 2, background: 'linear-gradient(90deg, #4A6CF7, #7B5EF7)' }} />
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#4A6CF7" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: 12, fontWeight: 800, color: ARROW_COLOR }}>Daily</span>
                    <span style={{ fontSize: 10, fontFamily: 'var(--font-body)', color: theme.muted }}>{new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                  </div>
                </div>
              </div>
              </div>

          ) : selectTab === 'challenges' ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              {/* Header with gradient */}
              <div style={{
                background: 'linear-gradient(135deg, #5B4BC4, #7B5EF7, #4A6CF7)',
                padding: '24px 20px 20px',
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12,
                borderRadius: '0 0 20px 20px',
                position: 'relative', overflow: 'hidden',
              }}>
                {/* Subtle shimmer dots */}
                {[...Array(12)].map((_, i) => (
                  <div key={i} style={{
                    position: 'absolute',
                    left: `${10 + (i * 23) % 80}%`, top: `${10 + (i * 17) % 60}%`,
                    width: 3 + (i % 3), height: 3 + (i % 3),
                    borderRadius: '50%', background: 'rgba(255,255,255,0.15)',
                    pointerEvents: 'none',
                  }} />
                ))}
                {/* Trophy icon */}
                <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#FFD700" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5C7 4 7 7 7 7"/>
                  <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5C17 4 17 7 17 7"/>
                  <path d="M4 22h16"/><path d="M10 22V8"/><path d="M14 22V8"/>
                  <rect x="6" y="8" width="12" height="6" rx="1" fill="rgba(255,215,0,0.2)"/>
                </svg>
                <span style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 800, color: '#fff', letterSpacing: 0.5 }}>Daily Challenges</span>
              </div>

              {/* Calendar section */}
              <div style={{ flex: 1, overflowY: 'auto', padding: '16px 16px 8px' }}>
                {(() => {
                  const cm = CHALLENGE_MONTHS[challengeMonthIdx];
                  if (!cm) return null;
                  const { year, month, label } = cm;
                  const daysInMonth = new Date(year, month, 0).getDate();
                  const firstDayOfWeek = new Date(year, month - 1, 1).getDay();
                  const startOffset = (firstDayOfWeek + 6) % 7;
                  const today = new Date();
                  const todayStr = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
                  const monthPrefix = `${year}-${String(month).padStart(2,'0')}`;
                  const completedCount = Object.keys(dailyProgress).filter(d => d.startsWith(monthPrefix)).length;
                  const dayHeaders = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
                  
                  // Is this month in the future?
                  const currentMonth = today.getFullYear() * 12 + today.getMonth();
                  const viewMonth = year * 12 + (month - 1);
                  const isFutureMonth = viewMonth > currentMonth;
                  
                  // Can navigate prev/next?
                  const canPrev = challengeMonthIdx > 0 && (testMode || !isFutureMonth || challengeMonthIdx > 0);
                  const maxIdx = testMode ? CHALLENGE_MONTHS.length - 1 : CHALLENGE_MONTHS.findIndex(m => (m.year * 12 + m.month - 1) > currentMonth) - 1;
                  const canNext = challengeMonthIdx < (maxIdx >= 0 ? maxIdx : CHALLENGE_MONTHS.length - 1);

                  return (
                    <>
                      {/* Month header with navigation + progress */}
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, padding: '0 4px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <button 
                            onClick={() => setChallengeMonthIdx(i => Math.max(0, i - 1))}
                            disabled={!canPrev}
                            style={{ width: 28, height: 28, borderRadius: 8, border: 'none', background: canPrev ? theme.cardBg : 'transparent', cursor: canPrev ? 'pointer' : 'default', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: canPrev ? 1 : 0.3, color: ARROW_COLOR }}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
                          </button>
                          <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 800, color: ARROW_COLOR, minWidth: 110, textAlign: 'center' }}>{label}</span>
                          <button 
                            onClick={() => setChallengeMonthIdx(i => Math.min(CHALLENGE_MONTHS.length - 1, i + 1))}
                            disabled={!canNext}
                            style={{ width: 28, height: 28, borderRadius: 8, border: 'none', background: canNext ? theme.cardBg : 'transparent', cursor: canNext ? 'pointer' : 'default', display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: canNext ? 1 : 0.3, color: ARROW_COLOR }}
                          >
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                          </button>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {isFutureMonth && testMode && (
                            <span style={{ fontFamily: 'var(--font-display)', fontSize: 9, fontWeight: 900, color: '#E74C3C', background: 'rgba(231,76,60,0.15)', padding: '2px 6px', borderRadius: 4, letterSpacing: 1 }}>TEST</span>
                          )}
                          <svg width="18" height="18" viewBox="0 0 24 24" fill="#FFD700" stroke="#E5A000" strokeWidth="1.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                          <span style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 800, color: ARROW_COLOR }}>{completedCount}/{daysInMonth}</span>
                        </div>
                      </div>

                      {/* Day headers */}
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4, marginBottom: 6 }}>
                        {dayHeaders.map(d => (
                          <div key={d} style={{ textAlign: 'center', fontFamily: 'var(--font-display)', fontSize: 11, fontWeight: 700, color: theme.muted, padding: '4px 0' }}>{d}</div>
                        ))}
                      </div>

                      {/* Calendar grid */}
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 4 }}>
                        {[...Array(startOffset)].map((_, i) => <div key={'e'+i} />)}
                        {[...Array(daysInMonth)].map((_, i) => {
                          const day = i + 1;
                          const dateStr = `${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
                          const isToday = dateStr === todayStr;
                          const isCompleted = !!dailyProgress[dateStr];
                          const hasChallenge = hasDailyChallenge(dateStr);
                          const dayDate = new Date(year, month-1, day);
                          const isFuture = dayDate > today;
                          // Test mode: can play any day; Normal: only past + today
                          const canPlay = hasChallenge && !isCompleted && (testMode || !isFuture);

                          return (
                            <button
                              key={day}
                              onClick={() => { if (canPlay) loadDailyLevel(dateStr); }}
                              disabled={!canPlay}
                              style={{
                                aspectRatio: '1', borderRadius: 12,
                                border: isToday ? '2px solid #4A6CF7' : isCompleted ? '2px solid #FFD700' : `1px solid ${theme.cardBorder}`,
                                background: isCompleted
                                  ? 'linear-gradient(135deg, rgba(255,215,0,0.15), rgba(255,215,0,0.05))'
                                  : isToday
                                    ? 'linear-gradient(135deg, rgba(74,108,247,0.15), rgba(74,108,247,0.05))'
                                    : theme.cardBg,
                                cursor: canPlay ? 'pointer' : 'default',
                                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                                gap: 2, padding: 0,
                                opacity: (isFuture && !testMode) ? 0.35 : 1,
                                transition: 'transform 0.1s ease',
                                position: 'relative',
                              }}
                              onPointerDown={e => { if (canPlay) e.currentTarget.style.transform = 'scale(0.93)'; }}
                              onPointerUp={e => e.currentTarget.style.transform = 'scale(1)'}
                              onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
                            >
                              {isCompleted && (
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="#FFD700" stroke="#E5A000" strokeWidth="1.5" style={{ position: 'absolute', top: 3, right: 3 }}>
                                  <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
                                </svg>
                              )}
                              <span style={{
                                fontFamily: 'var(--font-display)',
                                fontSize: 16, fontWeight: isToday ? 900 : 700,
                                color: isCompleted ? '#FFD700' : isToday ? '#4A6CF7' : ARROW_COLOR,
                              }}>{day}</span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Play Today button — only if viewing current month */}
                      {!isFutureMonth && (() => {
                        const todayChallenge = hasDailyChallenge(todayStr);
                        const todayCompleted = !!dailyProgress[todayStr];
                        if (!todayChallenge || todayStr.indexOf(monthPrefix) !== 0) return null;
                        return (
                          <button
                            onClick={() => { if (!todayCompleted) loadDailyLevel(todayStr); }}
                            disabled={todayCompleted}
                            style={{
                              width: '100%', padding: '14px 0', borderRadius: 16, border: 'none',
                              background: todayCompleted ? theme.cardBg : 'linear-gradient(135deg, #5B4BC4, #7B5EF7, #4A6CF7)',
                              color: todayCompleted ? theme.muted : '#fff',
                              fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 800,
                              cursor: todayCompleted ? 'default' : 'pointer',
                              marginTop: 20, letterSpacing: 0.5,
                              boxShadow: todayCompleted ? 'none' : '0 4px 20px rgba(74,108,247,0.3)',
                              transition: 'transform 0.15s ease',
                            }}
                            onPointerDown={e => { if (!todayCompleted) e.currentTarget.style.transform = 'scale(0.97)'; }}
                            onPointerUp={e => e.currentTarget.style.transform = 'scale(1)'}
                            onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
                          >
                            {todayCompleted ? '✓ Completed Today' : 'Play Today\'s Challenge'}
                          </button>
                        );
                      })()}
                    </>
                  );
                })()}
              </div>
            </div>

          ) : selectTab === 'league' ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              {/* League Header */}
              {(() => {
                const tier = LEAGUE_TIERS[leagueData.tierIndex];
                return (
                  <div style={{
                    background: `linear-gradient(135deg, ${tier.shieldGrad[0]}22, ${tier.shieldGrad[1]}22)`,
                    padding: '20px 20px 16px',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
                    borderRadius: '0 0 20px 20px',
                    position: 'relative',
                  }}>
                    {/* Info button */}
                    <button onClick={() => setShowLeagueInfo(true)} style={{
                      position: 'absolute', top: 16, right: 16, width: 28, height: 28, borderRadius: 14,
                      background: theme.cardBg, border: `1px solid ${theme.cardBorder}`, cursor: 'pointer',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', color: theme.muted,
                      fontSize: 13, fontWeight: 800, fontFamily: 'var(--font-display)',
                    }}>i</button>
                    {/* Shield */}
                    <svg width="72" height="72" viewBox="0 0 72 72">
                      <defs>
                        <linearGradient id={`shield-${tier.id}`} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={tier.shieldGrad[0]} />
                          <stop offset="100%" stopColor={tier.shieldGrad[1]} />
                        </linearGradient>
                      </defs>
                      <path d="M36 4L8 16v20c0 18 12 28 28 32 16-4 28-14 28-32V16z" fill={`url(#shield-${tier.id})`} stroke={tier.accent} strokeWidth="2" />
                      <path d="M36 12L14 22v14c0 14 10 22 22 26 12-4 22-12 22-26V22z" fill="rgba(255,255,255,0.15)" />
                    </svg>
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 900, color: tier.color }}>{tier.name}</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={theme.muted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
                      <span style={{ fontFamily: 'var(--font-display)', fontSize: 13, color: theme.muted }}>{leagueTimeLeft.text} left</span>
                    </div>
                  </div>
                );
              })()}

              {/* Leaderboard */}
              <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px' }}>
                {(() => {
                  const leaderboard = getLeaderboard(leagueData, userProfile);
                  const promoZone = 5;
                  const safeZone = 25;
                  return (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
                      {leaderboard.map((player, idx) => {
                        const rank = idx + 1;
                        const isUser = player.isUser;
                        const isPromo = rank <= promoZone;
                        const isDemo = rank > safeZone;
                        const showPromoLine = rank === promoZone;
                        const showDemoLine = rank === safeZone;

                        return (
                          <div key={player.id}>
                            <button
                              onClick={() => { if (isUser) setSelectTab('collections'); }}
                              style={{
                                width: '100%', display: 'flex', alignItems: 'center', gap: 10,
                                padding: '10px 12px', borderRadius: 12,
                                border: isUser ? `1px solid ${LEAGUE_TIERS[leagueData.tierIndex].color}40` : 'none',
                                borderLeft: isUser ? `3px solid ${LEAGUE_TIERS[leagueData.tierIndex].color}` : 'none',
                                background: isUser
                                  ? `linear-gradient(135deg, ${LEAGUE_TIERS[leagueData.tierIndex].color}20, ${LEAGUE_TIERS[leagueData.tierIndex].accent}12)`
                                  : 'transparent',
                                cursor: isUser ? 'pointer' : 'default',
                                transition: 'background 0.2s',
                              }}
                            >
                              {/* Rank */}
                              <span style={{
                                fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 900,
                                color: isPromo ? '#50C878' : isDemo ? '#E74C3C' : theme.muted,
                                width: 28, textAlign: 'center', flexShrink: 0,
                              }}>{rank}</span>
                              {/* Flag */}
                              <div style={{ width: 30, height: 30, borderRadius: 15, overflow: 'hidden', flexShrink: 0, border: isUser ? `2px solid ${LEAGUE_TIERS[leagueData.tierIndex].color}` : '2px solid transparent' }}
                                dangerouslySetInnerHTML={{ __html: renderFlag(player.flagId, 30) }} />
                              {/* Name + YOU badge */}
                              <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 6, overflow: 'hidden' }}>
                                <span style={{
                                  fontFamily: 'var(--font-display)', fontSize: 14,
                                  fontWeight: isUser ? 800 : 600, color: isUser ? ARROW_COLOR : theme.muted,
                                  textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                }}>{player.username}</span>
                                {isUser && (
                                  <span style={{
                                    fontFamily: 'var(--font-display)', fontSize: 8, fontWeight: 900,
                                    color: '#fff', background: LEAGUE_TIERS[leagueData.tierIndex].color,
                                    padding: '1px 5px', borderRadius: 4, letterSpacing: 1, flexShrink: 0,
                                  }}>YOU</span>
                                )}
                              </div>
                              {/* Score (arrows sorted) */}
                              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={LEAGUE_TIERS[leagueData.tierIndex].color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
                                <span style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: ARROW_COLOR }}>{player.score}</span>
                              </div>
                            </button>
                            {/* Promotion zone divider */}
                            {showPromoLine && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px' }}>
                                <div style={{ flex: 1, height: 1, background: '#50C878' }} />
                                <span style={{ fontFamily: 'var(--font-display)', fontSize: 10, fontWeight: 800, color: '#50C878', letterSpacing: 1 }}>
                                  <svg width="10" height="10" viewBox="0 0 24 24" fill="#50C878" stroke="none" style={{ verticalAlign: -1, marginRight: 4 }}><path d="M12 2l8 14H4z"/></svg>
                                  PROMOTION ZONE
                                  <svg width="10" height="10" viewBox="0 0 24 24" fill="#50C878" stroke="none" style={{ verticalAlign: -1, marginLeft: 4 }}><path d="M12 2l8 14H4z"/></svg>
                                </span>
                                <div style={{ flex: 1, height: 1, background: '#50C878' }} />
                              </div>
                            )}
                            {/* Demotion zone divider */}
                            {showDemoLine && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px' }}>
                                <div style={{ flex: 1, height: 1, background: '#E74C3C' }} />
                                <span style={{ fontFamily: 'var(--font-display)', fontSize: 10, fontWeight: 800, color: '#E74C3C', letterSpacing: 1 }}>
                                  <svg width="10" height="10" viewBox="0 0 24 24" fill="#E74C3C" stroke="none" style={{ verticalAlign: -1, marginRight: 4, transform: 'rotate(180deg)' }}><path d="M12 2l8 14H4z"/></svg>
                                  DEMOTION ZONE
                                  <svg width="10" height="10" viewBox="0 0 24 24" fill="#E74C3C" stroke="none" style={{ verticalAlign: -1, marginLeft: 4, transform: 'rotate(180deg)' }}><path d="M12 2l8 14H4z"/></svg>
                                </span>
                                <div style={{ flex: 1, height: 1, background: '#E74C3C' }} />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>

              {/* ── Sticky "Your Position" bar ── */}
              {(() => {
                const leaderboard = getLeaderboard(leagueData, userProfile);
                const userIdx = leaderboard.findIndex(p => p.isUser);
                const userRank = userIdx + 1;
                const isPromo = userRank <= 5;
                const isDemo = userRank > 25;
                const tier = LEAGUE_TIERS[leagueData.tierIndex];
                return (
                  <div style={{
                    padding: '10px 16px',
                    borderTop: `1px solid ${theme.cardBorder}`,
                    background: theme.cardBg,
                    display: 'flex', alignItems: 'center', gap: 10,
                    flexShrink: 0,
                  }}>
                    <div style={{
                      width: 32, height: 32, borderRadius: 16,
                      background: isPromo ? 'rgba(80,200,120,0.15)' : isDemo ? 'rgba(231,76,60,0.15)' : `${tier.color}15`,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      border: `2px solid ${isPromo ? '#50C878' : isDemo ? '#E74C3C' : tier.color}`,
                    }}>
                      <span style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 900, color: isPromo ? '#50C878' : isDemo ? '#E74C3C' : tier.color }}>{userRank}</span>
                    </div>
                    <div style={{ width: 28, height: 28, borderRadius: 14, overflow: 'hidden', flexShrink: 0, border: `2px solid ${tier.color}` }}
                      dangerouslySetInnerHTML={{ __html: renderFlag(userProfile.flagId, 28) }} />
                    <div style={{ flex: 1 }}>
                      <span style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: ARROW_COLOR }}>{userProfile.username}</span>
                      <span style={{ fontFamily: 'var(--font-display)', fontSize: 10, fontWeight: 800, color: isPromo ? '#50C878' : isDemo ? '#E74C3C' : theme.muted, marginLeft: 8 }}>
                        {isPromo ? 'Promotion' : isDemo ? 'Demotion' : 'Safe'}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={tier.color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
                      <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: ARROW_COLOR }}>{leagueData.score || 0}</span>
                    </div>
                  </div>
                );
              })()}


              {/* ── League Info Modal ── */}
              {showLeagueInfo && (
                <div style={{
                  position: 'fixed', inset: 0, zIndex: 100,
                  background: 'rgba(0,0,0,0.6)',
                  backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  padding: 24, animation: 'fadeInScreen 0.3s ease-out',
                }} onClick={() => setShowLeagueInfo(false)}>
                  <div onClick={e => e.stopPropagation()} style={{
                    width: '100%', maxWidth: 340,
                    background: themeName === 'dark' ? 'rgba(20,20,36,0.97)' : 'rgba(255,255,255,0.98)',
                    borderRadius: 24, padding: '32px 24px 24px',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20,
                    border: `1px solid ${theme.cardBorder}`,
                    boxShadow: '0 16px 48px rgba(0,0,0,0.3)',
                  }}>
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 900, color: ARROW_COLOR }}>Leagues</span>

                    {/* All tier shields */}
                    <div style={{ display: 'flex', gap: 8, justifyContent: 'center', alignItems: 'flex-end' }}>
                      {LEAGUE_TIERS.map((t, i) => {
                        const isActive = i === leagueData.tierIndex;
                        const sz = isActive ? 44 : 34;
                        return (
                          <div key={t.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                            <svg width={sz} height={sz} viewBox="0 0 72 72" style={{ opacity: i <= leagueData.tierIndex ? 1 : 0.35 }}>
                              <defs><linearGradient id={`info-shield-${t.id}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={t.shieldGrad[0]} /><stop offset="100%" stopColor={t.shieldGrad[1]} /></linearGradient></defs>
                              <path d="M36 4L8 16v20c0 18 12 28 28 32 16-4 28-14 28-32V16z" fill={`url(#info-shield-${t.id})`} stroke={t.accent} strokeWidth="2" />
                              <path d="M36 12L14 22v14c0 14 10 22 22 26 12-4 22-12 22-26V22z" fill="rgba(255,255,255,0.15)" />
                            </svg>
                            {isActive && <div style={{ width: 4, height: 4, borderRadius: 2, background: t.color }} />}
                          </div>
                        );
                      })}
                    </div>

                    {/* Description */}
                    <span style={{ fontFamily: 'var(--font-body)', fontSize: 14, color: theme.muted, textAlign: 'center', lineHeight: 1.6 }}>
                      Finish in the <span style={{ color: '#50C878', fontWeight: 700 }}>top 5</span> to promote to a higher league. Finish in the <span style={{ color: '#E74C3C', fontWeight: 700 }}>bottom 5</span> to be demoted.
                    </span>

                    {/* How scoring works */}
                    <div style={{ width: '100%', padding: '14px 16px', borderRadius: 14, background: theme.cardBg, border: `1px solid ${theme.cardBorder}` }}>
                      <span style={{ fontFamily: 'var(--font-display)', fontSize: 12, fontWeight: 800, color: ARROW_COLOR, marginBottom: 8, display: 'block' }}>How scoring works</span>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#50C878" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
                          <span style={{ fontSize: 13, color: theme.muted, lineHeight: 1.4 }}>Every arrow you sort out earns <span style={{ color: '#50C878', fontWeight: 700 }}>+1 arrow</span></span>
                        </div>
                        <div style={{ fontSize: 12, color: theme.muted, lineHeight: 1.5 }}>
                          Play levels and daily challenges to sort arrows and climb the leaderboard!
                        </div>
                      </div>
                    </div>

                    <button onClick={() => setShowLeagueInfo(false)} style={{
                      width: '100%', padding: '13px 0', borderRadius: 14, border: 'none',
                      background: `linear-gradient(135deg, ${LEAGUE_TIERS[leagueData.tierIndex].shieldGrad[0]}, ${LEAGUE_TIERS[leagueData.tierIndex].shieldGrad[1]})`,
                      color: '#fff', fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 800,
                      cursor: 'pointer',
                    }}>Got it</button>
                  </div>
                </div>
              )}
            </div>

          ) : selectTab === 'collections' ? (
            <div style={{ flex: 1, overflowY: 'auto', padding: '16px', position: 'relative' }}>

              {/* ═══ PROFILE CARD ═══ */}
              {(() => {
                const tier = LEAGUE_TIERS[leagueData.tierIndex];
                const profileStats = [
                  { value: totalCompleted, label: 'Cleared', color: '#F59E0B', icon: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#F59E0B" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5C7 4 7 7 7 7"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5C17 4 17 7 17 7"/><path d="M4 22h16"/><path d="M10 22V8"/><path d="M14 22V8"/><rect x="6" y="8" width="12" height="6" rx="1"/></svg> },
                  { value: perfectCount, label: 'Perfect', color: '#FFD700', icon: <svg width="17" height="17" viewBox="0 0 24 24" fill="#FFD700" stroke="#FFD700" strokeWidth="1.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg> },
                  { value: longestStreak, label: 'Best Streak', color: '#FF6B00', icon: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#FF6B00" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></svg> },
                  { value: leagueData.score || 0, label: 'This Week', color: '#50C878', icon: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#50C878" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg> },
                  { value: bestRank ? `#${bestRank}` : '—', label: 'Best Rank', color: '#4A6CF7', icon: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#4A6CF7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/></svg> },
                  { value: totalDailies, label: 'Dailies', color: '#06B6D4', icon: <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#06B6D4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg> },
                ];
                return (
                  <div style={{
                    background: `linear-gradient(160deg, ${tier.color}1F, ${theme.recordCardBg} 60%)`,
                    borderRadius: 22, padding: '22px 20px 20px',
                    marginBottom: 20,
                    border: `1px solid ${tier.color}33`,
                    backdropFilter: 'blur(14px)', WebkitBackdropFilter: 'blur(14px)',
                    position: 'relative', overflow: 'hidden',
                  }}>
                    {/* soft tier glow */}
                    <div style={{ position: 'absolute', top: -40, right: -30, width: 120, height: 120, borderRadius: '50%', background: `radial-gradient(circle, ${tier.color}26, transparent 70%)`, pointerEvents: 'none' }} />

                    {/* Edit button */}
                    <button onClick={() => setShowProfileModal(true)} style={{
                      position: 'absolute', top: 14, right: 14, width: 32, height: 32, borderRadius: 10,
                      background: theme.cardBg, border: `1px solid ${theme.cardBorder}`, cursor: 'pointer',
                      display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1,
                      transition: 'transform 0.1s ease',
                    }}
                    onPointerDown={e => e.currentTarget.style.transform = 'scale(0.9)'}
                    onPointerUp={e => e.currentTarget.style.transform = 'scale(1)'}
                    onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={theme.muted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                    </button>

                    {/* Avatar row */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 18 }}>
                      <div style={{
                        width: 60, height: 60, borderRadius: 30, overflow: 'hidden', flexShrink: 0,
                        border: `3px solid ${tier.color}`,
                        boxShadow: `0 0 18px ${tier.color}40`,
                      }} dangerouslySetInnerHTML={{ __html: renderFlag(userProfile.flagId, 60) }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 900, color: ARROW_COLOR, lineHeight: 1.2, marginBottom: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {userProfile.username}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 10px 3px 6px', borderRadius: 10, background: `${tier.color}22` }}>
                            <svg width="14" height="14" viewBox="0 0 72 72">
                              <defs><linearGradient id="prof-shield" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={tier.shieldGrad[0]} /><stop offset="100%" stopColor={tier.shieldGrad[1]} /></linearGradient></defs>
                              <path d="M36 4L8 16v20c0 18 12 28 28 32 16-4 28-14 28-32V16z" fill="url(#prof-shield)" />
                            </svg>
                            <span style={{ fontFamily: 'var(--font-display)', fontSize: 11, fontWeight: 800, color: tier.color }}>{tier.name.replace(' League', '')}</span>
                          </div>
                          <span style={{ fontFamily: 'var(--font-display)', fontSize: 10, fontWeight: 700, color: theme.muted, letterSpacing: 0.3 }}>
                            Since {new Date(userProfile.createdAt || Date.now()).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Completion progress */}
                    <div style={{ marginBottom: 16 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
                        <span style={{ fontFamily: 'var(--font-display)', fontSize: 11, fontWeight: 800, color: theme.muted, letterSpacing: 0.5 }}>GAME PROGRESS</span>
                        <span style={{ fontFamily: 'var(--font-display)', fontSize: 12, fontWeight: 800, color: ARROW_COLOR }}>
                          {totalCompleted}<span style={{ color: theme.muted }}> / {totalLevels}</span>
                          <span style={{ color: tier.color, marginLeft: 6 }}>{completionPct}%</span>
                        </span>
                      </div>
                      <div style={{ height: 8, borderRadius: 4, background: theme.progressBg, overflow: 'hidden' }}>
                        <div style={{ height: '100%', borderRadius: 4, width: `${Math.max(completionPct, 1.5)}%`, background: `linear-gradient(90deg, ${tier.shieldGrad[0]}, ${tier.shieldGrad[1]})`, transition: 'width 0.6s ease' }} />
                      </div>
                    </div>

                    {/* Stats grid 3×2 */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                      {profileStats.map((stat, si) => (
                        <div key={si} style={{
                          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
                          padding: '11px 6px', borderRadius: 14,
                          background: theme.cardBg, border: `1px solid ${theme.cardBorder}`,
                        }}>
                          {stat.icon}
                          <span style={{ fontFamily: 'var(--font-display)', fontSize: 19, fontWeight: 900, color: ARROW_COLOR }}>{stat.value}</span>
                          <span style={{ fontFamily: 'var(--font-display)', fontSize: 9, fontWeight: 700, color: theme.muted, letterSpacing: 0.5 }}>{stat.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Profile Edit Modal */}
              {showProfileModal && (
                <div style={{
                  position: 'fixed', inset: 0, zIndex: 100,
                  background: 'rgba(0,0,0,0.6)',
                  backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  padding: 24, animation: 'fadeInScreen 0.3s ease-out',
                }} onClick={() => setShowProfileModal(false)}>
                  <div onClick={e => e.stopPropagation()} style={{
                    width: '100%', maxWidth: 340,
                    background: themeName === 'dark' ? 'rgba(20,20,36,0.97)' : 'rgba(255,255,255,0.98)',
                    borderRadius: 24, padding: '28px 24px',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20,
                    border: `1px solid ${theme.cardBorder}`,
                    boxShadow: '0 16px 48px rgba(0,0,0,0.3)',
                  }}>
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 900, color: ARROW_COLOR }}>Edit Profile</span>
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: 12, width: '100%',
                      padding: '12px 14px', borderRadius: 14,
                      background: theme.cardBg, border: `1px solid ${theme.cardBorder}`,
                    }}>
                      <div style={{ width: 36, height: 36, borderRadius: 18, overflow: 'hidden', flexShrink: 0 }}
                        dangerouslySetInnerHTML={{ __html: renderFlag(userProfile.flagId, 36) }} />
                      <input type="text" value={userProfile.username}
                        onChange={e => setUserProfile(p => ({ ...p, username: e.target.value.slice(0, 20) }))}
                        maxLength={20}
                        style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 700, color: ARROW_COLOR }} />
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={theme.muted} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
                    </div>
                    <div style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ fontFamily: 'var(--font-display)', fontSize: 12, fontWeight: 800, color: theme.muted, letterSpacing: 0.5 }}>Choose your flag</span>
                      <div style={{ flex: 1, height: 1, background: theme.divider }} />
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 6, width: '100%' }}>
                      {FLAGS.map(f => (
                        <button key={f.id} onClick={() => setUserProfile(p => ({ ...p, flagId: f.id }))} style={{
                          width: '100%', aspectRatio: '1', borderRadius: 10,
                          border: f.id === userProfile.flagId ? '2px solid #4A6CF7' : `1px solid ${theme.cardBorder}`,
                          background: f.id === userProfile.flagId ? 'rgba(74,108,247,0.1)' : theme.cardBg,
                          cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                          padding: 0, position: 'relative', transition: 'transform 0.1s ease',
                        }}
                        onPointerDown={e => e.currentTarget.style.transform = 'scale(0.9)'}
                        onPointerUp={e => e.currentTarget.style.transform = 'scale(1)'}
                        onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
                        >
                          <div dangerouslySetInnerHTML={{ __html: renderFlag(f.id, 28) }} />
                          {f.id === userProfile.flagId && (
                            <div style={{ position: 'absolute', top: 1, right: 1, width: 12, height: 12, borderRadius: 6, background: '#4A6CF7', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <svg width="7" height="7" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                    <button onClick={() => { saveProfile(userProfile); setShowProfileModal(false); }} style={{
                      width: '100%', padding: '13px 0', borderRadius: 14, border: 'none',
                      background: `linear-gradient(135deg, ${LEAGUE_TIERS[leagueData.tierIndex].shieldGrad[0]}, ${LEAGUE_TIERS[leagueData.tierIndex].shieldGrad[1]})`,
                      color: '#fff', fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 800, cursor: 'pointer',
                    }}>Save</button>
                    <button onClick={() => setShowProfileModal(false)} style={{
                      width: '100%', padding: '12px 0', borderRadius: 14, border: `1px solid ${theme.cardBorder}`,
                      background: 'transparent', color: theme.muted, fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, cursor: 'pointer',
                    }}>Cancel</button>
                  </div>
                </div>
              )}

              {/* ═══ SEASON HISTORY ═══ */}
              {seasonHistory.length > 0 && (
                <div style={{ marginBottom: 24 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: theme.sectionTitle, letterSpacing: 1 }}>SEASON HISTORY</span>
                    <div style={{ flex: 1, height: 1, background: theme.divider }} />
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {seasonHistory.slice(0, 8).map((s, si) => {
                      const t = LEAGUE_TIERS[s.tierIndex] || LEAGUE_TIERS[0];
                      const promoted = s.rank <= 5 && s.tierIndex < LEAGUE_TIERS.length - 1;
                      const demoted = s.rank > 25 && s.tierIndex > 0;
                      const oc = promoted ? { c: '#50C878', t: 'Promoted' } : demoted ? { c: '#E74C3C', t: 'Demoted' } : { c: theme.muted, t: 'Held' };
                      return (
                        <div key={si} style={{
                          display: 'flex', alignItems: 'center', gap: 12,
                          padding: '11px 14px', borderRadius: 14,
                          background: theme.recordCardBg, border: `1px solid ${theme.cardBorder}`,
                          backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
                        }}>
                          <svg width="30" height="30" viewBox="0 0 72 72" style={{ flexShrink: 0 }}>
                            <defs><linearGradient id={`hist-shield-${si}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={t.shieldGrad[0]} /><stop offset="100%" stopColor={t.shieldGrad[1]} /></linearGradient></defs>
                            <path d="M36 4L8 16v20c0 18 12 28 28 32 16-4 28-14 28-32V16z" fill={`url(#hist-shield-${si})`} stroke={t.accent} strokeWidth="2.5" />
                          </svg>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: ARROW_COLOR }}>{t.name.replace(' League', '')}</div>
                            <div style={{ fontFamily: 'var(--font-display)', fontSize: 10, fontWeight: 600, color: theme.muted }}>{s.weekId} · {s.score} arrows</div>
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3 }}>
                            <span style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 900, color: ARROW_COLOR }}>#{s.rank}</span>
                            <span style={{ fontFamily: 'var(--font-display)', fontSize: 9, fontWeight: 800, color: oc.c, letterSpacing: 0.5 }}>{oc.t}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Records section */}
              <div style={{ marginBottom: 24 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: theme.sectionTitle, letterSpacing: 1 }}>RECORDS</span>
                  <div style={{ flex: 1, height: 1, background: theme.divider }} />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                  {records.map((r, i) => (
                    <button key={i} onClick={() => setCollectionDetail({ type: 'record', ...r })} style={{
                      background: theme.recordCardBg, borderRadius: 16, padding: '18px 10px',
                      display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
                      border: `1px solid ${theme.cardBorder}`, cursor: 'pointer',
                      backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
                      transition: 'transform 0.15s ease',
                    }}
                    onPointerDown={e => e.currentTarget.style.transform = 'scale(0.95)'}
                    onPointerUp={e => e.currentTarget.style.transform = 'scale(1)'}
                    onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
                    >
                      <div style={{ width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{r.icon}</div>
                      <span style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 900, color: theme.recordCardText }}>{r.value}</span>
                      <span style={{ fontFamily: 'var(--font-display)', fontSize: 10, fontWeight: 700, color: theme.muted, textAlign: 'center', lineHeight: 1.3 }}>{r.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Awards section */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: theme.sectionTitle, letterSpacing: 1 }}>AWARDS</span>
                  <div style={{ flex: 1, height: 1, background: theme.divider }} />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                  {badges.map((b, i) => {
                    const bUnlocked = b.progress >= b.target;
                    const pct = (b.progress / b.target) * 100;
                    return (
                      <button key={i} onClick={() => setCollectionDetail({ type: 'badge', ...b, unlocked: bUnlocked })} style={{
                        background: bUnlocked ? theme.recordCardBg : theme.cardBg,
                        borderRadius: 16, padding: '16px 8px',
                        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                        border: `1px solid ${bUnlocked ? theme.cardBorder : theme.cardBorder}`,
                        opacity: bUnlocked ? 1 : 0.7, cursor: 'pointer',
                        backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
                        transition: 'transform 0.15s ease',
                      }}
                      onPointerDown={e => e.currentTarget.style.transform = 'scale(0.95)'}
                      onPointerUp={e => e.currentTarget.style.transform = 'scale(1)'}
                      onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
                      >
                        <div style={{ width: 30, height: 30, display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: bUnlocked ? 1 : 0.4 }}>{b.icon}</div>
                        <span style={{ fontFamily: 'var(--font-display)', fontSize: 10, fontWeight: 800, color: bUnlocked ? theme.recordCardText : ARROW_COLOR, textAlign: 'center', lineHeight: 1.3 }}>{b.label}</span>
                        {!bUnlocked && (
                          <div style={{ width: '85%' }}>
                            <div style={{ height: 4, borderRadius: 2, background: theme.progressBg, overflow: 'hidden' }}>
                              <div style={{ height: '100%', borderRadius: 2, width: `${pct}%`, background: 'linear-gradient(90deg, #F59E0B, #FF6B00)', transition: 'width 0.5s ease' }} />
                            </div>
                            <span style={{ fontSize: 8, color: theme.muted, fontFamily: 'var(--font-display)', display: 'block', textAlign: 'center', marginTop: 3 }}>{b.progress} / {b.target}</span>
                          </div>
                        )}
                        {bUnlocked && <span style={{ fontSize: 8, color: theme.muted, fontFamily: 'var(--font-display)' }}>Earned</span>}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* ═══ DAILY CHALLENGES ═══ */}
              <div style={{ marginTop: 24 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: theme.sectionTitle, letterSpacing: 1 }}>DAILY CHALLENGES</span>
                  <div style={{ flex: 1, height: 1, background: theme.divider }} />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                  {CHALLENGE_MONTHS.map((cm, mi) => {
                    const monthPrefix = `${cm.year}-${String(cm.month).padStart(2, '0')}`;
                    const daysInMonth = new Date(cm.year, cm.month, 0).getDate();
                    const completedDays = Object.keys(dailyProgress).filter(d => d.startsWith(monthPrefix)).length;
                    const pct = Math.min(100, (completedDays / daysInMonth) * 100);
                    const isComplete = completedDays >= daysInMonth;
                    const monthShort = new Date(cm.year, cm.month - 1).toLocaleDateString('en-US', { month: 'short' });
                    return (
                      <button key={mi} onClick={() => setSelectTab('challenges')} style={{
                        background: isComplete ? theme.recordCardBg : theme.cardBg,
                        borderRadius: 16, padding: '14px 8px',
                        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                        border: `1px solid ${isComplete ? '#50C87840' : theme.cardBorder}`,
                        cursor: 'pointer',
                        backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
                        transition: 'transform 0.15s ease',
                        opacity: completedDays > 0 || cm.month <= new Date().getMonth() + 1 ? 1 : 0.5,
                      }}
                      onPointerDown={e => e.currentTarget.style.transform = 'scale(0.95)'}
                      onPointerUp={e => e.currentTarget.style.transform = 'scale(1)'}
                      onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
                      >
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke={isComplete ? '#50C878' : completedDays > 0 ? '#F59E0B' : theme.muted} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                          <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
                          {isComplete && <polyline points="9 16 11 18 15 14" stroke="#50C878" strokeWidth="2"/>}
                        </svg>
                        <span style={{ fontFamily: 'var(--font-display)', fontSize: 13, fontWeight: 800, color: isComplete ? '#50C878' : ARROW_COLOR }}>{monthShort}</span>
                        <span style={{ fontFamily: 'var(--font-display)', fontSize: 9, fontWeight: 700, color: theme.muted }}>{completedDays} / {daysInMonth}</span>
                        <div style={{ width: '85%', height: 4, borderRadius: 2, background: theme.progressBg, overflow: 'hidden' }}>
                          <div style={{ height: '100%', borderRadius: 2, width: `${pct}%`, background: isComplete ? 'linear-gradient(90deg, #50C878, #2ECC71)' : 'linear-gradient(90deg, #F59E0B, #FF6B00)', transition: 'width 0.5s ease' }} />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* ── Collection Detail Modal ── */}
              {collectionDetail && (
                <div style={{
                  position: 'fixed', inset: 0, zIndex: 100,
                  background: 'rgba(0,0,0,0.6)',
                  backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                  padding: 24,
                  animation: 'fadeInScreen 0.3s ease-out',
                }} onClick={() => setCollectionDetail(null)}>
                  <div onClick={e => e.stopPropagation()} style={{
                    width: '100%', maxWidth: 340,
                    background: themeName === 'dark' ? 'rgba(20,20,36,0.95)' : 'rgba(255,255,255,0.97)',
                    borderRadius: 24, padding: '40px 28px 28px',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16,
                    border: `1px solid ${theme.cardBorder}`,
                    boxShadow: '0 16px 48px rgba(0,0,0,0.3)',
                  }}>
                    {/* Large icon */}
                    <div style={{
                      width: 80, height: 80, borderRadius: 20,
                      background: theme.recordCardBg,
                      border: `1px solid ${theme.cardBorder}`,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                      <div style={{ transform: 'scale(1.8)' }}>{collectionDetail.icon}</div>
                    </div>

                    {/* Value (for records) */}
                    {collectionDetail.type === 'record' && (
                      <span style={{ fontFamily: 'var(--font-display)', fontSize: 48, fontWeight: 900, color: ARROW_COLOR, lineHeight: 1 }}>{collectionDetail.value}</span>
                    )}

                    {/* Label */}
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 800, color: ARROW_COLOR, textAlign: 'center' }}>{collectionDetail.label}</span>

                    {/* Description */}
                    <span style={{ fontFamily: 'var(--font-body)', fontSize: 14, color: theme.muted, textAlign: 'center', lineHeight: 1.5 }}>
                      {collectionDetail.type === 'record' ? collectionDetail.sub : collectionDetail.desc}
                    </span>

                    {/* Progress for badges */}
                    {collectionDetail.type === 'badge' && (
                      <div style={{ width: '100%', marginTop: 4 }}>
                        {collectionDetail.unlocked ? (
                          <div style={{
                            padding: '8px 16px', borderRadius: 10,
                            background: 'rgba(80,200,120,0.12)',
                            border: '1px solid rgba(80,200,120,0.3)',
                            textAlign: 'center',
                          }}>
                            <span style={{ fontFamily: 'var(--font-display)', fontSize: 13, fontWeight: 800, color: '#50C878' }}>
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#50C878" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" style={{ verticalAlign: -2, marginRight: 6 }}><polyline points="20 6 9 17 4 12"/></svg>
                              Unlocked
                            </span>
                          </div>
                        ) : (
                          <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                              <span style={{ fontFamily: 'var(--font-display)', fontSize: 11, color: theme.muted }}>Progress</span>
                              <span style={{ fontFamily: 'var(--font-display)', fontSize: 11, fontWeight: 800, color: ARROW_COLOR }}>{collectionDetail.progress} / {collectionDetail.target}</span>
                            </div>
                            <div style={{ height: 8, borderRadius: 4, background: theme.progressBg, overflow: 'hidden' }}>
                              <div style={{ height: '100%', borderRadius: 4, width: `${(collectionDetail.progress / collectionDetail.target) * 100}%`, background: 'linear-gradient(90deg, #F59E0B, #FF6B00)', transition: 'width 0.5s ease' }} />
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Close button */}
                    <button onClick={() => setCollectionDetail(null)} style={{
                      width: '100%', padding: '12px 0', borderRadius: 14, border: `1px solid ${theme.cardBorder}`,
                      background: 'transparent', cursor: 'pointer', marginTop: 8,
                      fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: theme.muted,
                      transition: 'transform 0.1s ease',
                    }}
                    onPointerDown={e => e.currentTarget.style.transform = 'scale(0.97)'}
                    onPointerUp={e => e.currentTarget.style.transform = 'scale(1)'}
                    onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
                    >Close</button>
                  </div>
                </div>
              )}
            </div>

          ) : selectTab === 'settings' ? (
            <div style={{ flex: 1, overflowY: 'auto', padding: '16px' }}>
              {/* Theme */}
              <div style={{ marginBottom: 24 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: theme.sectionTitle, letterSpacing: 1 }}>APPEARANCE</span>
                  <div style={{ flex: 1, height: 1, background: theme.divider }} />
                </div>
                <button onClick={toggleTheme} style={{
                  width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '14px 16px', borderRadius: 14,
                  background: theme.cardBg, border: `1px solid ${theme.cardBorder}`,
                  cursor: 'pointer', transition: 'all 0.2s',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span style={{ fontSize: 20 }}>{themeName === 'light' ? <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={ARROW_COLOR} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg> : <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFD700" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>}</span>
                    <div style={{ textAlign: 'left' }}>
                      <div style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: ARROW_COLOR }}>{themeName === 'light' ? 'Dark Mode' : 'Light Mode'}</div>
                      <div style={{ fontSize: 11, color: theme.muted, marginTop: 2 }}>Currently: {themeName === 'light' ? 'Light' : 'Dark'}</div>
                    </div>
                  </div>
                  <div style={{ width: 44, height: 24, borderRadius: 12, background: themeName === 'dark' ? '#4A6CF7' : theme.divider, position: 'relative', transition: 'background 0.3s' }}>
                    <div style={{ width: 20, height: 20, borderRadius: '50%', background: '#fff', position: 'absolute', top: 2, left: themeName === 'dark' ? 22 : 2, transition: 'left 0.3s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' }} />
                  </div>
                </button>
              </div>

              {/* Sound */}
              <div style={{ marginBottom: 24 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: theme.sectionTitle, letterSpacing: 1 }}>SOUND</span>
                  <div style={{ flex: 1, height: 1, background: theme.divider }} />
                </div>
                <button onClick={() => {
                  const settings = JSON.parse(localStorage.getItem('2pg_settings') || '{}');
                  settings.sound = settings.sound === false ? true : false;
                  localStorage.setItem('2pg_settings', JSON.stringify(settings));
                  setSoundEnabled(settings.sound);
                  soundToggleCountRef.current++;
                  clearTimeout(soundToggleTimerRef.current);
                  soundToggleTimerRef.current = setTimeout(() => { soundToggleCountRef.current = 0; }, 2000);
                  if (soundToggleCountRef.current >= 5) { soundToggleCountRef.current = 0; if (!testMode) setShowTestPassword(true); }
                }} style={{
                  width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '14px 16px', borderRadius: 14,
                  background: theme.cardBg, border: `1px solid ${theme.cardBorder}`, cursor: 'pointer',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={ARROW_COLOR} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{soundEnabled ? <><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></> : <><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></>}</svg>
                    <div style={{ textAlign: 'left' }}>
                      <div style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: ARROW_COLOR }}>Sound Effects</div>
                      <div style={{ fontSize: 11, color: theme.muted, marginTop: 2 }}>{soundEnabled ? 'On' : 'Off'}</div>
                    </div>
                  </div>
                  <div style={{ width: 44, height: 24, borderRadius: 12, background: soundEnabled ? '#4A6CF7' : theme.divider, position: 'relative', transition: 'background 0.3s' }}>
                    <div style={{ width: 20, height: 20, borderRadius: '50%', background: '#fff', position: 'absolute', top: 2, left: soundEnabled ? 22 : 2, transition: 'left 0.3s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' }} />
                  </div>
                </button>
              </div>

              {/* Language */}
              <div style={{ marginBottom: 24 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: theme.sectionTitle, letterSpacing: 1 }}>LANGUAGE</span>
                  <div style={{ flex: 1, height: 1, background: theme.divider }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderRadius: 14, background: theme.cardBg, border: `1px solid ${theme.cardBorder}` }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={ARROW_COLOR} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
                    <div style={{ textAlign: 'left' }}>
                      <div style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: ARROW_COLOR }}>English</div>
                      <div style={{ fontSize: 11, color: theme.muted, marginTop: 2 }}>More languages coming soon</div>
                    </div>
                  </div>
                  <span style={{ color: theme.muted, fontSize: 11, fontFamily: 'var(--font-display)' }}>EN</span>
                </div>
              </div>

              {/* Legal */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: theme.sectionTitle, letterSpacing: 1 }}>LEGAL</span>
                  <div style={{ flex: 1, height: 1, background: theme.divider }} />
                </div>
                <a href="/privacy" target="_blank" rel="noopener noreferrer" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderRadius: 14, textDecoration: 'none', background: theme.cardBg, border: `1px solid ${theme.cardBorder}`, marginBottom: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={ARROW_COLOR} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: ARROW_COLOR }}>Privacy Policy</span>
                  </div>
                  <span style={{ color: theme.muted, fontSize: 16 }}>›</span>
                </a>
                <a href="/terms" target="_blank" rel="noopener noreferrer" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderRadius: 14, textDecoration: 'none', background: theme.cardBg, border: `1px solid ${theme.cardBorder}` }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={ARROW_COLOR} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: ARROW_COLOR }}>Terms of Service</span>
                  </div>
                  <span style={{ color: theme.muted, fontSize: 16 }}>›</span>
                </a>
              </div>

              {/* Password prompt (hidden) */}
              {showTestPassword && (
                <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100 }} onClick={() => setShowTestPassword(false)}>
                  <div onClick={e => e.stopPropagation()} style={{ background: theme.cardBg, borderRadius: 16, padding: 24, width: 260, boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
                    <div style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: ARROW_COLOR, marginBottom: 12 }}>Enter Password</div>
                    <input type="password" autoFocus placeholder="Password" onKeyDown={e => { if (e.key === 'Enter') { if (e.target.value === 'nar') { enterTestMode(); setShowTestPassword(false); } else { e.target.value = ''; e.target.style.borderColor = '#E74C3C'; setTimeout(() => { e.target.style.borderColor = theme.cardBorder; }, 1000); } } }} style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: `2px solid ${theme.cardBorder}`, background: theme.bg, color: ARROW_COLOR, fontSize: 14, fontFamily: 'var(--font-display)', outline: 'none', boxSizing: 'border-box' }} />
                    <div style={{ fontSize: 11, color: theme.muted, marginTop: 8, textAlign: 'center' }}>Press Enter to confirm</div>
                  </div>
                </div>
              )}

              {/* Test Panel button */}
              {testMode && (
                <div style={{ marginBottom: 24, marginTop: 24 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: '#E74C3C', letterSpacing: 1 }}>DEV</span>
                    <div style={{ flex: 1, height: 1, background: theme.divider }} />
                  </div>
                  <button onClick={() => setShowTestPanel(true)} style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderRadius: 14, background: theme.cardBg, border: `1px solid ${theme.cardBorder}`, cursor: 'pointer' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#E74C3C" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
                      <div style={{ textAlign: 'left' }}>
                        <div style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: ARROW_COLOR }}>Test Panel</div>
                        <div style={{ fontSize: 11, color: theme.muted, marginTop: 2 }}>Auto-solve any level</div>
                      </div>
                    </div>
                    <span style={{ color: theme.muted, fontSize: 16 }}>›</span>
                  </button>

                  {/* Reset Levels button */}
                  <button onClick={() => {
                    setProgress({ completed: {}, unlocked: 1, hints: 99 });
                    setPhase('levelSelect');
                    setSelectTab('home');
                  }} style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderRadius: 14, background: theme.cardBg, border: `1px solid ${theme.cardBorder}`, cursor: 'pointer', marginTop: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#E74C3C" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
                      <div style={{ textAlign: 'left' }}>
                        <div style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: ARROW_COLOR }}>Reset Levels</div>
                        <div style={{ fontSize: 11, color: theme.muted, marginTop: 2 }}>Reset progress to Level 1</div>
                      </div>
                    </div>
                    <span style={{ color: theme.muted, fontSize: 16 }}>›</span>
                  </button>

                  <button onClick={exitTestMode} style={{ width: '100%', padding: '10px 16px', borderRadius: 10, marginTop: 12, background: 'rgba(231,76,60,0.1)', border: '1px solid rgba(231,76,60,0.3)', color: '#E74C3C', fontFamily: 'var(--font-display)', fontSize: 11, fontWeight: 700, cursor: 'pointer', letterSpacing: 0.5 }}>EXIT TEST MODE — RESTORE SAVED PROGRESS</button>
                </div>
              )}

              <div style={{ textAlign: 'center', marginTop: 32, color: theme.muted, fontSize: 11, fontFamily: 'var(--font-display)' }}>Arrow Sort Out v1.0</div>

              {/* Test Panel Overlay */}
              {showTestPanel && (
                <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', flexDirection: 'column', zIndex: 100 }}>
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', background: theme.bg, marginTop: 40, borderRadius: '20px 20px 0 0', overflow: 'hidden' }}>
                    <div style={{ padding: '16px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: `1px solid ${theme.cardBorder}` }}>
                      <div>
                        <div style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 900, color: '#E74C3C' }}>Test Panel</div>
                        <div style={{ fontSize: 11, color: theme.muted }}>Select a level to auto-solve</div>
                      </div>
                      <button onClick={() => setShowTestPanel(false)} style={{ width: 36, height: 36, borderRadius: '50%', background: theme.buttonBg, border: 'none', cursor: 'pointer', fontSize: 18, color: ARROW_COLOR, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
                    </div>
                    <div style={{ padding: '12px 20px', borderBottom: `1px solid ${theme.cardBorder}`, display: 'flex', gap: 8 }}>
                      <input data-test-level-input type="number" placeholder="Level #" min="1" max={LEVELS.length} onKeyDown={e => { if (e.key === 'Enter') { const id = parseInt(e.target.value); const level = LEVELS.find(l => l.id === id); if (level) { setShowTestPanel(false); loadLevel(id); } } }} style={{ flex: 1, padding: '10px 12px', borderRadius: 10, border: `2px solid ${theme.cardBorder}`, background: theme.bg, color: ARROW_COLOR, fontSize: 14, fontFamily: 'var(--font-display)', outline: 'none' }} />
                      <button onClick={() => { const input = document.querySelector('[data-test-level-input]'); if (!input) return; const id = parseInt(input.value); const level = LEVELS.find(l => l.id === id); if (level) { setShowTestPanel(false); loadLevel(id); } }} style={{ padding: '10px 16px', borderRadius: 10, background: '#E74C3C', border: 'none', color: '#fff', fontFamily: 'var(--font-display)', fontSize: 12, fontWeight: 800, cursor: 'pointer' }}>GO</button>
                    </div>
                    <div style={{ flex: 1, padding: 12, display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8, alignContent: 'start', overflowY: 'auto' }}>
                      {LEVELS.map(level => (
                        <button key={level.id} onClick={() => { setShowTestPanel(false); loadLevel(level.id); }} style={{ aspectRatio: '1', borderRadius: 12, background: progress.completed[level.id] ? theme.completedBg : theme.cardBg, border: progress.completed[level.id] ? `2px solid ${theme.completedBorder}` : `1px solid ${theme.cardBorder}`, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2 }}>
                          <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 800, color: progress.completed[level.id] ? '#50C878' : ARROW_COLOR }}>{level.id}</span>
                          <span style={{ fontSize: 8, color: theme.muted }}>{level.arrows.length} arrows</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>

        {/* ── Season Result Modal (promotion / demotion / held) ── */}
        {seasonResult && (() => {
          const promoted = seasonResult.promoted;
          const demoted = seasonResult.demoted;
          const newTier = LEAGUE_TIERS[leagueData.tierIndex];
          const oldTier = LEAGUE_TIERS[seasonResult.oldTier] || newTier;
          const accent = promoted ? '#50C878' : demoted ? '#E74C3C' : newTier.color;
          const title = promoted ? 'Promoted!' : demoted ? 'Demoted' : 'Season Complete';
          const message = promoted
            ? `You finished #${seasonResult.rank} and moved up from ${oldTier.name.replace(' League', '')} to ${newTier.name.replace(' League', '')}!`
            : demoted
              ? `You finished #${seasonResult.rank} and dropped to ${newTier.name.replace(' League', '')}. Climb back into the top 5 to return!`
              : `You finished #${seasonResult.rank} and held your place in ${newTier.name.replace(' League', '')}. A new week has begun!`;
          return (
            <div style={{
              position: 'fixed', inset: 0, zIndex: 120,
              background: 'rgba(0,0,0,0.6)',
              backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              padding: 24, animation: 'fadeInScreen 0.3s ease-out',
            }} onClick={dismissSeasonResult}>
              <div onClick={e => e.stopPropagation()} style={{
                width: '100%', maxWidth: 340,
                background: themeName === 'dark' ? 'rgba(20,20,36,0.97)' : 'rgba(255,255,255,0.98)',
                borderRadius: 24, padding: '32px 24px 24px',
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16,
                border: `1px solid ${accent}55`,
                boxShadow: `0 16px 48px rgba(0,0,0,0.3), 0 0 32px ${accent}30`,
              }}>
                {/* Shield with direction badge */}
                <div style={{ position: 'relative' }}>
                  <svg width="88" height="88" viewBox="0 0 72 72">
                    <defs>
                      <linearGradient id={`season-shield-${newTier.id}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={newTier.shieldGrad[0]} />
                        <stop offset="100%" stopColor={newTier.shieldGrad[1]} />
                      </linearGradient>
                    </defs>
                    <path d="M36 4L8 16v20c0 18 12 28 28 32 16-4 28-14 28-32V16z" fill={`url(#season-shield-${newTier.id})`} stroke={newTier.accent} strokeWidth="2" />
                    <path d="M36 12L14 22v14c0 14 10 22 22 26 12-4 22-12 22-26V22z" fill="rgba(255,255,255,0.15)" />
                  </svg>
                  {(promoted || demoted) && (
                    <div style={{
                      position: 'absolute', bottom: -2, right: -2,
                      width: 30, height: 30, borderRadius: 15,
                      background: accent, display: 'flex', alignItems: 'center', justifyContent: 'center',
                      border: `3px solid ${themeName === 'dark' ? 'rgba(20,20,36,1)' : '#fff'}`,
                    }}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" style={{ transform: demoted ? 'rotate(180deg)' : 'none' }}><path d="M12 19V5M5 12l7-7 7 7"/></svg>
                    </div>
                  )}
                </div>

                <span style={{ fontFamily: 'var(--font-display)', fontSize: 24, fontWeight: 900, color: accent }}>{title}</span>
                <span style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 800, color: ARROW_COLOR }}>{newTier.name}</span>
                <span style={{ fontFamily: 'var(--font-body)', fontSize: 14, color: theme.muted, textAlign: 'center', lineHeight: 1.6 }}>
                  {message}
                </span>

                <button onClick={dismissSeasonResult} style={{
                  width: '100%', padding: '13px 0', borderRadius: 14, border: 'none',
                  background: `linear-gradient(135deg, ${newTier.shieldGrad[0]}, ${newTier.shieldGrad[1]})`,
                  color: '#fff', fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 800,
                  cursor: 'pointer', marginTop: 4,
                }}>Continue</button>
              </div>
            </div>
          );
        })()}

        {/* ── Bottom Navigation ── */}
        <div style={{
          display: 'flex', padding: '10px 12px 14px',
          borderTop: `1px solid ${theme.cardBorder}`,
          background: theme.cardBg,
          backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
        }}>
          {bottomTabs.map(tab => {
            const active = selectTab === tab.id;
            return (
              <button key={tab.id} onClick={() => setSelectTab(tab.id)} style={{
                flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center',
                gap: 4, padding: '6px 0', border: 'none', cursor: 'pointer',
                background: 'transparent', color: active ? '#4A6CF7' : theme.navInactive,
                transition: 'color 0.2s ease',
              }}>
                {renderBottomIcon(tab, active)}
                <span style={{ fontFamily: 'var(--font-display)', fontSize: 10, fontWeight: 700, letterSpacing: 0.5 }}>{tab.label}</span>
                {active && <div style={{ width: 4, height: 4, borderRadius: '50%', background: '#4A6CF7', marginTop: -1 }} />}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // ═══ Out of Hearts ═══
  if (phase === 'outOfHearts') {
    return (
      <div style={{
        display: 'flex', flexDirection: 'column', height: '100%',
        alignItems: 'center', justifyContent: 'center',
        background: BG_COLOR, color: ARROW_COLOR, gap: 14,
      }}>
        <div style={{ fontSize: 48 }}>💔</div>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 900 }}>Out of Hearts</div>
        <div style={{ fontSize: 13, color: theme.muted, textAlign: 'center', maxWidth: 250, lineHeight: 1.5 }}>
          You ran out of hearts on this level.<br/>Restart to try again!
        </div>
        <HeartsHUD hearts={hearts} maxHearts={MAX_HEARTS} regenTimeLeft={0} />
        <div style={{ display: 'flex', gap: 12, marginTop: 16 }}>
          <button onClick={() => { setSelectTab(activeDailyDate ? 'challenges' : 'home'); setActiveDailyDate(null); setPhase('levelSelect'); sounds.tap(); }} style={{
            padding: '12px 28px', background: theme.subtle, border: `1px solid ${theme.divider}`,
            borderRadius: 12, color: theme.muted, fontFamily: 'var(--font-display)', fontSize: 13, fontWeight: 700, cursor: 'pointer',
          }}>Home</button>
          <button onClick={() => { loadLevel(currentLevelId); sounds.tap(); }} style={{
            padding: '12px 28px', background: ARROW_COLOR, border: 'none', borderRadius: 12,
            color: '#fff', fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, cursor: 'pointer',
            boxShadow: '0 4px 16px rgba(26,26,46,0.3)',
          }}>Restart Level</button>
        </div>
      </div>
    );
  }

  // ═══ Level Complete ═══ (handled as overlay on board → auto-returns to level select)


  // ═══ Playing ═══
  if (!currentLevel) return null;
  // `cs` (= cellSize) is declared once near renderArrow so the memoized board layer can use it.
  const svgW = currentLevel.gridW * cs;
  const svgH = currentLevel.gridH * cs;
  const margin = Math.max(8, cs * 0.2); // padding so edge dots are visible

  // Tap-hand tutorial target: a central, escapable arrow on level 1. Its board-space center
  // (so the hand is glued to it through any zoom/pan since it lives inside the SVG).
  const tapTutTarget = (() => {
    if (!tapTut || arrows.length === 0) return null;
    const escapable = arrows.filter(a => escapableIds.has(a.id));
    const pool = escapable.length ? escapable : arrows;
    // Prefer one nearest the horizontal center so the hand isn't clipped at an edge.
    const midX = currentLevel.gridW / 2;
    const arrow = pool.reduce((best, a) => {
      const ax = a.points.reduce((s, p) => s + p[0], 0) / a.points.length;
      const bx = best.points.reduce((s, p) => s + p[0], 0) / best.points.length;
      return Math.abs(ax - midX) < Math.abs(bx - midX) ? a : best;
    }, pool[0]);
    const cx = arrow.points.reduce((s, p) => s + p[0], 0) / arrow.points.length;
    const cy = arrow.points.reduce((s, p) => s + p[1], 0) / arrow.points.length;
    return { x: cx * cs, y: cy * cs };
  })();

  return (
    <div ref={containerRef} style={{
      display: 'flex', flexDirection: 'column', height: '100%',
      background: BG_COLOR, color: ARROW_COLOR,
      userSelect: 'none', WebkitUserSelect: 'none',
      position: 'relative',
    }}>
      {/* Top HUD */}
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        padding: 'calc(8px + env(safe-area-inset-top)) 14px 8px', flexShrink: 0,
      }}>
        {/* Left: Back + Restart */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button onClick={() => {
            if (activeDailyDate) {
              setActiveDailyDate(null);
              setSelectTab('challenges');
            } else {
              // Save game state so user can resume
              setSavedGameState({
                levelId: currentLevelId,
                arrows: arrows.map(a => ({ ...a, points: a.points.map(p => [...p]) })),
                hearts,
                heartsLost,
                moveCount,
              });
              setSelectTab('home');
            }
            setPhase('levelSelect');
            sounds.tap();
          }} style={{
            width: 36, height: 36, borderRadius: '50%', background: theme.buttonBg,
            border: 'none', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 14, color: ARROW_COLOR,
          }}>◀</button>
          <button onClick={handleRestart} style={{
            width: 36, height: 36, borderRadius: '50%', background: theme.buttonBg,
            border: 'none', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 16, color: ARROW_COLOR,
          }}>↻</button>
        </div>
        {/* Center: Hearts */}
        <HeartsHUD hearts={hearts} maxHearts={MAX_HEARTS} regenTimeLeft={0} />
        {/* Right: theme toggle */}
        <div style={{ width: 78, display: 'flex', justifyContent: 'flex-end' }}>
          <button onClick={toggleTheme} style={{
            width: 36, height: 36, borderRadius: '50%', background: theme.buttonBg,
            border: 'none', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 16,
          }}>{themeName === 'light' ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg> : <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#FFD700" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>}</button>
        </div>
      </div>

      {/* Progress bar */}
      {(() => {
        const totalArrows = currentLevel.arrows.length;
        const removed = totalArrows - arrows.length + (flyingId ? 1 : 0);
        const pct = totalArrows > 0 ? (removed / totalArrows) * 100 : 0;
        return (
          <div style={{
            width: '100%', height: 3, background: theme.progressBg,
            position: 'relative', flexShrink: 0,
          }}>
            <div style={{
              height: '100%',
              width: `${pct}%`,
              background: theme.progressFill,
              borderRadius: '0 2px 2px 0',
              transition: 'width 0.5s cubic-bezier(0.4, 0, 0.2, 1)',
            }} />
          </div>
        );
      })()}

      {/* Board */}
      <div
        ref={boardWrapRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onWheel={handleWheel}
        style={{
          flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
          overflow: 'hidden', touchAction: zoom > 1 ? 'none' : 'pan-y',
          position: 'relative',
          ...(winCelebration ? {
            animation: 'boardZoomOut 3.5s ease-in-out forwards',
          } : {}),
        }}
      >

        {/* 50% progress badge */}
        {halfwayBadge && (
          <div style={{
            position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)',
            zIndex: 15, pointerEvents: 'none',
            animation: 'halfwayBadge 2s ease-out forwards',
          }}>
            <div style={{
              padding: '6px 16px', borderRadius: 20,
              background: 'linear-gradient(135deg, rgba(75,108,247,0.9), rgba(123,94,247,0.9))',
              color: '#fff', fontFamily: 'var(--font-display)', fontSize: 11, fontWeight: 800,
              letterSpacing: 1, whiteSpace: 'nowrap',
              boxShadow: '0 4px 16px rgba(75,108,247,0.4)',
            }}>50% COMPLETE</div>
          </div>
        )}
        <div style={{
          transform: `scale(${zoom}) translate(${panOffset.x / zoom}px, ${panOffset.y / zoom}px)`,
          transformOrigin: 'center center',
          // No transition while a finger is actively pinching/panning (must track the finger
          // 1:1); otherwise tween the transform on the compositor for a smooth programmatic zoom.
          transition: (pinchRef.current?.active || panRef.current?.active)
            ? 'none'
            : `transform ${zoomDurMs}ms cubic-bezier(0.16, 1, 0.3, 1)`,
          willChange: 'transform',
        }}>
          <svg
            width={svgW + margin * 2}
            height={svgH + margin * 2}
            viewBox={`${-margin} ${-margin} ${svgW + margin * 2} ${svgH + margin * 2}`}
            style={{ overflow: 'visible' }}
            onClick={handleBoardTap}
          >
            {/* Ripple animation defs */}
            <defs>
              <radialGradient id="ripple-grad">
                <stop offset="0%" stopColor={ARROW_COLOR} stopOpacity="0.4" />
                <stop offset="30%" stopColor={ARROW_COLOR} stopOpacity="0.25" />
                <stop offset="100%" stopColor={ARROW_COLOR} stopOpacity="0" />
              </radialGradient>
            </defs>
            {/* Memoized board layer (dots + arrows + guides) — does NOT re-render on zoom/pan */}
            {boardLayer}
            {/* Soft touch ripples */}
            {ripples.map(r => (
              <circle key={r.id} cx={r.x} cy={r.y} r={cs * 0.8}
                fill="url(#ripple-grad)" style={{
                  animation: 'svgRipple 0.6s ease-out forwards',
                  transformOrigin: `${r.x}px ${r.y}px`,
                  pointerEvents: 'none',
                }} />
            ))}
            {/* Tap-hand tutorial (level 1): points at one escapable arrow with a tapping loop */}
            {tapTut && tapTutTarget && (
              <g style={{ pointerEvents: 'none' }}>
                {/* pulsing touch ring at the arrow */}
                <circle cx={tapTutTarget.x} cy={tapTutTarget.y} r={cs * 0.9}
                  fill="none" stroke={ARROW_COLOR} strokeWidth={Math.max(2, cs * 0.06)} opacity={0.5}
                  style={{ animation: 'tutTapRing 1.4s ease-out infinite', transformOrigin: `${tapTutTarget.x}px ${tapTutTarget.y}px` }} />
                {/* the hand, lifting back along the finger axis then tapping the arrow */}
                <g style={{ animation: 'tutTapBob 1.4s ease-in-out infinite', '--bobx': `${cs * 0.26}px`, '--boby': `${cs * 0.3}px` }}>
                  <TapHand x={tapTutTarget.x} y={tapTutTarget.y} cs={cs} />
                </g>
              </g>
            )}
          </svg>
        </div>

        {/* Pinch-to-zoom tutorial — two cartoon hands spreading apart (shown once) */}
        {zoomTut && (
          <div style={{
            position: 'absolute', inset: 0, zIndex: 25, pointerEvents: 'none',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
            animation: 'tutFadeIn 0.45s ease-out',
          }}>
            <PinchHands />
            <div style={{
              marginTop: 10, padding: '9px 18px', borderRadius: 20,
              background: 'rgba(75,108,247,0.94)', color: '#fff',
              fontFamily: 'var(--font-display)', fontSize: 13, fontWeight: 700, letterSpacing: 0.5,
              boxShadow: '0 4px 18px rgba(0,0,0,0.32)', whiteSpace: 'nowrap',
            }}>Pinch to zoom · drag to explore</div>
          </div>
        )}
      </div>

      {/* Win celebration overlay — text only */}
      {winCelebration && winText && (
        <div style={{
          position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
          zIndex: 30, pointerEvents: 'none',
        }}>
          <div style={{
            fontFamily: 'var(--font-display)', fontSize: 32, fontWeight: 900,
            color: ARROW_COLOR, letterSpacing: 3,
            textShadow: theme.winTextShadow,
            animation: 'winTextFloat 3.5s ease-out forwards',
          }}>{winText}</div>
        </div>
      )}



      {/* Fade-to-white overlay for smooth transition to main screen */}
      <div style={{
        position: 'absolute', inset: 0, zIndex: 40,
        background: BG_COLOR,
        opacity: winFadeOut ? 1 : 0,
        transition: 'opacity 1s ease-in',
        pointerEvents: 'none',
      }} />

      {/* Clue ticker — slides in from top-right after 4s idle */}
      {showClueTicker && !levelComplete && arrows.length > 0 && (
        <button
          onClick={(e) => { e.stopPropagation(); handleClueTap(); }}
          style={{
            position: 'absolute', right: 0, top: 8,
            zIndex: 50,
            display: 'flex', alignItems: 'center', gap: 5,
            padding: '8px 10px 8px 14px',
            background: 'rgba(74, 108, 247, 0.95)',
            color: '#fff',
            border: 'none',
            borderRadius: '20px 0 0 20px',
            fontFamily: 'var(--font-display)',
            fontSize: 12, fontWeight: 700,
            cursor: 'pointer',
            boxShadow: '-2px 2px 12px rgba(74,108,247,0.3)',
            animation: 'clueSlideIn 0.4s cubic-bezier(0.34, 1.56, 0.64, 1)',
            letterSpacing: 0.5,
          }}
        >
          <span style={{ fontSize: 15 }}>💡</span>
          Clue
        </button>
      )}

      {/* Floating grid toggle — bottom right */}
      <button onClick={() => setShowGrid(g => !g)} style={{
        position: 'absolute', bottom: 16, right: 16,
        width: 42, height: 42, borderRadius: '50%',
        background: showGrid ? 'rgba(74, 108, 247, 0.12)' : theme.buttonBg,
        border: 'none', cursor: 'pointer',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        color: showGrid ? '#4A6CF7' : ARROW_COLOR,
        fontSize: 18, fontWeight: 800, zIndex: 5,
      }}>#</button>

      {/* Auto-solve button — test mode only */}
      {testMode && (() => {
        return (
          <button onClick={() => {
            if (autoSolveRef.current) {
              // Already running — cycle speed: 1→2→3→stop
              const nextSpeed = solveSpeedRef.current >= 3 ? 0 : solveSpeedRef.current + 1;
              if (nextSpeed === 0) {
                // Stop
                if (autoSolveRef.current) cancelAnimationFrame(autoSolveRef.current);
                autoSolveRef.current = null;
                setAutoSolving(false);
                setSolveSpeed(1);
                solveSpeedRef.current = 1;
              } else {
                setSolveSpeed(nextSpeed);
                solveSpeedRef.current = nextSpeed;
              }
              return;
            }
            // Start solving at 1x
            setSolveSpeed(1);
            solveSpeedRef.current = 1;
            setAutoSolving(true);

            // The solver uses RAF polling to wait for animations to finish
            let lastTapTime = 0;
            const minDelays = { 1: 1400, 2: 700, 3: 350 };

            const solverLoop = (now) => {
              // Check if stopped
              if (!autoSolveRef.current) return;

              const currentArrows = arrowsRef.current;
              // No arrows left — done
              if (!currentArrows || currentArrows.length === 0) {
                autoSolveRef.current = null;
                setAutoSolving(false);
                setSolveSpeed(1);
                solveSpeedRef.current = 1;
                return;
              }

              // Wait until no arrow is flying or in blocked animation
              if (flyingIdRef.current !== null || blockedFlyIdRef.current !== null) {
                autoSolveRef.current = requestAnimationFrame(solverLoop);
                return;
              }

              // Enforce minimum delay between taps based on speed
              const minDelay = minDelays[solveSpeedRef.current] || 1400;
              if (now - lastTapTime < minDelay) {
                autoSolveRef.current = requestAnimationFrame(solverLoop);
                return;
              }

              // Find first escapable arrow
              const ids = escapableIdsRef.current;
              const first = currentArrows.find(a => ids.has(a.id));
              if (first && handleArrowTapRef.current) {
                handleArrowTapRef.current(first.id);
                lastTapTime = now;
                autoSolveRef.current = requestAnimationFrame(solverLoop);
              } else {
                // No escapable arrow — might be stuck or state updating
                // Wait a bit longer and try again (up to 2 seconds)
                const retryStart = now;
                const retryLoop = (now2) => {
                  if (!autoSolveRef.current) return;
                  if (now2 - retryStart > 2000) {
                    // Truly stuck — stop
                    autoSolveRef.current = null;
                    setAutoSolving(false);
                    setSolveSpeed(1);
                    solveSpeedRef.current = 1;
                    return;
                  }
                  const retryArrows = arrowsRef.current;
                  if (!retryArrows || retryArrows.length === 0) {
                    autoSolveRef.current = null;
                    setAutoSolving(false);
                    setSolveSpeed(1);
                    solveSpeedRef.current = 1;
                    return;
                  }
                  if (flyingIdRef.current !== null || blockedFlyIdRef.current !== null) {
                    autoSolveRef.current = requestAnimationFrame(retryLoop);
                    return;
                  }
                  const retryIds = escapableIdsRef.current;
                  const retryFirst = retryArrows.find(a => retryIds.has(a.id));
                  if (retryFirst && handleArrowTapRef.current) {
                    handleArrowTapRef.current(retryFirst.id);
                    lastTapTime = now2;
                    autoSolveRef.current = requestAnimationFrame(solverLoop);
                  } else {
                    autoSolveRef.current = requestAnimationFrame(retryLoop);
                  }
                };
                autoSolveRef.current = requestAnimationFrame(retryLoop);
              }
            };
            // Start with a small initial delay
            setTimeout(() => {
              autoSolveRef.current = requestAnimationFrame(solverLoop);
            }, 200);
          }} style={{
            position: 'absolute', bottom: 16, right: 70,
            minWidth: 42, height: 42, borderRadius: 21,
            padding: autoSolving ? '0 12px' : '0',
            background: autoSolving ? 'rgba(231, 76, 60, 0.2)' : 'rgba(231, 76, 60, 0.1)',
            border: '2px solid #E74C3C', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4,
            zIndex: 5,
            transition: 'all 0.2s ease',
          }}>
            {autoSolving ? (
              <span style={{ fontFamily: 'var(--font-display)', fontSize: 13, fontWeight: 900, color: '#E74C3C', letterSpacing: 0.5 }}>
                {solveSpeed}x
              </span>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#E74C3C" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="5 3 19 12 5 21 5 3"/>
              </svg>
            )}
          </button>
        );
      })()}

      <style jsx>{`
        @keyframes arrowShake {
          0% { transform: translateX(0); filter: none; }
          15% { transform: translateX(-8px) rotate(-2deg); }
          30% { transform: translateX(7px) rotate(1.5deg); }
          45% { transform: translateX(-5px) rotate(-1deg); }
          60% { transform: translateX(4px) rotate(0.8deg); }
          75% { transform: translateX(-2px); }
          90% { transform: translateX(1px); }
          100% { transform: translateX(0); }
        }
        @keyframes arrowFadeInUp {
          from { opacity: 0; transform: translateY(20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes clueSlideIn {
          from { transform: translateX(100%); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }
        @keyframes arrowPopIn {
          0% { transform: scale(0); }
          70% { transform: scale(1.2); }
          100% { transform: scale(1); }
        }
        @keyframes svgRipple {
          0% { transform: scale(0.3); opacity: 1; }
          100% { transform: scale(2.5); opacity: 0; }
        }
        @keyframes boardZoomOut {
          0% { transform: scale(1); opacity: 1; filter: blur(0); }
          50% { transform: scale(0.75); opacity: 0.4; filter: blur(2px); }
          100% { transform: scale(0.5); opacity: 0; filter: blur(6px); }
        }
        @keyframes confettiFall {
          0% { transform: translateY(0) rotate(0deg); opacity: 1; }
          25% { opacity: 1; }
          100% { transform: translateY(110vh) rotate(720deg); opacity: 0.3; }
        }
        @keyframes confettiFall3D {
          0% { transform: translateY(0) rotateX(0deg) rotateY(0deg) rotateZ(0deg); opacity: 1; }
          25% { opacity: 1; }
          100% { transform: translateY(110vh) rotateX(var(--rx)) rotateY(var(--ry)) rotateZ(720deg); opacity: 0.3; }
        }
        @keyframes confettiBurst {
          0% { transform: translate3d(0, 0, 0) rotateX(0deg) rotateY(0deg) rotateZ(0deg); opacity: 1; }
          10% { opacity: 1; }
          35% { transform: translate3d(var(--dx), var(--dy), 0) rotateX(calc(var(--rx) * 0.35)) rotateY(calc(var(--ry) * 0.35)) rotateZ(calc(var(--spin) * 0.35)); opacity: 0.9; }
          100% { transform: translate3d(var(--dx), 100vh, 0) rotateX(var(--rx)) rotateY(var(--ry)) rotateZ(var(--spin)); opacity: 0.2; }
        }
        @keyframes winCardAppear {
          0% { transform: scale(0.5) translateY(30px); opacity: 0; }
          100% { transform: scale(1) translateY(0); opacity: 1; }
        }
        @keyframes winTextPulse {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.05); }
        }
        @keyframes winTextFloat {
          0% { transform: scale(0.5); opacity: 0; }
          8% { transform: scale(1.15); opacity: 1; }
          15% { transform: scale(1); }
          85% { transform: scale(1); opacity: 1; }
          100% { transform: scale(1.05) translateY(-15px); opacity: 0; }
        }
        @keyframes halfwayBadge {
          0% { transform: translateX(-50%) translateY(-10px); opacity: 0; }
          15% { transform: translateX(-50%) translateY(0); opacity: 1; }
          70% { transform: translateX(-50%) translateY(0); opacity: 1; }
          100% { transform: translateX(-50%) translateY(-10px); opacity: 0; }
        }
        @keyframes slideOutRight {
          from { transform: translateX(0); opacity: 1; }
          to { transform: translateX(80px); opacity: 0; }
        }
        @keyframes slideInFromLeft {
          from { transform: translateX(-80px); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }
        @keyframes fadeInScreen {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes smokePuff {
          0% { transform: scale(0.5); opacity: 0.6; }
          50% { transform: scale(1.5); opacity: 0.3; }
          100% { transform: scale(2.5); opacity: 0; }
        }
        @keyframes tutTapBob {
          0%, 100% { transform: translate(0, 0); }
          42% { transform: translate(var(--bobx, 8px), var(--boby, 10px)); }
          58% { transform: translate(var(--bobx, 8px), var(--boby, 10px)); }
        }
        @keyframes tutTapRing {
          0% { transform: scale(0.55); opacity: 0; }
          35% { opacity: 0.6; }
          100% { transform: scale(1.35); opacity: 0; }
        }
        /* Two hands pinching: start together near centre, spread apart along the diagonal, repeat */
        @keyframes tutPinchHandA {
          0%, 100% { transform: translate(7px, -7px); }
          50% { transform: translate(-13px, 13px); }
        }
        @keyframes tutPinchHandB {
          0%, 100% { transform: translate(-7px, 7px); }
          50% { transform: translate(13px, -13px); }
        }
        @keyframes tutFadeIn {
          from { opacity: 0; transform: scale(0.92); }
          to { opacity: 1; transform: scale(1); }
        }
        input[type='range']::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 16px;
          height: 16px;
          border-radius: 50%;
          background: ${ARROW_COLOR};
          cursor: pointer;
          border: 2px solid #fff;
          box-shadow: 0 1px 4px rgba(0,0,0,0.3);
        }
        input[type='range']::-moz-range-thumb {
          width: 16px;
          height: 16px;
          border-radius: 50%;
          background: ${ARROW_COLOR};
          cursor: pointer;
          border: 2px solid #fff;
          box-shadow: 0 1px 4px rgba(0,0,0,0.3);
        }
      `}</style>
    </div>
  );
}
