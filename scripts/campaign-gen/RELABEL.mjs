// Re-run the badge rule on a working set without touching boards.  node RELABEL.mjs <in.json> <out.json>
import fs from 'fs';
import { relabel } from './LABEL4.mjs';
const [i, o] = process.argv.slice(2);
const ws = JSON.parse(fs.readFileSync(i, 'utf8'));
const stats = relabel(ws.levels, 1201, 4000);
ws.rev = (ws.rev || 0) + 1; ws.updatedAt = new Date().toISOString(); ws.updatedBy = 'campaign-gen LABEL4 (arrow-count badges)';
fs.writeFileSync(o, JSON.stringify(ws));
console.log('etiketler 1201-4000:', JSON.stringify(stats), '| rev', ws.rev);
