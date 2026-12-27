// Wrecks: what lies about, who may use it for what, and who goes for which.
//
// A builder reclaims a wreck for its Alloy (construction.js has it at work, and
// economy.js shares the Alloy out). A fighting unit strips one to better its gun:
// that is all in here.
//
// A `reclaim` or `salvage` order is about one wreck, or about all those in a circle
// (`area`). With a circle, `target` is the one the unit is on now, and `assign` finds
// it another when that is gone. A side's units share a circle out among themselves:
// who is on which goes by their orders, so there is nothing else to keep up to date.
//
// Like the orders in answer.js these start without a path, and wait for their turn to
// get one if they need it: `goal` is the tile to make for, `lost` says one is needed.

import { TILE, TICK_RATE } from './constants.js';
import { UNIT_DEFS, SALVAGE } from './defs.js';
import { groundZ } from './map.js';
import { beginLeg } from './movement.js';
import { lookAgain } from './repath.js';
import { defOf, edgeDist2, letGo, onWrecks, wallMargin } from './common.js';

const CELL = 128;       // of the grid the wrecks are filed in, world units
const BIGGEST = 2;      // no rubble reaches further than this from its middle, in tiles
const TOUCH = 2;        // a unit this close to a wreck, edge to edge, is touching it...
const TOUCHING = 5;     // ...and still is this close, if somebody jostles it
const STAND_BACK = 120; // nobody comes closer than this to a wreck that a friend is stripping already
const DONE = 1 - 1e-9;  // near enough: many small steps don't add up to exactly 1
const NOTHING = 1e-9;   // Alloy: what rounding can leave in an empty wreck

export class Wreckage {
  constructor(world) {
    this.world = world;
    this.byId = new Map();
    this.cw = Math.ceil(world.map.worldW / CELL);
    this.ch = Math.ceil(world.map.worldH / CELL);
    this.cells = new Array(this.cw * this.ch).fill(null); // lists of wrecks, by where their middles are
    this.nextId = 1;
    this.changed = false;  // has one gone since everybody was last seen to?
    this.claims = null;    // by side: { reclaim, salvage }, each wreck id -> how many are on it. Worked out when needed
    this.none = new Map(); // circle -> the sorts of unit there's no wreck in it for just now
  }

  // --- what there is ---

  /** Something has died. Nothing is left of what had no Alloy in it: a building hardly begun. */
  add(wreck) {
    if (!(wreck.alloy > 0)) return;
    const k = { id: this.nextId++, ...wreck, full: wreck.alloy, seenBy: this.world.sight.own(wreck.team) }; // others when they see it (sight.js)
    this.world.wrecks.push(k);
    this.byId.set(k.id, k);
    (this.cells[this.cellAt(k)] ??= []).push(k);
  }

  /** Used up. */
  remove(k) {
    const { wrecks } = this.world, here = this.cells[this.cellAt(k)];
    wrecks.splice(wrecks.indexOf(k), 1);
    here.splice(here.indexOf(k), 1);
    this.byId.delete(k.id);
    this.changed = true;
  }

  col(x) { return Math.min(this.cw - 1, Math.max(0, Math.floor(x / CELL))); }
  row(y) { return Math.min(this.ch - 1, Math.max(0, Math.floor(y / CELL))); }
  cellAt({ x, y }) { return this.row(y) * this.cw + this.col(x); }

  /** The wrecks with their middles in a rectangle that `fits` agrees to, in id order. */
  within(x0, y0, x1, y1, fits) {
    const out = [];
    for (let j = this.row(y0); j <= this.row(y1); j++) {
      for (let i = this.col(x0); i <= this.col(x1); i++) {
        for (const k of this.cells[j * this.cw + i] ?? []) if (fits(k)) out.push(k);
      }
    }
    return out.sort((a, b) => a.id - b.id);
  }

  inCircle(area) {
    const { x, y, r } = area;
    return this.within(x - r, y - r, x + r, y + r, (k) => covers(area, k));
  }

