/**
 * League System — Tiers, Seasons, Simulated Opponents, Arrow Scores
 * 
 * Score = total arrows sorted out (escaped from the board).
 * Weekly leagues with 30 simulated opponents.
 * Top 5 promote, bottom 5 demote.
 * Stored in localStorage as 'arrow-league-data'.
 */

const LEAGUE_KEY = 'arrow-league-data';

// ─── Score rewards (points added to the weekly league score per event) ───
export const XP_REWARDS = {
  LEVEL_COMPLETE: 10,
  PERFECT_GAME: 5,
  DAILY_CHALLENGE: 15,
  STREAK_BONUS: 5,
};

// ─── League Tiers ───
export const LEAGUE_TIERS = [
  { id: 'bronze',    name: 'Bronze League',    color: '#CD7F32', accent: '#8B5A2B', shieldGrad: ['#CD7F32', '#A0622E'] },
  { id: 'silver',    name: 'Silver League',    color: '#C0C0C0', accent: '#808080', shieldGrad: ['#D8D8D8', '#A0A0A0'] },
  { id: 'gold',      name: 'Gold League',      color: '#FFD700', accent: '#DAA520', shieldGrad: ['#FFD700', '#D4A017'] },
  { id: 'rosegold',  name: 'Rose Gold League',  color: '#E8B4B8', accent: '#B76E79', shieldGrad: ['#E8B4B8', '#C88D94'] },
  { id: 'diamond',   name: 'Diamond League',   color: '#B9F2FF', accent: '#7DD3E8', shieldGrad: ['#E0F7FA', '#80DEEA'] },
];

// ─── Difficulty bands — the FINAL (full-week) arrow score range for opponents ───
// Each tier escalates ~2× so the league genuinely gets harder the higher you climb:
// the score needed to survive (and to promote) rises steeply at every step.
//   Bronze  → safe ≈ 60/wk,    promote ≈ 300/wk
//   Silver  → safe ≈ 340/wk,   promote ≈ 780/wk
//   Gold    → safe ≈ 770/wk,   promote ≈ 1590/wk
//   RoseGold→ safe ≈ 1510/wk,  promote ≈ 2810/wk
//   Diamond → hold ≈ 2780/wk (top tier, no promotion)
const TIER_BANDS = [
  { min: 40,   max: 400  },  // Bronze
  { min: 300,  max: 950  },  // Silver
  { min: 700,  max: 1900 },  // Gold
  { min: 1400, max: 3300 },  // Rose Gold
  { min: 2600, max: 5600 },  // Diamond
];

// ─── Simulated opponent names ───
const BOT_NAMES = [
  'ArrowMaster', 'PuzzleKing', 'QuickDraw', 'SilentStorm', 'BrainWave',
  'NeonViper', 'CoolBreeze', 'FireFox', 'IceWolf', 'StarGazer',
  'MoonRider', 'SunChaser', 'ThunderBolt', 'WindRunner', 'DarkKnight',
  'LightSeeker', 'GoldHunter', 'SilverArrow', 'CrystalMind', 'SwiftBlade',
  'PhantomAce', 'RogueOne', 'ZenMaster', 'BlueJay', 'RedFox',
  'GreenArrow', 'PurpleHaze', 'OrangeBlaze', 'PinkPanther', 'BlackHawk',
  'WhiteWolf', 'GreyFalcon', 'CosmicRay', 'QuantumLeap', 'NovaStar',
  'SolarFlare', 'LunarEcho', 'AquaFlow', 'TerraForce', 'PyroBlast',
  'CryoFreeze', 'ElectroBolt', 'AeroGlide', 'MagnaForce', 'VortexSpin',
  'NebulaDrift', 'GalaxySurge', 'OceanTide', 'VolcanoRise', 'BlizzardRun',
  'CypherCode', 'MatrixNode', 'PixelPrime', 'ByteStrike', 'DataPulse',
  'AlphaPrime', 'BetaForce', 'GammaBurst', 'DeltaWave', 'OmegaRush',
  'TitanGrip', 'AtlasLift', 'HerculesPush', 'ZeusThrow', 'AresCharge',
  'ApolloShine', 'ArtemisHunt', 'HermesRun', 'AthenaWise', 'PoseidonSurf',
  'CedarRoot', 'WillowBend', 'OakStrength', 'PineBreeze', 'MapleGlow',
  'JadeSpark', 'RubyFlame', 'TopazBeam', 'OpalShift', 'AmberLight',
  'CoralReef', 'SapphireSky', 'EmeraldPath', 'OnyxShade', 'PearlDive',
  'FrostBite', 'MistWalker', 'DuskFall', 'DawnRise', 'TwilightEdge',
  'EmberGlow', 'FlintSpark', 'SteelNerve', 'IronWill', 'CopperTone',
  'BronzeBear', 'SilverLion', 'GoldEagle', 'PlatinumOwl', 'TinkerBell',
];

