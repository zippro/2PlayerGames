// Splice the verified 2001-4000 band into the cloud working set.
//   node PUBLISH3.mjs <working-set.json> <out.json> [merged.json]
// Levels 1-2000 are copied through untouched; 2001-4000 are replaced wholesale. Nothing is
// uploaded from here — the caller does that — so the file can be inspected first.
import fs from 'fs';
const SP = '/private/tmp/claude-501/-Users-narcadeteknolojiltd-sti--2PlayerGames/4f7fd545-3643-4a3f-ac0e-63edd3e85bde/scratchpad';
const [wsPath, outPath, mergedPath] = process.argv.slice(2);
const ws = JSON.parse(fs.readFileSync(wsPath, 'utf8'));
const fresh = JSON.parse(fs.readFileSync(mergedPath || `${SP}/V3_MERGED.json`, 'utf8'));
if (fresh.length !== 2000) { console.error('ABORT: ' + fresh.length + ' seviye, 2000 olmalı'); process.exit(1); }

const levels = ws.levels || ws;
const keep = levels.filter(l => l.id <= 2000);
if (keep.length !== 2000) { console.error('ABORT: çalışma setinde 1-2000 aralığında ' + keep.length + ' seviye var'); process.exit(1); }
const merged = [...keep, ...fresh].sort((a, b) => a.id - b.id);
for (let i = 0; i < merged.length; i++)
  if (merged[i].id !== i + 1) { console.error('ABORT: id boşluğu ' + merged[i].id + ' != ' + (i+1)); process.exit(1); }

if (ws.levels) { ws.levels = merged; ws.rev = (ws.rev || 0) + 1; fs.writeFileSync(outPath, JSON.stringify(ws)); }
else fs.writeFileSync(outPath, JSON.stringify(merged));
console.log(`birleşti: ${merged.length} seviye (1-2000 dokunulmadı, 2001-4000 yenilendi)` + (ws.rev ? `, rev ${ws.rev}` : ''));
