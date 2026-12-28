// The army as a whole: where it gathers, who answers an attack, and when and where to
// attack. Once a group has set off it looks after itself (group.js). Everybody who isn't
// in a group is the reserve: it stands in front of the base and defends it.

import { TILE, TICK_RATE } from '../sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS } from '../sim/defs.js';
import { defOf } from '../sim/common.js';
import { apart } from './land.js';
import { near2, total, worth } from './view.js';
import { Group, PREY_GUARD } from './group.js';
import { Scout } from './scout.js';
import { Vents } from './vents.js';

const GATHER = [11, 0.36];   // the gathering place: at least so many tiles from home, at most this share of the road
const MOVE_UP = 7 * TILE;    // it moves when the base has grown by this much
const ALARM = 620;           // an enemy band this close to something of ours is an attack
const NOTICE = 1400;         // and so is one this close that is coming closer
const DETOUR = 1.25;         // a way is so much longer than the straight line, more or less
const ENOUGH = 1.5;          // send this many times what is coming...
const HOPELESS = 0.55;       // ...and don't go out to meet it with less than this
const AWAY = 340;            // reserves further than this from the gathering place are called in
const RAIDERS = 3;           // fewest in a raid
const RAID_WORTH = 500;      // and the most, in Alloy
const EASY_MOST = 4;         // being this many times as strong as it takes counts, more doesn't
const PRIME_PRIZE = 1500;    // what having the enemy's Prime there adds to a target
const CRUSHING = 1.5;        // this much stronger than all the enemy has: finish it
const SECOND_WAVE = 0.3;     // reserves worth this share of an attack go after it
const PRONGS_APART = 40 * TICK_RATE;
const WAVES_APART = 30 * TICK_RATE;
const WAVE_MORE = 1.4;       // each attack is this many times the one before
const FITS = 1.25;           // a small attack is at most this many times what it should be
const FULL = 0.8;            // with this share of all it may have, an army is as good as full
const SCRATCHED = 0.4;       // below this share of its health a unit stays home
const SCOUTS_APART = 40 * TICK_RATE; // before somebody else goes where the last scout didn't come back from
const NO_GADFLY = 240 * TICK_RATE;   // from then on, whoever there is will do for a scout
const WITH = 150;            // a Murk keeps this close to those it hides

export class Army {
  constructor(mind) {
    this.mind = mind;
    this.groups = [];
    this.gather = this.gatherAt();
    this.first = mind.skill.first * Math.max(1, mind.temper.haste);
    this.rested = this.first;    // no attack before this tick
    this.ready = this.rested;    // since when an attack has been due
    this.raidAt = this.first;
    this.joinAt = 0;
    this.scoutAt = 0;
    this.wave = mind.skill.force; // the least the next attack should be
    this.sent = 0;               // attacks so far
    this.vents = new Vents(this);
  }

  get world() {
    return this.mind.world;
  }

  /**
   * Does it send all it can spare, and everybody to finish it? Not in its first few attacks: those are just
   * waves that come by the clock, each a bit bigger than the last, for whoever is still finding out how this
   * works. An enemy who is well ahead of us has found out.
   */
  pressing() {
    const { skill, view } = this.mind;
    return this.sent >= skill.mercy || view.power.theirs > skill.match * view.power.mine;
  }

  /** Is this much, or all we have, enough to break whatever they have left? */
  winning(force = this.mind.view.power.mine) {
    const { view } = this.mind;
    return force > CRUSHING * (view.power.theirs + total(view.foe.guns, worth) * 0.5);
  }

  // --- the reserve ---

  /** In front of the base, and further out once there are Extractors further out to guard. */
  gatherAt() {
    const { land, view, places } = this.mind, road = land.road.length;
    let far = 0;
    for (const b of view.me.buildings) if (BUILDING_DEFS[b.type].role === 'extractor') far = Math.max(far, land.distance(b.x + b.w * TILE, b.y) / TILE);
    const at = land.onRoad(Math.min(road * GATHER[1], Math.max(GATHER[0], far * 0.6)));
    // Not where they already are, in numbers: then at home, among the turrets.
    return view.theirs(at.x, at.y, 800) > view.ours(at.x, at.y, 800) ? places.from(3, 0) : at;
  }

