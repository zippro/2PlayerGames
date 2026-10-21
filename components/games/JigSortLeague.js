'use client';

/**
 * JigSortLeague — weekly tournament view, reusing the game-agnostic league system
 * (lib/leagueSystem.js + leagueProfile.js) that Arrow uses. Shows your tier, the
 * countdown to Monday's reset, and the live leaderboard (you + 29 simulated rivals)
 * with promotion (top 5) and demotion (bottom 5) zones.
 *
 * Score is added by the game on each completed level/daily (see JigSort.js).
 */
import { useMemo } from 'react';
import { sounds } from '@/lib/sounds';
import {
  LEAGUE_TIERS,
  loadLeagueData,
  getLeaderboard,
  getWeekTimeRemaining,
} from '@/lib/leagueSystem';
import { loadProfile, renderFlag } from '@/lib/leagueProfile';

const PROMOTE = 5;
const DEMOTE_FROM = 25; // ranks > 25 demote (of 30)

export default function JigSortLeague({ open, onClose }) {
  const close = () => { sounds.tap(); onClose && onClose(); };
  const { tier, rows, time, userRank } = useMemo(() => {
    if (!open) return {};
    const data = loadLeagueData();
    const profile = loadProfile();
    const board = getLeaderboard(data, profile);
    const rank = board.findIndex((r) => r.isUser) + 1;
    return {
      tier: LEAGUE_TIERS[data.tierIndex] || LEAGUE_TIERS[0],
      rows: board,
      time: getWeekTimeRemaining(),
      userRank: rank,
    };
  }, [open]);

  if (!open) return null;

  return (
    <div style={S.scrim} onClick={close}>
      <div style={S.panel} onClick={(e) => e.stopPropagation()}>
        <button style={S.close} onClick={close} aria-label="Close">
          ✕
        </button>

        {/* tier header */}
        <div style={{ ...S.header, background: `linear-gradient(135deg, ${tier.shieldGrad[0]}, ${tier.shieldGrad[1]})` }}>
          <div style={S.shield}>🏆</div>
          <div style={S.tierName}>{tier.name}</div>
          <div style={S.countdown}>Ends in {time.text}</div>
        </div>

        <div style={S.zoneLabels}>
          <span style={{ color: '#46C97E' }}>▲ Top {PROMOTE} promote</span>
          <span style={{ color: '#8893AE' }}>You're #{userRank}</span>
          <span style={{ color: '#FF5C6C' }}>Bottom 5 demote ▼</span>
        </div>

        {/* leaderboard */}
        <div style={S.list}>
          {rows.map((r, i) => {
            const rank = i + 1;
            const promote = rank <= PROMOTE;
            const demote = rank > DEMOTE_FROM;
            return (
              <div
                key={r.id}
                style={{
                  ...S.row,
                  ...(r.isUser ? S.userRow : null),
                  borderLeft: `3px solid ${promote ? '#46C97E' : demote ? '#FF5C6C' : 'transparent'}`,
                }}
              >
                <div style={{ ...S.rank, color: promote ? '#46C97E' : demote ? '#FF5C6C' : '#8893AE' }}>{rank}</div>
                <span style={S.flag} dangerouslySetInnerHTML={{ __html: renderFlag(r.flagId, 26) }} />
                <div style={{ ...S.name, fontWeight: r.isUser ? 800 : 600 }}>
                  {r.username} {r.isUser && <span style={S.youTag}>YOU</span>}
                </div>
                <div style={S.score}>{r.score.toLocaleString()}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const S = {
  scrim: {
    position: 'absolute',
    inset: 0,
    background: 'rgba(0,0,0,0.7)',
    zIndex: 95,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  panel: {
    position: 'relative',
    width: '100%',
    maxWidth: 380,
    maxHeight: '92%',
    background: '#15151c',
    borderRadius: 22,
    border: '1px solid rgba(255,255,255,0.1)',
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
    boxShadow: '0 24px 70px rgba(0,0,0,0.6)',
  },
  close: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 32,
    height: 32,
    borderRadius: 10,
    border: 'none',
    background: 'rgba(0,0,0,0.35)',
    color: '#fff',
    fontSize: 15,
    cursor: 'pointer',
    zIndex: 2,
  },
  header: { padding: '22px 16px 16px', textAlign: 'center', color: '#1a1a1a' },
  shield: { fontSize: 40, lineHeight: 1 },
  tierName: { fontFamily: 'var(--font-display)', fontSize: 22, marginTop: 6, color: '#1a1a2e' },
  countdown: { fontSize: 13, fontWeight: 700, marginTop: 2, color: 'rgba(0,0,0,0.6)' },
  zoneLabels: {
    display: 'flex',
    justifyContent: 'space-between',
    padding: '8px 14px',
    fontSize: 11,
    fontWeight: 700,
    borderBottom: '1px solid rgba(255,255,255,0.08)',
  },
  list: { overflowY: 'auto', padding: '6px 8px 12px' },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '9px 10px',
    borderRadius: 10,
    marginBottom: 2,
  },
  userRow: { background: 'rgba(74,108,247,0.18)' },
  rank: { width: 24, textAlign: 'center', fontWeight: 800, fontSize: 14 },
  flag: { display: 'flex', flexShrink: 0 },
  name: { flex: 1, color: '#EAEDF6', fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  youTag: {
    fontSize: 9,
    fontWeight: 800,
    background: '#4A6CF7',
    color: '#fff',
    padding: '1px 5px',
    borderRadius: 6,
    marginLeft: 4,
    verticalAlign: 'middle',
  },
  score: { fontWeight: 800, fontSize: 14, color: '#F5B23E', minWidth: 48, textAlign: 'right' },
};
