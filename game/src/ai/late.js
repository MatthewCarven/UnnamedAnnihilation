// The end of a long game: what Isotope is spent on, and what's done about the enemy's.
//
// There's never enough Isotope for everything, so a temperament says what comes first (`finish` in levels.js): giants
// from a Crucible, a gun that reaches the enemy's base from its own, or Sunfalls. The next comes when Isotope is left
// over all the same. Bell Jars and Parasols are answers: they go up once there's something to answer.

import { TILE, TICK_RATE } from '../sim/constants.js';
import { BUILDING_DEFS, MISSILE_DEFS, UNIT_DEFS } from '../sim/defs.js';
import { finished } from '../sim/common.js';
import { near2, worth } from './view.js';
import { prize, shelling } from './bigguns.js';

const SOON = 100;            // nothing is begun unless there will be Isotope for it in so many seconds...
const LONG = 200;            // ...or in so many, for what takes that long to put up
const TAP_AT = 200;          // no Isotope Tap before the vents have paid this much by themselves: it's a long way to go for the Advanced Builder
const FLOWING = 2;           // a gun or a silo before any giants takes this much Isotope a second, a Tap's worth: without it they'd be waiting while the other side has giants
const LEFT_OVER = 0.7;       // with this share of the store full, there's Isotope left over
const GIANT_EATS = 16;       // Alloy a second a Crucible uses, with as much Isotope as there usually is
const SKY_PRIZE = 4000;      // what there must be for a gun that reaches that far to shoot at
const SKY_SHARE = 0.35;      // it stays this near home, as a share of the way to the enemy
const LAUNCH_AT = 2500;      // a Sunfall is for what's worth at least this much altogether...
const EACH_AT = 1600;        // ...and this much for each one it takes
const PRIME_THERE = 900;     // what it's worth that their Prime is there. It isn't much: he can walk
const FRIENDS = 2;           // so many times its worth is what of ours is there
const SHELLED = 300 * TICK_RATE; // for so long after the last shell from somewhere out of sight, somebody has a big gun
const SHADY = 420 * TICK_RATE;   // and for so long there's a Parasol where one of ours was shot down
const BIG = ['crucible', 'skybreaker', 'skywheel', 'sunfallSilo'];
const STRUCK = 300 * TICK_RATE;  // where one of ours came down, what we remember of it isn't there any more, for as long as nobody has had another look
const DOME = BUILDING_DEFS.bellJar.shield.radius, COVERS = BUILDING_DEFS.parasol.loads.covers, GUARDS = BUILDING_DEFS.parasol.loads.room;

export class Late {
  constructor(mind) {
    this.mind = mind;
    this.sent = new Map();   // our own missiles in the air: id -> where to
    this.shades = [];        // where one was shot down: { x, y, until }
    this.struck = [];        // and where one came down: { x, y, until }
    this.shelledAt = -1e9;
    this.fear = false;       // has the enemy ever launched one?
  }

  get world() {
    return this.mind.world;
  }

  /** Every tick: shells from out of sight, and what has become of our own missiles. */
  note() {
    const { distant, tick, missiles, events } = this.world, { team } = this.mind;
    if (distant?.length) this.shelledAt = tick;
    if (!missiles.list.length && !this.sent.size) return;
    for (const m of missiles.list) {
      if (m.team !== team) this.fear = true;
      else if (!this.sent.has(m.id)) this.sent.set(m.id, m.to);
    }
    for (const e of events) {
      if (e.type === 'intercepted' && this.sent.has(e.missile)) this.shades.push({ ...this.sent.get(e.missile), until: tick + SHADY });
      if (e.type === 'landed' && e.team === team) this.struck.push({ x: e.x, y: e.y, until: tick + STRUCK });
    }
    if (this.sent.size) for (const id of [...this.sent.keys()]) if (!missiles.list.some((m) => m.id === id)) this.sent.delete(id);
  }

  // --- what to put up ---

  /** Will there be Isotope for so much before long? */
  isotopeFor(much, seconds = SOON) {
    const e = this.mind.economy.stock;
    return e.isotope + seconds * e.isotopeIn >= much;
  }

  /** Is it worth saving up for something big, or already past that? */
  get flush() {
    const { stock, has } = this.mind.economy;
    return stock.isotopeIn >= FLOWING || BIG.some((type) => has[type]);
  }

