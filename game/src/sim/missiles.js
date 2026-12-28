// Sunfalls, the missiles a Sunfall Silo makes, and the interceptors that go up from a Parasol to meet them.
//
// A silo makes missiles like a factory (construction.js) and keeps them: `stock` on the building. A `launch`
// command sends one of them to a spot on the ground, anywhere on the map that isn't too near the silo. From then
// on nothing changes where or when it comes down, and everybody knows both, fog or not: what a Sunfall
// is for is what can't walk away. Guns can't hit one, and a dome doesn't stop it. One that comes down on a dome breaks it.
//
// A Parasol looks after a circle on the ground. It makes interceptors by itself until it's full. When an enemy Sunfall
// is about to come down in the circle, one of them goes up and meets it for certain, and that's the end of both. So a
// Parasol stops as many as it has interceptors for, and the way past it is to send more than that.
//
// Every tick `plan` says which Parasol will see to which missile, the first to land first, so that two of them don't go
// for the same one. The screen asks it too (`held`): "your Parasol has it" is true when it says so.
//
// Blasts land with the tick's other damage, so combat.js calls `step` before it settles that.

import { BUILDING_DEFS, MISSILE_DEFS } from './defs.js';
import { TICK_RATE } from './constants.js';
import { finished } from './common.js';
import { groundZ } from './map.js';

const LOFT = 520;                       // how high one goes, world units...
const LOFT_FAR = 0.16;                  // ...and so much more for each one of the way
const GOES_UP = 8 * TICK_RATE;          // an interceptor starts when there's so long to go until the missile lands
const MEETS = Math.round(1.5 * TICK_RATE); // and meets it this long before that
const CLIMB = 2 * TICK_RATE;            // it needs at least so long for the way up: any later is too late
const GIVEN_AWAY = 15 * TICK_RATE;      // a silo that has launched is on everybody's radar for so long

export class Missiles {
  constructor(world) {
    this.world = world;
    this.list = [];    // on their way, in launching order: { id, team, by, x, y, z, prevX, prevY, prevZ, from, to, at, lands, met }
    this.guards = [];  // interceptors on theirs: { id, team, by, target, x, y, z, prevX, prevY, prevZ, from, to, at, meets }
    this.nextId = 1;
  }

  /** The silo out of a list that would send a missile there: one that has one and isn't too near, the fullest first. Null if none can. */
  siloFor(silos, x, y) {
    let best = null;
    for (const b of silos) {
      if (!b.stock || !finished(b) || !BUILDING_DEFS[b.type].loads.launches) continue;
      const { minRange } = MISSILE_DEFS[BUILDING_DEFS[b.type].loads.type], dx = b.x - x, dy = b.y - y;
      if (dx * dx + dy * dy < minRange * minRange) continue;
      if (!best || b.stock > best.stock || (b.stock === best.stock && b.id < best.id)) best = b;
    }
    return best;
  }

  /** Seconds in the air for a missile from one place to another. */
  flight(x0, y0, x1, y1) {
    const { lift, speed } = MISSILE_DEFS.sunfall, dx = x1 - x0, dy = y1 - y0;
    return lift + Math.sqrt(dx * dx + dy * dy) / speed;
  }

  launch(silos, x, y) {
    const w = this.world, b = this.siloFor(silos, x, y);
    if (!b) return;
    b.stock--;
    b.exposed = w.tick + GIVEN_AWAY;
    const from = { x: b.x, y: b.y, z: b.z + BUILDING_DEFS[b.type].height }, to = { x, y, z: groundZ(w.map, x, y) };
    const m = {
      id: this.nextId++, team: b.team, by: b.id, ...from, prevX: from.x, prevY: from.y, prevZ: from.z,
      from, to, at: w.tick, lands: w.tick + Math.round(this.flight(b.x, b.y, x, y) * TICK_RATE), met: false,
    };
    this.list.push(m);
    w.events.push({ type: 'launch', id: b.id, missile: m.id, team: b.team, x: b.x, y: b.y, z: from.z, tx: x, ty: y, lands: m.lands });
  }