  /** Those in no group. */
  reserve() {
    const out = new Set(this.groups.flatMap((g) => g.ids));
    return this.mind.view.me.fighters.filter((u) => !u.dead && !out.has(u.id));
  }

  /** Strength the army should have before the base may have all the Alloy. */
  wanted() {
    const minutes = this.world.tick / (60 * TICK_RATE);
    return Math.max(this.mind.view.power.theirs * 0.8, 60 * (minutes - 1.5));
  }

  /** Call in reserves that stand about somewhere else. Those on an order, or shooting, are left alone. */
  muster() {
    const { view } = this.mind;
    const quiet = !this.threats().length;
    const strays = this.reserve().filter((u) => !u.orders.length && !u.target && near2(u, this.gather.x, this.gather.y) > AWAY * AWAY);
    if (quiet && strays.length) this.mind.march(strays, 'attackMove', this.gather);
  }

  // --- defence ---

  /** Bands at our door, and those on their way to it. */
  threats() {
    return this.mind.view.bands.filter((b) => b.prey && (b.gap < ALARM || (b.coming && b.gap < NOTICE)));
  }

  /** Can it be there before what they're after is gone? They have to get there first, and then take it down. */
  inTime(u, a) {
    const { prey } = a, left = Math.max(0, a.gap - 200) / a.speed + prey.hp / a.dps;
    return (Math.sqrt(near2(u, prey.x, prey.y)) * DETOUR) / UNIT_DEFS[u.type].speed < left;
  }

  /**
   * Send against each attack as much as it takes, the nearest first, of those who can be there in time.
   * If that's hopeless, keep together at home.
   */
  defend() {
    const { view, land } = this.mind, to = this.gatherAt();
    if (apart(to, this.gather) > MOVE_UP) this.gather = to;
    const attacks = this.threats();
    if (!attacks.length) return;
    const free = this.reserve(), sent = new Set();
    for (const a of attacks.slice(0, 3)) {
      const nearHome = apart(a, land.home) < 22 * TILE;
      const guns = total(view.me.guns.filter((b) => near2(b, a.x, a.y) < 420 * 420), worth);
      const need = Math.max(80, a.worth * ENOUGH - guns), going = [];
      let sum = 0;
      // Those who are still coming are met at what they're after.
      const at = a.gap < ALARM ? a : a.prey;
      for (const u of free.filter((o) => !sent.has(o.id) && (nearHome || this.inTime(o, a))).sort((p, q) => near2(p, a.x, a.y) - near2(q, a.x, a.y))) {
        if (sum >= need) break;
        going.push(u);
        sum += worth(u);
      }
      const hopeless = sum + guns < a.worth * HOPELESS;
      if (nearHome && sum < need) this.recall(a);
      for (const u of going) sent.add(u.id);
      if (hopeless && !nearHome) {
        // Not one by one into their guns: wait for the rest, and for them, where our turrets are.
        const back = going.filter((u) => near2(u, this.gather.x, this.gather.y) > AWAY * AWAY && !this.headedFor(u, this.gather));
        if (back.length) this.mind.march(back, 'move', this.gather);
        continue;
      }
      const late = going.filter((u) => !this.engaged(u, at));
      if (late.length) this.mind.march(late, 'attackMove', at);
    }
  }

  /** Is it fighting already, or on its way to this attack? */
  engaged(u, a) {
    return u.target > 0 || this.headedFor(u, a);
  }

  headedFor(u, p) {
    const o = u.orders[u.orders.length - 1];
    return !!o && near2(o, p.x, p.y) < 330 * 330;
  }

  /** The base is in trouble: whoever is out and hasn't got far comes back. */
  recall(a) {
    for (const g of this.groups) if (g.kind === 'attack' && !g.fighting && g.worth() > 0.3 * a.worth && this.mind.land.share(g.at.x, g.at.y) < 0.5) g.fallBack();
  }

  // --- attack ---

