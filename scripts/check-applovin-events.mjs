// Guard for the AppLovin in-game event forwarding, across every game that ships it.
//
// It EXERCISES the real module — imports each game's lib/applovinEvents.js, stubs window.applovin,
// pushes real event names through forwardToApplovin() and asserts on what the plugin actually
// received. A test that merely re-listed the mapping would pass while the shipped game sent the
// wrong thing, which is the failure mode this repo has been bitten by before.
//
// What it enforces:
//   1. every name we emit is in AppLovin's predefined vocabulary (an invented name is silently
//      ignored by their backend, so it would never show up as a bug — only as missing revenue)
//   2. ad_view fires for exactly ONE of our ad events (the paid impression), never for the
//      shown/completed events too, which would triple-count a single ad
//   3. virtual_resource_transaction is signed: earning positive, spending negative
//   4. every value crossing the bridge is a string (Map<String,String> / NSDictionary)
//   5. a level DATE never leaks into `value` (daily boards are keyed by date, not level number)
//
// Usage: node scripts/check-applovin-events.mjs
import { existsSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

const GAMES = ['arrow-sort-out', 'takemeout', 'wormmaze', 'jigsort', 'jigdrop', 'jigcube', 'atelier', 'arrowcube'];
let failures = 0, checked = 0;

for (const game of GAMES) {
  const file = join(homedir(), game, 'src', 'lib', 'applovinEvents.js');
  if (!existsSync(file)) { console.log(`  ${game.padEnd(15)} — applovinEvents.js YOK (atlandi)`); continue; }

  // stub the bridge the module talks to
  const sent = [];
  globalThis.window = { applovin: { trackEvent: (event, params) => sent.push({ event, params }) } };

  const mod = await import(file + `?v=${Date.now()}`);
  const { forwardToApplovin, sendApplovinEvent, APPLOVIN_EVENTS, _MAP, trackAppOpen } = mod;
  const fail = (msg) => { console.log(`  ✗ ${game}: ${msg}`); failures++; };

  // 1 — every mapped target is a name AppLovin knows
  for (const [ours, m] of Object.entries(_MAP)) {
    if (!APPLOVIN_EVENTS.includes(m.to)) fail(`${ours} -> "${m.to}" AppLovin sozlugunde yok`);
  }

  // 2 — exactly one ad event produces ad_view
  sent.length = 0;
  for (const n of ['ad_impression', 'interstitial_shown', 'banner_shown', 'rewarded_completed', 'ad_shown']) forwardToApplovin(n, { level: 5 });
  const adViews = sent.filter(s => s.event === 'ad_view').length;
  if (adViews !== 1) fail(`bir reklam icin ad_view ${adViews} kez gonderildi (1 olmali)`);

  // 3 — signed economy
  sent.length = 0;
  forwardToApplovin('coins_earned', { amount: 25 });
  forwardToApplovin('coins_spent', { amount: 40 });
  forwardToApplovin('heart_lost', { level: 3 });
  const vrt = sent.filter(s => s.event === 'virtual_resource_transaction');
  if (vrt.length !== 3) fail(`virtual_resource_transaction ${vrt.length}/3 gonderildi`);
  if (vrt[0] && vrt[0].params.value !== '25') fail(`kazanim pozitif olmali, "${vrt[0].params.value}" geldi`);
  if (vrt[1] && vrt[1].params.value !== '-40') fail(`harcama negatif olmali, "${vrt[1] && vrt[1].params.value}" geldi`);
  if (vrt[2] && vrt[2].params.value !== '-1') fail(`kalp kaybi -1 olmali, "${vrt[2] && vrt[2].params.value}" geldi`);
  for (const v of vrt) if (!RESOURCE_OK(v.params.resource_type)) fail(`gecersiz resource_type "${v.params.resource_type}"`);

  // 4 — everything is a string on the wire
  sent.length = 0;
  forwardToApplovin('level_start', { level: 42 });
  for (const s of sent) for (const [k, v] of Object.entries(s.params || {})) {
    if (typeof v !== 'string') fail(`${s.event}.${k} string degil (${typeof v})`);
  }
  if (!sent.length || sent[0].params.value !== '42') fail(`level_start value "42" olmali, "${sent[0] && sent[0].params && sent[0].params.value}" geldi`);

  // 5 — a daily DATE must not become a level value
  sent.length = 0;
  forwardToApplovin('level_start', { level: '2026-09-13' });
  if (!sent.length) fail('gunluk level_start hic gonderilmedi');
  else if (sent[0].params && 'value' in sent[0].params) fail(`tarih value olarak sizdi: "${sent[0].params.value}"`);

  // 6 — an unknown name is dropped, and a name outside the vocabulary can never be forced through
  sent.length = 0;
  forwardToApplovin('totally_made_up_event', {});
  sendApplovinEvent('not_a_real_applovin_event', {});
  if (sent.length) fail(`bilinmeyen olay gonderildi: ${sent.map(s => s.event).join(',')}`);

  // 7 — app_open fires once per process, not once per call
  sent.length = 0;
  trackAppOpen(); trackAppOpen(); trackAppOpen();
  const opens = sent.filter(s => s.event === 'app_open').length;
  if (opens !== 1) fail(`app_open ${opens} kez gonderildi (1 olmali)`);

  checked++;
  console.log(`  ${failures ? '·' : '✓'} ${game.padEnd(15)} ${Object.keys(_MAP).length} eslesme`);
}

function RESOURCE_OK(t) {
  return ['COINS', 'GEMS', 'ENERGY', 'HEARTS', 'XP', 'TOKENS', 'KEYS', 'MATERIALS', 'TICKETS', 'OTHER'].includes(t);
}

console.log('');
if (failures) { console.error(`✗ ${failures} hata (${checked} oyun kontrol edildi)`); process.exit(1); }
console.log(`✓ ${checked} oyun gecti`);