  /** What Isotope goes on, for whoever has a factory of tech level 2, and Alloy that isn't better spent on Deep Extractors. */
  wants() {
    const { skill, temper, army, economy, view } = this.mind, { has, income } = economy, e = economy.stock, { home } = this.mind.land;
    const put = (type, urgency, at = home, place = (u) => economy.placeFor(type, u)) => economy.wantBuilding(type, urgency, at, place);
    const had = { giants: has.crucible ?? 0, guns: (has.skybreaker ?? 0) + (has.skywheel ?? 0), sunfalls: has.sunfallSilo ?? 0 }, any = had.giants + had.guns + had.sunfalls > 0;
    const ripe = any || !economy.deepening || income.alloy >= skill.giantFrom;
    if (!skill.giants || !economy.heavies() || !(ripe || economy.spare)) return;
    if (ripe && (any || e.isotope >= TAP_AT)) for (const r of army.vents.held) {
      if (this.world.plots.at(Math.floor(r.x / TILE), Math.floor(r.y / TILE)) || (economy.dropped.get(r.place) ?? 0) > this.world.tick || view.risky(r.x, r.y, 1.2)) continue;
      put('isotopeTap', 56, r, (u) => economy.placeOver('isotopeTap', r.place, u));
    }
    // One thing after another: the next once the last is up, and there's Isotope over.
    const over = e.isotope > LEFT_OVER * e.isotopeMax, up = (type) => view.me.buildings.filter((b) => b.type === type && finished(b)).length;
    for (const what of BIG.some((type) => (has[type] ?? 0) > up(type)) ? [] : temper.finish) {
      if (had[what] && !over) break;
      if (had[what] ? this.another(what, had[what], put) : this[what](put)) break;
    }
    if (!any) return;
    if ((has.synthesizer ?? 0) < skill.synths && e.isotopeShare < 0.95 && income.power > economy.needPower && e.power > 0.6 * e.powerMax) put('synthesizer', 46);
    if (!has.vault && e.isotope > 0.9 * e.isotopeMax) put('vault', 40);
  }

  /** One more of what it has: only Crucibles, and only in a game that drags on. */
  another(what, n, put) {
    const { skill, economy } = this.mind;
    return what === 'giants' && n < Math.floor(skill.giants * economy.greed()) && economy.income.alloy >= n * 3 * GIANT_EATS && this.giants(put);
  }

  /** Each of these says whether that's what it's saving for: then nothing after it gets begun. */
  giants(put) {
    if (this.isotopeFor(UNIT_DEFS.steeplejack.cost.isotope)) put('crucible', 64);
    return true;
  }

  sunfalls(put) {
    const { skill } = this.mind;
    if (!skill.silos || !this.flush || !this.world.combat) return false;
    if (this.isotopeFor(BUILDING_DEFS.sunfallSilo.cost.isotope, LONG)) put('sunfallSilo', 62);
    return true;
  }

  /** A Skybreaker, or a Skywheel for whoever likes gatlings: at home, if there's enough to hit from there, or a bit further out. */
  guns(put) {
    const { skill, temper, land, view, economy } = this.mind, type = temper.taste.carousel > 1 ? 'skywheel' : 'skybreaker', { weapon, cost } = BUILDING_DEFS[type];
    if (!skill.skies || !this.flush) return false;
    let best = null, most = SKY_PRIZE;
    for (const share of [0, 0.08, 0.16, 0.24, 0.32]) {
      const at = share ? land.onRoad(land.road.length * share) : land.home, { all } = shelling(view, weapon, at.x, at.y);
      if (all <= most * (best ? 1.25 : 1) || land.share(at.x, at.y) > SKY_SHARE || (share && view.risky(at.x, at.y, 1.5))) continue;
      most = all;
      best = at;
    }
    if (!best) return false; // nothing it knows of is in reach: then something else
    if (this.isotopeFor(cost.isotope, LONG) && economy.income.power > economy.needPower) put(type, 60, best, (u) => economy.placeIn(type, u, [best, 14]));
    return true;
  }

  /** What stops the enemy's: a dome over the best of the base, and a Parasol. */
  answers() {
    const { skill, economy, view, places, land } = this.mind, { has } = economy, e = economy.stock;
    if (!economy.masters || !(skill.jars || skill.parasols)) return;
    const plenty = economy.spare && e.isotope > 0.9 * e.isotopeMax, need = (type) => this.isotopeFor(0.6 * BUILDING_DEFS[type].cost.isotope);
    if ((has.parasol ?? 0) < skill.parasols && (plenty || this.sunned()) && need('parasol')) {
      const at = has.parasol ? places.from(8, -6) : land.home;
      economy.wantBuilding('parasol', 72, at, (u) => economy.placeIn('parasol', u, [at, 14], [land.home, 28]));
    }
    if ((has.bellJar ?? 0) < skill.jars && (plenty || this.shelled()) && need('bellJar')) {
      const at = this.heart();
      if (at) economy.wantBuilding('bellJar', 66, at, (u) => economy.placeIn('bellJar', u, [at, 7]));
    }
  }

