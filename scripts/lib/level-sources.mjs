// Shared helpers for writing levels into the local source files (used by sync-all.mjs and
// firebase-publish.mjs) so the serialization logic lives in ONE place and can't drift.
import { readFileSync, writeFileSync, copyFileSync, existsSync, mkdirSync } from 'fs';
import { join } from 'path';
import { pathToFileURL } from 'url';

// Serialize one level to the arrowLevels.js block format (geometry only — difficulty lives in the
// separate levelDifficulty.js map, matching the existing architecture).
export function serializeLevel(l) {
  const arrows = l.arrows
    .map((a, i) => `    { id: '${a.id || 'a' + String(i + 1).padStart(2, '0')}', points: [${a.points.map((p) => `[${p[0]},${p[1]}]`).join(', ')}] },`)
    .join('\n');
  return `  // ── Level ${l.id} — ${l.gridW}x${l.gridH}, ${l.arrows.length} arrows ──\n  { id: ${l.id}, gridW: ${l.gridW}, gridH: ${l.gridH}, arrows: [\n${arrows}\n  ]},`;
}

// Replace ONLY the `export const LEVELS = [ … ]` array in a source file (bracket-matched), keeping
// everything else (functions, exports, BASELINE_VERSION) intact. Returns the new file contents.
export function replaceLEVELS(srcPath, levels) {
  const src = readFileSync(srcPath, 'utf8');
  const anchor = 'export const LEVELS = [';
  const ai = src.indexOf(anchor);
  if (ai < 0) throw new Error('no "export const LEVELS = [" in ' + srcPath);
  let depth = 0, close = -1;
  for (let i = ai + anchor.length - 1; i < src.length; i++) {
    const ch = src[i];
    if (ch === '[') depth++;
    else if (ch === ']') { depth--; if (depth === 0) { close = i; break; } }
  }
  if (close < 0) throw new Error('unterminated LEVELS array in ' + srcPath);
  const body = levels.map(serializeLevel).join('\n');
  return src.slice(0, ai + anchor.length) + '\n' + body + '\n' + src.slice(close);
}

// Build the levelDifficulty.js contents from levels carrying a `.difficulty` field.
// Write the levels as ONE COMPACT LINE EACH instead of an object literal (see
// arrow-sort-out/src/lib/levelCodec.js). This is for the SHIPPING copy only.
//
// At 4000 levels the object literal is 26 MB and costs ~690 ms of V8 parse on this Mac —
// every launch, for every player, including the 90% who never get past level 63. The
// compact form is 5.7 MB and ~30 ms, because loading decodes only the headers; a level's
// arrows decode the first time that level is opened. So the deep half of the campaign is
// paid for by the players who actually reach it.
//
// The dev master keeps the literal: a dozen scripts in scripts/ read levels out of it by
// regex, and there is no boot cost on that side.
export function compactLevelsFile(srcPath, levels, encodeLevelLine) {
  const src = readFileSync(srcPath, 'utf8');
  // Difficulty is NOT part of the literal — it ships separately in levelDifficulty.js and
  // is looked up by id. Strip it before encoding so the decoded objects keep exactly the
  // shape the literal produced.
  const lines = levels.map((l) => encodeLevelLine({ id: l.id, gridW: l.gridW, gridH: l.gridH, arrows: l.arrows }));
  const block = [
    'const LEVEL_LINES = ' + JSON.stringify(lines.join('\n')) + ';',
    '',
    '// Headers decode now; each level\'s arrows decode on first touch (self-replacing getter).',
    'export const LEVELS = LEVEL_LINES.split(\'\\n\').map(lazyLevelFromLine);',
  ].join('\n');

  const START = '// <<< LEVELS (compact) >>>';
  const END = '// <<< END LEVELS >>>';
  const wrapped = `${START}\n${block}\n${END}\n`;

  const si = src.indexOf(START);
  if (si >= 0) {                                     // already compact — swap the block
    const ei = src.indexOf(END, si);
    if (ei < 0) throw new Error('unterminated compact LEVELS block in ' + srcPath);
    return src.slice(0, si) + wrapped + src.slice(ei + END.length + 1);
  }

  // First conversion: replace the bracket-matched literal, and add the codec import.
  const lit = 'export const LEVELS = [';
  const ai = src.indexOf(lit);
  if (ai < 0) throw new Error('no LEVELS array or compact block in ' + srcPath);
  let depth = 0, close = -1;
  for (let i = ai + lit.length - 1; i < src.length; i++) {
    const ch = src[i];
    if (ch === '[') depth++;
    else if (ch === ']') { depth--; if (depth === 0) { close = i; break; } }
  }
  if (close < 0) throw new Error('unterminated LEVELS array in ' + srcPath);
  let out = src.slice(0, ai) + wrapped + src.slice(close + 2);
  if (!out.includes("from './levelCodec.js'")) {
    out = out.replace("import { LEVEL_DIFFICULTY } from './levelDifficulty.js';",
      "import { LEVEL_DIFFICULTY } from './levelDifficulty.js';\nimport { lazyLevelFromLine } from './levelCodec.js';");
  }
  return out;
}

export function difficultyFile(levels) {
  const map = {};
  for (const l of levels) if (l.difficulty) map[l.id] = l.difficulty;
  return '/**\n * Per-level difficulty badge — synced from the published level set.\n */\n\n'
    + 'export const LEVEL_DIFFICULTY = ' + JSON.stringify(map) + ';\n';
}

// Write `levels` into the standalone AAB source (arrowLevels.js geometry + levelDifficulty.js map),
// backing up the existing files into 2PlayerGames/backups/<ts>/ FIRST. `root` = the 2PlayerGames dir.
export async function writeAABSource(levels, root) {
  const standalone = join(root, '..', 'arrow-sort-out', 'src', 'lib');
  const aPath = join(standalone, 'arrowLevels.js');
  const dPath = join(standalone, 'levelDifficulty.js');
  if (!existsSync(aPath)) throw new Error('standalone arrowLevels.js not found at ' + aPath);
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const bdir = join(root, 'backups', ts);
  mkdirSync(bdir, { recursive: true });
  for (const p of [aPath, dPath]) if (existsSync(p)) copyFileSync(p, join(bdir, p.split('/').pop()));
  // The shipping copy is the compact one — writing the literal here would silently undo it
  // and put the 26 MB / ~690 ms boot parse back. Falls back to the literal only if the codec
  // cannot be loaded (it lives beside the file being written).
  let wrote = false;
  try {
    const { encodeLevelLine } = await import(pathToFileURL(join(standalone, 'levelCodec.js')).href);
    writeFileSync(aPath, compactLevelsFile(aPath, levels, encodeLevelLine));
    wrote = true;
  } catch { /* fall through */ }
  if (!wrote) writeFileSync(aPath, replaceLEVELS(aPath, levels));
  writeFileSync(dPath, difficultyFile(levels));
  return { aPath, dPath, backup: bdir, count: levels.length };
}
