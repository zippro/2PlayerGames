import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';
import { NextResponse } from 'next/server';

const LEVELS_PATH = join(process.cwd(), 'lib', 'arrowLevels.js');
const JSON_PATH = join(process.cwd(), 'public', 'level-editor-levels.json');

const DIFF_LABELS = ['Easy', 'Normal', 'Hard', 'Very Hard', 'Super Hard'];

// ─── Serialize a level into the exact source style used in arrowLevels.js ───
function serializeLevel(level) {
  const { id, gridW, gridH, arrows, difficulty } = level;
  const arrowLines = arrows
    .map((a) => {
      const pts = a.points.map((p) => `[${p[0]},${p[1]}]`).join(', ');
      return `    { id: '${a.id}', points: [${pts}] },`;
    })
    .join('\n');
  const diffPart = difficulty ? `difficulty: '${difficulty}', ` : '';
  const diffNote = difficulty ? `, ${difficulty}` : '';
  const comment = `  // ── Level ${id} — ${gridW}x${gridH}, ${arrows.length} arrows${diffNote} (editor) ──`;
  return `${comment}\n  { id: ${id}, gridW: ${gridW}, gridH: ${gridH}, ${diffPart}arrows: [\n${arrowLines}\n  ]},`;
}

// ─── Find the [start,end) source span of a level block (the `{ id: N, ... ]}`) ───
function findLevelSpan(src, id) {
  const re = new RegExp(`\\{\\s*id:\\s*${id}\\s*,\\s*gridW:`, 'g');
  let m;
  while ((m = re.exec(src)) !== null) {
    const braceIdx = m.index;
    let depth = 0;
    let i = braceIdx;
    for (; i < src.length; i++) {
      const ch = src[i];
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) { i++; break; }
      }
    }
    let end = i;
    if (src[end] === ',') end++;

    let start = braceIdx;
    let lineStart = start;
    while (lineStart > 0 && src[lineStart - 1] !== '\n') lineStart--;
    if (lineStart > 0) {
      let prevLineEnd = lineStart - 1;
      let prevLineStart = prevLineEnd;
      while (prevLineStart > 0 && src[prevLineStart - 1] !== '\n') prevLineStart--;
      const prevLine = src.slice(prevLineStart, prevLineEnd).trim();
      if (/^\/\/\s*──?\s*Level\s/.test(prevLine) || /^\/\/.*Level\s*\b/i.test(prevLine)) {
        start = prevLineStart;
      } else {
        start = lineStart;
      }
    } else {
      start = lineStart;
    }
    return { start, end };
  }
  return null;
}

// ─── Parse every level straight from the source file (single source of truth) ───
function parseAllLevels(src) {
  const levels = [];
  // difficulty is optional and sits between gridH and arrows
  const startRe = /\{\s*id:\s*(\d+)\s*,\s*gridW:\s*(\d+)\s*,\s*gridH:\s*(\d+)\s*,\s*(?:difficulty:\s*'([^']*)'\s*,\s*)?arrows:\s*\[/g;
  let lm;
  while ((lm = startRe.exec(src)) !== null) {
    const level = { id: +lm[1], gridW: +lm[2], gridH: +lm[3], arrows: [] };
    if (lm[4]) level.difficulty = lm[4];
    const arrowsStart = lm.index + lm[0].length;
    let depth = 1, i = arrowsStart;
    while (i < src.length && depth > 0) {
      if (src[i] === '[') depth++;
      else if (src[i] === ']') depth--;
      i++;
    }
    const arrowsSrc = src.substring(arrowsStart, i - 1);
    const arrowRe = /\{\s*id:\s*'([^']+)'\s*,\s*points:\s*\[([\s\S]*?)\]\s*\}/g;
    let am;
    while ((am = arrowRe.exec(arrowsSrc)) !== null) {
      const points = [];
      const ptRe = /\[(\d+)\s*,\s*(\d+)\]/g;
      let pm;
      while ((pm = ptRe.exec(am[2])) !== null) points.push([+pm[1], +pm[2]]);
      level.arrows.push({ id: am[1], points });
    }
    levels.push(level);
  }
  return levels;
}

function validateLevel(level) {
  if (!level || typeof level !== 'object') return 'Missing level object';
  if (!Number.isInteger(level.id) || level.id < 1) return 'Invalid level id';
  if (!Number.isInteger(level.gridW) || !Number.isInteger(level.gridH)) return 'Invalid grid size';
  if (level.gridW < 2 || level.gridH < 2 || level.gridW > 80 || level.gridH > 80)
    return 'Grid size out of range (2–80)';
  if (level.difficulty != null && !DIFF_LABELS.includes(level.difficulty))
    return `Unknown difficulty "${level.difficulty}"`;
  if (!Array.isArray(level.arrows)) return 'Arrows must be an array';
  for (const a of level.arrows) {
    if (!a || typeof a.id !== 'string') return 'Arrow missing id';
    if (!Array.isArray(a.points) || a.points.length < 2) return `Arrow ${a.id} needs ≥2 points`;
    for (const p of a.points) {
      if (!Array.isArray(p) || p.length !== 2 || !Number.isInteger(p[0]) || !Number.isInteger(p[1]))
        return `Arrow ${a.id} has a bad point`;
      if (p[0] < 0 || p[1] < 0 || p[0] >= level.gridW || p[1] >= level.gridH)
        return `Arrow ${a.id} point out of bounds`;
    }
  }
  return null;
}

