// Somebody fast who goes and has a look: at the enemy's start, at their buildings, at the deposits on
// their side, whatever nobody has seen for longest and isn't too far round. The army takes care of it
// like any other group. What it sees is all in intel.js and in the world as its side knows it.

import { TICK_RATE } from '../sim/constants.js';
import { UNIT_DEFS } from '../sim/defs.js';
import { near2 } from './view.js';
import { STALE } from './intel.js';

const NEAR = 0.85;                    // share of its sight from which it has seen enough of a place
const BOLD = 0.9;                     // and with guns there it goes no nearer than this share of it
const LONGEST = 60 * TICK_RATE;       // on the way to one place; then another
const OLDEST = 240 * TICK_RATE;       // a place unseen for longer than this is no more interesting for it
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
      this.over = true;
      return;
    }
    this.at = u;
    const near = NEAR * UNIT_DEFS[u.type].sight;
    if (near2(u, this.target.x, this.target.y) < near * near || !u.orders.length || tick - this.since > LONGEST) this.next(u);
  }

  /** Off to whatever is most worth a look. */
  next(u) {
    const { intel, land, view } = this.mind;
    let best = null, bestScore = 0;
    const consider = (p, much) => {
      if (this.target && near2(p, this.target.x, this.target.y) < 200 * 200) return; // it has just been there
      const old = Math.min(OLDEST, intel.since(p.x, p.y));
      if (old < STALE / 2 || land.distance(p.x, p.y) === Infinity) return;
      const score = (much * old) / (900 + Math.sqrt(near2(p, u.x, u.y)));
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    };
    consider(land.away, WORTH.start);
    for (const c of view.camps) consider(c, WORTH.camp);
    for (const d of land.deposits) if (d.away < 1.4 * d.home) consider(d.p, WORTH.dig);
    const to = best ?? intel.darkest(), { sight } = UNIT_DEFS[u.type], guns = view.foe.guns.some((b) => near2(b, to.x, to.y) < 500 * 500);
    const d = Math.sqrt(near2(to, u.x, u.y)), short = guns ? Math.min(d, BOLD * sight) : 0; // from where it can just be seen
    this.target = { x: to.x, y: to.y, prime: false };
    this.stops = [this.target];
    this.since = this.mind.world.tick;
    this.mind.march([u], 'move', { x: to.x + ((u.x - to.x) * short) / (d || 1), y: to.y + ((u.y - to.y) * short) / (d || 1) });
  }
}