  /** Is it time, is there enough to go with, and is there somewhere to go? */
  launch() {
    const { skill, view, temper } = this.mind, { tick } = this.world;
    if (view.bands.some((b) => b.gap < ALARM && b.worth > 0.25 * view.power.mine)) return; // first things first
    if (tick < this.first) return; // everybody gets a while to build in peace
    this.raid();
    this.reinforce();
    // Those who are badly hurt stay behind, but not for good: they'd fill up the army.
    const patience = skill.patience * temper.haste, waited = (tick - this.ready) / patience;
    const fit = this.reserve().filter((u) => (waited > 1 || u.hp > SCRATCHED * defOf(u).hp) && near2(u, this.gather.x, this.gather.y) < 900 * 900);
    // Two good reasons not to wait, once it presses: this is all the army it may have, or the enemy's has just been broken.
    const all = total(fit, worth), full = fit.length > FULL * skill.army, press = this.pressing();
    const broken = press && this.winning(all);
    const strong = press && (full || broken);
    if ((this.mind.economy.settling && !strong) || (tick < this.rested && !strong) || this.groups.filter((g) => g.kind === 'attack' && !g.joins).length >= skill.prongs) return;
    // Each wave is bigger than the last, up to a full army of such units as these. But whoever has waited long for more isn't
    // going to get it, and with a full army there is no more to be had.
    const wave = Math.min(this.wave, (FULL * skill.army * all) / Math.max(1, fit.length));
    const least = strong ? skill.force : Math.max(0.6 * skill.force, (full ? Math.min(all, wave) : wave) * (1 - 0.5 * Math.max(0, waited - 1)));
    if (all < least) return;
    const settled = Math.max(skill.settle, 1 - waited);
    const odds = !press || full ? 0 : skill.odds * (strong ? Math.min(0.7, settled) : settled);
    const force = strong ? all : press ? Math.max(least, all * (1 - skill.guard)) : least;
    const target = this.pick(force, odds, this.gather, strong);
    if (!target) return;
    // For a small target, not everybody.
    const need = target.prime || strong ? force : Math.max(least, Math.min(force, target.defence * odds * 1.5));
    this.send('attack', fit, need, target);
  }

  /** The best target for a force of this strength, or null: rich, near, and not too well defended. To `finish` it's their Prime, if that can be had. */
  pick(force, odds, from, finish = false) {
    const { view } = this.mind, prime = view.lair; // where he is, or most likely is
    let best = null, bestScore = 0;
    const consider = (t) => {
      t.defence = view.defence(t.x, t.y, this.mind.skill.wary);
      const chance = force / Math.max(60, t.defence);
      t.odds = odds;
      if (chance < odds || !this.canReach(t)) return;
      const score = (Math.min(t.value, 2500) * (t.weight ?? 1) * Math.min(EASY_MOST, chance / (odds || 1))) / (1800 + apart(t, from));
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
    };
    for (const c of view.camps) consider({ x: c.x, y: c.y, value: c.value, prime: false });
    if (prime) consider({ x: prime.x, y: prime.y, value: PRIME_PRIZE, weight: finish ? 10 : 1, prime: true });
    return best;
  }

  /** Can those we can make get to it at all? */
  canReach(t) {
    return this.mind.land.distance(t.x, t.y) < Infinity || this.mind.land.linked.bot || this.mind.land.linked.vehicle;
  }

  /** The strongest for their speed that make up the force, as one group. */
  send(kind, units, need, target, joins = null) {
    const { x, y } = this.gather, picked = [], neat = kind === 'attack' && !this.pressing();
    let sum = 0;
    for (const u of units.sort((a, b) => near2(a, x, y) - near2(b, x, y))) {
      if (sum >= need) break;
      if (neat && sum + worth(u) > FITS * need) continue; // a small attack doesn't end with a heavy tank
      picked.push(u);
      sum += worth(u);
    }
    if (!picked.length && units.length) {
      picked.push(units[0]);
      sum = worth(units[0]);
    }
    if (!picked.length) return;
    this.groups.push(new Group(this, kind, picked, target, joins));
    if (kind !== 'attack' || joins) return;
    this.sent++;
    this.wave = WAVE_MORE * Math.max(this.wave, sum);
    this.rested = this.world.tick + PRONGS_APART; // a second one, for those who can, some time after
  }

