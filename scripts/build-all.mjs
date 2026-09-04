// ── build-all.mjs ──────────────────────────────────────────────────────────
// Build ALL 200 levels from app/Screenshots, guaranteeing each is solvable +
// overlap-free, then replace the LEVELS array in lib/arrowLevels.js (backup first,
// validate after, restore on any regression). Usage: node scripts/build-all.mjs [--dry] [--from N --to M]
import { readFileSync, writeFileSync, copyFileSync, existsSync } from 'fs';
import { buildLevel, levelToBlock } from './lib/build-level.mjs';
import { refine } from './lib/level-quality.mjs';

const args = process.argv.slice(2);
const dry = args.includes('--dry');
const opt = (n,d)=>{ const i=args.indexOf('--'+n); return i>=0?parseInt(args[i+1]):d; };
const FROM = opt('from',1), TO = opt('to',200);
// Quality rule (level-quality.mjs) applies to NEW levels only: after tracing, refine() deletes short
// "head-only" stubs + 1-cell arrows, fills meaningless empty space with LONG turning arrows, and keeps
// escape directions varied — all while staying solvable. Existing levels (< this id) are untouched.
const REFINE_FROM = opt('refine-from', 500);

const LEVELS_FILE = 'lib/arrowLevels.js';
const loadLevels = (bust='') => import('../' + LEVELS_FILE + (bust?'?t='+bust:''));   // ESM-correct (re)load
const mod0 = await loadLevels();
const existing = mod0.LEVELS;
const { canArrowEscape, getArrowCells } = mod0;
const knownDims = new Map(existing.map(l=>[l.id,[l.gridW,l.gridH]]));
const refPath = (id)=>{ const r = id<=50?'1-50':id<=100?'51-100':id<=150?'101-150':id<=200?'151-200':id<=250?'201-250':id<=300?'251-300':id<=350?'301-350':id<=400?'351-400':id<=450?'401-450':id<=500?'451-500':id<=600?'501-600':'601-700'; return `app/Screenshots/${r}/${id}.png`; };

const CONC = 6;
const ids = []; for(let i=FROM;i<=TO;i++) if(existsSync(refPath(i))) ids.push(i);
console.log(`Building ${ids.length} levels (${FROM}–${TO}), concurrency ${CONC}…\n`);

const results = new Map();
for (let i=0;i<ids.length;i+=CONC){
  const batch = ids.slice(i,i+CONC);
  await Promise.all(batch.map(async id=>{
    const [w,h] = knownDims.get(id) || [null,null];
    try { const { level, report } = await buildLevel(refPath(id), id, w, h);
      if (id >= REFINE_FROM) { const rf = refine(level); results.set(id,{level:rf.level,report,quality:{pass:rf.pass,violations:rf.violations,stats:rf.stats}}); }
      else results.set(id,{level,report});
    }
    catch(e){ results.set(id,{error:e.message}); }
  }));
  process.stdout.write(`\r  built ${Math.min(i+CONC,ids.length)}/${ids.length}`);
}
console.log('\n');

// ─── verify each (real game rule solvable + no overlaps + no self-cross/self-block) ───
function selfBad(points, gridW, gridH){
  const seq=[]; for(let i=0;i<points.length-1;i++){ let[x1,y1]=points[i]; const[x2,y2]=points[i+1]; const dx=Math.sign(x2-x1),dy=Math.sign(y2-y1);
    while(x1!==x2||y1!==y2){ seq.push(x1+','+y1); x1+=dx;y1+=dy; } } seq.push(points[points.length-1].join(','));
  const own=new Set(seq); const cross = seq.length!==own.size;
  const tip=points[points.length-1], prev=points[points.length-2]; const dx=Math.sign(tip[0]-prev[0]), dy=Math.sign(tip[1]-prev[1]);
  let cx=tip[0]+dx, cy=tip[1]+dy, block=false;
  while(cx>=0&&cy>=0&&cx<gridW&&cy<gridH){ if(own.has(cx+','+cy)){block=true;break;} cx+=dx; cy+=dy; }  // full corridor
  return cross||block;
}
function verify(level){
  let arr=level.arrows.map(a=>({id:a.id,points:a.points.map(p=>[...p])}));let prog=true;
  while(prog){prog=false;for(let i=0;i<arr.length;i++){if(canArrowEscape(arr[i],arr,level.gridW,level.gridH)){arr.splice(i,1);prog=true;i--;}}}
  const own=new Set();let ov=0;for(const a of level.arrows)for(const c of getArrowCells(a)){if(own.has(c))ov++;else own.add(c);}
  let self=0; for(const a of level.arrows) if(selfBad(a.points, level.gridW, level.gridH)) self++;
  return { solvable: arr.length===0, stuck: arr.length, overlaps: ov, self };
}

