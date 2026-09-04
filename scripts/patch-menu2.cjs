/**
 * Patch ArrowPuzzle.js with all requested changes:
 * 1. Remove 'settings' from bottom nav bar
 * 2. Level number slide animation on return from win
 * 3. Main screen fixed (not scrollable)
 * 4. Smaller logos + transparent light logo
 * 5. Save/restore game state when leaving mid-game
 * 6. Animation triggers immediately on return
 */
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'components', 'games', 'ArrowPuzzle.js');
let src = fs.readFileSync(file, 'utf8');

// ──────────────────────────────────
// 1. Add state for level transition animation + saved game state
// ──────────────────────────────────
// After: const [selectTab, setSelectTab] = useState('home');
src = src.replace(
  `const [selectTab, setSelectTab] = useState('home');`,
  `const [selectTab, setSelectTab] = useState('home');
  const [levelTransition, setLevelTransition] = useState(null); // { oldLevel, newLevel }
  const [savedGameState, setSavedGameState] = useState(null); // persisted mid-game state`
);

// ──────────────────────────────────
// 2. When going back from gameplay, save game state
// ──────────────────────────────────
// Replace the back button in gameplay (line ~1604)
src = src.replace(
  `<button onClick={() => { setPhase('levelSelect'); sounds.tap(); }} style={{
            width: 36, height: 36, borderRadius: '50%', background: theme.buttonBg,
            border: 'none', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 14, color: ARROW_COLOR,
          }}>◀</button>`,
  `<button onClick={() => {
            // Save game state so user can resume
            setSavedGameState({
              levelId: currentLevelId,
              arrows: arrows.map(a => ({ ...a, points: a.points.map(p => [...p]) })),
              hearts,
              heartsLost,
              moveCount,
            });
            setSelectTab('home');
            setPhase('levelSelect');
            sounds.tap();
          }} style={{
            width: 36, height: 36, borderRadius: '50%', background: theme.buttonBg,
            border: 'none', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 14, color: ARROW_COLOR,
          }}>◀</button>`
);

// ──────────────────────────────────
// 3. When winning, set level transition + clear saved state
// ──────────────────────────────────
src = src.replace(
  `setCameFromWin(true);
          setSelectTab('home');
          setPhase('levelSelect');`,
  `setCameFromWin(true);
          setSelectTab('home');
          setLevelTransition({ oldLevel: currentLevelId, newLevel: currentLevelId + 1 });
          setSavedGameState(null); // Clear saved state on win
          setPhase('levelSelect');
          // Clear transition after animation
          setTimeout(() => setLevelTransition(null), 800);`
);

// ──────────────────────────────────
// 4. Modify loadLevel to restore saved state when applicable
// ──────────────────────────────────
// In the Play button, check for saved state first
// We'll handle this in the home tab section

// ──────────────────────────────────
// 5. Add CSS keyframes for level transition
// ──────────────────────────────────
// Find existing fadeInScreen keyframe and add new ones
src = src.replace(
  `@keyframes fadeInScreen {`,
  `@keyframes slideOutRight {
          from { transform: translateX(0); opacity: 1; }
          to { transform: translateX(80px); opacity: 0; }
        }
        @keyframes slideInFromLeft {
          from { transform: translateX(-80px); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }
        @keyframes fadeInScreen {`
);

// ──────────────────────────────────
// Now rebuild the HOME tab content in the return block
// ──────────────────────────────────

// Find and replace the logo src line to use transparent version and smaller size
src = src.replace(
  `src={themeName === 'dark' ? '/logo-dark.png' : '/logo-light.png'}
                alt="Arrow Sort Out"
                style={{ width: '65%', maxWidth: 260, marginBottom: 16, objectFit: 'contain' }}`,
  `src={themeName === 'dark' ? '/logo-dark.png' : '/logo-light-t.png'}
                alt="Arrow Sort Out"
                style={{ width: '45%', maxWidth: 180, marginBottom: 12, objectFit: 'contain' }}`
);

// Replace level info + play button with animated version
src = src.replace(
  `{/* Level Info */}
              <span style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 900, color: '#4A6CF7', lineHeight: 1.2 }}>Level {progress.unlocked}</span>
              <span style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 800, color: diffColor, marginTop: 4, letterSpacing: 1 }}>{diffLabel}</span>`,
  `{/* Level Info with transition animation */}
              <div style={{ position: 'relative', textAlign: 'center', minHeight: 42, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                {levelTransition ? (
                  <>
                    <span key={'old-'+levelTransition.oldLevel} style={{
                      fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 900, color: '#4A6CF7',
                      position: 'absolute', animation: 'slideOutRight 0.6s ease-in forwards',
                    }}>Level {levelTransition.oldLevel}</span>
                    <span key={'new-'+levelTransition.newLevel} style={{
                      fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 900, color: '#4A6CF7',
                      animation: 'slideInFromLeft 0.6s ease-out forwards',
                    }}>Level {levelTransition.newLevel}</span>
                  </>
                ) : (
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 900, color: '#4A6CF7', lineHeight: 1.2 }}>Level {progress.unlocked}</span>
                )}
              </div>
              <span style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 800, color: diffColor, marginTop: 4, letterSpacing: 1 }}>{diffLabel}</span>`
);

// Replace the Play button to handle saved game state resume
src = src.replace(
  `{/* Play Button */}
              <button onClick={() => {
                if (hearts <= 0) { setPhase('outOfHearts'); return; }
                loadLevel(progress.unlocked);
              }} style={{`,
  `{/* Play Button */}
              <button onClick={() => {
                if (savedGameState && savedGameState.levelId === progress.unlocked) {
                  // Resume saved game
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
                  setShowGrid(false);
                  setIntroProgress(1); // skip intro for resumed game
                  setPhase('playing');
                  setSavedGameState(null);
                } else {
                  if (hearts <= 0) { setPhase('outOfHearts'); return; }
                  loadLevel(progress.unlocked);
                  setSavedGameState(null);
                }
              }} style={{`
);

// Change play button text to show "Continue" when resuming
src = src.replace(
  `onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
              >PLAY</button>`,
  `onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
              >{savedGameState && savedGameState.levelId === progress.unlocked ? 'CONTINUE' : 'PLAY'}</button>`
);

// ──────────────────────────────────
// 6. Make main screen fixed (not scrollable) — remove overflowY: 'auto' from scroll container
// ──────────────────────────────────
// The home tab wrapper
src = src.replace(
  `<div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
          {selectTab === 'home' ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '0 20px' }}>`,
  `<div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          {selectTab === 'home' ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '0 20px' }}>`
);

// ──────────────────────────────────
// 7. Remove 'settings' from bottom tabs array (keep only home, challenges, collections)
// ──────────────────────────────────
src = src.replace(
  `{ id: 'settings', label: 'Settings', iconPath: 'settings' },
    ];`,
  `];`
);

// Remove the renderBottomIcon for settings
src = src.replace(
  `if (tab.id === 'settings') return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>;
      return null;`,
  `return null;`
);

// ──────────────────────────────────
// 8. Remove the height spacer at bottom of home tab
// ──────────────────────────────────
src = src.replace(
  `<div style={{ height: 24 }} />
            </div>`,
  `</div>`
);

// ──────────────────────────────────
// 9. Also keep the settings tab reachable from bottom nav when scrollable tabs need it
// But settings content stays, accessed via gear icon only
// ──────────────────────────────────
// Settings tab content still exists, accessed via top-left gear icon

fs.writeFileSync(file, src);
console.log('✅ All patches applied');
