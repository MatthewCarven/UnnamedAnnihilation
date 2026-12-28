// What to put up next, and which builder does it.
//
// At every look `plan` makes a list of wants, each with an urgency from 0 to about 100.
// Then `hand` gives one builder at a time the want that suits it best: urgent, and not too
// long a walk. A builder with nothing better to do helps out, and can be called away.
//
// Nothing is started that can't be paid for soon. In a flow economy a dozen half-paid
// jobs are a dozen things that aren't finished.

import { TILE, TICK_RATE } from '../sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS, START_ROOM } from '../sim/defs.js';
import { defOf, edgeDist2, finished } from '../sim/common.js';
import { apart } from './land.js';
import { EDGE, advanced, near2, total, worth } from './view.js';
import { shelling } from './bigguns.js';

const POWER_EACH = 6.5;      // Power a second it takes to spend one Alloy a second
const KEEPS_UP = 0.8;        // with less than this share of the Power it takes, more Alloy is no use yet
const SAVING = 12;           // seconds of income to count on when starting something
const YARD_EATS = 5.5;       // Alloy a second a busy factory uses
const HEAVY_EATS = 9.6;      // and a Heavy Motor Yard
const DEEP_AT_ONCE = 2;      // Extractors being replaced at any one time: each digs nothing until it's done
const FUSION_FROM = 110;     // with less use for Power than this, Solar Arrays will do...
const FUSION_INCOME = 35;    // ...and with less Alloy a second, there are better things to spend it on
const MASTER_FEEDS = 40;     // Alloy a second that keeps one Advanced Builder busy
const ARMY_FIRST = 3;        // no tech level 2 with an army smaller than so many times the least it attacks with
const RESOLVE = 0.8;         // once there's an Advanced Builder, it goes on with this share of the army it took to start
const SETTLES = 240 * TICK_RATE; // it stays home that long at most...
const HEAVIES_FIRST = 2;     // ...or until there are so many heavy tanks...
const SETTLING_GUNS = 2;     // ...with so many more turrets
const SIEGE_INCOME = 26;     // Alloy a second that it takes to think of a big gun
const WATCH_INCOME = 7;      // and that much before it spares any for a Radar Mast
const GIANT_EATS = 16;       // Alloy a second a Crucible uses, with as much Isotope as there usually is
const GIANT_SOON = 100;      // no Crucible unless there will be Isotope for a giant in so many seconds, about as long as it takes to put one up
const TAP_AT = 200;          // no Isotope Tap before the vents have paid this much by themselves: it's a long way to go for the Advanced Builder
const SYNTH_EATS = 0.7;      // share of the Power Synthesizers can use that it's worth having for them
const SIEGE_PRIZE = 2500;    // and what there must be for it to shoot at
const SIEGE_SHARE = 0.6;     // no further than this share of the way to the enemy
const SIEGE_CARE = 1.5;      // and it takes so much more than what's about to keep it safe
const MASTER_WORK = 25;      // what only an Advanced Builder can do is so much more urgent to it than anything else
const OPENING_ENDS = 300 * TICK_RATE; // whatever is missing from the opening by then has had its chance
const PRIME_REACH = 26;      // tiles by the way from home that the Prime goes for a job
const WALK_COST = 0.7;       // urgency lost for each second of walking
const HELP_BELOW = 30;       // a builder that is only helping out is called away for something this urgent
const NOWHERE_TICKS = 600;   // no room for one of those: try again after this long
const PATCH = 0.75;          // health below which something is mended
const PATCH_GIANT = 0.9;     // and a giant: mending one takes no Isotope, another one does
const SHORT = 0.25;          // with less than this share of the store left, Alloy is running out
const PILE = 1000;           // Alloy lying about that calls for one more factory
const DRAGS_ON = 900 * TICK_RATE;
const FURTHER = 28;          // tiles from home to look for room when there's none where a building belongs
const SMALL = 128;           // tiles across a small map
const SILOS_MAX = 4;         // a store that is full with this many is a sign of something else
const CROWD = 3;             // most builders at one site

export class Economy {
  constructor(mind) {
    this.mind = mind;
    this.team = mind.team;
    this.wants = [];
    this.nowhere = {};       // by building type: there was no room for one until this tick
    this.dropped = new Map(); // deposit -> not before this tick
  }

  get world() {
    return this.mind.world;
  }

  get stock() {
    return this.world.econ[this.team];
  }

