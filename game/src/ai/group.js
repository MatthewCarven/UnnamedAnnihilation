// A group that has set off: an attack, or a raid.
//
// It goes by stages, from one stop on the way to the next, and nobody goes on before most
// are there: so it arrives together, however different the speeds. On the way and at the
// target it keeps asking whether this is still a good idea. It ends when its target is gone and
// there's nothing else in reach worth having, or when it has had enough and is home again.

import { TILE, TICK_RATE } from '../sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS } from '../sim/defs.js';
import { apart } from './land.js';
import { SOFT, soft, near2, nearest, total, worth } from './view.js';

export const PREY_GUARD = 0.5;       // a raid leaves alone what is guarded by more than this share of its own strength

const STAGE = 15;                    // tiles between stops
const POUNCE = 420;                  // a raid drives past everything until it's this near its target
const RAID_LOSSES = 0.6;             // and goes home with fewer than this share of those who set out
const TOGETHER = 0.75;               // go on when this share is there...
const WAIT = 12 * TICK_RATE;         // ...or this long after half of them were
const GIANTS_WAIT = 25 * TICK_RATE;  // or this long, if there's a giant still on the way: it's worth a dozen of the others
const STAGE_MAX = 60 * TICK_RATE;    // or this long after setting off, whoever is there
const SEES = 640;                    // enemies this near are its business
const AHEAD = 1.8;                   // so much more army than the enemy is well ahead
const NOT_NOW = 0.7;                 // turn aside if the odds have got this much worse on the way
const CREW = 500;                    // builders this near are worth going after
const MEET = 420;                    // reinforcements this near have arrived
const CLOSE = 12 * TILE;             // and this near the middle is more or less together
const LOST = 1500;                   // one this far from the rest has lost them

export class Group {
  constructor(army, kind, units, target, joins = null) {
    this.army = army;
    this.mind = army.mind;
    this.kind = kind;
    this.ids = units.map((u) => u.id);
    this.joins = joins;    // reinforcements: the group they are on the way to
    this.over = false;
    this.fighting = false;
    this.size = units.length;
    this.at = middle(units);
    this.goTo(target, units);
  }

  get world() {
    return this.mind.world;
  }

  units() {
    const units = this.ids.map((id) => this.world.byId.get(id)).filter(Boolean);
    this.ids = units.map((u) => u.id);
    return units;
  }

  worth() {
    return total(this.units(), worth);
  }

  // --- going ---

  goTo(target, units) {
    this.target = target;
    const cls = ['vehicle', 'crawler', 'bot', 'walker'].find((c) => units.some((u) => UNIT_DEFS[u.type].cls === c)); // a way that will do for them all
    this.state = 'march';
    this.stop = 0;
    if (this.kind === 'raid') {
      this.stops = [target];
      this.since = this.world.tick;
      this.mind.march(units, 'move', target);
      return;
    }
    this.stops = this.mind.land.route(cls, middle(units), target, STAGE);
    this.set(units);
  }

  /** Off to the current stop. */
  set(units) {
    this.since = this.world.tick;
    this.halfAt = 0;
    this.mind.march(units, 'attackMove', this.stops[this.stop]);
  }

  fallBack() {
    this.state = 'back';
    this.since = this.world.tick;
    this.fighting = false;
    this.mind.march(this.units(), 'move', this.army.gather);
  }

  step() {
    let units = this.units();
    if (!units.length) {
      this.over = true;
      return;
    }
    // Whoever has lost the others goes home by himself.
    this.at = middle(units);
    if (this.state !== 'back' && units.length > 2) {
      const core = units.filter((u) => near2(u, this.at.x, this.at.y) < LOST * LOST);
      if (core.length && core.length < units.length) {
        this.ids = core.map((u) => u.id);
        units = core;
        this.at = middle(units);
      }
    }
    if (this.joins && this.state !== 'back' && this.catchUp(units)) return;
    const { view, skill } = this.mind, { x, y } = this.at;
    const foes = view.theirs(x, y, SEES), ours = total(units.filter((u) => near2(u, x, y) < SEES * SEES), worth);
    this.fighting = foes > 0;
    if (this.state === 'back') {
      this.goHome(units);
      return;
    }
    if (this.kind === 'raid') {
      this.raid(units);
      return;
    }
    // Well ahead of them altogether, a costly fight is a good bargain: it's what ends the game.
    const nerve = view.power.mine > AHEAD * view.power.theirs ? skill.nerve / 2 : skill.nerve;
    if (foes > 0 && ours < foes * nerve) {
      this.fallBack();
      return;
    }
    const prime = view.foe.prime;
    if (this.kind === 'attack' && prime && !prime.dead && ours > foes && near2(prime, x, y) < SEES * SEES) this.hunt(units, prime);
    else if (foes > 0) this.fight(units);
    else if (this.stop < this.stops.length - 1) this.march(units);
    else this.raze(units);
  }

  /** Reinforcements: merge with the others when they're close, or turn round with them. True if that's all for now. */
  catchUp(units) {
    const front = this.joins;
    if (front.over || front.state === 'back') {
      this.joins = null;
      this.fallBack();
      return true;
    }
    if (near2(this.at, front.at.x, front.at.y) > MEET * MEET) return false;
    front.ids.push(...units.map((u) => u.id));
    front.size += units.length;
    this.ids = [];
    this.over = true;
    return true;
  }

