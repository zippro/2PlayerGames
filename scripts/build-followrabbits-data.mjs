// ─────────────────────────────────────────────────────────────────────────────
// FOLLOW RABBITS ADMIN DATA PACK  —  node scripts/build-followrabbits-data.mjs
//
// Packs the Unity game's authored content into arrowadmin/admin/followrabbits-data/:
//   campaign.json     the 300 bundled Drop Away levels (Resources/DropAwayLevels/level_N.json),
//                     verbatim DTO shape (rows/cols/time/coin/gaps/obstacles/people/pits/rope/
//                     dispensers/crates) — the SAME JSON the device parses (DropAwayLevelDto).
//   rc-defaults.json  the 15 Remote Config keys the build reads (13 Zenject-installer liveops
//                     keys + IsUpdateAvailable/ForceUpdate), each with its REAL in-app default
//                     payload from Assets/Resources/<Key>.json.
//
// Source of truth: the sparse checkout at ~/TempNar-FollowRabbits (branch
// FollowRabbits_Release_1.1.0). Re-run after pulling a new release branch.
// ─────────────────────────────────────────────────────────────────────────────
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

const HOME = homedir();
const SRC = join(HOME, 'TempNar-FollowRabbits', 'Assets');
const LEVELS = join(SRC, 'GamePlay', 'DropAwayGameplay', 'Resources', 'DropAwayLevels');
const RES = join(SRC, 'Resources');
const OUT = join(HOME, 'arrowadmin', 'admin', 'followrabbits-data');
mkdirSync(OUT, { recursive: true });

// ── campaign.json ────────────────────────────────────────────────────────────
const files = readdirSync(LEVELS).filter((f) => /^level_\d+\.json$/.test(f));
const nums = files.map((f) => Number(f.match(/\d+/)[0])).sort((a, b) => a - b);
const levels = [];
for (const n of nums) {
  const dto = JSON.parse(readFileSync(join(LEVELS, `level_${n}.json`), 'utf8'));
  levels.push({ level: n, ...dto });
}
// contiguity guard — a hole here means the checkout is stale/partial, not "fewer levels"
for (let i = 0; i < nums.length; i++) {
  if (nums[i] !== i + 1) { console.error(`✗ level numbering hole at ${i + 1} (found ${nums[i]}) — refresh ~/TempNar-FollowRabbits`); process.exit(1); }
}
writeFileSync(join(OUT, 'campaign.json'), JSON.stringify({
  source: 'Narcade/TempNar branch FollowRabbits_Release_1.1.0 — Assets/GamePlay/DropAwayGameplay/Resources/DropAwayLevels',
  count: levels.length,
  levels,
}));
console.log(`✓ campaign.json — ${levels.length} levels`);

// ── rc-defaults.json ─────────────────────────────────────────────────────────
// key → [resource file, consumer, description]; consumers are the Zenject installers on the
// branch (grep 'RemoteConfigKey = ' under Assets/Code/Scripts) — same GameShell as Bus Sort.
const KEYS = {
  AdsPerTimeData: ['AdsPerTimeData.json', 'AdsControllerInstaller.cs', 'Interstitial cadence: per-level-range minimum seconds between ads'],
  RewardedAdsData: ['RewardedAdsData.json', 'AdsControllerInstaller.cs', 'Rewarded ads config: win multipliers, PlayOn rewarded, per-day caps'],
  RemoveAds: ['RemoveAds.json', 'RemoveAdsInitializerInstaller.cs', 'Remove-Ads offer popup schedule (after Nth interstitial)'],
  RateUs: ['RateUs.json', 'RateUsInitializerInstaller.cs', 'Rate-us prompt levels + repeat cadence'],
  ConsecutivePlayData: ['ConsecutivePlayData.json', 'ConsecutivePlayDataInitializerInstaller.cs', 'Feature unlock level for consecutive-play features'],
  RewardedCampaignUnlockables: ['RewardedCampaignUnlockables.json', 'RewardedCampaignSystemInstaller.cs', 'Timed rewarded campaigns (wait times + rewards)'],
  TutorialsContainerRemote: ['TutorialsContainerRemote.json', 'TutorialsContainerRemoteInitializerInstaller.cs', 'Tutorial schedule per level, deep-link variants'],
  PlayOnConfig: ['PlayOnConfig.json', 'PlayOnDataModelInstaller.cs', 'Play-on (continue after lose) tuning'],
  PlayOnPrice: ['PlayOnPrice.json', 'PlayOnDataModelInstaller.cs', 'Play-on price ladder'],
  RewardedAdPrePlay: ['RewardedAdPrePlay.json', 'RewardedAdInitializersInstaller.cs', 'Pre-play rewarded ad gate (opening level, max count)'],
  RewardedAdPlayOn: ['RewardedAdPlayOn.json', 'RewardedAdInitializersInstaller.cs', 'Play-on rewarded ad cap'],
  RewardedAdLifeShop: ['RewardedAdLifeShop.json', 'RewardedAdInitializersInstaller.cs', 'Life-shop rewarded ad cap'],
  LevelUnlockConfig: ['levelUnlockConfig.json', 'LevelUnlockerInstaller.cs', 'Weekly level-release runway (initial count, levels/week)'],
};
const keys = [];
for (const [key, [file, consumer, desc]] of Object.entries(KEYS)) {
  const p = join(RES, file);
  if (!existsSync(p)) { console.error(`✗ missing in-app default ${file} — RC catalog would lie; aborting`); process.exit(1); }
  let raw = readFileSync(p, 'utf8').trim();
  let def;
  try { def = JSON.parse(raw); } catch { def = raw; }
  keys.push({ key, consumer, desc, default: def });
}
keys.push({ key: 'IsUpdateAvailable', consumer: 'update prompt (TryGetBool)', desc: 'Soft-update banner toggle', default: 'false' });
keys.push({ key: 'ForceUpdate', consumer: 'update gate (TryGetBool)', desc: 'Hard-block old builds until updated', default: 'false' });
writeFileSync(join(OUT, 'rc-defaults.json'), JSON.stringify({ keys }, null, 1));
console.log(`✓ rc-defaults.json — ${keys.length} keys`);
