// Fog of war: what each side sees, what it only has on radar, and what it remembers.
//
//   In sight   Everybody sees so far round himself (`sight` in defs.js), except behind hills: from
//              up a hill there's more to see. A side sees what any of its own do.
//   On radar   A Radar Mast notices whoever is in its circle, hills or no hills: that there is
//              somebody, and roughly where, not who. A jammer's own side doesn't show up near it.
//   Exposed    Whoever hits something shows up for a while on the radar of whoever it hurt,
//              if they have any or not. Not beside a jammer.
//   Known      A building that has been seen is remembered as it was, until somebody looks again.
//
// This is all worked out afresh every tick from where everybody stands, between moving and
// shooting, but for what is remembered. Each unit and building carries the answers as one bit
// for each side:
//   seenBy     in sight of that side just now (its own side always sees it)
//   blipTo     on its radar, and not in sight
//   knownTo    buildings: seen by it at one time or another. Wrecks have seenBy, for the same
// Without fog all those bits are always set, and nothing here does anything.
//
// `known(team)` is the world as that side knows it, for the screen and for the opponent.

import { TILE, TICK_RATE } from './constants.js';
import { BUILDING_DEFS, UNIT_DEFS, SITE_SIGHT } from './defs.js';
import { finished } from './common.js';
import { groundZ, tileIndexAt } from './map.js';

const EYE = 8;                       // eyes are so far above the top of a unit or building: only real hills get in the way
const SHOWS = 16;                    // something this tall on a tile is enough to see it
const EXPOSED = 5 * TICK_RATE;       // for how long a hit gives a gun away
const SWEEP = TICK_RATE;             // a blip moves this often
const OPEN = ['taken', 'launch', 'landed', 'intercepted']; // events that nobody can keep to himself: Rift vents and Sunfalls
export const EVERYONE = -1;          // every side's bit

export class Sight {
  constructor(world, fog) {
    this.world = world;
    this.fog = fog;
    const { W, H } = world.map, teams = world.econ.length;
    this.W = W;
    this.H = H;
    this.eyes = new Map();           // id -> { key, team, tiles, at }: what somebody sees from where he stands
    this.counts = [];                // by side: how many of its own see each tile
    this.memory = [];                // by side: enemy buildings out of sight, id -> as it was when last seen
    this.blips = [];                 // by side: id -> { id, x, y }, as the radar last swept them
    for (let t = 0; t < teams; t++) {
      this.counts.push(new Uint16Array(fog ? W * H : 0));
      this.memory.push(new Map());
      this.blips.push(new Map());
    }
    this.views = [];                 // by side: { key, view }, see `known`
    this.rings = new Map();          // radius -> see `ringsFor`
    if (!fog) return;
    this.ground = new Float64Array(W * H);
    for (let i = 0; i < W * H; i++) this.ground[i] = groundZ(world.map, ((i % W) + 0.5) * TILE, (Math.floor(i / W) + 0.5) * TILE);
  }

  /** The bits something of this side starts out with. */
  own(team) {
    return this.fog && !this.world.over ? 1 << team : EVERYONE;
  }

  // --- questions ---

  /** Is a place in sight of a side? */
  sees(team, x, y) {
    if (!this.fog || this.world.over) return true;
    const i = tileIndexAt(this.world.map, x, y);
    return i >= 0 && this.counts[team][i] > 0;
  }

  /** Does a side know where a unit or a building is: does it see it, have it on radar, or remember it? */
  found(team, o) {
    return ((o.seenBy | o.blipTo | (o.knownTo ?? 0)) & (1 << team)) !== 0;
  }

  /** A building a side remembers that has gone since, without its knowing, or null. */
  ghost(team, id) {
    return this.world.byId.has(id) ? null : this.memory[team].get(id) ?? null;
  }

  // --- every tick ---

