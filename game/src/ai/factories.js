// What the factories make: builders while there's work for more of them, and then an army
// that is a bit of everything it likes, leaning towards what beats the enemy's.

import { BUILDING_DEFS, UNIT_DEFS } from '../sim/defs.js';
import { AGAINST } from './levels.js';
import { advanced } from './view.js';

const LEAN = 1.6;         // how strongly the table in levels.js counts, at full `lean`
const HUNGRY = 90;        // Alloy in store below which the base comes first, if all is quiet
const HEAVY_FIRST = 160;  // Alloy in store below which light units wait while there are heavy ones to make, if all is quiet
const MURK_FOR = 15;      // no Murk for fewer units than this
const HEAVY_ROOM = 1.2;   // heavy units may take the army this far over its size

export class Factories {
  constructor(mind) {
    this.mind = mind;
    this.rallied = new Map(); // factory id -> where it sends its units, as last told
  }

  get world() {
    return this.mind.world;
  }

  run() {
    const { view, skill, economy, army } = this.mind, { me } = view;
    const making = {};
    for (const b of me.yards) for (const t of b.queue) making[t] = (making[t] ?? 0) + 1;
    for (const b of me.yards) {
      if (!this.world.byId.has(b.id)) continue;
      const to = army.gather, had = this.rallied.get(b.id);
      if (!had || had.x !== to.x || had.y !== to.y) {
        this.mind.submit({ type: 'rally', ids: [b.id], x: to.x, y: to.y });
        this.rallied.set(b.id, to);
      }
      if (b.queue.length >= skill.queue) continue;
      const type = this.next(b, making, economy);
      if (!type) continue;
      this.mind.submit({ type: 'produce', ids: [b.id], unit: type, count: 1 });
      making[type] = (making[type] ?? 0) + 1;
    }
  }

  /** What one factory should make next, or null if it had better wait. */
  next(yard, making, economy) {
    const { view, army } = this.mind, { me } = view, can = BUILDING_DEFS[yard.type].builds;
    const pressed = economy.pressed(), heavy = BUILDING_DEFS[yard.type].tier > 1;
    const builder = can.find((t) => UNIT_DEFS[t].builds), master = can.find((t) => advanced({ type: t }));
    const masters = me.builders.filter(advanced).length + (making.advancedBot ?? 0) + (making.advancedRover ?? 0);
    const builders = me.builders.filter((u) => u.type !== 'prime' && !advanced(u)).length + (making.builderBot ?? 0) + (making.builderRover ?? 0);
    const wanted = economy.buildersWanted();
    if (builder && builders < wanted && (!pressed || builders === 0) && !making[builder]) return builder;
    if (master && masters < economy.mastersWanted() && !pressed && !making[master]) return master;
    if (me.fighters.length + total(making) >= this.mind.skill.army * (heavy ? HEAVY_ROOM : 1)) return null;
    if (can.includes('murk') && this.mind.intel.fog && me.others.length + (making.murk ?? 0) < this.mind.skill.murks && me.fighters.length >= MURK_FOR && !pressed) return 'murk';
    // The same Alloy does more as heavy units.
    if (!heavy && !pressed && economy.stock.alloy < HEAVY_FIRST && me.yards.some((b) => BUILDING_DEFS[b.type].tier === 2 && b.queue.length)) return null; // a giant takes as long as the Isotope does
    // Quiet, and hardly any Alloy: finish what's going up first, unless the enemy is getting ahead.
    if (!pressed && economy.stock.alloy < HUNGRY && economy.owed.alloy > 60 && view.power.mine >= army.wanted()) return null;
    return this.fighter(can, making);
  }

  /** The fighting unit the army is shortest of. */
  fighter(can, making) {
    const { view, temper, economy, rng } = this.mind, have = {};
    let all = 0;
    for (const u of view.me.fighters) have[u.type] = (have[u.type] ?? 0) + UNIT_DEFS[u.type].cost.alloy;
    for (const [t, n] of Object.entries(making)) have[t] = (have[t] ?? 0) + n * UNIT_DEFS[t].cost.alloy;
    const fighters = can.filter((t) => UNIT_DEFS[t].weapon && temper.taste[t]); // what it has no taste for it doesn't make
    if (fighters.includes('gadfly') && (have.gadfly ?? 0) < temper.raiders * UNIT_DEFS.gadfly.cost.alloy && this.mind.skill.raids) return 'gadfly';
    const share = {};
    let sum = 0;
    for (const t of fighters) {
      share[t] = this.liking(t, economy) * rng.range(0.85, 1.15);
      sum += share[t];
      all += have[t] ?? 0;
    }
    if (!sum) return fighters[0];
    // The furthest behind its share, counting what this one would add.
    let best = null, bestLag = -Infinity;
    for (const t of fighters) {
      const lag = share[t] / sum - (have[t] ?? 0) / (all + UNIT_DEFS[t].cost.alloy);
      if (lag > bestLag) {
        bestLag = lag;
        best = t;
      }
    }
    return best;
  }

  /** How good a unit looks now: taste, and what the enemy has. Gatlings need Power to spare. */
  liking(type, economy) {
    const { view, temper, skill } = this.mind;
    let good = 0, all = 0;
    for (const [foe, alloy] of Object.entries(view.mix)) {
      const v = AGAINST[type]?.[foe];
      if (v === undefined) continue;
      good += v * alloy;
      all += alloy;
    }
    const lean = all ? 1 + LEAN * skill.lean * (good / all) : 1;
    const thirsty = UNIT_DEFS[type].weapon.power > 0 && (economy.dark || (economy.income.power < 0.8 * economy.needPower && economy.stock.power < 0.4 * economy.stock.powerMax));
    return temper.taste[type] * Math.max(0.05, lean) * (thirsty ? 0.3 : 1);
  }
}

const total = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);
