// JigSort SVG icons — lightbulb-with-bolt (hint + reward), social row, sparkle star.

export function BulbIcon({ size = 30 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden style={{ display: 'block' }}>
      <path
        d="M16 3C10.5 3 6 7.4 6 12.6c0 3.3 1.8 5.6 3.4 7.3.9 1 1.6 2 1.6 3.1V24h10v-1c0-1.1.7-2.1 1.6-3.1 1.6-1.7 3.4-4 3.4-7.3C26 7.4 21.5 3 16 3z"
        fill="#FFC83D"
      />
      <rect x="11" y="24.4" width="10" height="2.6" rx="1.3" fill="#A9B7C6" />
      <rect x="12.6" y="27.6" width="6.8" height="2.4" rx="1.2" fill="#A9B7C6" />
      <path d="M17.4 7.6l-5.2 6.9h3.1l-1 4.9 5.1-6.4h-3z" fill="#F0851E" />
    </svg>
  );
}

// Solid, instantly-readable thumb silhouettes (Material-style) — the like/dislike
// images are the reward moment's call-to-action, so they read clearly even at 22px.
const THUMB_UP =
  'M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z';
const THUMB_DOWN =
  'M15 3H6c-.83 0-1.54.5-1.84 1.22l-3.02 7.05c-.09.23-.14.47-.14.73v2c0 1.1.9 2 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L9.83 23l6.59-6.59c.36-.36.58-.86.58-1.41V5c0-1.1-.9-2-2-2zm4 0v12h4V3h-4z';

function thumb(size, color, down) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" style={{ display: 'block' }} aria-hidden>
      <path d={down ? THUMB_DOWN : THUMB_UP} fill={color} />
    </svg>
  );
}
export const ThumbUp = ({ size = 22, color = '#9c7a5c' }) => thumb(size, color, false);
export const ThumbDown = ({ size = 22, color = '#9c7a5c' }) => thumb(size, color, true);

export function DownloadIcon({ size = 22, color = '#9c7a5c' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'block' }}>
      <path d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14" />
    </svg>
  );
}

export function ShareIcon({ size = 22, color = '#9c7a5c' }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'block' }}>
      <path d="M4 12v7a1 1 0 001 1h14a1 1 0 001-1v-7M16 6l-4-4-4 4M12 2v13" />
    </svg>
  );
}

export function Star({ size = 14, color = '#FFD54A' }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} style={{ display: 'block' }} aria-hidden>
      <path d="M12 2l2.2 6.6H21l-5.4 4 2 6.6L12 15.6 6.4 19.2l2-6.6L3 8.6h6.8z" fill={color} />
    </svg>
  );
}
