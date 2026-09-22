/* Loads Foil Cut's CORE -- the constants, the level data, the shapes, buildLevel -- into Node so
   a campaign can be MEASURED instead of guessed at. Same slice the standalone used to take, with
   the three browser things stubbed: Image, analytics, and the sound cue table.
   import { core } from './foilcut-core.mjs' */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = fs.readFileSync(path.join(ROOT, 'components/games/FoilCut.js'), 'utf8');
const at = (n) => { const i = src.indexOf(n); if (i < 0) throw new Error('missing ' + n); return i; };
let slice = src.slice(at('const EMPTY = 0;'), src.indexOf('\n};\n', at('\nconst cue = {')) + 4);
slice = slice.replace(/^ensureShellFont\(\);$/m, '');
slice += `
export { LEVELS, CHAPTERS, buildLevel, SHAPES, GW, GH, BORDER, EMPTY, CLAIMED, TRAIL, WALL,
  MURAL_SRC, glyphSVG, BRIEFS, BRIEF_BY_ID, PACKS, CANS, PICKUP_TEXT, DROP_AT, dropBudget, dropFits,
  HAULER_R, TACK_R, BOSS_R0, BOSS_TIER_R, BOSS_SHOT, BOSS_TIER_S };
`;
const gen = path.join(os.tmpdir(), 'foilcut-core-' + process.pid + '.mjs');
fs.writeFileSync(gen, `import { cfg } from '${path.join(ROOT, "lib/foilcutLiveops.js")}';\n` + "const analytics = { screenView(){}, gameStart(){}, gameEnd(){} };\n"
  + "const sounds = new Proxy({}, { get: () => () => {} }); const vibrate = () => {}; const playSweep = () => {}; const playNoiseBurst = () => {}; const scaleNote = () => 440;\n"
  + "globalThis.Image = class { constructor() { this.complete = false; this.naturalWidth = 0; } addEventListener() {} };\n"
  + slice);
export const core = await import(gen);
fs.unlinkSync(gen);
