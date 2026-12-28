// What the opponent sees when it looks: its own side sorted into who does what, the
// enemy's, and who is strong where. Taken afresh at every look, so nothing of its own in it is ever
// about somebody who died before that. In the fog the enemy's are those in sight, and buildings it
// remembers; those it has seen before, and marks on the radar, count towards who is strong where (intel.js).
//
// Strength is counted in Alloy: what a unit cost, less if it's damaged, more for marks.

import { TILE, TICK_RATE } from '../sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS, SALVAGE } from '../sim/defs.js';
import { defOf, finished, footprintDist2 } from '../sim/common.js';
import { MARK } from './intel.js';

const GUN_WORTH = 1.6;     // a turret holds off this many times its price (measured: see AGAINST in levels.js)
export const EDGE = { slab: 1.5, millstone: 1.75, steeplejack: 2.4, carousel: 2.25 }; // and these are worth more than they cost, against a mix of tech level 1 (measured the same way)
const PRIME_WORTH = 1500;  // what a Prime counts for in a fight, running and with its Surge Shot (measured: it beats 1360 Alloy of units, not 1700)
const BAND = 320;          // enemies this close to each other are one band
const COMING = 15;         // a band that gets nearer by this much a second is on its way
const CAMP = 480;          // and buildings this close one camp
const HOT_TICKS = 900;     // how long a place where something was lost is given a miss...
const HOT_RANGE = 450;     // ...and how far round it

// What the enemy lives on counts for more than it cost: without it nothing else gets made. A Deep Extractor
// is dear enough already. And a big gun has to go, or it takes the base apart one shell at a time.
export const SOFT = { extractor: 8, generator: 2, tap: 3, launcher: 2.5, parasol: 1.5, shield: 2 };
const DEEP = 2.5, BIG_GUN = 2.5;

/** How much more a building counts for than it cost, when it comes to picking what to go after. */
export const soft = (def) => (def.weapon?.siege ? BIG_GUN : def.role === 'extractor' && def.tier > 1 ? DEEP : SOFT[def.role] ?? 1);
/** Can it put up tech level 2? */
export const advanced = (u) => !!UNIT_DEFS[u.type].builds?.some((t) => BUILDING_DEFS[t].tier > 1);

/** What somebody is worth in a fight. A big gun is no use against whoever stands next to it. */
export function worth(o) {
  const def = defOf(o);
  if (o.kind === 'building') return def.weapon && !def.weapon.siege && finished(o) ? def.cost.alloy * GUN_WORTH * (0.3 + (0.7 * o.hp) / def.hp) : 0;
  if (!def.weapon) return 0;
  return (def.builds ? PRIME_WORTH : def.cost.alloy * (EDGE[o.type] ?? 1)) * (0.3 + (0.7 * o.hp) / def.hp) * (1 + SALVAGE.damage * o.marks);
}

/** What somebody out of sight still counts for. */
const faded = (u) => u.weight * worth(u);

export const near2 = (o, x, y) => (o.x - x) * (o.x - x) + (o.y - y) * (o.y - y);

/** The nearest of a list to a place, or null. */
export function nearest(list, x, y) {
  let best = null, bestD = Infinity;
  for (const o of list) {
    const d = near2(o, x, y);
    if (d < bestD) {
      bestD = d;
      best = o;
    }
  }
  return best;
}

export const total = (list, of) => list.reduce((sum, o) => sum + of(o), 0);

const MARK_SPEED = 60, MARK_DPS = 12; // what somebody on the radar is taken for
const VANISHED = 10 * TICK_RATE;      // whoever went out of sight this lately still belongs to his band
const SOMEWHERE = 0.5, IN_BASE = 0.8; // of the enemy's army we have no place for, so much may turn up at a place, or in their base
const PRESUMED = 800;                 // what their base is worth going for before anybody has seen it
const STILL = 80;                     // and a mark that never moves

export class View {
  constructor(mind) {
    this.mind = mind;
    this.team = mind.team;
    this.land = mind.land;
    this.lair = null;  // where the enemy's Prime is, or most likely is
    this.hot = [];     // places where we lost a building or a builder: { x, y, until }
    this.known = [];   // { id, x, y } of what we had at the last look that would leave a hot place
    this.camps = [];
    this.heaps = [];
    this.look();
    this.survey();
  }

  get world() {
    return this.mind.world;
  }