  /** What lies on a rectangle of tiles: units whose middle is on it, and rubble with any part on it. */
  under(tx, ty, w, h) {
    const x0 = tx * TILE, y0 = ty * TILE, x1 = (tx + w) * TILE, y1 = (ty + h) * TILE, far = BIGGEST * TILE;
    return this.within(x0 - far, y0 - far, x1 + far, y1 + far, (k) => {
      const hx = ((k.w ?? 0) * TILE) / 2, hy = ((k.h ?? 0) * TILE) / 2;
      if (hx) return k.x + hx > x0 && k.x - hx < x1 && k.y + hy > y0 && k.y - hy < y1;
      return k.x >= x0 && k.x < x1 && k.y >= y0 && k.y < y1;
    });
  }

  // --- who can do what ---

  /** Can a unit do this at all? */
  able(u, kind) {
    const def = UNIT_DEFS[u.type];
    return kind === 'reclaim' ? !!def.builds : !!def.weapon && u.marks < SALVAGE.marks;
  }

  /** What stops a unit bettering its gun with this wreck, or ''. */
  whyNotSalvage(u, k) {
    const def = UNIT_DEFS[u.type];
    if (!def.weapon) return 'noGun';
    if (!defOf(k).weapon) return 'unarmed';
    if (k.alloy < SALVAGE.share * def.wreck) return 'small';
    return u.marks >= SALVAGE.marks ? 'marks' : '';
  }

  /** Is a wreck any use to a unit, for this? Not if its side has never seen it. */
  useful(u, kind, k) {
    return (k.seenBy & (1 << u.team)) !== 0 && (kind === 'reclaim' || !this.whyNotSalvage(u, k));
  }

  /**
   * The tile to make for to get at a wreck, or -1 if there is no way to. Mostly the
   * wreck's own. If a unit can't go there (it's up a cliff, in the water, or under a
   * building): the nearest one from which it can reach it all the same.
   */
  wayTo(u, kind, k) {
    const def = UNIT_DEFS[u.type], grid = this.world.grids[def.cls], here = grid.compAt(u.x, u.y);
    if (here < 0) return -1;
    const tile = (o) => Math.floor(o.y / TILE) * grid.W + Math.floor(o.x / TILE);
    if (grid.compAt(k.x, k.y) === here) return tile(k);
    const reach = kind === 'reclaim' ? def.buildRange : def.radius + TOUCH, m = wallMargin(def);
    if (edgeDist2(k, u.x, u.y) <= reach * reach) return tile(u);
    const far = reach + (k.w ? BIGGEST * TILE : UNIT_DEFS[k.type].radius);
    let best = -1, bestD = Infinity;
    for (let ty = Math.max(0, Math.floor((k.y - far) / TILE)); ty <= Math.min(grid.H - 1, Math.floor((k.y + far) / TILE)); ty++) {
      for (let tx = Math.max(0, Math.floor((k.x - far) / TILE)); tx <= Math.min(grid.W - 1, Math.floor((k.x + far) / TILE)); tx++) {
        if (grid.comp[ty * grid.W + tx] !== here) continue;
        // As close as it can stand on this tile.
        const x = Math.min((tx + 1) * TILE - m, Math.max(tx * TILE + m, k.x)), y = Math.min((ty + 1) * TILE - m, Math.max(ty * TILE + m, k.y));
        if (edgeDist2(k, x, y) > reach * reach) continue;
        const d = (x - k.x) * (x - k.x) + (y - k.y) * (y - k.y);
        if (d < bestD) {
          bestD = d;
          best = ty * grid.W + tx;
        }
      }
    }
    return best;
  }

  // --- who goes for which ---

  /** Everybody with one of these orders has a wreck to go for, or goes on to the next order. */
  assign() {
    this.changed = false;
    this.forget();
    for (const u of this.world.entities) if (u.orders.length && onWrecks(u.orders[0])) this.aim(u);
  }

