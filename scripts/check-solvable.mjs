import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const lib = require('../lib/arrowLevels.js');
const { LEVELS, canArrowEscape } = lib;
const id = parseInt(process.argv[2]||'100');
const level = LEVELS.find(l=>l.id===id);
// normalize arrows to game shape (points)
let arrows = level.arrows.map(a=>({id:a.id, points:a.points.map(p=>[...p])}));
const gw=level.gridW, gh=level.gridH;
// simulate: repeatedly remove any arrow that can escape
let removed=0, progress=true;
while(progress){progress=false;
  for(let i=0;i<arrows.length;i++){
    if(canArrowEscape(arrows[i], arrows, gw, gh)){ arrows.splice(i,1); removed++; progress=true; i--; }
  }
}
console.log(`level ${id}: removed ${removed}, stuck ${arrows.length}`);
if(arrows.length) console.log('stuck ids:', arrows.map(a=>a.id).join(' '));