  /** Who there is. */
  look() {
    const { world: w, team, mind: { intel } } = this;
    this.now = w.tick;
    const side = () => ({ prime: null, builders: [], fighters: [], others: [], buildings: [], sites: [], yards: [], guns: [] });
    const me = this.me = side(), foe = this.foe = side();
    this.mix = {};     // what the enemy's fighters and turrets are, by type, in Alloy
    for (const u of w.entities) {
      const s = u.team === team ? me : foe, def = UNIT_DEFS[u.type];
      if (def.builds) {
        s.builders.push(u);
        if (u.type === 'prime') s.prime ??= u;
      } else if (!def.weapon) s.others.push(u);
      else {
        s.fighters.push(u);
        if (s === foe) this.mix[u.type] = (this.mix[u.type] ?? 0) + def.cost.alloy;
      }
    }
    for (const b of w.buildings) {
      const s = b.team === team ? me : foe, def = BUILDING_DEFS[b.type];
      s.buildings.push(b);
      if (!finished(b)) {
        s.sites.push(b);
        continue;
      }
      if (def.builds) s.yards.push(b);
      if (!def.weapon) continue;
      s.guns.push(b);
      if (s === foe && !def.weapon.siege) this.mix[b.type] = (this.mix[b.type] ?? 0) + def.cost.alloy;
    }
    this.count = {};   // our buildings by type, sites too
    for (const b of me.buildings) this.count[b.type] = (this.count[b.type] ?? 0) + 1;
    intel.look([...foe.fighters, ...foe.builders]);
    const seen = total(foe.fighters, worth), gone = [...intel.gone.values()].filter((u) => u.at < w.tick), mine = total(me.fighters, worth);
    this.about = intel.about();
    this.movers = intel.movers();
    for (const u of gone) this.mix[u.type] = (this.mix[u.type] ?? 0) + u.weight * UNIT_DEFS[u.type].cost.alloy;
    const known = seen + total(gone, faded);
    this.each = gone.length + foe.fighters.length ? known / (gone.length + foe.fighters.length) : MARK; // what a mark on the radar is worth
    this.power = { mine, theirs: intel.guess(known, mine) };
    this.unplaced = Math.max(0, this.power.theirs - seen - total(this.about, faded) - this.each * this.movers.length);
    if (foe.prime || !intel.fog) this.lair = foe.prime;
    else if (!this.lair || this.lair.id) this.lair = intel.lair(null, this.camps);
    this.remember();
    this.findBands();
  }

  /** Somewhere we have just lost something is a bad place to send the next builder. */
  remember() {
    const { byId } = this.world;
    for (const k of this.known) if (!byId.has(k.id) && this.theirs(k.x, k.y, 600) > 0) this.hot.push({ x: k.x, y: k.y, until: this.now + HOT_TICKS });
    this.hot = this.hot.filter((h) => h.until > this.now);
    this.known = [...this.me.buildings, ...this.me.builders].map(({ id, x, y }) => ({ id, x, y }));
  }

  /**
   * The enemy's fighters, gathered into bands: { x, y, n, worth, speed, dps, prey, gap, coming }. `prey` is the
   * nearest thing of ours, `gap` how far off that is, and `coming` whether it was further off at the last look.
   */
  findBands() {
    const bands = [], before = this.bands ?? [], since = (this.now - (this.bandsAt ?? this.now)) / TICK_RATE;
    const { prime, fighters } = this.foe, join = (u, much, speed, dps) => {
      let b = bands.find((o) => near2(o, u.x, u.y) < BAND * BAND);
      if (!b) bands.push(b = { x: u.x, y: u.y, n: 0, worth: 0, speed: 0, dps: 0, prey: null, gap: Infinity, coming: false });
      b.n++;
      b.x += (u.x - b.x) / b.n;
      b.y += (u.y - b.y) / b.n;
      b.worth += much;
      b.speed = Math.max(b.speed, speed);
      b.dps += dps;
    };
    for (const u of [...fighters, ...(prime ? [prime] : []), ...this.about.filter((o) => this.now - o.at < VANISHED)]) {
      const { speed, weapon: { damage, reload, burst } } = UNIT_DEFS[u.type];
      join(u, worth(u), speed, (damage * burst) / reload);
    }
    for (const m of this.movers) join(m, this.each, MARK_SPEED, MARK_DPS);
    for (const b of bands) {
      const is = (o, d) => {
        if (d >= b.gap) return;
        b.gap = d;
        b.prey = o;
      };
      for (const o of this.me.buildings) is(o, footprintDist2(o, b.x, b.y));
      for (const o of this.me.builders) is(o, near2(o, b.x, b.y));
      b.gap = Math.sqrt(b.gap);
      const was = b.prey && since > 0 ? nearest(before, b.x, b.y) : null;
      if (was && near2(was, b.x, b.y) < BAND * BAND) b.coming = Math.sqrt(near2(b.prey, was.x, was.y)) - Math.sqrt(near2(b.prey, b.x, b.y)) > COMING * since;
    }
    this.bandsAt = this.now;
    this.bands = bands.sort((a, b) => b.worth - a.worth || a.gap - b.gap);
  }

