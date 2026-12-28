// Rift vents: which one to go for next, and the small squads that take them (the rules are in
// sim/rifts.js). A squad goes from vent to vent for as long as there's one it can have, and home
// when there's none. The army takes care of it like any other group. Who holds which vent
// everybody knows, fog or not.

import { RIFT, UNIT_DEFS } from '../sim/defs.js';
import { TILE, TICK_RATE } from '../sim/constants.js';
import { apart } from './land.js';
import { middle } from './group.js';
import { near2, total, worth } from './view.js';

const SQUAD_AT = 700;                // enemies this near a vent are in the way of taking it
const BETTER = 1.4;                  // and it takes this many times as much to see to them
const SHUN = 60 * TICK_RATE;         // a vent it was driven off from isn't tried again for this long
const LONGEST = 75 * TICK_RATE;      // on the way to one, or at it; then something is wrong
const THEIRS = 1.5;                  // one of the enemy's is worth so much more: he loses it as well
const PAST_CLAIM = 0.08;             // it goes this much further for a vent than for a deposit (`claim` in levels.js)
const DEAREST = 260;                 // Alloy's worth of the dearest unit that is sent on such an errand
const SEES = 560;                    // enemies this near are its business
const WELL_IN = 0.7 * RIFT.radius;   // near enough to the middle not to be nudged out of the circle
const LEAST_NERVE = 0.6;             // it goes home if it's worth less than this share of them

export class Vents {
  constructor(army) {
    this.army = army;
    this.mind = army.mind;
    this.shunned = new Map();        // vent -> not before this tick
  }

  get list() {
    return this.mind.world.rifts.list;
  }

  /** Those of ours. */
  get held() {
    return this.list.filter((r) => r.holder === this.mind.team);
  }

  shun(r) {
    this.shunned.set(r.id, this.mind.world.tick + SHUN);
  }

  /** What it takes to go to a vent. */
  needed(r) {
    return Math.max(this.mind.skill.squad, this.mind.view.theirs(r.x, r.y, SQUAD_AT) * BETTER);
  }

  /** The best vent for a squad of this strength at a place, or null. */
  pick(force, from) {
    const { land, skill, team, world } = this.mind, taken = new Set(this.army.groups.filter((g) => g.kind === 'vent' && !g.over && g.state !== 'back').map((g) => g.vent));
    let best = null, bestScore = 0;
    for (const r of this.list) {
      if ((r.holder === team && r.quiet) || taken.has(r.id) || (this.shunned.get(r.id) ?? 0) > world.tick) continue;
      if (land.distance(r.x, r.y) === Infinity || land.share(r.x, r.y) > skill.claim + PAST_CLAIM || force < this.needed(r)) continue;
      const score = (r.holder >= 0 && r.holder !== team ? THEIRS : 1) / (900 + apart(r, from));
      if (score > bestScore) {
        bestScore = score;
        best = r;
      }
    }
    return best;
  }

  /** Send somebody, if there's a vent to be had and enough of an army to spare them. */
  launch() {
    const { army, mind: { skill, view, world } } = this;
    if (world.tick < skill.ventsAt || army.groups.filter((g) => g.kind === 'vent').length >= skill.vents) return;
    const free = army.reserve().filter((u) => {
      const def = UNIT_DEFS[u.type];
      return !u.target && !def.weapon.minRange && def.cost.alloy <= DEAREST && u.hp > 0.5 * def.hp;
    });
    const all = total(free, worth);
    // The army comes first: no more than half of what's at home, unless it's just a few to begin with.
    if (all < skill.squad) return;
    const r = this.pick(all, army.gather);
    if (!r) return;
    const need = this.needed(r);
    if (need > skill.squad && need > 0.5 * view.power.mine) return;
    const squad = [];
    let sum = 0;
    for (const u of free.sort((a, b) => near2(a, r.x, r.y) - near2(b, r.x, r.y) || a.id - b.id)) {
      if (sum >= need) break;
      squad.push(u);
      sum += worth(u);
    }
    army.groups.push(new Squad(army, squad, r));
  }
}

export class Squad {
  constructor(army, units, r) {
    this.army = army;
    this.mind = army.mind;
    this.kind = 'vent';
    this.ids = units.map((u) => u.id);
    this.joins = null;
    this.over = false;
    this.fighting = false;
    this.stop = 0;
    this.size = units.length;
    this.at = middle(units);
    this.go(units, r);
  }

  units() {
    const units = this.ids.map((id) => this.mind.world.byId.get(id)).filter(Boolean);
    this.ids = units.map((u) => u.id);
    return units;
  }

  worth() {
    return total(this.units(), worth);
  }

  go(units, r) {
    this.vent = r.id;
    this.target = { x: r.x, y: r.y, prime: false };
    this.stops = [this.target];
    this.state = 'march';
    this.since = this.mind.world.tick;
    this.mind.march(units, 'attackMove', r);
  }

  fallBack() {
    this.state = 'back';
    this.since = this.mind.world.tick;
    this.fighting = false;
    this.mind.march(this.units(), 'move', this.army.gather);
  }

  step() {
    const { world, view, skill, team } = this.mind, units = this.units(), { vents } = this.army, r = world.rifts.list[this.vent];
    if (!units.length) {
      vents.shun(r);
      this.over = true;
      return;
    }
    this.at = middle(units);
    if (this.state === 'back') {
      const { gather } = this.army;
      this.over = apart(this.at, gather) < 14 * TILE || world.tick - this.since > LONGEST;
      return;
    }
    const foes = view.theirs(this.at.x, this.at.y, SEES), ours = total(units, worth);
    this.fighting = foes > 0;
    if ((foes > 0 && ours < foes * Math.max(LEAST_NERVE, skill.nerve)) || world.tick - this.since > LONGEST) {
      vents.shun(r);
      this.fallBack();
      return;
    }
    if (r.holder === team && r.quiet) {
      const next = vents.pick(ours, this.at);
      if (next) this.go(units, next);
      else this.over = true; // the reserve calls them home
      return;
    }
    // Whoever has stopped short of it, or strayed from it.
    const idle = units.filter((u) => !u.orders.length && !u.target && near2(u, r.x, r.y) > WELL_IN * WELL_IN);
    if (idle.length) this.mind.march(idle, 'attackMove', r);
  }
}