  /**
   * Which Parasol sees to which missile that nobody has gone up for yet, as things stand: a Map of missile -> Parasol. The
   * first to land comes first, and of the Parasols that cover the spot the nearest to it.
   */
  plan() {
    const out = new Map(), used = new Map(), { tick, buildings } = this.world;
    const due = this.list.filter((m) => !m.met && m.lands - tick >= MEETS + CLIMB).sort((a, b) => a.lands - b.lands || a.id - b.id);
    if (!due.length) return out;
    const parasols = buildings.filter((b) => BUILDING_DEFS[b.type].loads?.covers && b.stock && finished(b) && !b.dead);
    for (const m of due) {
      let best = null, near = Infinity;
      for (const b of parasols) {
        const { covers } = BUILDING_DEFS[b.type].loads, dx = b.x - m.to.x, dy = b.y - m.to.y, d2 = dx * dx + dy * dy;
        if (b.team === m.team || d2 > covers * covers || d2 >= near || (used.get(b) ?? 0) >= b.stock) continue;
        best = b;
        near = d2;
      }
      if (!best) continue;
      used.set(best, (used.get(best) ?? 0) + 1);
      out.set(m, best);
    }
    return out;
  }

  /** The ids of the missiles that a side's Parasols will stop, as far as anybody can tell now, or have gone up for already. */
  held(team) {
    const out = new Set();
    for (const g of this.guards) if (g.team === team) out.add(g.target);
    for (const [m, b] of this.plan()) if (b.team === team) out.add(m.id);
    return out;
  }

  /** One tick, once this tick's shots have flown. */
  step() {
    if (!this.list.length) return;
    const w = this.world;
    for (const m of this.list) move(m, wayOf(m, w.tick));
    const stopped = new Set();
    this.guards = this.guards.filter((g) => {
      move(g, riseOf(g, w.tick));
      if (w.tick < g.meets) return true;
      stopped.add(g.target);
      w.events.push({ type: 'intercepted', id: g.by, team: g.team, missile: g.target, x: g.x, y: g.y, z: g.z });
      return false;
    });
    this.list = this.list.filter((m) => {
      if (stopped.has(m.id)) return false;
      if (w.tick < m.lands) return true;
      this.land(m);
      return false;
    });
    for (const [m, b] of this.plan()) if (m.lands - w.tick <= GOES_UP) this.goUp(b, m);
  }

  land({ team, to: { x, y, z } }) {
    const { combat } = this.world, { damage, splash } = MISSILE_DEFS.sunfall;
    for (const b of combat.shields.up) {
      const { radius } = BUILDING_DEFS[b.type].shield, dx = b.x - x, dy = b.y - y;
      if (dx * dx + dy * dy < radius * radius) combat.shields.take(b, b.shield);
    }
    combat.splash(x, y, z, damage, splash, null, -1, null, 0);
    this.world.events.push({ type: 'landed', team, x, y, z });
  }

  goUp(b, m) {
    const w = this.world, from = { x: b.x, y: b.y, z: b.z + BUILDING_DEFS[b.type].height };
    b.stock--;
    m.met = true;
    this.guards.push({
      id: this.nextId++, team: b.team, by: b.id, target: m.id, ...from, prevX: from.x, prevY: from.y, prevZ: from.z,
      from, to: wayOf(m, m.lands - MEETS), at: w.tick, meets: m.lands - MEETS,
    });
    w.events.push({ type: 'guard', id: b.id, team: b.team, x: b.x, y: b.y, z: from.z });
  }

  /** For the checksum. Where they are follows from when they left, and where from and where to. */
  state(words, put) {
    words.push(this.nextId, this.list.length, this.guards.length);
    for (const m of [...this.list, ...this.guards]) {
      words.push(m.id, m.team, m.by, m.at, m.lands ?? m.meets, m.target ?? 0, m.met ? 1 : 0);
      for (const p of [m.from, m.to]) {
        put(p.x);
        put(p.y);
        put(p.z);
      }
    }
  }
}

function move(o, { x, y, z }) {
  o.prevX = o.x;
  o.prevY = o.y;
  o.prevZ = o.z;
  o.x = x;
  o.y = y;
  o.z = z;
}

/** Where a missile is at a given tick: straight up at first, faster and faster along, and down on the spot. */
function wayOf({ from, to, at, lands }, tick) {
  const s = (tick - at) / (lands - at), along = s * s * (2 - s), dx = to.x - from.x, dy = to.y - from.y;
  const loft = LOFT + LOFT_FAR * Math.sqrt(dx * dx + dy * dy);
  return { x: from.x + dx * along, y: from.y + dy * along, z: from.z + (to.z - from.z) * s + loft * 4 * s * (1 - s) };
}

/** And an interceptor: slow at first, and then straight at it. */
function riseOf({ from, to, at, meets }, tick) {
  const s = (tick - at) / (meets - at), k = s * (0.35 + 0.65 * s);
  return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, z: from.z + (to.z - from.z) * k };
}