  /** In past whoever is about, take the thing down, and out again before anybody comes who could stop us. */
  raid(units) {
    const { view } = this.mind, { target } = this, b = this.world.byId.get(target.id), force = total(units, worth);
    if (units.length < RAID_LOSSES * this.size) this.fallBack();
    else if (!b || view.theirs(b.x, b.y, SEES) > PREY_GUARD * force || this.world.tick - this.since > STAGE_MAX) this.next(units);
    else if (near2(this.at, b.x, b.y) < POUNCE * POUNCE) {
      const ids = units.filter((u) => u.orders[0]?.target !== b.id).map((u) => u.id);
      if (ids.length) this.mind.order({ type: 'attack', ids, target: b.id });
    } else {
      const idle = units.filter((u) => !u.orders.length);
      if (idle.length) this.mind.march(idle, 'move', b);
    }
  }

  /** On to the next stop once most are at this one. */
  march(units) {
    const at = this.stops[this.stop], { tick } = this.world;
    const r = 110 + 30 * Math.sqrt(units.length);
    // Artillery stops to shell whatever is in range; it catches up.
    const late = units.filter((u) => near2(u, at.x, at.y) >= r * r), count = 1 - late.length / units.length;
    const giant = late.some((u) => UNIT_DEFS[u.type].cls === 'walker');
    if (count >= 0.5) this.halfAt ||= tick;
    if ((count >= TOGETHER && !giant) || (this.halfAt && tick - this.halfAt > (giant ? GIANTS_WAIT : WAIT)) || tick - this.since > STAGE_MAX) {
      this.stop++;
      // Is it still worth it? They may have gathered there since we set off.
      if (this.kind === 'attack' && total(units, worth) < NOT_NOW * this.target.odds * this.mind.view.defence(this.target.x, this.target.y, this.mind.skill.wary)) {
        this.next(units);
        return;
      }
      this.set(units);
      return;
    }
    const idle = units.filter((u) => !u.orders.length && near2(u, at.x, at.y) > r * r);
    if (idle.length) this.mind.march(idle, 'attackMove', at);
  }

  // --- there ---

  /** Somebody is about: those with nothing to do join in. The rest stop by themselves for whatever they meet. */
  fight(units) {
    const { view } = this.mind, { x, y } = this.at;
    const idle = units.filter((u) => !u.target && (!u.orders.length || u.orders[0].kind === 'return'));
    if (!idle.length) return;
    const foe = nearest([...view.foe.fighters, ...view.foe.guns, ...(view.foe.prime ? [view.foe.prime] : [])].filter((o) => !o.dead), x, y);
    if (foe) this.mind.march(idle, 'attackMove', foe);
  }

  /** Their Prime is in reach and we're the stronger: that ends it. */
  hunt(units, prime) {
    const ids = units.filter((u) => u.orders[0]?.target !== prime.id && near2(u, prime.x, prime.y) < 900 * 900).map((u) => u.id);
    if (ids.length) this.mind.order({ type: 'attack', ids, target: prime.id });
  }

  /** At the target: take down what stands there, then look for the next. */
  raze(units) {
    const { view } = this.mind, { target } = this;
    const idle = units.filter((u) => !u.orders.length && !u.target);
    if (idle.length < units.length * 0.5 && this.world.tick - this.since < 2 * STAGE_MAX) return;
    const left = view.foe.buildings.filter((b) => !b.dead && b.type !== 'barricade' && (near2(b, target.x, target.y) < 750 * 750 || near2(b, this.at.x, this.at.y) < 600 * 600));
    const b = left.sort((p, q) => this.softness(p) - this.softness(q))[0];
    const crew = nearest(view.foe.builders.filter((u) => !u.dead), this.at.x, this.at.y);
    if (crew && near2(crew, this.at.x, this.at.y) < CREW * CREW) this.mind.march(units, 'attackMove', crew);
    else if (b) {
      this.since = this.world.tick;
      if (apart(b, this.at) > 260) this.mind.march(units, 'attackMove', b);
      else this.mind.order({ type: 'attack', ids: units.map((u) => u.id), target: b.id });
    } else this.next(units);
  }

  /** What to take down first, the least first: how far off it is, and what they live on counts as nearer. */
  softness(b) {
    return apart(b, this.at) / (SOFT[BUILDING_DEFS[b.type].role] ?? soft(BUILDING_DEFS[b.type]));
  }

  /** That's done, or not to be had. Somewhere else in the same go, or home? */
  next(units) {
    const { skill } = this.mind, force = total(units, worth);
    const target = this.joins ? null : this.kind === 'raid' ? this.army.prey(force, this.at) : force > skill.force * 0.6 && this.army.pick(force, skill.odds, this.at);
    if (target) this.goTo(target, units);
    else this.fallBack();
  }

  goHome(units) {
    const { gather } = this.army;
    const home = units.filter((u) => near2(u, gather.x, gather.y) < 420 * 420).length;
    if (home >= 0.7 * units.length || this.world.tick - this.since > 1.5 * STAGE_MAX) this.over = true;
  }
}

/** The middle of a group: of those who are more or less together, if some have strayed. */
export function middle(units) {
  const mean = (list) => ({ x: total(list, (u) => u.x) / list.length, y: total(list, (u) => u.y) / list.length });
  const m = mean(units), close = units.filter((u) => near2(u, m.x, m.y) < CLOSE * CLOSE);
  return close.length ? mean(close) : m;
}
