// Warnings: something of the player's is being hit where they aren't looking. It says what,
// and where: a banner with a key to go there, a sound, and a ring on the minimap.
//
// Health is compared from one tick to the next rather than counting hits, so blasts and
// splashes count too. A fight going on in one place is one warning, not one every few seconds;
// trouble somewhere new gets its own once the last has been read. The Prime is a matter apart:
// it never has to wait for the others, and it's said even in plain view when it's badly hurt.
// So is a dome that breaks, and a Rift vent lost; and that somebody is at one, once each time they come.

import { BUILDING_DEFS, MISSILE_DEFS, UNIT_DEFS, WEAPONS } from '../sim/defs.js';
import { PLAYER_TEAM } from './selection.js';

const GAP_MS = 8000;           // between one warning and the next
const SAME_PLACE = 700;        // world units: hits this close to the last warning are the same fight...
const SAME_FIGHT_MS = 5000;    // ...while they come at least this often...
const REMIND_MS = 40000;       // ...and only now and then does it get said again
const PRIME_GAP_MS = 12000;
const BADLY_HURT = 0.35;       // share of its health at which the Prime's own warning comes
const HURT_MS = 2500;          // how long after a hit the Prime counts as under attack
export const SHOW_MS = 7000;   // how long the banner and the ring stay

export class Alerts {
  /** onWarn({ text, x, y, id, prime, at }) */
  constructor(onWarn) {
    this.onWarn = onWarn;
    this.reset();
  }

  reset() {
    this.health = new Map();   // id -> health after the last tick
    this.last = null;          // the last warning, for the key that goes there
    this.at = -1e9;            // when that was, in ms of play (as all times here)
    this.spot = null;          // the last ordinary one: { x, y, at, seen: when anything there was last hit }
    this.primeAt = -1e9;
    this.primeHitAt = -1e9;
    this.wasBad = false;
    this.troubled = new Set(); // Rift vents we've said there's an enemy at
    this.warned = 0;
  }

  /** Is the Prime being hit just now? */
  primeUnderFire(clock) {
    return clock - this.primeHitAt < HURT_MS;
  }

  /** After every tick. clock: ms of play so far. */
  look(world, camera, clock) {
    if (world.over) return;
    const hit = [], own = world.events.filter((e) => e.type === 'hit' && e.team === PLAYER_TEAM && WEAPONS[e.weapon].hurtsFriends);
    const down = world.events.filter((e) => e.type === 'landed' && e.team === PLAYER_TEAM), near = (o, e, r) => Math.hypot(o.x - e.x, o.y - e.y) < r + 60;
    const byUs = (o) => own.some((e) => near(o, e, WEAPONS[e.weapon].splash)) || down.some((e) => near(o, e, MISSILE_DEFS.sunfall.splash)); // your own Surge Shot isn't news, nor your own Sunfall
    for (const list of [world.entities, world.buildings]) {
      for (const o of list) {
        if (o.team !== PLAYER_TEAM) continue;
        const was = this.health.get(o.id);
        if (was !== undefined && o.hp < was - 1e-6 && !byUs(o)) hit.push({ o, x: o.x, y: o.y, type: o.type, building: o.kind === 'building', gone: false });
        this.health.set(o.id, o.hp);
      }
    }
    for (const e of world.events) {
      if ((e.type !== 'death' && e.type !== 'collapse') || e.team !== PLAYER_TEAM) continue;
      this.health.delete(e.id);
      if (!byUs(e)) hit.push({ o: null, x: e.x, y: e.y, type: e.unit ?? e.building, building: e.type === 'collapse', gone: true });
    }
    this.lookAtVents(world, camera, clock);
    for (const e of world.events) if (e.type === 'domeDown' && e.team === PLAYER_TEAM && !this.inView(camera, e)) this.warn('A dome is broken', { o: world.byId.get(e.id), x: e.x, y: e.y }, clock);
    if (!hit.length) return;
    const prime = hit.find((h) => h.type === 'prime' && !h.gone);
    if (prime) this.lookAtPrime(prime.o, camera, clock);
    if (this.spot && hit.some((h) => this.near(h))) {
      if (clock - this.spot.seen > SAME_FIGHT_MS) this.spot.at = -1e9; // it had gone quiet: this is a new one
      this.spot.seen = clock;
    }
    const news = hit.filter((h) => h.type !== 'prime' && !this.inView(camera, h) && !(this.near(h) && clock - this.spot.at < REMIND_MS));
    if (!news.length || clock - this.at < GAP_MS) return;
    const weight = (h) => (h.building ? 4 : UNIT_DEFS[h.type].builds ? 2 : 0) + (h.gone ? 1 : 0);
    const h = news.reduce((a, b) => (weight(b) > weight(a) ? b : a));
    const name = (BUILDING_DEFS[h.type] ?? UNIT_DEFS[h.type]).name;
    this.spot = { x: h.x, y: h.y, at: clock, seen: clock };
    this.warn(`${name} ${h.gone ? 'lost' : 'under attack'}`, h, clock);
  }

  lookAtVents(world, camera, clock) {
    for (const r of world.rifts.list) {
      const lost = world.events.some((e) => e.type === 'taken' && e.rift === r.id && e.from === PLAYER_TEAM);
      if (lost) this.warn('Rift vent lost', { o: null, x: r.x, y: r.y }, clock);
      if (lost || r.quiet || r.holder !== PLAYER_TEAM) this.troubled.delete(r.id);
      else if (!this.troubled.has(r.id) && (this.inView(camera, r) || clock - this.at >= GAP_MS)) {
        this.troubled.add(r.id);
        if (!this.inView(camera, r)) this.warn('Enemies at your Rift vent', { o: null, x: r.x, y: r.y }, clock);
      }
    }
  }

  lookAtPrime(u, camera, clock) {
    this.primeHitAt = clock;
    const share = u.hp / UNIT_DEFS[u.type].hp, bad = share < BADLY_HURT;
    const first = bad && !this.wasBad;
    this.wasBad = bad || (this.wasBad && share < BADLY_HURT + 0.15); // mended a little and hit again isn't news either
    if (!first && (this.inView(camera, u) || clock - this.primeAt < PRIME_GAP_MS)) return;
    this.primeAt = clock;
    this.warn(bad ? 'Your Prime is badly hurt' : 'Your Prime is under attack', { o: u, x: u.x, y: u.y }, clock, true);
  }

  warn(text, { o, x, y }, clock, prime = false) {
    this.at = clock;
    this.last = { text, x, y, id: o?.id ?? 0, prime, at: clock };
    this.warned++;
    this.onWarn(this.last);
  }

  /** Something that has a banner of its own (hud.js): only the key that goes there needs to know. */
  mind({ x, y }, clock) {
    this.last = { text: '', x, y, id: 0, prime: true, at: clock, seen: true };
  }

  near(h) {
    return !!this.spot && Math.hypot(h.x - this.spot.x, h.y - this.spot.y) < SAME_PLACE;
  }

  inView(cam, { x, y }) {
    const p = cam.worldToScreen(x, y);
    return p.x >= 0 && p.y >= 0 && p.x <= cam.viewW && p.y <= cam.viewH;
  }

  /** Where the last warning was about: where that thing is now, if it's still there. Null if there hasn't been one. */
  place(world) {
    if (!this.last) return null;
    const { x, y } = world.byId.get(this.last.id) ?? this.last;
    return { x, y };
  }
}
