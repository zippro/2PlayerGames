// This script replaces lines 1172-1733 in ArrowPuzzle.js with the new main menu
const fs = require('fs');
const path = require('path');

const file = path.join(__dirname, '..', 'components', 'games', 'ArrowPuzzle.js');
const lines = fs.readFileSync(file, 'utf8').split('\n');

// Find start: "    const fadeIn = cameFromWin;"
// Find end: "    );" right before "  }" and "  // ═══ Out of Hearts ═══"
let startLine = -1, endLine = -1;
for (let i = 0; i < lines.length; i++) {
  if (lines[i].trim() === 'const fadeIn = cameFromWin;' && startLine === -1) {
    startLine = i;
  }
  if (startLine > 0 && lines[i].includes('// ═══ Out of Hearts ═══')) {
    // The end is the closing of the levelSelect return, which is right before this
    // Go back to find "  }"
    for (let j = i - 1; j > startLine; j--) {
      if (lines[j].trim() === '}') {
        endLine = j;
        break;
      }
    }
    break;
  }
}

console.log(`Start: ${startLine + 1}, End: ${endLine + 1}`);

const newContent = `    const fadeIn = cameFromWin;
    if (cameFromWin) setTimeout(() => setCameFromWin(false), 50);

    const currentLvl = LEVELS.find(l => l.id === progress.unlocked) || LEVELS[0];
    const ac = currentLvl.arrows.length;
    const diffLabel = ac <= 15 ? 'Easy' : ac <= 25 ? 'Normal' : ac <= 50 ? 'Hard' : ac <= 90 ? 'Very Hard' : 'Super Hard';
    const diffColor = diffLabel === 'Easy' ? '#50C878' : diffLabel === 'Normal' ? '#4A6CF7' : diffLabel === 'Hard' ? '#FF8C00' : diffLabel === 'Very Hard' ? '#FF4444' : '#9B1DEA';

    const bottomTabs = [
      { id: 'home', label: 'Home', iconPath: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' },
      { id: 'challenges', label: 'Challenges', iconPath: 'calendar' },
      { id: 'collections', label: 'Collections', iconPath: 'star' },
      { id: 'settings', label: 'Settings', iconPath: 'settings' },
    ];

    const renderBottomIcon = (tab, active) => {
      const color = active ? '#4A6CF7' : theme.muted;
      if (tab.id === 'home') return <svg width="22" height="22" viewBox="0 0 24 24" fill={active ? color : 'none'} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>;
      if (tab.id === 'challenges') return <svg width="22" height="22" viewBox="0 0 24 24" fill={active ? color : 'none'} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>;
      if (tab.id === 'collections') return <svg width="22" height="22" viewBox="0 0 24 24" fill={active ? color : 'none'} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>;
      if (tab.id === 'settings') return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>;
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
          padding: '12px 16px', display: 'flex', justifyContent: 'space-between',
          alignItems: 'center', position: 'relative', zIndex: 5,
        }}>
          <button onClick={() => setSelectTab('settings')} style={{
            width: 40, height: 40, borderRadius: 12, background: theme.cardBg,
            border: \`1px solid \${theme.cardBorder}\`, cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', color: ARROW_COLOR,
          }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          </button>
          <button onClick={toggleTheme} style={{
            width: 40, height: 40, borderRadius: 12, background: theme.cardBg,
            border: \`1px solid \${theme.cardBorder}\`, cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            {themeName === 'light' ? <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={ARROW_COLOR} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg> : <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFD700" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>}
          </button>
        </div>

        {/* ── Scrollable Content ── */}
        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
          {selectTab === 'home' ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '0 20px' }}>
              {/* Daily Streak */}
              <div style={{
                display: 'flex', alignItems: 'center', gap: 6, marginBottom: 20,
                padding: '6px 16px', borderRadius: 20,
                background: theme.cardBg, border: \`1px solid \${theme.cardBorder}\`,
              }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="#FF6B35" stroke="#FF6B35" strokeWidth="1"><path d="M12 23c-3.866 0-7-2.686-7-6 0-1.794.826-3.465 1.604-4.876C7.806 10.09 9 8 9 6c0-.552.112-1.09.326-1.593C10.194 2.532 11.72 2 12 2c.28 0 1.806.532 2.674 2.407C14.888 4.91 15 5.448 15 6c0 2-1.194 4.09-2.396 6.124C13.826 14.535 19 17.206 19 17c0 3.314-3.134 6-7 6z"/></svg>
                <span style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 900, color: ARROW_COLOR }}>{currentStreak}</span>
              </div>

              {/* Feature Cards */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, width: '100%', marginBottom: 28 }}>
                {/* Leagues Card */}
                <div style={{
                  borderRadius: 16, padding: '16px 14px',
                  background: theme.cardBg, border: \`1px solid \${theme.cardBorder}\`,
                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
                  position: 'relative', overflow: 'hidden',
                }}>
                  <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, background: 'linear-gradient(90deg, #CD7F32, #D4A039)' }} />
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 13, fontWeight: 800, color: ARROW_COLOR }}>Leagues</span>
                  <span style={{ fontSize: 11, color: theme.muted }}>Coming Soon</span>
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#CD7F32" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 15l-2 5h4l-2-5z"/><circle cx="12" cy="9" r="6"/><path d="M9 3.6c.6-.4 1.3-.6 2-.6h2c.7 0 1.4.2 2 .6"/></svg>
                  <span style={{ fontSize: 11, fontFamily: 'var(--font-display)', fontWeight: 700, color: '#CD7F32' }}>
                    ★ {totalCompleted}
                  </span>
                </div>
                {/* Daily Challenge Card */}
                <div style={{
                  borderRadius: 16, padding: '16px 14px',
                  background: theme.cardBg, border: \`1px solid \${theme.cardBorder}\`,
                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
                  position: 'relative', overflow: 'hidden',
                }}>
                  <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, background: 'linear-gradient(90deg, #4A6CF7, #7B5EF7)' }} />
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 13, fontWeight: 800, color: ARROW_COLOR }}>Challenge</span>
                  <span style={{ fontSize: 11, color: theme.muted }}>{new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
                  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#4A6CF7" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
                  <span style={{ fontSize: 11, fontFamily: 'var(--font-display)', fontWeight: 800, color: '#fff', background: '#4A6CF7', padding: '4px 14px', borderRadius: 8 }}>Play</span>
                </div>
              </div>

              {/* Logo */}
              <img
                src={themeName === 'dark' ? '/logo-dark.png' : '/logo-light.png'}
                alt="Arrow Sort Out"
                style={{ width: '65%', maxWidth: 260, marginBottom: 16, objectFit: 'contain' }}
              />

              {/* Level Info */}
              <span style={{ fontFamily: 'var(--font-display)', fontSize: 28, fontWeight: 900, color: '#4A6CF7', lineHeight: 1.2 }}>Level {progress.unlocked}</span>
              <span style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 800, color: diffColor, marginTop: 4, letterSpacing: 1 }}>{diffLabel}</span>

              {/* Play Button */}
              <button onClick={() => {
                if (hearts <= 0) { setPhase('outOfHearts'); return; }
                loadLevel(progress.unlocked);
              }} style={{
                marginTop: 28, padding: '16px 0', width: '80%', maxWidth: 280,
                borderRadius: 16, border: 'none', cursor: 'pointer',
                background: 'linear-gradient(135deg, #4A6CF7, #6C4AF7)',
                color: '#fff', fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 900,
                letterSpacing: 2, boxShadow: '0 8px 32px rgba(74, 108, 247, 0.4)',
                transition: 'transform 0.15s, box-shadow 0.15s',
              }}
              onPointerDown={e => e.currentTarget.style.transform = 'scale(0.96)'}
              onPointerUp={e => e.currentTarget.style.transform = 'scale(1)'}
              onPointerLeave={e => e.currentTarget.style.transform = 'scale(1)'}
              >PLAY</button>
              <div style={{ height: 24 }} />
            </div>

          ) : selectTab === 'challenges' ? (
            <div style={{ flex: 1, padding: '20px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16 }}>
              <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke={theme.muted} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
              <span style={{ fontFamily: 'var(--font-display)', fontSize: 20, fontWeight: 900, color: ARROW_COLOR }}>Daily Challenges</span>
              <span style={{ fontSize: 13, color: theme.muted, textAlign: 'center', lineHeight: 1.6 }}>New challenges every day!<br/>Coming soon...</span>
            </div>

          ) : selectTab === 'collections' ? (
            <div style={{ flex: 1, overflowY: 'auto', padding: '16px' }}>
              {/* Records */}
              <div style={{ marginBottom: 24 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: '#7B5EF7', letterSpacing: 1 }}>RECORDS</span>
                  <div style={{ flex: 1, height: 1, background: theme.divider }} />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                  {records.map((r, i) => (
                    <div key={i} style={{
                      background: ARROW_COLOR, borderRadius: 14, padding: '16px 10px',
                      display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6,
                      boxShadow: '0 4px 16px rgba(26,26,46,0.15)',
                    }}>
                      <span style={{ fontSize: 28 }}>{r.icon}</span>
                      <span style={{ fontFamily: 'var(--font-display)', fontSize: 22, fontWeight: 900, color: '#fff' }}>{r.value}</span>
                      <span style={{ fontFamily: 'var(--font-display)', fontSize: 10, fontWeight: 700, color: 'rgba(255,255,255,0.9)', textAlign: 'center', lineHeight: 1.3 }}>{r.label}</span>
                      <span style={{ fontSize: 9, color: 'rgba(255,255,255,0.45)', fontFamily: 'var(--font-display)' }}>{r.sub}</span>
                    </div>
                  ))}
                </div>
              </div>
              {/* Awards */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: '#7B5EF7', letterSpacing: 1 }}>AWARDS</span>
                  <div style={{ flex: 1, height: 1, background: theme.divider }} />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                  {badges.map((b, i) => {
                    const bUnlocked = b.progress >= b.target;
                    return (
                      <div key={i} style={{
                        background: bUnlocked ? ARROW_COLOR : theme.lockedBg,
                        borderRadius: 14, padding: '14px 8px',
                        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5,
                        border: bUnlocked ? 'none' : \`1px solid \${theme.cardBorder}\`,
                        opacity: bUnlocked ? 1 : 0.6,
                        boxShadow: bUnlocked ? '0 4px 16px rgba(26,26,46,0.15)' : 'none',
                      }}>
                        <span style={{ fontSize: 26, filter: bUnlocked ? 'none' : 'grayscale(1)' }}>{b.icon}</span>
                        <span style={{ fontFamily: 'var(--font-display)', fontSize: 10, fontWeight: 800, color: bUnlocked ? '#fff' : ARROW_COLOR, textAlign: 'center', lineHeight: 1.3 }}>{b.label}</span>
                        {!bUnlocked && (
                          <div style={{ width: '80%' }}>
                            <div style={{ height: 4, borderRadius: 2, background: theme.progressBg, overflow: 'hidden' }}>
                              <div style={{ height: '100%', borderRadius: 2, width: \`\${(b.progress / b.target) * 100}%\`, background: 'linear-gradient(90deg, #7B5EF7, #4A6CF7)' }} />
                            </div>
                            <span style={{ fontSize: 8, color: theme.muted, fontFamily: 'var(--font-display)', display: 'block', textAlign: 'center', marginTop: 3 }}>{b.progress} / {b.target}</span>
                          </div>
                        )}
                        {bUnlocked && <span style={{ fontSize: 8, color: 'rgba(255,255,255,0.5)', fontFamily: 'var(--font-display)' }}>{b.desc}</span>}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

          ) : selectTab === 'settings' ? (
            <div style={{ flex: 1, overflowY: 'auto', padding: '16px' }}>
              {/* Theme */}
              <div style={{ marginBottom: 24 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: '#7B5EF7', letterSpacing: 1 }}>APPEARANCE</span>
                  <div style={{ flex: 1, height: 1, background: theme.divider }} />
                </div>
                <button onClick={toggleTheme} style={{
                  width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '14px 16px', borderRadius: 14,
                  background: theme.cardBg, border: \`1px solid \${theme.cardBorder}\`,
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
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: '#7B5EF7', letterSpacing: 1 }}>SOUND</span>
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
                  background: theme.cardBg, border: \`1px solid \${theme.cardBorder}\`, cursor: 'pointer',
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
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: '#7B5EF7', letterSpacing: 1 }}>LANGUAGE</span>
                  <div style={{ flex: 1, height: 1, background: theme.divider }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderRadius: 14, background: theme.cardBg, border: \`1px solid \${theme.cardBorder}\` }}>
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
                  <span style={{ fontFamily: 'var(--font-display)', fontSize: 16, fontWeight: 900, color: '#7B5EF7', letterSpacing: 1 }}>LEGAL</span>
                  <div style={{ flex: 1, height: 1, background: theme.divider }} />
                </div>
                <a href="/privacy" target="_blank" rel="noopener noreferrer" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderRadius: 14, textDecoration: 'none', background: theme.cardBg, border: \`1px solid \${theme.cardBorder}\`, marginBottom: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={ARROW_COLOR} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: ARROW_COLOR }}>Privacy Policy</span>
                  </div>
                  <span style={{ color: theme.muted, fontSize: 16 }}>›</span>
                </a>
                <a href="/terms" target="_blank" rel="noopener noreferrer" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderRadius: 14, textDecoration: 'none', background: theme.cardBg, border: \`1px solid \${theme.cardBorder}\` }}>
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
                    <input type="password" autoFocus placeholder="Password" onKeyDown={e => { if (e.key === 'Enter') { if (e.target.value === 'nar') { setTestMode(true); localStorage.setItem('arrow-test-mode', 'true'); setShowTestPassword(false); } else { e.target.value = ''; e.target.style.borderColor = '#E74C3C'; setTimeout(() => { e.target.style.borderColor = theme.cardBorder; }, 1000); } } }} style={{ width: '100%', padding: '10px 12px', borderRadius: 10, border: \`2px solid \${theme.cardBorder}\`, background: theme.bg, color: ARROW_COLOR, fontSize: 14, fontFamily: 'var(--font-display)', outline: 'none', boxSizing: 'border-box' }} />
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
                  <button onClick={() => setShowTestPanel(true)} style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderRadius: 14, background: theme.cardBg, border: \`1px solid \${theme.cardBorder}\`, cursor: 'pointer' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#E74C3C" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
                      <div style={{ textAlign: 'left' }}>
                        <div style={{ fontFamily: 'var(--font-display)', fontSize: 14, fontWeight: 800, color: ARROW_COLOR }}>Test Panel</div>
                        <div style={{ fontSize: 11, color: theme.muted, marginTop: 2 }}>Auto-solve any level</div>
                      </div>
                    </div>
                    <span style={{ color: theme.muted, fontSize: 16 }}>›</span>
                  </button>
                  <button onClick={() => { setTestMode(false); localStorage.removeItem('arrow-test-mode'); }} style={{ width: '100%', padding: '10px 16px', borderRadius: 10, marginTop: 8, background: 'transparent', border: '1px solid rgba(231,76,60,0.3)', color: '#E74C3C', fontFamily: 'var(--font-display)', fontSize: 11, fontWeight: 700, cursor: 'pointer', letterSpacing: 0.5 }}>EXIT TEST MODE</button>
                </div>
              )}

              <div style={{ textAlign: 'center', marginTop: 32, color: theme.muted, fontSize: 11, fontFamily: 'var(--font-display)' }}>Arrow Sort Out v1.0</div>

              {/* Test Panel Overlay */}
              {showTestPanel && (
                <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', flexDirection: 'column', zIndex: 100 }}>
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', background: theme.bg, marginTop: 40, borderRadius: '20px 20px 0 0', overflow: 'hidden' }}>
                    <div style={{ padding: '16px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: \`1px solid \${theme.cardBorder}\` }}>
                      <div>
                        <div style={{ fontFamily: 'var(--font-display)', fontSize: 18, fontWeight: 900, color: '#E74C3C' }}>Test Panel</div>
                        <div style={{ fontSize: 11, color: theme.muted }}>Select a level to auto-solve</div>
                      </div>
                      <button onClick={() => { setShowTestPanel(false); setTestMode(false); localStorage.removeItem('arrow-test-mode'); }} style={{ width: 36, height: 36, borderRadius: '50%', background: theme.buttonBg, border: 'none', cursor: 'pointer', fontSize: 18, color: ARROW_COLOR, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
                    </div>
                    <div style={{ padding: '12px 20px', borderBottom: \`1px solid \${theme.cardBorder}\`, display: 'flex', gap: 8 }}>
                      <input data-test-level-input type="number" placeholder="Level #" min="1" max={LEVELS.length} onKeyDown={e => { if (e.key === 'Enter') { const id = parseInt(e.target.value); const level = LEVELS.find(l => l.id === id); if (level) { setShowTestPanel(false); loadLevel(id); } } }} style={{ flex: 1, padding: '10px 12px', borderRadius: 10, border: \`2px solid \${theme.cardBorder}\`, background: theme.bg, color: ARROW_COLOR, fontSize: 14, fontFamily: 'var(--font-display)', outline: 'none' }} />
                      <button onClick={() => { const input = document.querySelector('[data-test-level-input]'); if (!input) return; const id = parseInt(input.value); const level = LEVELS.find(l => l.id === id); if (level) { setShowTestPanel(false); loadLevel(id); } }} style={{ padding: '10px 16px', borderRadius: 10, background: '#E74C3C', border: 'none', color: '#fff', fontFamily: 'var(--font-display)', fontSize: 12, fontWeight: 800, cursor: 'pointer' }}>GO</button>
                    </div>
                    <div style={{ flex: 1, padding: 12, display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 8, alignContent: 'start', overflowY: 'auto' }}>
                      {LEVELS.map(level => (
                        <button key={level.id} onClick={() => { setShowTestPanel(false); loadLevel(level.id); }} style={{ aspectRatio: '1', borderRadius: 12, background: progress.completed[level.id] ? theme.completedBg : theme.cardBg, border: progress.completed[level.id] ? \`2px solid \${theme.completedBorder}\` : \`1px solid \${theme.cardBorder}\`, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2 }}>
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

        {/* ── Bottom Navigation ── */}
        <div style={{ display: 'flex', padding: '8px 12px 12px', borderTop: \`1px solid \${theme.cardBorder}\`, background: theme.bg }}>
          {bottomTabs.map(tab => {
            const active = selectTab === tab.id;
            return (
              <button key={tab.id} onClick={() => setSelectTab(tab.id)} style={{
                flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center',
                gap: 3, padding: '6px 0', border: 'none', cursor: 'pointer',
                background: 'transparent', color: active ? '#4A6CF7' : theme.muted, transition: 'color 0.2s',
              }}>
                {renderBottomIcon(tab, active)}
                <span style={{ fontFamily: 'var(--font-display)', fontSize: 10, fontWeight: 700, letterSpacing: 0.3 }}>{tab.label}</span>
                {active && <div style={{ width: 4, height: 4, borderRadius: '50%', background: '#4A6CF7', marginTop: -1 }} />}
              </button>
            );
          })}
        </div>
      </div>
    );`;

// Apply
const before = lines.slice(0, startLine);
const after = lines.slice(endLine + 1);
const result = [...before, ...newContent.split('\n'), ...after].join('\n');
fs.writeFileSync(file, result);
console.log(`✅ Replaced lines ${startLine + 1}-${endLine + 1} with new main menu (${newContent.split('\n').length} lines)`);
