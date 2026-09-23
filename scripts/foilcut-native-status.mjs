/* Snapshots the native shell's readiness into JSON the admin console renders.

   The console is a Vercel site and the shell is a local checkout, so the console cannot run
   `npm run doctor` itself. It reads this file instead -- which means the file has to be
   regenerated, and the page says when it was, because a green board from three weeks ago is
   worse than no board. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const SHELL = path.join(os.homedir(), 'foilcut');
const out = process.argv[2] || '/tmp/foilcut-native.json';

const row = (name, ok, detail, who) => ({ name, ok, detail: detail || '', who: who || 'build' });
const rows = [];
let doctor = '';
try {
  doctor = execFileSync('node', [path.join(SHELL, 'scripts/doctor.mjs')], { encoding: 'utf8' });
} catch (e) { doctor = (e.stdout || '') + (e.stderr || ''); }
for (const line of doctor.split('\n')) {
  const m = line.match(/^\s{2}(ok|FAIL)\s+(.+?)(?:\s+—\s+(.*))?$/);
  if (m) rows.push(row(m[2].trim(), m[1] === 'ok', m[3] || '', /ids|Firebase config/.test(m[2]) ? 'owner' : 'build'));
}

const exists = (p) => fs.existsSync(path.join(SHELL, p));
rows.push(row('native shell checkout', exists('package.json'), SHELL, 'build'));
rows.push(row('bridge modules', exists('src/native/index.js'), fs.existsSync(path.join(SHELL, 'src/native')) ? fs.readdirSync(path.join(SHELL, 'src/native')).filter((f) => f.endsWith('.js')).length + ' files' : '', 'build'));
rows.push(row('store listing copy', exists('store/listing.md'), '', 'build'));
rows.push(row('pre-launch checklist', exists('store/PRELAUNCH.md'), '', 'build'));

let ids = '';
try { ids = fs.readFileSync(path.join(SHELL, 'src/native/ids.js'), 'utf8'); } catch { /* reported above */ }
const skus = [...ids.matchAll(/(\w+): '(com\.nar\.foilcut\.[\w.]+)'/g)].map((m) => ({ pack: m[1], sku: m[2] }));

fs.writeFileSync(out, JSON.stringify({
  generated: new Date().toISOString().slice(0, 16).replace('T', ' '),
  bundle: 'com.nar.foilcut',
  rows,
  skus,
  blocking: rows.filter((r) => !r.ok).length,
  ownerBlocking: rows.filter((r) => !r.ok && r.who === 'owner').length,
}, null, 1));
console.log('native status ->', out, '|', rows.filter((r) => r.ok).length + '/' + rows.length, 'green');