  /** What comes in a second when nothing unusual is going on: average wind, no wrecks; sites count as finished. */
  measure() {
    const { world: w, team } = this, { me } = this.mind.view, { wind } = w.map;
    let alloy = 0, power = 0, guns = 0, big = 0;
    const owed = { alloy: 0, power: 0 };
    for (const b of me.buildings) {
      const def = BUILDING_DEFS[b.type];
      alloy += def.makes.alloy * (b.richness || 1) * (1 + (b.bonus.extractorAlloy ?? 0));
      power += (def.makes.power + (def.wind * (wind.min + wind.max)) / 2) * (1 + (b.bonus.generatorPower ?? 0));
      if (def.weapon?.siege) big += def.weapon.powerT * TICK_RATE * 0.8; // they never stop
      else if (def.weapon) guns++;
      big += def.upkeep;
      if (def.turns) big += def.turns.power * SYNTH_EATS;
      owed.alloy += def.cost.alloy * (1 - b.built);
      owed.power += def.cost.power * (1 - b.built);
    }
    for (const u of me.others) big += UNIT_DEFS[u.type].upkeep;
    for (const u of me.builders) {
      const { makes } = UNIT_DEFS[u.type], o = u.orders[0];
      alloy += makes?.alloy ?? 0;
      power += makes?.power ?? 0;
      if (o?.kind !== 'build') continue;
      owed.alloy += BUILDING_DEFS[o.building].cost.alloy;
      owed.power += BUILDING_DEFS[o.building].cost.power;
    }
    this.income = { alloy, power };
    this.owed = owed;
    this.needPower = alloy * POWER_EACH + guns * 3 + big;
    const e = w.econ[team];
    this.rich = e.alloy > 0.6 * e.alloyMax;
    this.poor = e.alloy < 60;
    // Is Power what holds everything up?
    this.dark = e.power < 0.1 * e.powerMax && e.powerShare < 0.95;
    // Our buildings of a type, and those a builder is on the way to put up.
    this.has = { ...this.mind.view.count };
    for (const u of me.builders) if (u.orders[0]?.kind === 'build') this.has[u.orders[0].building] = (this.has[u.orders[0].building] ?? 0) + 1;
    this.digs = (this.has.extractor ?? 0) + (this.has.deepExtractor ?? 0);
    this.masters = me.builders.some(advanced);
    // While the first of tech level 2 goes up there's less for the army: it stays home, behind more turrets, until there's something to show for it.
    if (!this.masters) this.mastersSince = w.tick;
    this.settling = this.masters && w.tick - this.mastersSince < SETTLES && me.fighters.filter((u) => EDGE[u.type]).length < HEAVIES_FIRST;
    // Tech level 2 pays for itself in minutes, not at once: only for whoever can hold out that long, or has more Alloy
    // than he knows what to do with. And what has been begun isn't dropped at the first setback.
    const { view: { power: army }, skill } = this.mind, resolve = this.masters ? RESOLVE : 1;
    this.spare = this.rich && skill.savvy;
    this.safe = !this.pressed() && (this.spare || army.mine >= resolve * Math.max(ARMY_FIRST * skill.force, skill.lead * army.theirs));
  }

  /** Could we pay for this before long? */
  affords(type) {
    const { cost: { alloy, power }, tier, work } = BUILDING_DEFS[type], e = this.stock, { income, owed } = this;
    const saving = tier > 1 ? Math.max(SAVING, work / 2) : SAVING; // big things are paid for as they go up
    return e.alloy + income.alloy * saving - owed.alloy >= alloy * 0.6 &&
      (!power || e.power + income.power * saving - owed.power >= power * 0.6);
  }

  plan() {
    this.measure();
    this.wants = [];
    this.countCrews();
    const opening = this.openingWants();
    this.siteWants();
    this.digWants();
    this.powerWants();
    if (!opening) this.yardWants();
    if (this.masters && this.safe) {
      this.deepWants();
      this.heavyWants();
      this.siegeWants();
      this.giantWants();
    }
    this.storeWants();
    this.gunWants();
    if (this.mind.intel.fog) this.watchWants();
    this.mendWants();
    this.heapWants();
  }

  /** Something to put up. `at` is roughly where; `place` finds the exact spot when somebody is to go there. */
  wantBuilding(type, urgency, at, place) {
    if (urgency <= 0 || (this.nowhere[type] ?? 0) > this.world.tick || !this.affords(type)) return;
    if (BUILDING_DEFS[type].tier > 1 && !this.masters) return;
    this.wants.push({ urgency, at, type, place });
  }