  step() {
    const w = this.world;
    if (!this.fog) return;
    if (w.over) {
      this.reveal();
      return;
    }
    this.look();
    const teams = this.counts.length;
    const radars = [], jams = [];    // by side: [x, y, reach squared]
    for (let t = 0; t < teams; t++) {
      radars.push([]);
      jams.push([]);
    }
    const tune = (o, def) => {
      if (w.econ[o.team].blackout > 0) return; // no Power for it
      if (def.radar) radars[o.team].push([o.x, o.y, def.radar * def.radar]);
      if (def.jams) jams[o.team].push([o.x, o.y, def.jams * def.jams]);
    };
    for (const u of w.entities) tune(u, UNIT_DEFS[u.type]);
    for (const b of w.buildings) if (finished(b)) tune(b, BUILDING_DEFS[b.type]);

    for (const u of w.entities) {
      const i = tileIndexAt(w.map, u.x, u.y);
      let seen = 1 << u.team, blip = 0;
      for (let t = 0; t < teams; t++) if (this.counts[t][i] > 0) seen |= 1 << t;
      for (let t = 0; t < teams; t++) if (!(seen & (1 << t)) && this.noticed(u, radars[t], jams[u.team])) blip |= 1 << t;
      u.seenBy = seen;
      this.setBlips(u, blip);
    }
    for (const b of w.buildings) {
      let seen = 1 << b.team, blip = 0;
      for (let t = 0; t < teams; t++) if (this.anyTile(this.counts[t], b)) seen |= 1 << t;
      b.knownTo |= seen;
      for (let t = 0; t < teams; t++) {
        const bit = 1 << t;
        if (seen & bit) this.memory[t].delete(b.id);
        else if (b.knownTo & bit) {
          if (!this.memory[t].has(b.id)) this.memory[t].set(b.id, remember(b));
        } else if (this.noticed(b, radars[t], jams[b.team])) blip |= bit;
      }
      b.seenBy = seen;
      this.setBlips(b, blip);
    }
    for (let t = 0; t < teams; t++) {
      // Gone, and now we can see that it is.
      for (const [id, b] of this.memory[t]) if (!w.byId.has(id) && this.anyTile(this.counts[t], b)) this.memory[t].delete(id);
      for (const id of this.blips[t].keys()) if (!w.byId.has(id)) this.blips[t].delete(id);
    }
    for (const k of w.wrecks) {
      const i = tileIndexAt(w.map, k.x, k.y);
      for (let t = 0; t < teams; t++) if (this.counts[t][i] > 0) k.seenBy |= 1 << t;
    }
  }

  /** The game is over: nothing is hidden any more. */
  reveal() {
    const w = this.world;
    for (const o of [...w.entities, ...w.buildings]) {
      o.seenBy = o.knownTo = EVERYONE;
      o.blipTo = 0;
    }
    for (const k of w.wrecks) k.seenBy = EVERYONE;
    for (const list of [this.memory, this.blips]) for (const m of list) m.clear();
  }

  /** On this radar, and not under its own side's jamming? Or has it just given itself away? */
  noticed(o, radars, jams) {
    const within = (list) => {
      for (const [x, y, r2] of list) if ((o.x - x) * (o.x - x) + (o.y - y) * (o.y - y) <= r2) return true;
      return false;
    };
    return (o.exposed > this.world.tick || within(radars)) && !within(jams);
  }

  /** Blips are moved once a second, not all in the same tick. */
  setBlips(o, bits) {
    if (!bits && !o.blipTo) return;
    const sweep = (this.world.tick + o.id) % SWEEP === 0;
    for (let t = 0; t < this.blips.length; t++) {
      if (!(bits & (1 << t))) this.blips[t].delete(o.id);
      else if (sweep || !this.blips[t].has(o.id)) this.blips[t].set(o.id, { id: o.id, x: o.x, y: o.y });
    }
    o.blipTo = bits;
  }

  /** Somebody has been hurt: whoever did it has given itself away. */
  expose(id, team) {
    const o = this.fog ? this.world.byId.get(id) : null;
    if (o && o.team !== team) o.exposed = this.world.tick + EXPOSED;
  }

  anyTile(counts, b) {
    for (let y = b.ty; y < b.ty + b.h; y++) for (let x = b.tx; x < b.tx + b.w; x++) if (counts[y * this.W + x] > 0) return true;
    return false;
  }

  // --- eyes ---

