// The Prime's own skin. It's the best builder there is and a match for a dozen Troopers, but
// losing it loses the game: so it fights what comes to it if it's the stronger, gets out of
// the way if it isn't, and fires its Surge Shot whenever that is worth it.

import { TILE, TICK_RATE } from '../sim/constants.js';
import { UNIT_DEFS } from '../sim/defs.js';
import { defOf } from '../sim/common.js';
import { near2, nearest, worth } from './view.js';

const SEES = 480;             // enemies this near matter
const SURGE_IN = 290;         // it shoots at what is this near, without going anywhere
const SAFE_AGAIN = 5 * TICK_RATE; // stays put this long after getting away
const SAME_PLACE = 6 * TILE;  // no new order for less of a change than this
const ODDS = 1.1;             // stands its ground if it and its friends are this much stronger

export class PrimeMind {
  constructor(mind) {
    this.mind = mind;
    this.world = mind.world;
    this.calm = 0;            // not at work again before this tick
  }

  run() {
    const { view, skill } = this.mind, p = view.me.prime;
    if (!p || p.dead) return;
    this.surge(p);
    const foes = view.theirs(p.x, p.y, SEES);
    if (!foes) {
      if (this.world.tick < this.calm) this.mind.fleeing.add(p.id);
      return;
    }
    const friends = view.ours(p.x, p.y, SEES); // itself too
    const hurt = p.hp / UNIT_DEFS.prime.hp;
    if (hurt < skill.flee || friends < foes * ODDS) this.getAway(p);
    else this.stand(p);
  }

  /** Off to wherever there are fewest of them and most of us. */
  getAway(p) {
    const { view, places } = this.mind;
    this.mind.fleeing.add(p.id);
    this.calm = this.world.tick + SAFE_AGAIN;
    const grid = this.world.grids.bot, here = grid.compAt(p.x, p.y);
    let best = null, bestScore = -Infinity;
    for (const [ahead, aside] of [[0, 0], [-8, 0], [-14, 0], [-6, 10], [-6, -10], [0, 14], [0, -14], [6, 0]]) {
      const q = places.from(ahead, aside);
      if (grid.compAt(q.x, q.y) !== here) continue;
      const foe = nearest(view.foe.fighters, q.x, q.y), gap = foe ? Math.sqrt(near2(foe, q.x, q.y)) : 2000;
      const score = Math.min(1500, gap) + view.ours(q.x, q.y, 400) * 0.6 - view.theirs(q.x, q.y, 600) * 0.8 - Math.sqrt(near2(p, q.x, q.y)) * 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = q;
      }
    }
    const o = p.orders[p.orders.length - 1];
    if (!best || (o?.kind === 'move' && near2(o, best.x, best.y) < SAME_PLACE * SAME_PLACE) || near2(p, best.x, best.y) < 60 * 60) return;
    this.mind.order({ type: 'move', ids: [p.id], x: best.x, y: best.y });
  }

  /** Down tools and shoot, if somebody is in range; otherwise carry on. */
  stand(p) {
    const range = UNIT_DEFS.prime.weapon.range, { view } = this.mind;
    const foe = nearest(view.foe.fighters.filter((u) => !u.dead), p.x, p.y);
    if (!foe || near2(foe, p.x, p.y) > range * range) return;
    this.mind.fleeing.add(p.id);
    const o = p.orders[0];
    if (o && o.kind !== 'attackMove' && o.kind !== 'surge') this.mind.order({ type: 'attackMove', ids: [p.id], x: p.x, y: p.y });
  }

  /** One Surge Shot at whoever is worth most with those standing round him, less what it would cost us. */
  surge(p) {
    const { view, skill } = this.mind, { combat } = this.world, sp = UNIT_DEFS.prime.special;
    if (p.charge > 0 || !combat || p.orders[0]?.kind === 'surge') return;
    const inReach = [...view.foe.fighters, ...view.foe.builders, ...view.foe.guns].filter((o) => !o.dead && near2(o, p.x, p.y) < SURGE_IN * SURGE_IN);
    let best = null, bestGain = skill.surge;
    for (const t of inReach) {
      let gain = 0;
      for (const o of inReach) if (near2(o, t.x, t.y) < 60 * 60) gain += loss(o, sp.damage * (o === t ? 1 : 0.4));
      for (const o of view.me.fighters) if (!o.dead && near2(o, t.x, t.y) < 90 * 90) gain -= 1.5 * loss(o, sp.damage * 0.4);
      if (near2(p, t.x, t.y) < 100 * 100) continue; // it would catch us too
      if (gain <= bestGain || !combat.canHit(p, sp, t)) continue;
      bestGain = gain;
      best = t;
    }
    if (best) this.mind.submit({ type: 'surge', ids: [p.id], x: best.x, y: best.y, target: best.id });
  }
}

/** Alloy's worth of somebody that so much damage does away with; more than its share if it kills. */
function loss(o, damage) {
  const def = defOf(o), alloy = o.type === 'prime' ? def.cost.alloy : Math.max(worth(o), def.cost.alloy * 0.5);
  return damage >= o.hp ? alloy : (alloy * 0.7 * damage) / def.hp;
}