  /** How many builders are at each site, or on the way: by its id, or its place if it isn't started. */
  countCrews() {
    this.crews = new Map();
    for (const u of this.mind.view.me.builders) {
      const o = u.orders[0];
      if (o?.kind === 'help') this.crews.set(o.target, (this.crews.get(o.target) ?? 0) + 1);
    }
  }

  // --- what there is to want ---

  /** The first few things of the opening that aren't there yet. True while there are any. */
  openingWants() {
    if (this.world.tick > OPENING_ENDS) return false;
    const seen = {};
    let left = 0;
    for (const type of this.mind.temper.opening) {
      seen[type] = (seen[type] ?? 0) + 1;
      if (seen[type] <= (type === 'extractor' ? this.digs : this.has[type] ?? 0) || (this.nowhere[type] ?? 0) > this.world.tick) continue;
      if (type === 'extractor') {
        const d = this.freeDeposits()[seen.extractor - this.digs - 1];
        if (!d) continue;
        this.wantDig(d, 100 - 6 * left);
      } else {
        this.wantBuilding(type, 100 - 6 * left, this.land.home, (u) => this.placeFor(type, u));
      }
      if (++left === 3) break;
    }
    return left > 0;
  }

  get land() {
    return this.mind.land;
  }

  /** Sites nobody is at, and big ones that could do with a hand. */
  siteWants() {
    for (const b of this.mind.view.me.sites) {
      const crew = this.crews.get(b.id) ?? 0, def = BUILDING_DEFS[b.type];
      if (crew >= CROWD || (crew && def.work < 25)) continue;
      this.wants.push({ urgency: crew ? 48 - 8 * crew : 88, at: b, target: b.id });
    }
  }

  /** Deposits we could dig on now: free, on our side of the map, and nobody dangerous about. */
  freeDeposits() {
    if (this.freeAt === this.world.tick) return this.free;
    const { view, skill } = this.mind, { tick, plots, byId } = this.world;
    this.freeAt = tick;
    const going = new Set(view.me.builders.filter((u) => u.orders[0]?.building === 'extractor').map((u) => `${u.orders[0].tx},${u.orders[0].ty}`));
    this.free = this.land.deposits.filter(({ p, home, away }) => {
      if (home / (home + away) > skill.claim && home > 12 * TILE) return false;
      if ((this.dropped.get(p) ?? 0) > tick || byId.has(plots.at(p.tx, p.ty))) return false;
      for (let k = 0; k < 4; k++) if (going.has(`${p.tx - (k % 2)},${p.ty - Math.floor(k / 2)}`)) return false;
      return !view.risky(p.x, p.y, 1.2);
    });
    return this.free;
  }

  digWants() {
    if (this.digs >= (this.mind.skill.digs * this.greed() * this.land.W) / SMALL) return;
    const short = this.income.power < KEEPS_UP * this.needPower || this.dark;
    this.freeDeposits().slice(0, 6).forEach((d, k) => this.wantDig(d, (short ? 62 : 84) + 10 * (d.p.richness - 1) - 2 * k));
  }

  wantDig(d, urgency) {
    this.wantBuilding('extractor', urgency, d.p, (u) => {
      const spot = this.mind.places.over('extractor', d.p, u);
      if (!spot) this.dropped.set(d.p, this.world.tick + NOWHERE_TICKS);
      return spot;
    });
  }

  /** Extractors to replace with Deep ones, the richest first. */
  deepWants() {
    const { view, places } = this.mind, { me } = view, { byId } = this.world;
    const busy = me.sites.filter((b) => b.type === 'deepExtractor').length + me.builders.filter((u) => u.orders[0]?.building === 'deepExtractor').length;
    this.deepening = busy;
    if (busy >= DEEP_AT_ONCE) return;
    const short = this.income.power < KEEPS_UP * this.needPower || this.dark, spoken = new Set(me.builders.map((u) => u.orders[0]).filter((o) => o?.kind === 'build').map((o) => `${o.tx},${o.ty}`));
    const list = me.buildings.filter((b) => b.type === 'extractor' && finished(b) && !spoken.has(`${b.tx},${b.ty}`) && !view.risky(b.x, b.y, 1.2));
    this.deepening += list.length;
    list.sort((a, b) => (b.richness || 1) - (a.richness || 1) || a.id - b.id).slice(0, 4).forEach((b, k) => {
      this.wantBuilding('deepExtractor', (short ? 34 : 66) + 10 * ((b.richness || 1) - 1) - 2 * k, b,
        (u) => (byId.has(b.id) && places.canReach('deepExtractor', b.tx, b.ty, u) ? { tx: b.tx, ty: b.ty } : null));
    });
  }