const BOT_FLAGS = ['tr', 'us', 'br', 'de', 'gb', 'fr', 'in', 'jp', 'kr', 'nl', 'it', 'es', 'mx', 'ar', 'se', 'ch', 'pl', 'be', 'no', 'dk', 'pt', 'ru', 'sa', 'ae'];

// ─── Seeded random for deterministic bot generation ───
function seededRandom(seed) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

// ─── Single week boundary: this week's Monday at 00:00 local ───
// All three week functions derive from this so the countdown, the progress
// ramp, and the season-end rollover all flip at exactly the same instant.
function getMondayAnchor(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const daysSinceMonday = (d.getDay() + 6) % 7; // Mon=0, Tue=1, … Sun=6
  d.setDate(d.getDate() - daysSinceMonday);
  return d;
}

// ─── Get current week ID (YYYY-Www) — keyed to the Monday anchor ───
export function getCurrentWeekId() {
  const monday = getMondayAnchor();
  const year = monday.getFullYear();
  const jan1 = new Date(year, 0, 1);
  const dayOfYear = Math.floor((monday - jan1) / 86400000) + 1;
  const weekNum = Math.ceil((dayOfYear + jan1.getDay()) / 7);
  return `${year}-W${String(weekNum).padStart(2, '0')}`;
}