  /** Has the enemy a gun that reaches us, as far as we know? */
  shelled() {
    const { foe, mix } = this.mind.view;
    return this.world.tick - this.shelledAt < SHELLED || mix.groundswell > 0 || foe.buildings.some((b) => BUILDING_DEFS[b.type].weapon?.siege);
  }

  /** Or a Sunfall Silo? */
  sunned() {
    return this.fear || this.mind.view.foe.buildings.some((b) => b.type === 'sunfallSilo');
  }

  /** Where a dome would cover the most that isn't under one yet: the middle of one of our buildings, or null. */
  heart() {
    const { me } = this.mind.view, jars = me.buildings.filter((b) => b.type === 'bellJar'), bare = me.buildings.filter((b) => BUILDING_DEFS[b.type].role !== 'wall' && !jars.some((j) => near2(j, b.x, b.y) < DOME * DOME));
    let best = null, most = 0;
    for (const at of bare) {
      let sum = 0;
      for (const b of bare) if (near2(b, at.x, at.y) < 0.6 * DOME * DOME) sum += prize(b);
      if (sum > most) {
        most = sum;
        best = at;
      }
    }
    return best;
  }

  // --- Sunfalls of our own ---

  /** Every round: make them, and send them where they're worth it. */
  run() {
    const { view, economy } = this.mind, silos = view.me.buildings.filter((b) => b.type === 'sunfallSilo' && finished(b) && this.world.byId.has(b.id));
    if (!silos.length || !this.world.combat) return;
    const { loads } = BUILDING_DEFS.sunfallSilo, e = economy.stock;
    if (!economy.pressed() && !economy.poor && !economy.dark && e.isotope + e.isotopeIn > 0) {
      const b = silos.find((o) => !o.queue.length && o.stock < loads.room);
      if (b) this.mind.submit({ type: 'produce', ids: [b.id], unit: loads.type, count: 1 });
    }
    const ready = silos.reduce((n, b) => n + b.stock, 0);
    if (!ready || this.sent.size) return; // one lot at a time: who knows what the last leaves standing
    const target = this.target(silos, loads.room * silos.length);
    if (target && target.needs <= ready) for (let k = 0; k < target.needs; k++) this.mind.submit({ type: 'launch', ids: silos.map((b) => b.id), x: target.x, y: target.y });
  }

  /** The best place for our Sunfalls, and how many it takes there: { x, y, needs }, or null. */
  target(silos, most) {
    const { me, foe } = this.mind.view, { splash, minRange } = MISSILE_DEFS.sunfall;
    this.struck = this.struck.filter((s) => s.until > this.world.tick);
    const there = foe.buildings.filter((b) => !b.dead && !(b.stale && this.struck.some((s) => hurt(b, s.x, s.y) === 1)));
    let best = null, bestEach = EACH_AT;
    for (const at of there) {
      if (BUILDING_DEFS[at.type].role === 'wall' || silos.every((b) => near2(b, at.x, at.y) < minRange * minRange)) continue;
      const needs = this.needs(at);
      if (needs > most) continue;
      let sum = 0;
      for (const b of there) sum += prize(b) * hurt(b, at.x, at.y);
      if (foe.prime && near2(foe.prime, at.x, at.y) < splash * splash) sum += PRIME_THERE;
      if (sum < LAUNCH_AT || sum / needs <= bestEach) continue;
      for (const b of me.buildings) sum -= FRIENDS * prize(b) * hurt(b, at.x, at.y);
      for (const u of me.fighters) if (near2(u, at.x, at.y) < splash * splash) sum -= FRIENDS * worth(u);
      if (sum < LAUNCH_AT || sum / needs <= bestEach) continue;
      bestEach = sum / needs;
      best = { x: at.x, y: at.y, needs };
    }
    return best;
  }

  /** How many it takes for one to come down there: one more than the Parasols we know of can stop, or that must be there, as one of ours was shot down. */
  needs(at) {
    const { tick } = this.world, near = (o) => near2(o, at.x, at.y) < COVERS * COVERS;
    const known = this.mind.view.foe.buildings.filter((b) => b.type === 'parasol' && finished(b) && near(b)).length;
    this.shades = this.shades.filter((s) => s.until > tick);
    return 1 + GUARDS * Math.max(known, this.shades.some(near) ? 1 : 0);
  }
}

/** The share of a building's health that a Sunfall takes off it, coming down at a place. */
function hurt(b, x, y) {
  const { damage, splash } = MISSILE_DEFS.sunfall, d = Math.sqrt(near2(b, x, y));
  return d >= splash ? 0 : Math.min(1, (damage * (1 - (0.8 * d) / splash)) / Math.max(1, b.hp));
}