  /** Heavy Motor Yards, as many as there's Alloy for. The first is what all this was for. Every other one is an Advanced Bot Yard: all of them, where only bots get through. */
  heavyWants() {
    const { skill } = this.mind, has = this.heavies();
    if (has >= Math.floor(skill.heavy * this.greed()) + (this.spare ? 1 : 0) || this.income.alloy < (has + 1) * HEAVY_EATS * 1.25) return;
    const { vehicle, bot } = this.land.linked, type = !vehicle || (bot && has % 2) ? 'advancedYard' : 'heavyYard';
    if (vehicle || bot) this.wantBuilding(type, has ? 60 : 84, this.land.home, (u) => this.placeFor(type, u));
  }

  /** Factories of tech level 2, and those on the way. */
  heavies() {
    return (this.has.heavyYard ?? 0) + (this.has.advancedYard ?? 0);
  }

  /** A Longreach, then a Downpour: near enough to the enemy's base to hit it, and no nearer. */
  siegeWants() {
    const { skill, view } = this.mind, { land } = this, has = (this.has.longreach ?? 0) + (this.has.downpour ?? 0);
    if (has >= Math.floor(skill.siege * this.greed()) || !this.heavies() || this.income.alloy < SIEGE_INCOME || this.income.power < this.needPower) return;
    const type = has % 2 ? 'downpour' : 'longreach', { weapon } = BUILDING_DEFS[type];
    // Along the road, or beside something of ours out in the field: wherever there's most to hit.
    const spots = [0.06, 0.13, 0.2, 0.27, 0.34, 0.41, 0.48, 0.55].map((share) => land.onRoad(land.road.length * share));
    for (const b of view.me.buildings) if (BUILDING_DEFS[b.type].role === 'extractor' && finished(b)) spots.push(b);
    let best = null, most = SIEGE_PRIZE;
    for (const at of spots) {
      const { all } = shelling(view, weapon, at.x, at.y);
      if (all <= most || land.share(at.x, at.y) > SIEGE_SHARE || view.risky(at.x, at.y, SIEGE_CARE)) continue;
      most = all;
      best = at;
    }
    if (best) this.wantBuilding(type, 58, best, (u) => this.placeIn(type, u, [best, 9]));
  }

  /**
   * Isotope Taps on the vents we hold, a Crucible once there's Isotope for what it makes, and then Synthesizers if that's still what it waits for.
   * All of it after the Deep Extractors, or with a lot of Alloy as it is: there are few who can build either, and those pay for the giants.
   */
  giantWants() {
    const { skill, view, army, places } = this.mind, { income, has } = this, e = this.stock;
    const pots = has.crucible ?? 0, { cost } = UNIT_DEFS.steeplejack;
    const ripe = pots > 0 || !this.deepening || income.alloy >= skill.giantFrom;
    if (!skill.giants || !this.heavies() || !(ripe || this.spare)) return;
    if (ripe && (pots || e.isotope >= TAP_AT)) for (const r of army.vents.held) {
      if (this.world.plots.at(Math.floor(r.x / TILE), Math.floor(r.y / TILE)) || (this.dropped.get(r.place) ?? 0) > this.world.tick || view.risky(r.x, r.y, 1.2)) continue;
      this.wantBuilding('isotopeTap', 56, r, (u) => {
        const spot = places.over('isotopeTap', r.place, u);
        if (!spot) this.dropped.set(r.place, this.world.tick + NOWHERE_TICKS);
        return spot;
      });
    }
    if (pots < Math.floor(skill.giants * this.greed()) && income.alloy >= pots * 3 * GIANT_EATS && e.isotope + GIANT_SOON * e.isotopeIn >= cost.isotope) {
      this.wantBuilding('crucible', 64, this.land.home, (u) => this.placeFor('crucible', u));
    }
    if (pots && (has.synthesizer ?? 0) < skill.synths && e.isotopeShare < 0.95 && income.power > this.needPower && e.power > 0.6 * e.powerMax) {
      this.wantBuilding('synthesizer', 46, this.land.home, (u) => this.placeFor('synthesizer', u));
    }
    if (pots && !has.vault && e.isotope > 0.9 * e.isotopeMax) this.wantBuilding('vault', 40, this.land.home, (u) => this.placeFor('vault', u));
  }

