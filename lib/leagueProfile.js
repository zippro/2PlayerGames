/**
 * League Profile — Username + Country Flag management
 * Stored in localStorage as 'arrow-league-profile'
 *
 * Flags are real country flags served from /public/flags/<id>.svg
 * (ISO 3166-1 alpha-2 codes), rendered as circular badges via object-fit: cover.
 */

const PROFILE_KEY = 'arrow-league-profile';

// ─── Country metadata ───
export const FLAGS = [
  { id: 'tr', name: 'Turkey' },
  { id: 'us', name: 'USA' },
  { id: 'br', name: 'Brazil' },
  { id: 'de', name: 'Germany' },
  { id: 'gb', name: 'United Kingdom' },
  { id: 'fr', name: 'France' },
  { id: 'in', name: 'India' },
  { id: 'jp', name: 'Japan' },
  { id: 'kr', name: 'South Korea' },
  { id: 'nl', name: 'Netherlands' },
  { id: 'it', name: 'Italy' },
  { id: 'es', name: 'Spain' },
  { id: 'mx', name: 'Mexico' },
  { id: 'ar', name: 'Argentina' },
  { id: 'se', name: 'Sweden' },
  { id: 'ch', name: 'Switzerland' },
  { id: 'pl', name: 'Poland' },
  { id: 'be', name: 'Belgium' },
  { id: 'no', name: 'Norway' },
  { id: 'dk', name: 'Denmark' },
  { id: 'pt', name: 'Portugal' },
  { id: 'ru', name: 'Russia' },
  { id: 'sa', name: 'Saudi Arabia' },
  { id: 'ae', name: 'UAE' },
];

const FLAG_BY_ID = Object.fromEntries(FLAGS.map(f => [f.id, f]));

// ─── Flag renderer — real flag image, clipped to a circle ───
// Returns an <img> string (used via dangerouslySetInnerHTML) pointing at the
// bundled SVG flag. object-fit: cover + border-radius gives a clean round badge
// at any size; unknown codes fall back to a generic globe.
export function renderFlag(flagId, size = 28) {
  const flag = FLAG_BY_ID[flagId];
  if (!flag) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="50" fill="#3C3B6E"/>
      <circle cx="50" cy="50" r="46" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="1.5"/>
      <ellipse cx="50" cy="50" rx="22" ry="46" fill="none" stroke="rgba(255,255,255,0.2)" stroke-width="1"/>
      <line x1="4" y1="50" x2="96" y2="50" stroke="rgba(255,255,255,0.2)" stroke-width="1"/>
    </svg>`;
  }
  return `<img src="/flags/${flagId}.svg" alt="${flag.name}" draggable="false" style="width:${size}px;height:${size}px;object-fit:cover;display:block;border-radius:50%;" />`;
}

// ─── Profile CRUD ───
export function loadProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  const defaultProfile = {
    username: 'Player' + String(Math.floor(10000 + Math.random() * 90000)),
    flagId: 'tr',
    createdAt: Date.now(),
  };
  saveProfile(defaultProfile);
  return defaultProfile;
}

export function saveProfile(profile) {
  try { localStorage.setItem(PROFILE_KEY, JSON.stringify(profile)); } catch {}
}