  /** One unit: is the wreck it's after still there, still any use, and can it still get there? If not, which next? */
  aim(u) {
    const w = this.world, grid = w.grids[UNIT_DEFS[u.type].cls];
    for (let o = u.orders[0]; o && onWrecks(o); o = u.orders[0]) {
      const k = this.byId.get(o.target);
      if (k && this.useful(u, o.kind, k)) {
        if (o.goal >= 0 && o.seen === grid.version) return;
        // Its turn has just come, or something has been built or lost since: is there a way?
        const goal = this.wayTo(u, o.kind, k);
        if (goal >= 0) {
          o.goal = goal;
          o.seen = grid.version;
          if (o.field) o.lost = true;
          lookAgain(w, u);
          return;
        }
        if (o.area) o.passed.push(k.id);
      }
      if (k) this.forget(); // free for somebody else
      o.target = 0;
      if (o.area && this.choose(u, o)) return;
      w.mover.nextOrder(u);
      if (u.orders.length && u.orders[0].target) this.claims = null; // it may be on another now
    }
  }

  /**
   * The next wreck in a circle for one unit: the nearest that is any use to it and that
   * nobody else of its side is on. A builder with none left to itself helps with the nearest
   * that others are reclaiming. False if there is none.
   */
  choose(u, o) {
    const { area, kind, passed } = o, w = this.world;
    if (!this.able(u, kind)) return false;
    const { reclaim, salvage } = this.claimed()[u.team];
    const grid = w.grids[UNIT_DEFS[u.type].cls], sort = `${kind} ${u.type} ${grid.compAt(u.x, u.y)}`;
    const good = (k) => !passed.includes(k.id) && this.useful(u, kind, k) && this.wayTo(u, kind, k) >= 0;
    let k = null;
    // If there was nothing for the last one of its sort, there's nothing for this one.
    if (!this.none.get(area)?.has(sort)) {
      k = this.nearest(u, area, (c) => !reclaim.has(c.id) && !salvage.has(c.id) && good(c));
      if (!k && !passed.length) this.none.set(area, (this.none.get(area) ?? new Set()).add(sort));
    }
    if (!k && kind === 'reclaim') {
      const best = nearer(u);
      for (const id of reclaim.keys()) {
        const c = this.byId.get(id);
        if (c && covers(area, c) && !salvage.has(id) && best.beats(c) && good(c)) best.take(c);
      }
      k = best.k;
    }
    if (!k) return false;
    Object.assign(o, { target: k.id, x: k.x, y: k.y, field: null, lost: false, goal: this.wayTo(u, kind, k), seen: grid.version });
    count(this.claims[u.team][kind], k.id);
    beginLeg(u, w.tick);
    return true;
  }

  /** The wreck in a circle nearest a unit that `ok` agrees to, looking further and further out from it. */
  nearest(u, area, ok) {
    const { x, y, r } = area, cx = this.col(u.x), cy = this.row(u.y);
    const x0 = this.col(x - r), x1 = this.col(x + r), y0 = this.row(y - r), y1 = this.row(y + r);
    const last = Math.max(Math.abs(cx - x0), Math.abs(cx - x1), Math.abs(cy - y0), Math.abs(cy - y1));
    const best = nearer(u);
    for (let ring = 0; ring <= last; ring++) {
      // Nothing in this ring of cells or beyond is closer than this.
      if (best.k && best.d < (ring - 1) * CELL * ((ring - 1) * CELL)) break;
      for (let j = Math.max(y0, cy - ring); j <= Math.min(y1, cy + ring); j++) {
        const step = ring === 0 || j === cy - ring || j === cy + ring ? 1 : 2 * ring;
        for (let i = cx - ring; i <= cx + ring; i += step) {
          if (i < x0 || i > x1) continue;
          const cell = this.cells[j * this.cw + i];
          if (cell) for (const k of cell) if (best.beats(k) && covers(area, k) && ok(k)) best.take(k);
        }
      }
    }
    return best.k;
  }

  /** Who is on what, by side. */
  claimed() {
    if (this.claims) return this.claims;
    this.claims = this.world.econ.map(() => ({ reclaim: new Map(), salvage: new Map() }));
    for (const u of this.world.entities) {
      // Behind a Surge Shot, or a step aside, it's still on it.
      const o = u.orders.find((q) => q.kind !== 'surge' && !q.exact);
      if (!o) continue;
      if (onWrecks(o) && o.target) count(this.claims[u.team][o.kind], o.target);
      else if (u.wreck) count(this.claims[u.team].reclaim, u.wreck); // clearing a building site
    }
    return this.claims;
  }