  powerWants() {
    const e = this.stock, { savvy } = this.mind.skill;
    let urgency = 200 * (1.12 - this.income.power / this.needPower);
    if (this.dark) urgency += 25;
    else if (e.power > 0.8 * e.powerMax) urgency -= 50; // more than we can use as it is
    urgency = Math.min(92, urgency);
    if (urgency <= 5) return;
    const vent = savvy && this.income.alloy >= 7 && this.land.vents.find((v) => v.home < v.away && !this.world.plots.at(v.p.tx, v.p.ty) && !this.mind.view.risky(v.p.x, v.p.y));
    if (vent && (this.dropped.get(vent.p) ?? 0) <= this.world.tick) {
      this.wantBuilding('geo', urgency + 12, vent.p, (u) => {
        const spot = this.mind.places.over('geo', vent.p, u);
        if (!spot) this.dropped.set(vent.p, this.world.tick + NOWHERE_TICKS);
        return spot;
      });
    }
    // It takes a lot of Power to put up, too: a way to stay ahead, not a way out of the dark.
    if (this.needPower > FUSION_FROM && this.income.alloy >= FUSION_INCOME && !this.dark && this.safe && e.power > 0.4 * e.powerMax && this.income.power > 0.8 * this.needPower) this.wantBuilding('fusionPlant', urgency + 12, this.land.home, (u) => this.placeFor('fusionPlant', u));
    const type = this.generator();
    this.wantBuilding(type, urgency, this.land.home, (u) => this.placeFor(type, u));
    if (urgency > 60) this.wantBuilding(type, urgency - 20, this.land.home, (u) => this.placeFor(type, u));
  }

  /** The better generator for the Alloy with this map's wind. It drops at times, so it has to be a good deal better. */
  generator() {
    const { wind } = this.world.map, { solar, wind: turbine } = BUILDING_DEFS;
    const a = solar.makes.power / solar.cost.alloy, b = (turbine.wind * (wind.min + wind.max)) / 2 / turbine.cost.alloy;
    return this.mind.skill.savvy && b * 0.85 > a ? 'wind' : 'solar';
  }

  /** However modest a level is, a game that drags on makes it bigger: or two alike would never get past each other's turrets. */
  greed() {
    return 1 + Math.max(0, this.world.tick - DRAGS_ON) / DRAGS_ON;
  }

  /** How many factories the income feeds, on top of what goes into the base. */
  yardsWanted() {
    const { skill } = this.mind;
    return Math.min(Math.floor(skill.yards * this.greed()), Math.max(1, Math.floor((this.income.alloy * 0.85 - this.heavies() * HEAVY_EATS - (this.has.crucible ?? 0) * GIANT_EATS) / YARD_EATS + (this.rich ? 1 + this.stock.alloy / PILE : 0))));
  }

  yardWants() {
    const has = (this.has.botYard ?? 0) + (this.has.motorYard ?? 0), wanted = this.yardsWanted();
    if (has >= wanted) return;
    const { linked } = this.land, wheels = linked.vehicle || !linked.bot ? this.mind.temper.wheels : 0;
    const type = has > 0 && (this.has.motorYard ?? 0) < Math.round((has + 1) * wheels) ? 'motorYard' : 'botYard';
    const other = type === 'botYard' ? 'motorYard' : 'botYard';
    const urgency = has === 0 ? 95 : 58 + (this.rich ? 20 : 0);
    // No room for the one: then the other, rather than nothing.
    const pick = (this.nowhere[type] ?? 0) > this.world.tick ? other : type;
    this.wantBuilding(pick, urgency, this.land.home, (u) => this.placeFor(pick, u));
  }

  storeWants() {
    const e = this.stock, { income } = this, yards = this.mind.view.me.yards.length;
    if (!yards) return;
    const full = e.alloy > 0.8 * e.alloyMax, silos = this.has.silo ?? 0, batteries = this.has.battery ?? 0;
    const room = START_ROOM.alloy + silos * BUILDING_DEFS.silo.stores.alloy, powerRoom = START_ROOM.power + batteries * BUILDING_DEFS.battery.stores.power;
    if (income.alloy * 80 > room || (full && silos < SILOS_MAX)) this.wantBuilding('silo', full ? 64 : 34, this.land.home, (u) => this.placeFor('silo', u));
    if (income.power * 15 > powerRoom) this.wantBuilding('battery', 32, this.land.home, (u) => this.placeFor('battery', u));
  }

