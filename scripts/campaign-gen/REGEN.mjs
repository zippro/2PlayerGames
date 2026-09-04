// Regenerate specific ids that failed a studio rule, and patch them back into their shard.
// Weakening the gate for two levels out of two thousand would be the wrong trade — the
// point of the gate is that it is not negotiable.
import fs from 'fs';
import { genBoard, mulberry32 } from './CGEN.mjs';
import { optimize } from './OPT.mjs';
import { checkFast as check, character } from './V.mjs';

const SP = '/private/tmp/claude-501/-Users-narcadeteknolojiltd-sti--2PlayerGames/4f7fd545-3643-4a3f-ac0e-63edd3e85bde/scratchpad';
const IDS = process.argv.slice(2).map(Number);
const W_MIN = 24, W_MAX = 38;
function boardFor(rng, t) {
  const centre = 1300 + 400 * t;
  const area = centre * (0.78 + 0.44 * rng());
  const aspect = 1.15 + 0.40 * rng();
  let w = Math.round(Math.sqrt(area / aspect));
  w = Math.max(W_MIN, Math.min(W_MAX, w));
  const h = Math.max(26, Math.min(62, Math.round(area / w)));
  return [w, h];
}
function rules(l) {
  let short = 0, head = 0, bend = 0;
  for (const a of l.arrows) {
    let n = 0;
    for (let i = 0; i < a.points.length - 1; i++)
      n += Math.abs(a.points[i+1][0]-a.points[i][0]) + Math.abs(a.points[i+1][1]-a.points[i][1]);
    if (n + 1 < 4) short++;
    if (a.points.length > 2) { bend++;
      const t = a.points[a.points.length-1], p = a.points[a.points.length-2];
      if (Math.abs(t[0]-p[0]) + Math.abs(t[1]-p[1]) < 2) head++; }
  }
  return { ok: !short && !head && bend / l.arrows.length >= 0.50, bend: bend / l.arrows.length };
}
const escTarget = (id) => { const b = Math.floor((id - 2001) / 100); return 0.150 - (0.150 - 0.125) * (b / 19); };
const shapeOk = (ch) => ch.segMean >= 2.3 && ch.segMean <= 4.4 && ch.horizontal >= 40 && ch.horizontal <= 62;

for (const id of IDS) {
  const target = escTarget(id);
  // Keep the HARDEST candidate, not the first that passes: a level that clears the rules
  // but sits far above its block's escapable target plays noticeably easier than the levels
  // either side of it, which is its own kind of quality defect.
  let best = null;
  for (let a = 0; a < 200 && !(best && best.esc <= target); a++) {
    const rng = mulberry32((id * 31337 + a * 7919) >>> 0);
    const [W, H] = boardFor(rng, (id - 2001) / 1999);
    const meanLen = 10 + Math.round(rng() * 7);
    const lv = genBoard(W, H, (id * 977 + a * 104729) >>> 0, {
      meanLen, attempts: 2, maxEmpty: 0.99,
      outWeight: 0, occlusion: 25, depthWeight: 4, edgePenalty: 20,
    });
    if (!lv) continue;
    const c0 = check(lv);
    if (!c0.ok || c0.density < 0.88 || !shapeOk(character(lv)) || !rules(lv).ok) continue;
    const opt = optimize(lv, mulberry32(id + a), 10, target);
    if (!opt) continue;
    const c = check(opt.level);
    if (!c.ok || !rules(opt.level).ok) continue;
    const ch = character(opt.level);
    if (best && opt.escape >= best.esc) continue;
    best = { level: { id, gridW: W, gridH: H, arrows: opt.level.arrows }, esc: opt.escape, target,
             density: c.density, arrows: opt.level.arrows.length,
             segMean: ch.segMean, horizontal: ch.horizontal, arrowLen: ch.arrowLen, band: 0, bend: rules(opt.level).bend };
  }
  if (!best) { console.error(`#${id}: üretilemedi`); process.exit(1); }

  const shard = (id - 2001) % 8;
  const f = `${SP}/CAMP_${shard}.json`;
  const rows = JSON.parse(fs.readFileSync(f, 'utf8'));
  const i = rows.findIndex((r) => r.id === id);
  if (i < 0) { console.error(`#${id}: vardiya ${shard} içinde yok`); process.exit(1); }
  rows[i] = { id, level: best.level, esc: best.esc, target: best.target, density: best.density,
              arrows: best.arrows, segMean: best.segMean, horizontal: best.horizontal, arrowLen: best.arrowLen, band: 0 };
  fs.writeFileSync(f, JSON.stringify(rows));
  console.log(`#${id} yenilendi: ${best.level.gridW}x${best.level.gridH} · ${best.arrows} ok · kaçış ${best.esc.toFixed(3)} · doluluk %${(100*best.density).toFixed(1)} · dönen ok %${(100*best.bend).toFixed(0)}`);
}
