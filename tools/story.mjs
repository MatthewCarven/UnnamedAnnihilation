// A person's game told minute by minute: what each side had, what it lost, and what the opponent was up to. Never uploaded.
//
//   node tools/story.mjs breeding/games/a.json > a.txt
//
// The game is played again from its orders, and the opponent thinks along: its orders come out of the file as well, and what it
// would say itself isn't heard, so its mind is what it was. The last line says whether it came out the same as the game that was
// saved. It does only with the rules the game was played by. A large map takes half a minute for ten minutes of play.
//
// The file comes out of the page's console, while the game or its result is on the screen:
//   (()=>{const w=UA.world,d={game:UA.game,first:UA.foe.army.first,temper:UA.foe.temper.key,tick:w.tick,over:w.over,sum:w.checksum(),tally:w.tally,log:w.commandLog},a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(d)]));a.download='my-game.json';a.click()})()

import fs from 'node:fs';
import { World } from '../game/src/sim/world.js';
import { MAP_SIZES } from '../game/src/sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS } from '../game/src/sim/defs.js';
import { finished } from '../game/src/sim/common.js';
import { Opponent } from '../game/src/ai/opponent.js';
import { worth } from '../game/src/ai/view.js';
import { helpAgainst } from '../game/src/ui/options.js';

const d = JSON.parse(fs.readFileSync(process.argv[2], 'utf8')), out = [];
const v = new World({ seed: d.game.seed, size: MAP_SIZES[d.game.size], startingForces: d.game.start, bases: d.game.start === 'army' ? [0, 1] : [], extras: [helpAgainst(d.game.foe)], victory: 'prime', fog: d.game.fog !== 'off' });
for (const { tick, cmd } of d.log) v.schedule(tick, cmd);
v.submit = () => true;
const f = new Opponent(v, 1, d.game.foe, { first: d.first }), cl = (t) => `${Math.floor(t / 1200)}:${String(Math.floor((t % 1200) / 20)).padStart(2, '0')}`;
const fighter = (u) => u.type !== 'prime' && UNIT_DEFS[u.type].weapon && !UNIT_DEFS[u.type].builds, count = (l) => { const c = {}; for (const o of l) c[o.type] = (c[o.type] ?? 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${k}`).join(', '); };
const home = v.map.starts, dist = (o, t) => Math.round(Math.hypot(o.x - home[t].x, o.y - home[t].y)), seen = new Map(), had = new Map(), done = new Set(), built = [];
console.log(`temper of the rerun ${f.temper.key} (saved: ${d.temper}); starts ${Math.round(Math.hypot(home[0].x - home[1].x, home[0].y - home[1].y))} apart`);
const at = (g) => `${g.at.x | 0},${g.at.y | 0} (${dist(g.at, 0)} from home)`;
while (v.tick < d.tick) {
  f.think(); v.step();
  for (const e of v.events) if (e.type === 'death') out.push([v.tick, `died: ${e.team ? 'THEIR' : 'my'} ${e.unit} ${dist(e, 0)} from my start`]);
  if (v.tick % 5 === 0) {
    const now = new Map(v.buildings.map((b) => [b.id, b]));
    for (const [id, b] of had) if (!now.has(id) && !b.gone) { out.push([v.tick, `gone: ${b.team ? 'THEIR' : 'my'} ${b.type} ${b.off} from my start${b.hurt ? '' : ' (not shot at)'}`]); had.delete(id); }
    for (const b of v.buildings) { const o = had.get(b.id) ?? { type: b.type, team: b.team, off: dist(b, 0), hp: 0 }; o.hurt ||= b.hp < o.hp - 1; o.hp = b.hp; had.set(b.id, o); if (finished(b) && !done.has(b.id)) { done.add(b.id); if (b.team === 0) built.push([v.tick, b.type, o.off]); } }
    for (const g of f.army.groups) {
      const s = `${g.state}${g.fighting ? '!' : ''}`, o = seen.get(g);
      if (!o) { seen.set(g, { s }); if (g.kind !== 'scout') out.push([v.tick, `THEY send ${g.kind}${g.joins ? ' (joins)' : ''}: ${g.ids.length} units worth ${Math.round(g.worth())}, to ${g.target.prime ? 'the Prime' : 'a camp'} ${dist(g.target, 0)} from my start, defence ${Math.round(g.target.defence ?? 0)}, odds ${(g.target.odds ?? 0).toFixed(2)}`]); }
      else if (o.s !== s && g.kind !== 'scout') { if (o.s.replace('!', '') !== g.state) out.push([v.tick, `  ${g.kind} now ${s}, ${g.ids.length} left, at ${at(g)}`]); o.s = s; }
    }
  }
  if (v.tick % 1200 === 0 || v.tick === d.tick) {
    for (const t of [0, 1]) {
      const l = v.entities.filter((u) => u.team === t && fighter(u)), b = v.buildings.filter((x) => x.team === t && finished(x)), e = v.economy.teams[t];
      const guns = b.filter((x) => BUILDING_DEFS[x.type].weapon);
      out.push([v.tick, `== ${t ? 'THEY' : 'ME  '} Alloy in store ${e.alloy | 0}, had ${v.tally[t].alloy | 0}; fighters ${l.length} worth ${Math.round(l.reduce((s, u) => s + worth(u), 0))} [${count(l)}]; guns worth ${Math.round(guns.reduce((s, x) => s + BUILDING_DEFS[x.type].cost.alloy, 0))} [${count(guns)}]; ${count(b.filter((x) => !BUILDING_DEFS[x.type].weapon))}`]);
    }
    const w = f.view; out.push([v.tick, `   it thinks: mine ${Math.round(w.power.mine)}, theirs ${Math.round(w.power.theirs)}; next attack at least ${Math.round(f.army.wave)}, sent ${f.army.sent}, settling ${!!f.economy.settling}, pressing ${f.army.pressing()}`]);
  }
}
console.log(out.map(([t, s]) => `${cl(t)} ${s}`).join('\n'));
console.log(`\nwhat I finished, and how far from my start: ${built.map(([t, s, o]) => `${cl(t)} ${s} ${o}`).join('; ')}`);
console.log(`\nthe same as the game that was saved: ${v.checksum() === d.sum ? 'yes' : 'NO'}`);
