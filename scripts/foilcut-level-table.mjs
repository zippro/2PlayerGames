/* One row per board: what is on it. Obstacles, fixtures, items, shape, target, cover, warden --
   from the real buildLevel, so the table cannot say something the board does not do.
   usage: node scripts/foilcut-level-table.mjs <out.json> */
import fs from 'node:fs';
import { core } from './foilcut-core.mjs';
const { LEVELS, buildLevel, BRIEF_BY_ID, CHAPTERS, MURAL_SRC } = core;
const NAMES = { drone: 'Drone', dog: 'Dog', light: 'Beam', hauler: 'Hauler', tack: 'Tack', wasp: 'Wasp', warden: 'Warden' };
const ITEM = { spare: 'Spare cell', smoke: 'EMP', roller: 'Autoroute', patch: 'Reseal', speed: 'Overclock', clear: 'Purge', spike: 'Spike' };
const FIX = { drain: 'Drain', pipe: 'Pipe', window: 'Panel', ac: 'Heat exchanger', scaffold: 'Grating' };
const arrivals = {};
for (const b of Object.values(BRIEF_BY_ID)) arrivals[b.at + 1] = (arrivals[b.at + 1] || []).concat(b.title);
const rows = LEVELS.map((L, i) => {
  const s = buildLevel(i);
  const count = (arr, f) => { const c = {}; for (const x of arr) { const k = f(x); c[k] = (c[k] || 0) + 1; } return c; };
  const th = count(s.enemies, (e) => (e.boss ? 'warden' : e.t || 'drone'));
  const fx = count(s.fixtures, (f) => f.kind);
  const it = count([...s.pickups.map((p) => p.kind), ...s.fixtures.filter((f) => f.prize).map((f) => f.drop)], (k) => k);
  const phasing = s.fixtures.filter((f) => f.cycle).length;
  const timed = s.fixtures.filter((f) => f.atPct != null).length;
  return {
    i: i + 1, name: L.name, art: MURAL_SRC[L.art % MURAL_SRC.length], chapter: Math.floor(i / 50) + 1, shape: L.shape || 'rect', target: L.target,
    cover: s.guardMax || 0, interior: s.interior, warden: !!L.bossTier, tier: L.bossTier || 0,
    threats: Object.entries(th).map(([k, n]) => (n > 1 ? n + '× ' : '') + (NAMES[k] || k)),
    fixtures: Object.entries(fx).map(([k, n]) => (n > 1 ? n + '× ' : '') + (FIX[k] || k) + (k === 'scaffold' ? '' : '')),
    phasing, timed, prizes: s.fixtures.filter((f) => f.prize).length,
    items: Object.entries(it).map(([k, n]) => (n > 1 ? n + '× ' : '') + (ITEM[k] || k)),
    spike: s.fixtures.some((f) => f.spike), teaches: arrivals[i + 1] || [],
  };
});
fs.writeFileSync(process.argv[2], JSON.stringify({ chapters: CHAPTERS.map((c) => c.name), rows }));
console.log('level table', rows.length, 'rows ->', process.argv[2]);