  /** Turrets: a few in front of the base, and one by each group of Extractors out in the field, and by each Isotope Tap. */
  gunWants() {
    const { skill, temper, view } = this.mind, { me } = view, { income } = this;
    if (!me.yards.length || (this.dark && !this.rich)) return;
    const guns = [...me.guns, ...me.sites].filter((b) => BUILDING_DEFS[b.type].weapon && !BUILDING_DEFS[b.type].weapon.siege);
    const pressed = view.bands.some((b) => b.gap < 700);
    const home = guns.filter((b) => apart(b, this.land.home) < 20 * TILE).length;
    const wanted = Math.min(skill.guns * temper.guns, (income.alloy / 7) * temper.guns + (this.rich ? home + 1 : 0), 12) + (this.settling ? SETTLING_GUNS : 0);
    if (home < wanted) {
      const k = home;
      for (const [type, urgency] of [[this.gunFor(k), 42], [k % 3 === 1 ? 'turnstile' : 'limelight', 44]]) { // the better one, for whoever can put it up
        this.wantBuilding(type, urgency + (pressed ? 24 : 0), this.land.home, (u) => {
          const aside = (k % 2 ? 1 : -1) * (3 + 2 * Math.floor(k / 2));
          return this.placeNear(type, this.mind.places.from(9, aside), 7, u);
        });
      }
    }
    if (income.alloy < 9) return;
    for (const b of me.buildings) {
      const { role } = BUILDING_DEFS[b.type];
      if (!(role === 'tap' || (role === 'extractor' && skill.posts)) || !finished(b) || this.land.distance(b.x + b.w * TILE, b.y) < 16 * TILE) continue;
      if (guns.some((g) => near2(g, b.x, b.y) < 400 * 400) || view.risky(b.x, b.y)) continue;
      const type = this.gunFor(guns.length);
      this.wantBuilding(type, 40, b, (u) => this.placeNear(type, this.mind.places.from(3, 0, b), 5, u));
      break;
    }
  }

  /**
   * In the fog: a Radar Mast in front of the base; then, for whoever can put it up and has something to shoot that far, a
   * Long-range Radar; and a Jammer Tower, so that nobody's artillery finds the base so easily.
   */
  watchWants() {
    const { skill, places } = this.mind, { income, has } = this;
    if (!this.mind.view.me.yards.length || this.dark || income.alloy < WATCH_INCOME) return;
    const place = (type, ahead, aside) => (u) => this.placeIn(type, u, [places.from(ahead, aside), 8], [this.land.home, FURTHER]);
    if (skill.radars > 0 && !has.radarMast) this.wantBuilding('radarMast', 46, this.land.home, place('radarMast', 6, 5));
    if (!this.masters || !this.safe || income.power < this.needPower) return;
    if (skill.radars > 1 && !has.longRadar && income.alloy >= SIEGE_INCOME && (has.longreach || has.downpour)) this.wantBuilding('longRadar', 50, this.land.home, place('longRadar', -5, -6));
    if (skill.jammers > 0 && !has.jammerTower && this.spare && income.alloy >= SIEGE_INCOME) this.wantBuilding('jammerTower', 38, this.land.home, place('jammerTower', 3, -5));
  }

  /** Pulse Towers reach further; a Spinner Post between them for crowds. Both live on Power. */
  gunFor(k) {
    return k % 3 === 1 ? 'spinnerPost' : 'pulseTower';
  }

  /** What is damaged, out of the fighting. The Prime comes first. */
  mendWants() {
    const { view } = this.mind, { me } = view;
    const mend = (o, urgency) => {
      if (!this.crews.get(o.id) && !view.risky(o.x, o.y)) this.wants.push({ urgency, at: o, target: o.id });
    };
    if (me.prime && me.prime.hp < 0.9 * UNIT_DEFS.prime.hp) mend(me.prime, 74);
    for (const b of me.buildings) if (finished(b) && b.hp < PATCH * defOf(b).hp) mend(b, BUILDING_DEFS[b.type].weapon || BUILDING_DEFS[b.type].builds ? 60 : 44);
    // Units: only good ones, and only those standing about at home.
    for (const u of me.fighters) {
      const giant = defOf(u).cost.isotope > 0;
      if (u.hp < (giant ? PATCH_GIANT : 0.6) * defOf(u).hp && !u.orders.length && defOf(u).cost.alloy >= 140 && apart(u, this.land.home) < 24 * TILE) mend(u, giant ? 56 : 36);
    }
  }

