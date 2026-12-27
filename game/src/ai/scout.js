// Somebody fast who goes and has a look: at the enemy's start, at their buildings, at the deposits on
// their side, whatever nobody has seen for longest and isn't too far round. The army takes care of it
// like any other group. What it sees is all in intel.js and in the world as its side knows it.
// It's out to look and not to fight: it turns away from whoever could shoot it, and tries another place.

import { TICK_RATE } from '../sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS } from '../sim/defs.js';
import { near2, worth } from './view.js';
import { STALE } from './intel.js';

const NEAR = 0.85;                    // share of its sight from which it has seen enough of a place
const LONGEST = 60 * TICK_RATE;       // on the way to one place; then another
const OLDEST = 240 * TICK_RATE;       // a place unseen for longer than this is no more interesting for it
const WIDE = 130;                     // it keeps this far out of anybody's range
const SCARED = 45 * TICK_RATE;        // a place it was driven off from isn't tried again for this long
const DANGER = 250;                   // enemies worth this much about a place make it half as interesting
const HOP = 420;                      // so far it runs from somebody
const WORTH = { start: 2.5, camp: 1.6, dig: 1 };

export class Scout {
  constructor(army, unit) {
    this.army = army;
    this.mind = army.mind;
    this.kind = 'scout';
    this.ids = [unit.id];
    this.joins = null;
    this.over = false;
    this.fighting = false;
    this.state = 'march';
    this.stop = 0;
    this.stops = [];
    this.size = 1;
    this.at = unit;
    this.target = { x: unit.x, y: unit.y, prime: false };
    this.shy = 0;       // running from somebody until this tick
    this.next(unit);
  }

  units() {
    const u = this.mind.world.byId.get(this.ids[0]);
    return u ? [u] : [];
  }

  worth() {
    return 0;
  }

  fallBack() {}

  step() {
    const [u] = this.units(), { tick } = this.mind.world;
    if (!u) {
      this.mind.intel.shun(this.target, tick + SCARED);
      this.over = true;
      return;
    }
    this.at = u;
    if (this.flee(u, tick) || tick < this.shy) return;
    const near = NEAR * UNIT_DEFS[u.type].sight;
    if (near2(u, this.target.x, this.target.y) < near * near || !u.orders.length || tick - this.since > LONGEST) this.next(u);
  }

  /** Is somebody about to have it in range? Then off, straight away from them all, and not back there for a while. */
  flee(u, tick) {
    const { view, intel, land } = this.mind;
    let fx = 0, fy = 0;
    for (const o of [...view.foe.fighters, ...view.foe.guns, ...(view.foe.prime ? [view.foe.prime] : [])]) {
      const def = UNIT_DEFS[o.type] ?? BUILDING_DEFS[o.type], far = def.weapon.range + WIDE;
      if (def.weapon.siege || def.weapon.minRange || near2(o, u.x, u.y) > far * far) continue; // artillery doesn't hit anybody as fast as this
      const d = Math.sqrt(near2(o, u.x, u.y)) || 1;
      fx += ((u.x - o.x) / d) * worth(o);
      fy += ((u.y - o.y) / d) * worth(o);
    }
    if (!fx && !fy) return false;
    intel.shun(this.target, tick + SCARED);
    const len = Math.sqrt(fx * fx + fy * fy), x = u.x + (fx / len) * HOP, y = u.y + (fy / len) * HOP;
    this.shy = tick + TICK_RATE;
    const to = land.ways.vehicle.home.reachable(land.tileAt(x, y)) ? { x, y } : land.home;
    this.mind.march([u], 'move', to);
    this.since = -1e9; // and then somewhere else
    return true;
  }

  /** Off to whatever is most worth a look. */
  next(u) {
    const { intel, land, view } = this.mind;
    let best = null, bestScore = 0;
    const consider = (p, much) => {
      if (this.target && near2(p, this.target.x, this.target.y) < 200 * 200) return; // it has just been there
      const old = Math.min(OLDEST, intel.since(p.x, p.y));
      if (old < STALE / 2 || intel.shunned(p) || land.distance(p.x, p.y) === Infinity) return;
      const danger = view.theirs(p.x, p.y, 500) + view.theirs((p.x + u.x) / 2, (p.y + u.y) / 2, 500);
      const score = (much * old) / (900 + Math.sqrt(near2(p, u.x, u.y))) / (1 + danger / DANGER);
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    };
    consider(land.away, WORTH.start);
    for (const c of view.camps) consider(c, WORTH.camp);
    for (const d of land.deposits) if (d.away < 1.4 * d.home) consider(d.p, WORTH.dig);
    const to = best ?? intel.darkest();
    this.target = { x: to.x, y: to.y, prime: false };
    this.stops = [this.target];
    this.since = this.mind.world.tick;
    this.mind.march([u], 'move', this.target);
  }
}