  forget() {
    this.claims = null;
    this.none.clear();
  }

  /** A unit is getting no nearer to its wreck: leave that one, for another in its circle or for good. */
  passOver(u) {
    const o = u.orders[0];
    if (!o.area) {
      this.world.mover.nextOrder(u);
      return;
    }
    o.passed.push(o.target);
    o.target = 0; // assign finds it another before anybody moves again
    o.x = o.area.x;
    o.y = o.area.y;
  }

  // --- stripping one ---

  /**
   * One tick of a salvage order: is the unit touching its wreck, and standing still? Then
   * it's at work, and from the next tick on it holds its fire and the time counts (combat has
   * had its turn in this one). Returns true once it's done.
   *
   * Others sent to the same one wait a little way off while a friend is at it. All crowding
   * in, they would shove each other off it for ever. If he's killed, they go on.
   */
  strip(u) {
    const order = u.orders[0], k = this.byId.get(order.target), { radius } = UNIT_DEFS[u.type];
    u.building = 0;
    u.task = u.wreck ? 'salvage' : '';
    u.halt = false;
    const reach = radius + (u.wreck ? TOUCHING : TOUCH), back = radius + STAND_BACK;
    u.wasHalted = !!k && edgeDist2(k, u.x, u.y) <= reach * reach;
    if (!u.wasHalted) {
      letGo(u);
      u.halt = !!k && edgeDist2(k, u.x, u.y) <= back * back &&
        this.world.entities.some((o) => o.wreck === k.id && o.task === 'salvage' && o.team === u.team);
      return false;
    }
    u.halt = true;
    if (u.speed > 0) return false; // still pulling up
    if (!u.wreck) {
      u.wreck = k.id;
      u.task = 'salvage';
      return false;
    }
    u.strip = Math.min(1, u.strip + 1 / (SALVAGE.time * TICK_RATE));
    return u.strip >= DONE;
  }

  /** These have just finished: a better gun for each, and the wreck is gone. Two at one wreck draw lots, whoever they are. */
  reward(units) {
    const w = this.world, byWreck = new Map();
    for (const u of units) byWreck.set(u.wreck, [...(byWreck.get(u.wreck) ?? []), u]);
    for (const [id, at] of byWreck) {
      const u = at.length > 1 ? w.rng.pick(at) : at[0], k = this.byId.get(id);
      u.marks++;
      w.count(u.team, 'marks');
      w.events.push({ type: 'salvaged', id, by: u.id, team: u.team, marks: u.marks, x: k.x, y: k.y, z: groundZ(w.map, k.x, k.y) });
      this.remove(k);
    }
  }

  /** After a tick's reclaiming: wrecks with nothing left in them are gone. `digs` as in economy.js. */
  clearEmpty(digs) {
    const w = this.world;
    for (const { by, k } of digs) {
      if (k.alloy > NOTHING || !this.byId.has(k.id)) continue;
      k.alloy = 0;
      w.events.push({ type: 'reclaimed', id: k.id, by: by.id, team: by.team, x: k.x, y: k.y, z: groundZ(w.map, k.x, k.y) });
      this.remove(k);
    }
  }

  /** If any wreck went this tick, whoever was at it or on the way there sees what's next. */
  moveOn() {
    if (!this.changed) return;
    for (const u of this.world.entities) if (u.wreck && !this.byId.has(u.wreck)) letGo(u);
    this.assign();
  }
}

/** Is a wreck's middle in a circle? */
const covers = ({ x, y, r }, k) => (k.x - x) * (k.x - x) + (k.y - y) * (k.y - y) <= r * r;

const count = (map, id) => map.set(id, (map.get(id) ?? 0) + 1);

/** Keeps the wreck nearest a unit; as near: the lower id. */
function nearer(u) {
  const dist = (k) => (k.x - u.x) * (k.x - u.x) + (k.y - u.y) * (k.y - u.y);
  return {
    k: null,
    d: Infinity,
    beats(k) {
      const d = dist(k);
      return d < this.d || (d === this.d && k.id < this.k.id);
    },
    take(k) {
      this.k = k;
      this.d = dist(k);
    },
  };
}