  /** Bring the counts up to date with where everybody is. Only those on another tile than before have to look again. */
  look() {
    const w = this.world, { eyes, W } = this;
    let there = 0;
    const from = (o, key, radius, up) => {
      there++;
      const had = eyes.get(o.id);
      if (had?.key === key) {
        had.at = w.tick;
        return;
      }
      const counts = this.counts[o.team], tiles = this.view(key >> 1, radius, up);
      for (let k = 0; k < tiles.length; k++) counts[tiles[k]]++;
      if (had) this.close(had);
      eyes.set(o.id, { key, team: o.team, tiles, at: w.tick });
    };
    for (const u of w.entities) {
      const def = UNIT_DEFS[u.type];
      from(u, tileIndexAt(w.map, u.x, u.y) * 2, def.sight, def.height);
    }
    for (const b of w.buildings) {
      const def = BUILDING_DEFS[b.type], done = finished(b);
      const i = Math.floor(b.y / TILE) * W + Math.floor(b.x / TILE);
      from(b, i * 2 + (done ? 1 : 0), done ? def.sight : SITE_SIGHT, done ? def.height : 0);
    }
    if (eyes.size === there) return;
    for (const [id, e] of eyes) {
      if (e.at === w.tick) continue;
      this.close(e);
      eyes.delete(id);
    }
  }

  close({ team, tiles }) {
    const counts = this.counts[team];
    for (let k = 0; k < tiles.length; k++) counts[tiles[k]]--;
  }

  /**
   * The tiles in sight from the middle of one, for eyes this far above the ground. Working outwards,
   * ring by ring, each tile has a horizon: the steepest look up it takes to clear the ground on the
   * way there, which it gets from the two tiles before it on the line from the eye.
   */
  view(tile, radius, up) {
    const { W, H, ground } = this, { dx, dy, inv, a, b, share, horizon } = this.ringsFor(radius);
    const cx = tile % W, cy = Math.floor(tile / W), eye = ground[tile] + up + EYE, out = [tile];
    horizon[0] = -1e9;
    for (let k = 1; k < dx.length; k++) {
      const x = cx + dx[k], y = cy + dy[k];
      if (x < 0 || y < 0 || x >= W || y >= H) {
        horizon[k] = 1e9;
        continue;
      }
      const i = y * W + x, h = horizon[a[k]] + (horizon[b[k]] - horizon[a[k]]) * share[k];
      const slope = (ground[i] - eye) * inv[k];
      if (slope + SHOWS * inv[k] >= h) out.push(i);
      horizon[k] = slope > h ? slope : h;
    }
    return Int32Array.from(out);
  }

  /** The tiles within a radius (world units), nearest ring first: steps from the middle, 1 over the distance, and the two tiles before each with the second one's share. */
  ringsFor(radius) {
    const had = this.rings.get(radius);
    if (had) return had;
    const r = radius / TILE, far = Math.floor(r), index = new Map(), cells = [];
    const add = (x, y) => {
      if (x * x + y * y > r * r) return;
      index.set(y * 1000 + x, cells.length);
      cells.push([x, y]);
    };
    for (let ring = 0; ring <= far; ring++) {
      for (let y = -ring; y <= ring; y++) for (let x = -ring; x <= ring; x += Math.abs(y) === ring ? 1 : 2 * ring || 1) add(x, y);
    }
    const n = cells.length, table = {
      dx: new Int32Array(n), dy: new Int32Array(n), inv: new Float64Array(n), a: new Int32Array(n), b: new Int32Array(n), share: new Float64Array(n), horizon: new Float64Array(n),
    };
    cells.forEach(([x, y], k) => {
      table.dx[k] = x;
      table.dy[k] = y;
      if (!k) return;
      table.inv[k] = 1 / (TILE * Math.sqrt(x * x + y * y));
      // One step back along the longer side, and as much of a step along the other as the line takes.
      const ax = Math.abs(x), ay = Math.abs(y), wide = ax >= ay, long = wide ? ax : ay, was = ((wide ? y : x) * (long - 1)) / long;
      const low = Math.floor(was), back = (wide ? x / ax : y / ay) * (long - 1);
      const at = (side) => index.get(wide ? side * 1000 + back : back * 1000 + side);
      table.a[k] = at(low) ?? at(low + 1);
      table.b[k] = at(low + 1) ?? at(low);
      table.share[k] = was - low;
    });
    this.rings.set(radius, table);
    return table;
  }