  /** Slower things to find out, so not at every look: the enemy's camps, and the heaps of wrecks. */
  survey() {
    const camps = [];
    for (const b of this.foe.buildings) {
      const def = BUILDING_DEFS[b.type];
      if (def.role === 'wall') continue;
      let c = camps.find((o) => near2(o, b.x, b.y) < CAMP * CAMP);
      if (!c) camps.push(c = { x: b.x, y: b.y, n: 0, value: 0, yards: 0, digs: [] });
      c.n++;
      c.x += (b.x - c.x) / c.n;
      c.y += (b.y - c.y) / c.n;
      c.value += def.cost.alloy * soft(def) * b.built;
      if (def.builds) c.yards++;
      if (def.role === 'extractor') c.digs.push(b.id);
    }
    const { intel } = this.mind;
    if (intel.fog) {
      const { away } = this.land;
      for (const m of intel.still()) if (!camps.some((c) => near2(c, m.x, m.y) < CAMP * CAMP)) camps.push({ x: m.x, y: m.y, n: 1, value: STILL, yards: 0, digs: [] });
      if (intel.since(away.x, away.y) === Infinity) camps.push({ x: away.x, y: away.y, n: 1, value: PRESUMED, yards: 1, digs: [] });
    }
    this.camps = camps;
    if (!this.foe.prime) this.lair = intel.lair(null, camps);

    // Wrecks by squares of the map, eight tiles a side.
    const cell = 8 * TILE, wide = Math.ceil(this.world.map.worldW / cell), heaps = new Map();
    for (const k of this.world.wrecks) {
      const key = Math.floor(k.y / cell) * wide + Math.floor(k.x / cell);
      let h = heaps.get(key);
      if (!h) heaps.set(key, h = { x: k.x, y: k.y, n: 0, alloy: 0 });
      h.n++;
      h.x += (k.x - h.x) / h.n;
      h.y += (k.y - h.y) / h.n;
      h.alloy += k.alloy;
    }
    this.heaps = [...heaps.values()].filter((h) => h.alloy >= 20).sort((a, b) => b.alloy - a.alloy);
  }

  // --- who is strong where ---

  /** The enemy's strength within `r` of a place, turrets and Prime included, and whoever may still be there or is on the radar. */
  theirs(x, y, r) {
    let sum = this.strength(this.foe, x, y, r);
    for (const u of this.about) if (near2(u, x, y) < r * r) sum += faded(u);
    for (const m of this.movers) if (near2(m, x, y) < r * r) sum += this.each;
    return sum;
  }

  ours(x, y, r) {
    return this.strength(this.me, x, y, r);
  }

  strength(side, x, y, r) {
    let sum = 0;
    for (const u of side.fighters) if (near2(u, x, y) < r * r) sum += worth(u);
    for (const b of side.guns) if (near2(b, x, y) < r * r) sum += worth(b);
    if (side.prime && near2(side.prime, x, y) < r * r) sum += worth(side.prime);
    return sum;
  }

  /** What an attack on a place would meet: its turrets, and the enemy's fighters, those far off counting for less, and some of those who may be anywhere. */
  defence(x, y, wary = 1) {
    let sum = 0;
    for (const b of this.foe.guns) if (near2(b, x, y) < 550 * 550) sum += worth(b);
    const add = (u, much) => {
      const d = Math.sqrt(near2(u, x, y));
      sum += wary * much * Math.min(1, Math.max(0.15, 1 - (d - 700) / 2400));
    };
    for (const u of this.foe.fighters) add(u, worth(u));
    for (const u of this.about) add(u, faded(u));
    for (const m of this.movers) add(m, this.each);
    if (this.unplaced > 0) sum += wary * this.unplaced * (this.land.share(x, y) > 0.7 ? IN_BASE : SOMEWHERE);
    const p = this.lair;
    if (p && near2(p, x, y) < 800 * 800) sum += p.id ? worth(p) : PRIME_WORTH;
    return sum;
  }

  /** Is this no place for a builder now? `spare`: how much stronger we want to be than whoever is about. */
  risky(x, y, spare = 1) {
    if (this.mind.ducking?.ring(x, y)) return true;
    if (this.hot.some((h) => near2(h, x, y) < HOT_RANGE * HOT_RANGE)) return true;
    const foes = this.theirs(x, y, 600);
    return foes > 0 && foes * spare > this.ours(x, y, 450) * 0.8;
  }
}