  /** Wrecks behind the lines, but only when Alloy runs short. A builder digs Alloy out of them several times as fast as an Extractor does. */
  heapWants() {
    const e = this.stock, { view } = this.mind;
    if (e.alloy > SHORT * e.alloyMax) return;
    for (const h of view.heaps.slice(0, 10)) {
      if (this.land.share(h.x, h.y) > 0.62 || view.risky(h.x, h.y, 1.3)) continue;
      const crew = view.me.builders.filter((u) => u.orders[0]?.kind === 'reclaim' && near2(u.orders[0], h.x, h.y) < 300 * 300).length;
      if (crew * 120 > h.alloy || crew >= CROWD) continue;
      this.wants.push({ urgency: 40 + Math.min(38, h.alloy / 5) - 12 * crew + (this.poor ? 14 : 0), at: h, heap: h });
    }
  }

  // --- where ---

  /** Where it belongs, or else further out: ground near home runs out in a long game. */
  placeFor(type, u) {
    const { places, view } = this.mind, def = BUILDING_DEFS[type], { home } = this.land;
    // Factories to one side and then the other, so the way to the front stays open.
    const side = ((this.has.botYard ?? 0) + (this.has.motorYard ?? 0) + this.heavies()) % 2 ? 1 : -1;
    // A Fusion Plant takes everything near it along when it goes: out at the back, on its own.
    if (type === 'fusionPlant') return this.placeIn(type, u, [places.from(-12, 7 * side), 15], [home, FURTHER]);
    if (def.builds) {
      // The first one goes wherever there is room, however far: without a factory nothing else matters.
      return this.placeIn(type, u, [places.from(-1, 8 * side), 18], [places.from(-1, -8 * side), 18], [home, view.me.yards.length ? FURTHER : 45]);
    }
    if (def.role === 'generator' || def.role === 'silo') {
      const yards = [...view.me.yards, ...view.me.sites.filter((b) => BUILDING_DEFS[b.type].builds)];
      const spot = this.mind.skill.savvy && places.leaning(type, yards, u);
      if (spot) return spot;
      return this.placeIn(type, u, [places.from(-6, 0), 16], [home, FURTHER]);
    }
    return this.placeIn(type, u, [places.from(-9, 4 * side), 14], [home, FURTHER]);
  }

  placeNear(type, at, r, u) {
    return this.placeIn(type, u, [at, r]);
  }

  /** The first place there is in these circles, each a point and a radius in tiles. */
  placeIn(type, u, ...circles) {
    for (const [at, r] of circles) {
      const spot = this.mind.places.find(type, at, r, u);
      if (spot) return spot;
    }
    this.nowhere[type] = this.world.tick + NOWHERE_TICKS;
    return null;
  }

  // --- who does it ---

  /** Builders with nothing to do, then those who are only helping out. The Prime last: it needn't go far. */
  unemployed() {
    const { me } = this.mind.view, { byId } = this.world;
    const live = me.builders.filter((u) => byId.has(u.id) && !this.mind.fleeing.has(u.id));
    const idle = live.filter((u) => !u.orders.length), helping = live.filter((u) => u.orders.length && this.onlyHelping(u));
    const last = (a, b) => (a.type === 'prime') - (b.type === 'prime') || a.id - b.id;
    return [...idle.sort(last), ...helping.sort(last)];
  }

  /** Is it doing something it can be called away from: speeding up a factory, going home, digging when there's enough, or lending a hand? */
  onlyHelping(u) {
    const o = u.orders[0];
    if (o.kind === 'move') return true;
    if (o.kind === 'reclaim') return this.stock.alloy > 2 * SHORT * this.stock.alloyMax; // no longer short of Alloy
    if (o.kind !== 'help') return false;
    const t = this.world.byId.get(o.target);
    return !t || (t.kind === 'building' && finished(t) && t.hp >= defOf(t).hp);
  }

  /** Give a job to the first `n` builders who can do with one. */
  hand(n) {
    for (const u of this.unemployed()) {
      if (n <= 0) return;
      if (this.employ(u)) n--;
    }
  }

  /** The best want for one builder. False if it goes on with what it's doing. */
  employ(u) {
    const def = UNIT_DEFS[u.type], busy = u.orders.length > 0;
    const ranked = this.wants
      .map((want, k) => ({ want, k, score: want.urgency + (want.type && BUILDING_DEFS[want.type].tier > 1 ? MASTER_WORK : 0) - (WALK_COST * Math.max(0, apart(u, want.at) - def.buildRange)) / def.speed }))
      .filter(({ want, score }) => score > (busy ? HELP_BELOW : 0) && this.mayGo(u, want))
      .sort((a, b) => b.score - a.score || a.k - b.k);
    for (const { want } of ranked.slice(0, 4)) {
      if (!this.start(u, want)) continue;
      this.wants.splice(this.wants.indexOf(want), 1);
      return true;
    }
    return !busy && this.helpOut(u);
  }

