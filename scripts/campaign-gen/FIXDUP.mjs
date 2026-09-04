// Replace the duplicated half of each identical-puzzle pair.
//
// Seven pairs ship the same board twice (a player meets the identical puzzle at, say,
// level 324 and again at 993). The later id is the one rebuilt: fewer players are that
// deep, and the earlier level is the one they will have seen first anyway.
//
// Each replacement keeps its level's board size and aims at its own escapable ratio, so
// nothing around it shifts in difficulty. #1939 is the exception: its twin is a sparse
// early-game board (48% full, 26 arrows) that has no business at level 1939, where the
// neighbours run ~113 arrows — so it is rebuilt to the tail's profile instead of copying
// the anomaly.
import fs from 'fs';
import { genBoard, mulberry32 } from './CGEN.mjs';
import { optimize } from './OPT.mjs';
import { check, character } from './V.mjs';
import { prepare, escapeRatio } from './FAST.mjs';

const SP = '/private/tmp/claude-501/-Users-narcadeteknolojiltd-sti--2PlayerGames/4f7fd545-3643-4a3f-ac0e-63edd3e85bde/scratchpad';
const TARGETS = [
  { id: 993,  W: 29, H: 36, esc: 0.221, meanLen: 13, note: 'eşi #324' },
  { id: 992,  W: 36, H: 48, esc: 0.102, meanLen: 12, note: 'eşi #355' },
  { id: 995,  W: 37, H: 52, esc: 0.189, meanLen: 15, note: 'eşi #456' },
  { id: 999,  W: 24, H: 37, esc: 0.167, meanLen: 11, note: 'eşi #713' },
  { id: 998,  W: 31, H: 39, esc: 0.153, meanLen: 15, note: 'eşi #753' },
  { id: 994,  W: 26, H: 34, esc: 0.219, meanLen: 12, note: 'eşi #774' },
  { id: 1939, W: 36, H: 30, esc: 0.140, meanLen: 13, note: 'eşi #523 — kuyruk profiline çekiliyor' },
];

const ws = JSON.parse(fs.readFileSync('/tmp/ws-verify.json', 'utf8'));
const sig = (l) => l.gridW + 'x' + l.gridH + '|' + l.arrows.map(a => a.points.flat().join(',')).sort().join(';');
const taken = new Set(ws.levels.map(sig));
const byId = new Map(ws.levels.map(l => [l.id, l]));

const out = [];
for (const t of TARGETS) {
  const old = byId.get(t.id);
  let best = null;
  for (let a = 0; a < 40; a++) {
    const lv = genBoard(t.W, t.H, (t.id * 7919 + a * 104729) >>> 0, {
      meanLen: t.meanLen, attempts: 2, maxEmpty: 0.99,
      outWeight: 0, occlusion: 25, depthWeight: 4, edgePenalty: 20,
    });
    if (!lv) continue;
    const c0 = check(lv);
    if (!c0.ok || c0.density < 0.90) continue;
    const ch = character(lv);
    if (ch.segMean < 2.3 || ch.segMean > 4.4 || ch.horizontal < 40 || ch.horizontal > 62) continue;

    // Only climb when the board is EASIER than the level it replaces; the goal is to
    // match this slot, not to make it the hardest board in the campaign.
    let cand = lv, esc = escapeRatio(prepare(lv)).mean;
    if (esc > t.esc) {
      const opt = optimize(lv, mulberry32(t.id + a), 10, t.esc);
      if (opt) { cand = opt.level; esc = opt.escape; }
    }
    const c = check(cand);
    if (!c.ok) continue;
    if (taken.has(sig(cand))) continue;                 // never re-introduce a duplicate
    const gap = Math.abs(esc - t.esc);
    if (!best || gap < best.gap) best = { lv: cand, esc, gap, density: c.density };
    if (gap < 0.012) break;
  }
  if (!best) { console.error(`#${t.id}: üretilemedi`); process.exit(1); }
  const lvl = { id: t.id, gridW: t.W, gridH: t.H, arrows: best.lv.arrows, difficulty: old.difficulty };
  taken.add(sig(lvl));
  out.push(lvl);
  let u = 0; for (const a of lvl.arrows) for (const _ of [0]) u += 0;
  console.log(`#${t.id} (${t.note}): ${t.W}x${t.H}  ok ${lvl.arrows.length}  kaçış ${best.esc.toFixed(3)} (hedef ${t.esc.toFixed(3)})  doluluk %${(100*best.density).toFixed(1)}  zorluk ${lvl.difficulty}`);
}
fs.writeFileSync(`${SP}/dup-replacements.json`, JSON.stringify(out));
console.log(`\n${out.length} yedek seviye yazıldı`);
