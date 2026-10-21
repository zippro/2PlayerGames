'use client';

/**
 * JigSortReveal — the gallery-style win screen from the reference game.
 *
 * Stage 1 (~850ms): the finished photo pops into a cream "polaroid" frame with a
 * gold star sparkle burst. Stage 2: a social row (like/dislike/save/share) slides
 * into the polaroid footer, a set-progress bar (N/4) + hint count appear, and
 * either a big orange "Level N" continue button OR — when the 4-level set is
 * complete — a reward-claim (glowing bulb xN) with green "Claim x2" (rewarded ad)
 * and brown "Claim".
 */
import { useState, useEffect } from 'react';
import { sounds } from '@/lib/sounds';
import { BulbIcon, ThumbUp, ThumbDown, DownloadIcon, ShareIcon, Star } from './jigsort/icons';
import { getVote, setVote } from '@/lib/ratings';

const STAR_COUNT = 18;
const LIKE = '#2BB673'; // green = loved
const DISLIKE = '#E8505B'; // red = disliked
const IDLE = '#9c7a5c'; // warm brown matching the polaroid

export default function JigSortReveal({
  imgSrc,
  levelId,
  grid,
  difficulty,
  likeStr,
  withinSet,
  setSize = 4,
  hints,
  rewardHints = 3,
  setComplete,
  nextLabel,
  onContinue,
  onClaim,
}) {
  const [actions, setActions] = useState(false);
  const [liked, setLiked] = useState(() => getVote(levelId) === 'up');
  const [disliked, setDisliked] = useState(() => getVote(levelId) === 'down');
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setActions(true), 850);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const v = getVote(levelId);
    setLiked(v === 'up');
    setDisliked(v === 'down');
  }, [levelId]);

  const vote = (next) => {
    const applied = setVote(levelId, next, { grid, difficulty });
    setLiked(applied === 'up');
    setDisliked(applied === 'down');
    sounds.tap();
  };

  const saveImage = () => {
    sounds.tap();
    try {
      const a = document.createElement('a');
      a.href = imgSrc;
      a.download = `jigsart-level-${levelId || ''}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {}
  };

  const shareImage = () => {
    sounds.tap();
    try {
      if (navigator.share) navigator.share({ title: 'JigsArt Puzzle', text: 'I just finished this puzzle! 🧩' }).catch(() => {});
    } catch {}
  };

  // Fade the win screen out before handing back to the board, so advancing feels seamless.
  const leave = (fn) => {
    if (leaving) return;
    setLeaving(true);
    setTimeout(fn, 200);
  };

  return (
    <div style={{ ...S.overlay, animation: leaving ? 'jsScrimOut .2s ease forwards' : 'jsFadeIn .25s ease' }}>
      <div style={S.stage}>
        {/* sparkle burst around the polaroid */}
        <div style={S.sparkWrap} aria-hidden>
          {Array.from({ length: STAR_COUNT }).map((_, i) => {
            const ang = (i / STAR_COUNT) * Math.PI * 2;
            const rx = 50 + (i % 3) * 4;
            const ry = 44 + (i % 2) * 7;
            const x = 50 + Math.cos(ang) * rx;
            const y = 50 + Math.sin(ang) * ry;
            const sz = 10 + (i % 3) * 6;
            return (
              <span
                key={i}
                style={{
                  position: 'absolute',
                  left: `${x}%`,
                  top: `${y}%`,
                  animation: `jsStar 1.5s ${(i * 0.06).toFixed(2)}s ease-in-out infinite`,
                }}
              >
                <Star size={sz} />
              </span>
            );
          })}
        </div>

        {/* polaroid */}
        <div style={S.polaroid} className="js-reveal">
          <div style={S.photoWrap}>
            <img src={imgSrc} alt="completed puzzle" style={S.photo} />
            {setComplete && actions && (
              <div style={S.rewardOverlay}>
                <div style={S.rays}>
                  <BulbIcon size={90} />
                </div>
                <div style={S.rewardX}>x{rewardHints}</div>
              </div>
            )}
          </div>

          {actions && (
            <div style={S.social}>
              <button
                className="js-tap"
                style={{ ...S.likeBtn, transform: liked ? 'scale(1.07)' : 'scale(1)' }}
                onClick={() => vote(liked ? null : 'up')}
                aria-label="Like"
                aria-pressed={liked}
              >
                <ThumbUp color={liked ? LIKE : IDLE} />
                <span style={{ ...S.likeCount, color: liked ? LIKE : '#7a5e44' }}>{likeStr}</span>
              </button>
              <span style={S.vrule} />
              <button
                className="js-tap"
                style={{ ...S.iconBtn, transform: disliked ? 'scale(1.07)' : 'scale(1)' }}
                onClick={() => vote(disliked ? null : 'down')}
                aria-label="Dislike"
                aria-pressed={disliked}
              >
                <ThumbDown color={disliked ? DISLIKE : IDLE} />
              </button>
              <button className="js-tap" style={S.iconBtn} onClick={saveImage} aria-label="Save">
                <DownloadIcon />
              </button>
              <button className="js-tap" style={S.iconBtn} onClick={shareImage} aria-label="Share">
                <ShareIcon />
              </button>
            </div>
          )}
        </div>

        {/* progress + continue / claim */}
        {actions && (
          <div style={S.lower}>
            <div style={S.progressRow}>
              <div style={S.bar}>
                <div style={{ ...S.barFill, width: `${(withinSet / setSize) * 100}%` }} />
                <span style={S.barText}>
                  {withinSet}/{setSize}
                </span>
              </div>
              <div style={S.hintTag}>
                <BulbIcon size={26} />
                <span style={S.hintX}>x{hints}</span>
              </div>
            </div>

            {setComplete ? (
              <>
                <button id="js-claim2" className="js-tap" style={S.claimGreen} onClick={() => leave(() => onClaim(2))}>
                  <span style={{ fontSize: 16 }}>▶</span> Claim x2
                </button>
                <button id="js-claim" className="js-tap" style={S.claimBrown} onClick={() => leave(() => onClaim(1))}>
                  Claim
                </button>
              </>
            ) : (
              <button id="js-next" className="js-tap" style={S.levelBtn} onClick={() => leave(onContinue)}>
                {nextLabel}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const S = {
  overlay: {
    position: 'absolute',
    inset: 0,
    background: 'rgba(12,11,16,0.86)',
    backdropFilter: 'blur(7px)',
    WebkitBackdropFilter: 'blur(7px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px 18px',
    zIndex: 80,
  },
  stage: {
    position: 'relative',
    width: '100%',
    maxWidth: 360,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
  },
  sparkWrap: {
    position: 'absolute',
    left: '50%',
    top: '42%',
    width: '78%',
    height: '62%',
    transform: 'translate(-50%,-50%)',
    pointerEvents: 'none',
    zIndex: 2,
  },
  polaroid: {
    position: 'relative',
    zIndex: 1,
    width: '100%',
    background: '#F3ECDD',
    borderRadius: 18,
    padding: 12,
    paddingBottom: 6,
    boxShadow: '0 22px 60px rgba(0,0,0,0.6)',
    animation: 'jsPolaroid 0.42s cubic-bezier(.22,1,.36,1)',
  },
  photoWrap: {
    position: 'relative',
    borderRadius: 12,
    overflow: 'hidden',
    boxShadow: 'inset 0 0 0 1px rgba(0,0,0,0.06)',
  },
  photo: { display: 'block', width: '100%', height: 'auto' },
  rewardOverlay: {
    position: 'absolute',
    inset: 0,
    background: 'rgba(10,10,14,0.66)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  rays: { animation: 'jsGlow 1.6s ease-in-out infinite' },
  rewardX: { color: '#fff', fontFamily: 'var(--font-display)', fontSize: 30, textShadow: '0 2px 8px rgba(0,0,0,0.6)' },
  social: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
    padding: '12px 8px 6px',
    animation: 'jsRise 0.3s cubic-bezier(.22,1,.36,1)',
  },
  likeBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    background: 'transparent',
    border: 'none',
    cursor: 'pointer',
    padding: '4px 6px',
    transition: 'transform .16s cubic-bezier(.22,1.4,.5,1)',
  },
  likeCount: { color: '#7a5e44', fontWeight: 800, fontSize: 18, fontFamily: 'var(--font-display)', transition: 'color .16s ease' },
  vrule: { width: 1, height: 24, background: 'rgba(122,94,68,0.3)' },
  iconBtn: { background: 'transparent', border: 'none', cursor: 'pointer', padding: '6px 8px', transition: 'transform .16s cubic-bezier(.22,1.4,.5,1)' },
  lower: { width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', animation: 'jsRise 0.34s cubic-bezier(.22,1,.36,1)' },
  progressRow: { display: 'flex', alignItems: 'center', gap: 8, width: '100%', marginTop: 14 },
  bar: {
    position: 'relative',
    flex: 1,
    height: 30,
    borderRadius: 15,
    background: '#1b1b22',
    overflow: 'hidden',
    border: '1px solid rgba(255,255,255,0.08)',
  },
  barFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    background: 'linear-gradient(90deg,#3fd33f,#34c759)',
    borderRadius: 15,
    transition: 'width 0.5s ease',
  },
  barText: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#fff',
    fontWeight: 800,
    fontFamily: 'var(--font-display)',
    fontSize: 15,
    textShadow: '0 1px 2px rgba(0,0,0,0.5)',
  },
  hintTag: { display: 'flex', alignItems: 'center', gap: 1 },
  hintX: { color: '#fff', fontWeight: 800, fontSize: 15, fontFamily: 'var(--font-display)' },
  levelBtn: {
    marginTop: 18,
    width: '100%',
    height: 60,
    borderRadius: 16,
    border: 'none',
    background: 'linear-gradient(180deg,#FBB03B,#F6951E)',
    color: '#fff',
    fontFamily: 'var(--font-display)',
    fontSize: 24,
    letterSpacing: 0.5,
    cursor: 'pointer',
    boxShadow: '0 6px 0 #d97d12, 0 12px 22px rgba(246,149,30,0.4)',
  },
  claimGreen: {
    marginTop: 16,
    width: '100%',
    height: 60,
    borderRadius: 16,
    border: 'none',
    background: 'linear-gradient(180deg,#6BE04A,#46c02e)',
    color: '#fff',
    fontFamily: 'var(--font-display)',
    fontSize: 24,
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    boxShadow: '0 6px 0 #2f9e1f, 0 12px 22px rgba(70,192,46,0.4)',
  },
  claimBrown: {
    marginTop: 10,
    width: '88%',
    height: 48,
    borderRadius: 14,
    border: 'none',
    background: '#6B4A2E',
    color: '#F3ECDD',
    fontFamily: 'var(--font-display)',
    fontSize: 18,
    cursor: 'pointer',
    boxShadow: '0 4px 0 #4d3420',
  },
};
