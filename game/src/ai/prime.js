// The Prime's own skin. It's the best builder there is and a match for a dozen Troopers, but
// losing it loses the game: so it fires its Surge Shot whenever that is worth it, and otherwise
// backs off from whoever is about to have it in range. It only stands and shoots when cornered.

import { TILE, TICK_RATE } from '../sim/constants.js';
import { UNIT_DEFS } from '../sim/defs.js';
import { defOf } from '../sim/common.js';
import { near2, nearest, worth } from './view.js';

const RANGE_MOST = 400;       // artillery reaches further than this, but there's no staying out of that
const MARK_RANGE = 260;       // what a mark on the radar is taken to shoot
const SURGE_IN = 290;         // it shoots at what is this near, without going anywhere
const SAFE_AGAIN = 5 * TICK_RATE; // stays put this long after getting away
const SAME_PLACE = 6 * TILE;  // no new order for less of a change than this
const STICK = 400;            // so much better must another place be than the one it's on its way to: turning round costs it its lead

export class PrimeMind {
  constructor(mind) {
    this.mind = mind;
    this.calm = 0;            // not at work again before this tick
    this.hp = Infinity;       // its health at the last look
  }

  get world() {
    return this.mind.world;
  }

  run() {
    const { view, skill } = this.mind, p = view.me.prime;
    if (!p || p.dead || this.mind.ducking.gone.has(p.id)) return; // on its way out from under a Sunfall
    const hit = p.hp < this.hp;
    this.hp = p.hp;
    if (this.surge(p)) {
      this.mind.fleeing.add(p.id); // that first
      return;
    }
    // Somebody who can shoot at it, or is just about to?
    const near = [...view.foe.fighters, ...view.foe.guns].some((o) => {
      if (defOf(o).weapon.siege) return false; // there's no staying out of that either
      const r = Math.min(RANGE_MOST, defOf(o).weapon.range) + skill.shy;
      return !o.dead && near2(o, p.x, p.y) < r * r;
    });
    const far = MARK_RANGE + skill.shy, coming = view.movers.some((m) => near2(m, p.x, p.y) < far * far); // and somebody on the radar may be able to
    if (near || coming || hit) {
      if (!this.getAway(p)) this.stand(p);
    } else if (this.world.tick < this.calm) this.mind.fleeing.add(p.id);
  }

  /** Off to wherever there are fewest of them and most of us. False if that's here. */
  getAway(p) {
    const { view, places } = this.mind;
    this.mind.fleeing.add(p.id);
    this.calm = this.world.tick + SAFE_AGAIN;
    const grid = this.world.grids.bot, here = grid.compAt(p.x, p.y);
    const o = p.orders[p.orders.length - 1];
    let best = null, bestScore = -Infinity;
    for (const [ahead, aside] of [[0, 0], [-8, 0], [-14, 0], [-6, 10], [-6, -10], [0, 14], [0, -14], [6, 0]]) {
      const q = places.from(ahead, aside);
      if (grid.compAt(q.x, q.y) !== here || this.mind.ducking.ring(q.x, q.y)) continue;
      const foe = nearest(view.foe.fighters, q.x, q.y), gap = foe ? Math.sqrt(near2(foe, q.x, q.y)) : 2000;
      // Friends there, that is: it can't hide behind itself.
      const friends = view.ours(q.x, q.y, 400) - (near2(p, q.x, q.y) < 400 * 400 ? worth(p) : 0);
      const score = Math.min(1500, gap) + friends * 0.6 - view.theirs(q.x, q.y, 600) * 0.8 - Math.sqrt(near2(p, q.x, q.y)) * 0.5
        + (o?.kind === 'move' && near2(o, q.x, q.y) < SAME_PLACE * SAME_PLACE ? STICK : 0);
      if (score > bestScore) {
        bestScore = score;
        best = q;
      }
    }
    if (!best || near2(p, best.x, best.y) < 60 * 60) return false;
    if (o?.kind !== 'move' || near2(o, best.x, best.y) >= SAME_PLACE * SAME_PLACE) this.mind.order({ type: 'move', ids: [p.id], x: best.x, y: best.y });
    return true;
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

  /** One Surge Shot at whoever is worth most with those standing round him, less what it would cost us. True if it's at it. */
  surge(p) {
    const { view, skill } = this.mind, { combat } = this.world, sp = UNIT_DEFS.prime.special;
    if (p.orders[0]?.kind === 'surge') return true;
    if (p.charge > 0 || !combat) return false;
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
    return !!best;
  }
}

/** Alloy's worth of somebody that so much damage does away with; more than its share if it kills. */
function loss(o, damage) {
  const def = defOf(o), alloy = o.type === 'prime' ? def.cost.alloy : Math.max(worth(o), def.cost.alloy * 0.5);
  return damage >= o.hp ? alloy : (alloy * 0.7 * damage) / def.hp;
}
