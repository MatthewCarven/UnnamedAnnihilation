// What the opponent makes of the enemy in the fog: whom it has seen, where they were and how long ago,
// what's moving on its radar, where the Prime may be, and which parts of the map nobody has looked at lately.
// It has no more to go on than a player has: `world` here is the world as its side knows it (sim/sight.js).
// Without fog all of this stays empty, and what it sees is all there is.
//
// Buildings aren't here: the world as a side knows it has those it remembers.

import { TILE, TICK_RATE } from '../sim/constants.js';
import { UNIT_DEFS } from '../sim/defs.js';
import { near2 } from './view.js';

const seconds = (s) => s * TICK_RATE;
const THERE = seconds(45);      // somebody who has gone into the dark is taken to be about where he was for so long
const FRESH = seconds(60);      // and counts in full for so long...
const FORGET = seconds(300);    // ...then less and less, until he's forgotten
const LEAST = 0.3;              // what he still counts for just before that
const MISSED = 0.35;            // and so much less if we've just had a look at their base and he wasn't there: most likely he's dead
const MOVED = 8;                // a mark on the radar that has gone further than this between two looks is on the move
const MOVING = seconds(6);      // and has been, until it stands still for this long
const SETTLED = seconds(20);    // a mark that hasn't moved for this long is most likely a building
export const MARK = 110;        // what a mark counts for, in Alloy, when there's nothing better to go by
const SHUN = 350;               // so far round it nobody else goes to look either
const CELL = 4;                 // the map in squares of so many tiles, for when each was last looked at
export const STALE = seconds(90); // a place nobody has looked at for this long may have changed
const EQUALS = 0.75;            // until it knows better, the enemy has this share of the army it has itself
const BLIND = seconds(150);     // it takes this long without a look at their base to know nothing any more

export class Intel {
  constructor(mind) {
    this.mind = mind;
    this.gone = new Map();      // enemy units not in sight: id -> { ...as last seen, at, placed, weight }
    this.marks = new Map();     // blips: id -> { x, y, since, movedAt }
    this.prime = null;          // where the enemy's Prime was last seen: { x, y, at }, or null once it's known to have left
    const { W, H } = mind.world.map;
    this.cw = Math.ceil(W / CELL);
    this.ch = Math.ceil(H / CELL);
    this.looked = new Int32Array(this.cw * this.ch).fill(-1); // when each square was last in sight, or -1
    this.scares = [];           // where scouts were driven off: { x, y, until }
  }

  get world() {
    return this.mind.world;
  }

  get fog() {
    return !!this.world.fog;
  }

  /** Every tick: whoever was seen to die is off the list. */
  note() {
    if (!this.gone.size && !this.prime) return;
    const { sight, events } = this.world;
    for (const e of events) if (e.type === 'death' && this.gone.has(e.id) && sight.sees(this.mind.team, e.x, e.y)) this.gone.delete(e.id);
  }

  /** At every look, with the enemy's units in sight. */
  look(seen) {
    if (!this.fog) return;
    const { world: w, mind: { team } } = this, now = w.tick;
    for (const u of seen) {
      if (u.type === 'prime') this.prime = { x: u.x, y: u.y, at: now };
      else if (!UNIT_DEFS[u.type].builds) this.gone.set(u.id, { id: u.id, type: u.type, kind: 'unit', team: u.team, x: u.x, y: u.y, hp: u.hp, marks: u.marks, dead: false, at: now, placed: true, weight: 1 });
    }
    const there = MISSED + (1 - MISSED) * this.dark();
    for (const [id, u] of this.gone) {
      const age = now - u.at;
      if (age > FORGET) this.gone.delete(id);
      u.weight = age < FRESH ? 1 : 1 - ((1 - LEAST) * (age - FRESH)) / (FORGET - FRESH);
      if (age && (age > THERE || w.sight.sees(team, u.x, u.y))) u.placed = false;
      if (!u.placed) u.weight *= there;
    }
    if (this.prime && this.prime.at < now && w.sight.sees(team, this.prime.x, this.prime.y)) this.prime = null;

    for (const { id, x, y } of w.blips) {
      const m = this.marks.get(id);
      if (!m) this.marks.set(id, { x, y, since: now, movedAt: -1e9, at: now });
      else {
        if ((m.x - x) * (m.x - x) + (m.y - y) * (m.y - y) > MOVED * MOVED) m.movedAt = now;
        Object.assign(m, { x, y, at: now });
      }
    }
    for (const [id, m] of this.marks) if (m.at < now) this.marks.delete(id);

    const { W, H } = w.map, { looked, cw } = this;
    for (let i = 0; i < looked.length; i++) {
      const tx = Math.min(W - 1, (i % cw) * CELL + CELL / 2), ty = Math.min(H - 1, Math.floor(i / cw) * CELL + CELL / 2);
      if (w.fog[ty * W + tx] > 0) looked[i] = now;
    }
  }