  /** Is this somewhere for this builder to go? The Prime stays near home. */
  mayGo(u, want) {
    if (want.target === u.id || (want.type && !UNIT_DEFS[u.type].builds.includes(want.type))) return false;
    if (u.type !== 'prime') return true;
    const { at } = want;
    return apart(at, this.land.home) < 9 * TILE || (this.land.distance(at.x, at.y) < PRIME_REACH * TILE && this.land.share(at.x, at.y) < 0.4 && this.mind.view.theirs(at.x, at.y, 900) === 0);
  }

  start(u, want) {
    const { mind, world } = this;
    if (want.target) {
      if (!world.needsHelp(this.team, want.target) || !this.near(u, want.at)) return false;
      mind.order({ type: 'help', ids: [u.id], target: want.target });
      return true;
    }
    if (want.heap) {
      mind.order({ type: 'reclaim', ids: [u.id], x: want.heap.x, y: want.heap.y, r: 260 });
      return true;
    }
    if (!this.affords(want.type)) return false;
    const spot = want.place(u);
    if (!spot) return false;
    mind.order({ type: 'build', ids: [u.id], building: want.type, tx: spot.tx, ty: spot.ty });
    const { cost } = BUILDING_DEFS[want.type];
    this.owed.alloy += cost.alloy;
    this.owed.power += cost.power;
    this.has[want.type] = (this.has[want.type] ?? 0) + 1;
    return true;
  }

  /** Can it get within reach of this? */
  near(u, o) {
    const def = UNIT_DEFS[u.type], grid = this.world.grids[def.cls], comp = grid.compAt(u.x, u.y);
    if (comp < 0) return false;
    const end = this.land.middle(grid.nearestInComp(o.x, o.y, comp));
    return edgeDist2(o, end.x, end.y) <= def.buildRange * def.buildRange;
  }

  /** Nothing to put up: speed up what's being made if there's enough for that, or else a site, or go home. */
  helpOut(u) {
    const { me } = this.mind.view, e = this.stock, { world, mind } = this;
    const here = (a, b) => near2(a, u.x, u.y) - near2(b, u.x, u.y);
    const busy = me.yards.filter((b) => b.queue.length && world.byId.has(b.id) && (e.isotopeShare > 0.95 || !UNIT_DEFS[b.queue[0]].cost.isotope) && this.near(u, b)).sort(here); // more hands don't make more Isotope
    if (busy.length && e.alloy > 0.2 * e.alloyMax && e.power > 0.1 * e.powerMax) {
      mind.order({ type: 'help', ids: [u.id], target: busy[0].id });
      return true;
    }
    const site = me.sites.filter((b) => world.byId.has(b.id) && (this.crews.get(b.id) ?? 0) < CROWD && this.near(u, b) && near2(b, u.x, u.y) < 900 * 900).sort(here)[0];
    if (site) {
      mind.order({ type: 'help', ids: [u.id], target: site.id });
      return true;
    }
    if (busy.length) {
      mind.order({ type: 'help', ids: [u.id], target: busy[0].id });
      return true;
    }
    if (apart(u, this.land.home) > 14 * TILE) {
      const to = mind.places.from(-3, 0);
      mind.order({ type: 'move', ids: [u.id], x: to.x, y: to.y });
      return true;
    }
    return false;
  }

  /** How many builders there is work for, apart from the Prime. */
  buildersWanted() {
    const { skill } = this.mind, work = 1 + this.freeDeposits().length / 2.5 + this.income.alloy / 9;
    return Math.min(skill.builders, Math.max(1, Math.round(work)));
  }

  /** How many Advanced Builders: none until it's time for tech level 2, and then more as there's more to spend. */
  mastersWanted() {
    const { skill } = this.mind;
    if (this.world.tick < skill.techAt || (this.income.alloy < skill.tech && !this.spare) || !this.safe) return 0;
    if (!this.masters && this.mind.army.winning()) return 0; // no time for that now
    return Math.min(skill.masters, 1 + Math.floor(this.income.alloy / MASTER_FEEDS));
  }

  /** Is what we own worth less in a fight than what's coming for it? */
  pressed() {
    const { view } = this.mind;
    const foes = view.bands.filter((b) => b.gap < 800).reduce((s, b) => s + b.worth, 0);
    return foes > 0 && foes > 0.7 * total(view.me.fighters, worth);
  }
}