// ─── Get time remaining until the next Monday 00:00 ───
export function getWeekTimeRemaining() {
  const now = new Date();
  const nextMonday = getMondayAnchor(now);
  nextMonday.setDate(nextMonday.getDate() + 7);
  const ms = Math.max(0, nextMonday - now);
  const days = Math.floor(ms / 86400000);
  const hours = Math.floor((ms % 86400000) / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  if (days > 0) return { days, hours, minutes, text: `${days}d ${hours}h` };
  if (hours > 0) return { days, hours, minutes, text: `${hours}h ${minutes}m` };
  return { days, hours, minutes, text: `${minutes}m` };
}

// ─── How far through the current week (0→1) ───
function getWeekProgress() {
  const now = new Date();
  const elapsed = now - getMondayAnchor(now);
  return Math.min(1, Math.max(0, elapsed / (7 * 86400000)));
}

// ─── Single source of truth: each bot's FINAL (full-week) score for a tier ───
// Deterministic per (week, tier). The live leaderboard ramps these up over the
// week; the season-end resolver uses them directly — so the standings you watch
// all week are the same ones you're judged against on Monday.
function generateBotFinals(weekId, tierIndex) {
  const seed = hashString(weekId + '-' + tierIndex);
  const rng = seededRandom(seed);
  const count = 29;

  const namePool = [...BOT_NAMES];
  for (let i = namePool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [namePool[i], namePool[j]] = [namePool[j], namePool[i]];
  }

  const band = TIER_BANDS[tierIndex] || TIER_BANDS[TIER_BANDS.length - 1];

  const bots = [];
  for (let i = 0; i < count; i++) {
    const name = namePool[i % namePool.length];
    const flagIdx = Math.floor(rng() * BOT_FLAGS.length);
    const strength = rng();
    // Power curve: most bots cluster mid-pack, a few standouts push the top.
    const finalScore = Math.round(band.min + (band.max - band.min) * Math.pow(strength, 1.6));
    // Ramp exponent: <1 surges early in the week, >1 grinds late. Both reach
    // their final score by Monday, so the live board matches the season result.
    const pace = 0.7 + 0.7 * rng();
    bots.push({
      id: `bot-${i}`,
      username: name + (rng() > 0.6 ? String(Math.floor(rng() * 999)) : ''),
      flagId: BOT_FLAGS[flagIdx],
      finalScore,
      pace,
    });
  }

  return bots;
}

// ─── Generate simulated opponents for current week (live, ramping standings) ───
export function generateOpponents(weekId, tierIndex) {
  const weekProgress = getWeekProgress();
  return generateBotFinals(weekId, tierIndex).map(b => {
    // Bots don't appear from zero on Monday — they warm up from a 15% floor and
    // all converge to their final score by week's end, so the board is already a
    // real race on day one and the live standings match the Monday result.
    const ramp = Math.min(1, 0.15 + 0.85 * Math.pow(weekProgress, b.pace));
    return {
      id: b.id,
      username: b.username,
      flagId: b.flagId,
      score: Math.floor(b.finalScore * ramp),
      isBot: true,
    };
  });
}

function hashString(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

// ─── Load/save league data ───
export function loadLeagueData() {
  try {
    const raw = localStorage.getItem(LEAGUE_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      // Migrate old xp field → score
      if (data.xp !== undefined && data.score === undefined) {
        data.score = data.xp;
        delete data.xp;
        saveLeagueData(data);
      }
      const currentWeek = getCurrentWeekId();
      if (data.weekId !== currentWeek) {
        return handleSeasonEnd(data, currentWeek);
      }
      return data;
    }
  } catch {}
  return initLeagueData();
}

function initLeagueData() {
  const data = {
    tierIndex: 0,
    score: 0, // total arrows sorted this week
    weekId: getCurrentWeekId(),
    seasonHistory: [],
  };
  saveLeagueData(data);
  return data;
}

function handleSeasonEnd(oldData, newWeekId) {
  const opponents = generateOpponentsForPastWeek(oldData.weekId, oldData.tierIndex);
  const userScore = oldData.score || oldData.xp || 0;
  const allPlayers = [...opponents, { id: 'user', score: userScore, isBot: false }];
  allPlayers.sort((a, b) => b.score - a.score);
  const rank = allPlayers.findIndex(p => p.id === 'user') + 1;

  let newTierIndex = oldData.tierIndex;
  if (rank <= 5 && oldData.tierIndex < LEAGUE_TIERS.length - 1) newTierIndex++;
  else if (rank > 25 && oldData.tierIndex > 0) newTierIndex--;

  const newData = {
    tierIndex: newTierIndex,
    score: 0,
    weekId: newWeekId,
    seasonHistory: [
      ...(oldData.seasonHistory || []),
      { weekId: oldData.weekId, tierIndex: oldData.tierIndex, rank, score: userScore },
    ].slice(-20),
    lastSeasonResult: { rank, promoted: newTierIndex > oldData.tierIndex, demoted: newTierIndex < oldData.tierIndex, oldTier: oldData.tierIndex },
  };

  saveLeagueData(newData);
  return newData;
}

// Final standings for a finished week — bots at their full-week scores.
function generateOpponentsForPastWeek(weekId, tierIndex) {
  return generateBotFinals(weekId, tierIndex).map(b => ({
    id: b.id,
    username: b.username,
    flagId: b.flagId,
    score: b.finalScore,
    isBot: true,
  }));
}

export function saveLeagueData(data) {
  try { localStorage.setItem(LEAGUE_KEY, JSON.stringify(data)); } catch {}
}

// ─── Add arrows to current season score ───
export function addArrows(count) {
  const data = loadLeagueData();
  data.score = (data.score || 0) + count;
  saveLeagueData(data);
  return data;
}

// Reward points earned from completing levels/challenges add to the same score.
export function addXP(amount) {
  return addArrows(amount);
}

// ─── Get full leaderboard (sorted by score) ───
export function getLeaderboard(leagueData, profile) {
  const opponents = generateOpponents(leagueData.weekId, leagueData.tierIndex);
  const userEntry = {
    id: 'user',
    username: profile.username,
    flagId: profile.flagId,
    score: leagueData.score || 0,
    isBot: false,
    isUser: true,
  };
  const all = [...opponents, userEntry];
  all.sort((a, b) => b.score - a.score);
  return all;
}