function cleanLevel(level) {
  const out = {
    id: level.id,
    gridW: level.gridW,
    gridH: level.gridH,
    arrows: level.arrows.map((a) => ({ id: a.id, points: a.points.map((p) => [p[0], p[1]]) })),
  };
  if (level.difficulty) out.difficulty = level.difficulty;
  return out;
}

// ─── Write the whole JSON cache from a level list ───
function writeJsonCache(levels) {
  writeFileSync(JSON_PATH, JSON.stringify(levels.map(cleanLevel), null, 2));
}

// ─── Update a single entry in the JSON cache ───
function updateJsonCacheOne(level) {
  let arr = [];
  if (existsSync(JSON_PATH)) {
    try { arr = JSON.parse(readFileSync(JSON_PATH, 'utf8')); } catch { arr = []; }
  }
  const idx = arr.findIndex((l) => l.id === level.id);
  const clean = cleanLevel(level);
  if (idx >= 0) arr[idx] = clean; else arr.push(clean);
  arr.sort((a, b) => a.id - b.id);
  writeJsonCache(arr);
}

// ─── Replace the entire `export const LEVELS = [ … ];` body ───
function rewriteAllLevels(src, levels) {
  const anchor = 'export const LEVELS = [';
  const ai = src.indexOf(anchor);
  if (ai < 0) throw new Error('Could not find "export const LEVELS = [" in source.');
  const openBracket = ai + anchor.length - 1; // index of the '['
  // balanced-match the array close
  let depth = 0, i = openBracket;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (ch === '[') depth++;
    else if (ch === ']') { depth--; if (depth === 0) { i++; break; } }
  }
  const closeBracket = i; // index just after ']'
  const body = levels.map(serializeLevel).join('\n');
  return src.slice(0, openBracket) + '[\n' + body + '\n]' + src.slice(closeBracket);
}

export async function POST(request) {
  try {
    const body = await request.json();

    // ── REORDER: body.order is the full new ordering of existing ids ──
    if (Array.isArray(body.order)) {
      let src = readFileSync(LEVELS_PATH, 'utf8');
      const levels = parseAllLevels(src);
      const byId = new Map(levels.map((l) => [l.id, l]));
      const order = body.order.map(Number);
      if (order.length !== levels.length)
        return NextResponse.json({ error: `Order has ${order.length} ids, expected ${levels.length}` }, { status: 400 });
      const seen = new Set();
      for (const id of order) {
        if (!byId.has(id)) return NextResponse.json({ error: `Unknown level id ${id} in order` }, { status: 400 });
        if (seen.has(id)) return NextResponse.json({ error: `Duplicate id ${id} in order` }, { status: 400 });
        seen.add(id);
      }
      // reorder, then renumber ids 1..N to keep the game's contiguous progression
      const reordered = order.map((id) => byId.get(id));
      reordered.forEach((l, idx) => { l.id = idx + 1; });
      src = rewriteAllLevels(src, reordered);
      writeFileSync(LEVELS_PATH, src);
      writeJsonCache(reordered);
      return NextResponse.json({ success: true, action: 'reordered', count: reordered.length });
    }

    // ── SINGLE LEVEL SAVE ──
    const level = body.level;
    const err = validateLevel(level);
    if (err) return NextResponse.json({ error: err }, { status: 400 });

    let src = readFileSync(LEVELS_PATH, 'utf8');
    const block = serializeLevel(level);
    const span = findLevelSpan(src, level.id);

    let action;
    if (span) {
      src = src.slice(0, span.start) + block + '\n' + src.slice(span.end).replace(/^\n+/, '');
      action = 'updated';
    } else {
      const closeRe = /\n\];\s*$/m;
      const closeMatch = src.match(closeRe);
      if (closeMatch && closeMatch.index !== undefined) {
        const at = closeMatch.index;
        src = src.slice(0, at) + '\n' + block + src.slice(at);
        action = 'appended';
      } else {
        return NextResponse.json({ error: 'Could not locate the LEVELS array end to append.' }, { status: 500 });
      }
    }

    writeFileSync(LEVELS_PATH, src);
    updateJsonCacheOne(level);
    return NextResponse.json({ success: true, action, id: level.id, arrows: level.arrows.length });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

// ─── GET: live from source. ?id=N → one level. ?meta=1 → lightweight list. ───
export async function GET(request) {
  try {
    let levels;
    if (existsSync(LEVELS_PATH)) {
      levels = parseAllLevels(readFileSync(LEVELS_PATH, 'utf8'));
    } else if (existsSync(JSON_PATH)) {
      levels = JSON.parse(readFileSync(JSON_PATH, 'utf8'));
    } else {
      return NextResponse.json({ error: 'No level source found.' }, { status: 404 });
    }
    const { searchParams } = new URL(request.url);
    const idParam = searchParams.get('id');
    if (idParam) {
      const level = levels.find((l) => l.id === parseInt(idParam));
      if (!level) return NextResponse.json({ error: `Level ${idParam} not found` }, { status: 404 });
      return NextResponse.json(level);
    }
    if (searchParams.get('meta')) {
      const meta = levels.map((l) => ({
        id: l.id, gridW: l.gridW, gridH: l.gridH,
        arrows: l.arrows.length, difficulty: l.difficulty || null,
      }));
      return NextResponse.json(meta);
    }
    return NextResponse.json(levels);
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
