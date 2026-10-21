'use client';

/**
 * JigSortMenu — the in-game Settings panel from the reference (slides in from the
 * right). Toggles persist to the app-wide '2pg_settings' so Sounds/Vibrations take
 * effect through lib/sounds.js; Skip/Restart act on the current level; the rest are
 * standard store/legal entry points (Privacy links to the existing /privacy page).
 */
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { sounds } from '@/lib/sounds';

const SETTINGS_KEY = '2pg_settings';
function readPrefs() {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {};
  } catch {
    return {};
  }
}
function writePref(key, val) {
  try {
    const s = readPrefs();
    s[key] = val;
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {}
}

function Toggle({ icon, label, on, onChange }) {
  return (
    <div style={S.row}>
      <span style={S.rowIcon}>{icon}</span>
      <span style={S.rowLabel}>{label}</span>
      <button
        role="switch"
        aria-checked={on}
        aria-label={label}
        onClick={onChange}
        style={{ ...S.switch, background: on ? '#2f86ff' : 'rgba(255,255,255,0.18)' }}
      >
        <span style={{ ...S.knob, transform: on ? 'translateX(24px)' : 'translateX(0)' }} />
      </button>
    </div>
  );
}

function ActionRow({ icon, label, sub, onClick }) {
  return (
    <button className="js-tap" style={S.actionRow} onClick={onClick}>
      <span style={S.rowIcon}>{icon}</span>
      <span style={S.rowLabel}>{label}</span>
      {sub && <span style={S.rowSub}>{sub}</span>}
      <span style={S.chev}>›</span>
    </button>
  );
}

function Cap({ children }) {
  return <div style={S.cap}>{children}</div>;
}

export default function JigSortMenu({ open, onClose, onSkip, onRestart, onDaily, onLeague, onPrefsChange }) {
  const router = useRouter();
  const [prefs, setPrefs] = useState({});
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setPrefs(readPrefs());
      setClosing(false);
    }
  }, [open]);

  if (!open) return null;

  // Play the slide-out before unmounting, so dismissing feels as smooth as opening.
  const close = () => {
    if (closing) return;
    sounds.tap();
    setClosing(true);
    setTimeout(() => {
      setClosing(false);
      onClose();
    }, 200);
  };

  const isOn = (k, def = true) => (prefs[k] === undefined ? def : prefs[k]) !== false;
  const flip = (k, def = true) => {
    const next = !isOn(k, def);
    writePref(k, next);
    const np = { ...prefs, [k]: next };
    setPrefs(np);
    sounds.tap();
    onPrefsChange && onPrefsChange(np);
  };

  return (
    <div
      style={{ ...S.scrim, animation: closing ? 'jsScrimOut .2s ease forwards' : 'jsScrimIn .2s ease' }}
      onClick={close}
    >
      <div
        style={{ ...S.panel, animation: closing ? 'jsPanelOut .22s cubic-bezier(.4,0,1,1) forwards' : 'jsPanelIn .28s cubic-bezier(.22,1,.36,1)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={S.title}>
          <button className="js-tap" style={S.closeArrow} onClick={close} aria-label="Close">
            ›
          </button>
          Settings
        </div>

        {onDaily && (
          <button
            className="js-tap"
            style={S.dailyRow}
            onClick={() => {
              sounds.tap();
              onClose();
              onDaily();
            }}
          >
            <span style={{ fontSize: 22 }}>📅</span>
            <span style={{ flex: 1, textAlign: 'left' }}>Daily Puzzle</span>
            <span style={{ fontSize: 18 }}>›</span>
          </button>
        )}

        {onLeague && (
          <button className="js-tap" style={{ ...S.dailyRow, ...S.leagueRow }} onClick={() => { sounds.tap(); onLeague(); }}>
            <span style={{ fontSize: 22 }}>🏆</span>
            <span style={{ flex: 1, textAlign: 'left' }}>Tournament</span>
            <span style={{ fontSize: 18 }}>›</span>
          </button>
        )}

        <div style={S.group}>
          <Toggle icon="🔊" label="Sounds" on={isOn('sound')} onChange={() => flip('sound')} />
          <Toggle icon="🎵" label="Music" on={isOn('music')} onChange={() => flip('music')} />
          <Toggle icon="📳" label="Vibrations" on={isOn('vibration')} onChange={() => flip('vibration')} />
          <Toggle icon="🌙" label="Dark Mode" on={isOn('darkMode')} onChange={() => flip('darkMode')} />
          <Toggle
            icon="👁"
            label="Color Blind A."
            on={isOn('colorblind', false)}
            onChange={() => flip('colorblind', false)}
          />
        </div>

        <Cap>General</Cap>
        <div style={S.group}>
          <ActionRow icon="🏠" label="Home" onClick={() => router.push('/')} />
          <ActionRow
            icon="⏭"
            label="Skip Level"
            onClick={() => {
              sounds.tap();
              onClose();
              onSkip();
            }}
          />
          <ActionRow
            icon="↺"
            label="Restart Level"
            onClick={() => {
              sounds.tap();
              onClose();
              onRestart();
            }}
          />
        </div>

        {/* In the dev monorepo the IAP/store hooks live only in the standalone (~/jigsort);
            these rows are wired there. Here they are inert previews of the shipped layout. */}
        <Cap>Remove Ads</Cap>
        <div style={S.group}>
          <ActionRow icon="🚫" label="Remove Ads" onClick={() => sounds.tap()} />
          <ActionRow icon="↻" label="Restore Purchase" onClick={() => sounds.tap()} />
        </div>

        <Cap>Support</Cap>
        <div style={S.group}>
          <ActionRow icon="⭐" label="Rate Us" onClick={() => sounds.tap()} />
          <ActionRow icon="❓" label="FAQ & How to Play" onClick={() => sounds.tap()} />
          <ActionRow icon="✉️" label="Help & Support" onClick={() => sounds.tap()} />
        </div>

        <Cap>Legal</Cap>
        <div style={S.group}>
          <ActionRow icon="🛡" label="Privacy Policy" onClick={() => router.push('/privacy')} />
          <ActionRow icon="📄" label="Terms of Service" onClick={() => router.push('/privacy')} />
        </div>

        <div style={S.version}>JigsArt Puzzle v1.0</div>
      </div>
    </div>
  );
}

const S = {
  scrim: { position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 90, display: 'flex', justifyContent: 'flex-end' },
  panel: {
    width: 'min(86%, 320px)',
    height: '100%',
    background: '#1d1d22',
    borderLeft: '1px solid rgba(255,255,255,0.08)',
    boxShadow: '-12px 0 40px rgba(0,0,0,0.5)',
    padding: '18px 16px max(18px, env(safe-area-inset-bottom))',
    overflowY: 'auto',
  },
  title: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    fontFamily: 'var(--font-display)',
    fontSize: 30,
    color: '#f3ecdd',
    marginBottom: 16,
  },
  closeArrow: {
    width: 30,
    height: 30,
    borderRadius: 8,
    border: 'none',
    background: 'transparent',
    color: '#f3ecdd',
    fontSize: 28,
    cursor: 'pointer',
    lineHeight: 1,
  },
  dailyRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    width: '100%',
    padding: '14px 16px',
    marginBottom: 14,
    borderRadius: 16,
    border: 'none',
    background: 'linear-gradient(135deg,#3fb6ff,#2f86ff)',
    color: '#fff',
    fontSize: 18,
    fontWeight: 800,
    fontFamily: 'var(--font-display)',
    cursor: 'pointer',
    boxShadow: '0 6px 16px rgba(47,134,255,0.4)',
  },
  leagueRow: {
    background: 'linear-gradient(135deg,#F5B23E,#E0892B)',
    boxShadow: '0 6px 16px rgba(224,137,43,0.4)',
  },
  group: { background: 'rgba(255,255,255,0.04)', borderRadius: 16, padding: '4px 12px', marginBottom: 14 },
  row: { display: 'flex', alignItems: 'center', gap: 12, padding: '12px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' },
  actionRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    padding: '12px 0',
    width: '100%',
    background: 'transparent',
    border: 'none',
    borderBottom: '1px solid rgba(255,255,255,0.06)',
    cursor: 'pointer',
    textAlign: 'left',
  },
  cap: {
    fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.7,
    color: 'rgba(243,236,221,0.45)',
    fontWeight: 800,
    fontFamily: 'var(--font-display)',
    padding: '2px 6px 6px',
  },
  rowIcon: { fontSize: 18, width: 24, textAlign: 'center' },
  rowLabel: { flex: 1, color: '#e9e4d8', fontSize: 17, fontWeight: 700, fontFamily: 'var(--font-display)' },
  rowSub: { color: '#7fd0ff', fontSize: 14, fontWeight: 700, fontFamily: 'var(--font-display)' },
  chev: { color: 'rgba(255,255,255,0.3)', fontSize: 18, marginLeft: 4 },
  version: {
    textAlign: 'center',
    color: 'rgba(243,236,221,0.3)',
    fontSize: 12,
    fontFamily: 'var(--font-display)',
    padding: '6px 0 18px',
  },
  switch: { position: 'relative', width: 52, height: 28, borderRadius: 14, border: 'none', cursor: 'pointer', transition: 'background 0.2s', flexShrink: 0 },
  knob: {
    position: 'absolute',
    top: 2,
    left: 2,
    width: 24,
    height: 24,
    borderRadius: '50%',
    background: '#fff',
    transition: 'transform 0.2s',
    boxShadow: '0 1px 3px rgba(0,0,0,0.4)',
  },
};