// ─── summary ───
let okSolve=0, okClean=0, okSelf=0, simSum=0, n=0, totMs=0, okQual=0, nQual=0;
const rows=[], qualFails=[];
for (const id of ids){
  const r=results.get(id);
  if (r.error){ rows.push(`${id}\tERROR ${r.error}`); continue; }
  const v=verify(r.level); n++; totMs+=r.report.ms; simSum+=r.report.similarity;
  if(v.solvable)okSolve++; if(v.overlaps===0)okClean++; if(v.self===0)okSelf++;
  let qtag='';
  if (r.quality){ nQual++; if(r.quality.pass){okQual++; qtag=' rules✓';} else { qtag=' RULES✗'; qualFails.push(`${id}: ${r.quality.violations.join('; ')}`); }
    const s=r.quality.stats; qtag+=` [${s.arrows}arr ${Math.round(s.fill*100)}%fill ${Math.round(s.maxDirShare*100)}%dir ${Math.round(s.turnShare*100)}%turn]`;
  }
  const grid = r.quality ? r.quality.stats.grid : r.report.grid;
  rows.push(`${String(id).padEnd(4)} ${grid.padEnd(7)} ${v.solvable?'solv✓':'STUCK'+v.stuck} ${v.overlaps===0?'clean✓':'OV'+v.overlaps} ${v.self===0?'self✓':'SELF'+v.self}${qtag}`);
}
console.log(rows.join('\n'));
if (qualFails.length){ console.log('\nQUALITY VIOLATIONS:\n'+qualFails.join('\n')); }
console.log(`\n${n} levels | solvable ${okSolve}/${n} | overlap-free ${okClean}/${n} | self-clean ${okSelf}/${n}${nQual?` | rules-pass ${okQual}/${nQual}`:''} | avg ${(totMs/n).toFixed(0)}ms`);

if (dry){ console.log('\n--dry: not writing.'); process.exit(0); }
if (okSolve!==n || okClean!==n || okSelf!==n){ console.error(`\n✗ ${n-okSolve} unsolvable / ${n-okClean} overlapping / ${n-okSelf} self-cross/block — NOT writing.`); process.exit(1); }

// ─── write: replace the LEVELS array, full rebuild only when FROM=1&TO=200 ───
copyFileSync(LEVELS_FILE, LEVELS_FILE+'.bak');
const src = readFileSync(LEVELS_FILE,'utf8');
const startM = src.indexOf('export const LEVELS = [');
const head = src.slice(0, startM);
// merge: built levels override existing; keep existing ones outside [FROM,TO]
const maxId = Math.max(300, ...existing.map(l=>l.id), ...[...results.keys()]);
const merged = [];
for (let id=1; id<=maxId; id++){
  if (results.has(id) && !results.get(id).error) merged.push(results.get(id).level);
  else { const ex = existing.find(l=>l.id===id); if (ex) merged.push(ex); }
}
const body = merged.map(levelToBlock).join('\n');
writeFileSync(LEVELS_FILE, head + 'export const LEVELS = [\n' + body + '\n];\n');
console.log(`\n✓ wrote ${merged.length} levels to ${LEVELS_FILE} (backup: ${LEVELS_FILE}.bak)`);

// ─── post-write validation (ESM-correct reload of the freshly written file) ───
const reloaded = (await loadLevels(Date.now())).LEVELS;
const bad=[]; for(const l of reloaded){ const v=verify(l); if(!v.solvable||v.overlaps>0||v.self>0)bad.push(l.id); }
if (bad.length>0){ copyFileSync(LEVELS_FILE+'.bak', LEVELS_FILE); console.error(`✗ ${bad.length} levels regressed on reload (${bad.slice(0,20).join(',')}) — RESTORED backup.`); process.exit(1); }
console.log(`✓ post-write validation: all ${reloaded.length} levels solvable + overlap-free.`);