  /** An attack that is holding its own gets whoever has gathered since, in one go rather than one by one. */
  reinforce() {
    if (!this.pressing()) return;
    const front = this.groups.find((g) => g.kind === 'attack' && g.state !== 'back' && !g.joins && g.stop > 0);
    if (!front || this.world.tick < this.joinAt || this.groups.some((g) => g.joins)) return;
    const fresh = this.reserve().filter((u) => u.hp > SCRATCHED * defOf(u).hp && near2(u, this.gather.x, this.gather.y) < 900 * 900);
    const force = total(fresh, worth) * (1 - this.mind.skill.guard);
    if (force < Math.max(this.mind.skill.force * 0.7, SECOND_WAVE * front.worth())) return;
    this.joinAt = this.world.tick + WAVES_APART;
    this.send('attack', fresh, force, { ...front.target, x: front.at.x, y: front.at.y }, front);
  }

  /** A few fast units after an Extractor nobody is watching. */
  raid() {
    const { skill, view, temper } = this.mind, { tick } = this.world;
    if (tick < this.raidAt || this.groups.filter((g) => g.kind === 'raid').length >= skill.raids) return;
    const fast = this.reserve().filter((u) => u.type === 'gadfly' && u.hp > SCRATCHED * defOf(u).hp);
    if (fast.length < RAIDERS) return;
    const target = this.prey(total(fast, worth), this.gather);
    if (!target) return;
    this.raidAt = tick + 20 * TICK_RATE * temper.haste;
    this.send('raid', fast, RAID_WORTH, target);
  }

  /** An enemy Extractor or builder with nobody near it who could stop a raid this strong. */
  prey(force, from) {
    const { view } = this.mind;
    let best = null, bestScore = 0;
    for (const b of [...view.foe.buildings.filter((o) => BUILDING_DEFS[o.type].role === 'extractor'), ...view.foe.builders.filter((o) => o.type !== 'prime')]) {
      if (b.dead) continue;
      const foes = view.theirs(b.x, b.y, 700);
      if (foes > PREY_GUARD * force || !this.mind.land.ways.vehicle.home.reachable(this.mind.land.tileAt(b.x + (b.w ?? 0) * TILE, b.y))) continue;
      const score = (b.richness || 1) / (1 + foes / 100) / (1500 + apart(b, from));
      if (score > bestScore) {
        bestScore = score;
        best = { x: b.x, y: b.y, value: 100, prime: false, id: b.id };
      }
    }
    return best;
  }

  /** In the fog: keep somebody out there looking. The fastest there is. */
  scout() {
    const { skill, intel } = this.mind, { tick } = this.world;
    if (!intel.fog || tick < this.scoutAt || this.groups.filter((g) => g.kind === 'scout').length >= skill.scouts) return;
    const best = this.reserve().filter((u) => !u.target && (u.type === 'gadfly' || tick > NO_GADFLY)).sort((a, b) => UNIT_DEFS[b.type].speed - UNIT_DEFS[a.type].speed || a.id - b.id)[0];
    if (!best) return;
    this.scoutAt = tick + SCOUTS_APART;
    this.groups.push(new Scout(this, best));
  }

  /** Those without a gun, Murks: with the attack, if there is one, or else with the reserve. */
  cover() {
    const { me } = this.mind.view, front = this.groups.find((g) => g.kind === 'attack' && g.state !== 'back' && !g.joins);
    const to = front ? front.at : this.gather;
    const late = me.others.filter((u) => !u.dead && near2(u, to.x, to.y) > WITH * WITH && !(u.orders.length && near2(u.orders[u.orders.length - 1], to.x, to.y) < WITH * WITH));
    if (late.length) this.mind.march(late, 'move', to);
  }

  /** One group's turn. */
  lead(g) {
    if (!g.over) g.step();
    if (!g.over) return;
    this.groups = this.groups.filter((o) => o !== g);
    if (g.kind !== 'attack' || g.joins) return;
    this.rested = this.world.tick + this.mind.skill.rest * this.mind.temper.haste;
    this.ready = this.rested;
  }
}