  // --- what a side knows ---

  /**
   * The world as one side knows it, good until the next tick. It's a world to look at, not to step:
   * units are those in sight, buildings those in sight and those remembered (as they were), wrecks
   * those seen, and shots and events what goes on where the side is looking, or is its own doing.
   * Besides those there's `blips`, [{ id, x, y }]; `distant`, the big guns that can only be heard; and `fog`,
   * how many see each tile, or null. Asked for anything else, it answers as the world does: `missiles` in the air are everybody's to see.
   */
  known(team) {
    const w = this.world;
    if (!this.fog || w.over) return w;
    const key = `${w.tick} ${w.nextId} ${w.wrecks.length}`, had = this.views[team];
    if (had?.key === key) return had.view;
    const view = this.lookAt(team);
    this.views[team] = { key, view };
    return view;
  }

  /** Let go of what `known` has handed out this tick. It makes the same again when asked. */
  forget() {
    this.views = [];
  }

  lookAt(team) {
    const w = this.world, bit = 1 << team, memory = this.memory[team], seen = (o) => (o.seenBy & bit) !== 0;
    const buildings = w.buildings.filter(seen);
    if (memory.size) {
      buildings.push(...memory.values());
      buildings.sort((a, b) => a.id - b.id);
    }
    const ghosts = [...memory.values()].filter((b) => !w.byId.has(b.id)); // gone since, but nobody has told them
    const onTile = (tx, ty) => {
      const id = w.plots.at(tx, ty);
      if (id && get(id)) return id;
      return ghosts.find((b) => tx >= b.tx && ty >= b.ty && tx < b.tx + b.w && ty < b.ty + b.h)?.id ?? 0;
    };
    const get = (id) => {
      const o = w.byId.get(id);
      return o && seen(o) ? o : memory.get(id);
    };
    const mine = (e) => (e.team ?? w.byId.get(e.id)?.team) === team, here = (e) => e.x === undefined || OPEN.includes(e.type) || mine(e) || this.sees(team, e.x, e.y);
    const has = (k) => !!k && seen(k), view = Object.create(w), is = (more) => {
      for (const [name, value] of Object.entries(more)) Object.defineProperty(view, name, { value });
    };
    is({
      entities: w.entities.filter(seen),
      buildings,
      byId: { get, has: (id) => !!get(id) },
      wrecks: w.wrecks.filter(seen),
      shots: w.shots.filter((p) => p.team === team || this.sees(team, p.x, p.y)),
      events: w.events.filter(here),
      distant: w.events.filter((e) => e.type === 'shot' && e.siege && !here(e)),
      blips: [...this.blips[team].values()],
      fog: this.counts[team],
      plots: Object.create(w.plots, { at: { value: onTile } }),
      rifts: Object.create(w.rifts, { list: { value: w.rifts.shown(team, (x, y) => this.sees(team, x, y)) } }),
      wreck: (id) => (has(w.wreck(id)) ? w.wreck(id) : null),
      wrecksIn: (x, y, r) => w.wrecksIn(x, y, r).filter(has),
      wrecksUnder: (type, tx, ty) => w.wrecksUnder(type, tx, ty).filter(has),
      submit: (cmd) => w.submit(cmd),
    });
    return view;
  }

  /** For the checksum: what is remembered, and who has given himself away. All else follows from where everybody is. */
  state(words) {
    if (!this.fog) return;
    for (const m of this.memory) words.push(m.size, ...m.keys());
    for (const o of this.world.entities) if (o.exposed) words.push(o.id, o.exposed);
    for (const o of this.world.buildings) words.push(o.knownTo, o.exposed);
    for (const k of this.world.wrecks) words.push(k.seenBy);
  }
}

/** A building as it was last seen. What it was making, or who was helping whom, can't be told from outside. */
const remember = (b) => ({ ...b, queue: [], links: [], working: false, progress: 0, spin: 0, stale: true });