  /** Not there for a while: a scout was driven off, or didn't come back. */
  shun({ x, y }, until) {
    this.scares = this.scares.filter((s) => s.until > this.world.tick);
    this.scares.push({ x, y, until });
  }

  shunned(p) {
    return this.scares.some((s) => s.until > this.world.tick && near2(s, p.x, p.y) < SHUN * SHUN);
  }

  /** Enemy units out of sight whose place we can guess at. */
  about() {
    return [...this.gone.values()].filter((u) => u.placed && u.at < this.world.tick);
  }

  /** Marks on the radar that are on the move: somebody, there's no telling who. */
  movers() {
    const { tick } = this.world;
    return [...this.marks.values()].filter((m) => tick - m.movedAt < MOVING);
  }

  /** And those that have stood still for as long as we've known of them. */
  still() {
    const { tick } = this.world;
    return [...this.marks.values()].filter((m) => m.movedAt < 0 && tick - m.since > SETTLED);
  }

  /** How long ago somebody looked at a place, in ticks; Infinity if nobody ever did. */
  since(x, y) {
    if (!this.fog) return 0;
    const cx = Math.min(this.cw - 1, Math.max(0, Math.floor(x / (CELL * TILE)))), cy = Math.min(this.ch - 1, Math.max(0, Math.floor(y / (CELL * TILE))));
    const at = this.looked[cy * this.cw + cx];
    return at < 0 ? Infinity : this.world.tick - at;
  }

  /**
   * The strength of the enemy's army, as far as one can say: `known`, what we've seen of it, and more for
   * what we may not have, the longer it is since anybody had a look at their base. `mine` is our own.
   */
  guess(known, mine) {
    if (!this.fog) return known;
    return Math.max(known, known + (EQUALS * mine - known) * this.dark());
  }

  /** How little we know of their base: 0 with somebody looking at it now, 1 when nobody has for long. */
  dark() {
    const { away } = this.mind.land;
    return Math.min(1, this.since(away.x, away.y) / BLIND);
  }

  /**
   * Where the enemy's Prime most likely is, { x, y }: in sight, where it was last seen, at their start, by one of their
   * buildings, or wherever nobody has looked for the longest time.
   */
  lair(prime, camps) {
    if (prime) return prime;
    if (!this.fog) return null;
    if (this.prime) return this.prime;
    const { land } = this.mind, places = [land.away, ...camps, ...land.deposits.filter((d) => d.away < d.home).map((d) => d.p)];
    const spot = places.find((p) => this.since(p.x, p.y) > STALE);
    return spot ? { x: spot.x, y: spot.y } : this.darkest();
  }

  /** The middle of the square we can walk to that nobody has seen for the longest time. */
  darkest() {
    const { land } = this.mind, size = CELL * TILE;
    let best = null, bestAt = Infinity, bestD = Infinity;
    for (let i = 0; i < this.looked.length; i++) {
      const x = ((i % this.cw) + 0.5) * size, y = (Math.floor(i / this.cw) + 0.5) * size, at = this.looked[i];
      if (at > bestAt || x >= land.W * TILE || y >= land.H * TILE) continue;
      const d = land.distance(x, y, 'away');
      if (d === Infinity || (at === bestAt && d >= bestD)) continue;
      best = { x, y };
      bestAt = at;
      bestD = d;
    }
    return best ?? { x: land.away.x, y: land.away.y };
  }
}
