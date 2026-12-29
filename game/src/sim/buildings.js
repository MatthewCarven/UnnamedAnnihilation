// What stands on which tile: where a building may go, the building objects
// themselves, and which neighbours help which.
//
// Buildings sit on whole tiles, so an array of "whose tile is this" answers
// most questions without searching a list.

import { TILE, SEA_LEVEL } from './constants.js';
import { BUILDING_DEFS, BUILD_SLOPE, NEIGHBOUR_RULES, UNIT_DEFS, CLASS_NAMES, MOVE_CLASSES } from './defs.js';
import { groundZ } from './map.js';
import { finished, wallMargin } from './common.js';
import { atan2 } from './fmath.js';

const SNAP_TILES = 3;            // an Extractor jumps to a deposit, and a Geothermal Tap to a vent, this close to the cursor
const DEPOSIT = 1, RIFT = 2, VENT = 3;
const NEEDS = { deposit: 'Needs an Alloy deposit', vent: 'Needs a geothermal vent', rift: 'Needs a Rift vent' };

// A side's starting base: a small cluster behind its start, [type, tiles right,
// tiles down] from the Bot Yard's corner, and this many Extractors.
const BASE_CLUSTER = [['botYard', 0, 0], ['solar', 4, 0], ['battery', 4, 2], ['solar', -2, 0]];
const BASE_EXTRACTORS = 2;
const BASE_BEHIND = 5.5;         // tiles from the start, away from the map centre
const BASE_SEARCH = 16;          // how far round there to look for room
// Its guns: [type, tiles to the right] of the way from the start to the middle of the map.
const BASE_GUNS = [['pulseTower', -3], ['spinnerPost', 3]];
const GUNS_AHEAD = 7;            // tiles in front of the start (on awkward ground, at least half that)
const DOORWAY = 3;               // tiles they keep away from a factory's exit strip
const SPOT_SEARCH = 12;          // tiles to look for somewhere to stand

export class Plots {
  constructor(world) {
    this.world = world;
    const { W, H } = world.map;
    this.W = W;
    this.H = H;
    this.owner = new Int32Array(W * H);   // id of the building on each tile, 0 for none
    this.strips = new Uint8Array(W * H);  // how many factories need this tile kept clear
    this.feature = new Uint8Array(W * H); // what the map has here
    this.markFeatures(world.map.deposits, DEPOSIT);
    this.markFeatures(world.map.rifts, RIFT);
    this.markFeatures(world.map.vents, VENT);
  }

  /** The Rift vent at the exact centre of the map lies on a corner, so it takes all four tiles. */
  markFeatures(list, kind) {
    for (const p of list) {
      for (let y = Math.floor(p.ty); y <= Math.ceil(p.ty); y++) {
        for (let x = Math.floor(p.tx); x <= Math.ceil(p.tx); x++) this.feature[y * this.W + x] = kind;
      }
    }
  }

  inMap(tx, ty) {
    return tx >= 0 && ty >= 0 && tx < this.W && ty < this.H;
  }

  /** Id of the building on a tile, 0 for none (or off the map). */
  at(tx, ty) {
    return this.inMap(tx, ty) ? this.owner[ty * this.W + tx] : 0;
  }

  // --- where a building may go ---

  /** The footprint's top-left tile for a cursor at a world point. `team`: whose, for what may replace a building of its own. */
  footprintAt(type, x, y, team = -1) {
    const def = BUILDING_DEFS[type];
    const fit = (tx, ty) => ({
      tx: Math.min(this.W - def.w, Math.max(0, tx)),
      ty: Math.min(this.H - def.h, Math.max(0, ty)),
    });
    const plain = fit(Math.round(x / TILE - def.w / 2), Math.round(y / TILE - def.h / 2));
    if (!def.on) return plain;

    // Of every way to cover a deposit (or vent) in reach: one that's allowed, then the nearest. What goes on a Rift vent sits in the middle of it.
    let best = plain, bestOk = false, bestD = Infinity;
    for (const p of this.sources(def)) {
      const px = p.x - x, py = p.y - y;
      if (px * px + py * py > (SNAP_TILES * TILE) * (SNAP_TILES * TILE)) continue;
      for (let ty = Math.ceil(p.ty) - def.h + 1; ty <= p.ty; ty++) {
        for (let tx = Math.ceil(p.tx) - def.w + 1; tx <= p.tx; tx++) {
          const at = fit(tx, ty);
          const middle = def.on === 'rift', cx = (at.tx + def.w / 2) * TILE - (middle ? p.x : x), cy = (at.ty + def.h / 2) * TILE - (middle ? p.y : y);
          const d = cx * cx + cy * cy, ok = this.canPlace(type, at.tx, at.ty, team).ok;
          if (ok === bestOk ? d < bestD : ok) {
            best = at;
            bestOk = ok;
            bestD = d;
          }
        }
      }
    }
    return best;
  }

  /**
   * May a building go here? `tiles` has a yes or no for every tile of the
   * footprint, row by row; `strip` the same for its exit strip (empty if it has
   * none); `why` is the first thing wrong, in words for the player. `old` is the
   * building of this team's own that would make way for it, or null. An enemy building this team
   * knows nothing of is no obstacle, unless it's asked how things `truly` are.
   */
  canPlace(type, tx, ty, team = -1, truly = false) {
    const def = BUILDING_DEFS[type];
    if (!def || !Number.isInteger(tx) || !Number.isInteger(ty)) return { ok: false, why: 'No such building', tiles: [], strip: [], old: null };
    const tiles = [], strip = [], old = this.makesWay(type, tx, ty, team);
    let why = '';
    const under = def.on && this.sourceUnder(def, tx, ty);
    if (def.on && !under) why = NEEDS[def.on];
    else if (def.on === 'rift' && team >= 0 && this.world.rifts.at(under).holder !== team) why = 'Take the Rift vent first, by keeping units beside it for 10 seconds';
    const bare = why !== '';
    for (let y = ty; y < ty + def.h; y++) {
      for (let x = tx; x < tx + def.w; x++) {
        const wrong = this.tileTrouble(x, y, def.on, old, truly ? -1 : team);
        tiles.push(!wrong && !bare);
        why ||= wrong;
      }
    }
    if (def.exit) {
      const e = def.exit;
      for (let y = ty + e.dy; y < ty + e.dy + e.h; y++) {
        for (let x = tx + e.dx; x < tx + e.dx + e.w; x++) {
          const clear = this.inMap(x, y) && !this.taken(x, y, truly ? -1 : team) && this.world.grids.vehicle.ground[y * this.W + x] === 1;
          strip.push(clear);
          if (!clear) why ||= 'No clear way out of the factory';
        }
      }
    }
    return { ok: why === '', why, tiles, strip, old };
  }

  /** The finished building of this team's own that one of this type may replace, if it stands in exactly this place; or null. */
  makesWay(type, tx, ty, team) {
    const { replaces } = BUILDING_DEFS[type], id = replaces ? this.at(tx, ty) : 0, b = id ? this.world.byId.get(id) : null;
    return b && b.type === replaces && b.team === team && b.tx === tx && b.ty === ty && finished(b) ? b : null;
  }

  /** Is there a building on this tile, as far as this team knows? (-1: is there one?) */
  taken(x, y, team) {
    const id = this.at(x, y);
    if (!id || team < 0) return id !== 0;
    const b = this.world.byId.get(id); // none: `known` (sight.js) goes by what a side remembers
    return !b || (b.knownTo & (1 << team)) !== 0;
  }

  /** What stops a building using this tile, or ''. `on`: what it is meant to cover, if anything. `old`: a building that makes way for it. `team`: see `taken`. */
  tileTrouble(x, y, on, old = null, team = -1) {
    if (!this.inMap(x, y)) return 'Off the map';
    const { map } = this.world, i = y * this.W + x;
    if (this.owner[i] !== old?.id && this.taken(x, y, team)) return 'Something is built there';
    if (this.strips[i]) return 'In the way of a factory';
    if (map.heights[i] < SEA_LEVEL) return 'Under water';
    if (map.slope[i] > BUILD_SLOPE) return 'Too steep';
    switch (this.feature[i]) {
      case DEPOSIT: return on === 'deposit' ? '' : 'Only an Extractor goes on a deposit';
      case RIFT: return on === 'rift' ? '' : 'Only an Isotope Tap goes on a Rift vent';
      case VENT: return on === 'vent' ? '' : 'Only a Geothermal Tap goes on a geothermal vent';
      default: return '';
    }
  }

  /** The places a building of this kind has to cover one of. */
  sources(def) {
    const { deposits, vents, rifts } = this.world.map;
    return { deposit: deposits, vent: vents, rift: rifts }[def.on];
  }

  /** The one a footprint covers, all four tiles of it for the Rift vent in the middle of the map (the richest, for deposits), or null. */
  sourceUnder(def, tx, ty) {
    let best = null;
    for (const p of this.sources(def)) {
      if (p.tx < tx || p.ty < ty || Math.ceil(p.tx) >= tx + def.w || Math.ceil(p.ty) >= ty + def.h) continue;
      if (!best || p.richness > best.richness) best = p;
    }
    return best;
  }

  /** This side's own unfinished building of this type in exactly this place, or null. */
  sameSite(team, type, tx, ty) {
    const id = this.at(tx, ty), b = id ? this.world.byId.get(id) : null;
    return b && b.team === team && b.type === type && b.tx === tx && b.ty === ty && !finished(b) ? b : null;
  }

  /** Units standing on a rectangle of tiles, or too close to it to be left outside. */
  unitsOn(tx, ty, w, h) {
    const x0 = tx * TILE, y0 = ty * TILE, x1 = (tx + w) * TILE, y1 = (ty + h) * TILE;
    return this.world.entities.filter((u) => {
      const m = wallMargin(UNIT_DEFS[u.type]);
      return u.x > x0 - m && u.x < x1 + m && u.y > y0 - m && u.y < y1 + m;
    });
  }

  /** The building within `m` of a point, or null: is something standing there, or as good as? */
  crowding(x, y, m) {
    for (const [dx, dy] of [[0, 0], [-m, 0], [m, 0], [0, -m], [0, m]]) {
      const id = this.at(Math.floor((x + dx) / TILE), Math.floor((y + dy) / TILE));
      if (id) return this.world.byId.get(id);
    }
    return null;
  }

  /**
   * Somewhere a unit can walk to and stand just off a rectangle of tiles, as
   * near the point (x, y) as may be. Null if there's nowhere close.
   */
  spotBeside(u, tx, ty, w, h, x, y) {
    const def = UNIT_DEFS[u.type], grid = this.world.grids[def.cls];
    const here = grid.compAt(u.x, u.y), off = def.radius + 2, m = wallMargin(def);
    const away = (px, py) => (px - x) * (px - x) + (py - y) * (py - y);
    const sides = [[tx * TILE - off, y], [(tx + w) * TILE + off, y], [x, ty * TILE - off], [x, (ty + h) * TILE + off]]
      .map(([px, py], k) => ({ x: px, y: py, k, d: away(px, py) }))
      .sort((a, b) => a.d - b.d || a.k - b.k);
    for (const s of sides) if (grid.compAt(s.x, s.y) === here && grid.roomAt(s.x, s.y, m)) return { x: s.x, y: s.y };
    // Hemmed in: the nearest open tile, looking further and further round the outside.
    for (let r = 1; r <= SPOT_SEARCH; r++) {
      let best = null, bestD = Infinity;
      for (let cy = ty - r; cy < ty + h + r; cy++) {
        for (let cx = tx - r; cx < tx + w + r; cx++) {
          if (cy !== ty - r && cy !== ty + h + r - 1 && cx !== tx - r && cx !== tx + w + r - 1) continue;
          if (!grid.ok(cx, cy) || grid.comp[cy * this.W + cx] !== here) continue;
          const px = (cx + 0.5) * TILE, py = (cy + 0.5) * TILE, d = away(px, py);
          if (d < bestD) {
            bestD = d;
            best = { x: px, y: py };
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  // --- putting buildings up and taking them down ---

  /** Put a building on its tiles. No rules here: the caller has checked, or knows better. */
  raise(type, team, tx, ty, built) {
    const w = this.world, def = BUILDING_DEFS[type];
    if (!def) throw new Error(`unknown building type ${type}`);
    if (!this.inMap(tx, ty) || !this.inMap(tx + def.w - 1, ty + def.h - 1)) throw new Error(`${type} at ${tx},${ty} is off the map`);
    const x = (tx + def.w / 2) * TILE, y = (ty + def.h / 2) * TILE;
    const deposit = def.on === 'deposit' ? this.sourceUnder(def, tx, ty) : null;
    const b = {
      id: w.nextId++, kind: 'building', type, team, tx, ty, w: def.w, h: def.h,
      x, y, z: this.baseHeight(def, tx, ty),
      hp: def.hp, built, dmgIn: 0, dead: false,
      effort: 0,            // work rate of the builders on it this tick, whatever they are doing to it
      richness: deposit ? deposit.richness : 0, // Extractors: how good the deposit is
      links: [], bonus: {},
      queue: [], progress: 0, working: false,
      rally: { x, y },
      seenBy: w.sight.own(team), blipTo: 0, knownTo: w.sight.own(team), exposed: 0, // who sees it: sight.js
    };
    if (def.weapon) {
      // A turret: the same as on a unit (see spawnUnit). It starts out facing the middle of
      // the map, and a plain gun has its first shot still to load.
      b.angle = atan2(w.map.worldH / 2 - y, w.map.worldW / 2 - x);
      b.turret = b.prevTurret = b.angle;
      b.target = b.scanAt = 0;
      b.cool = def.weapon.rotary ? 0 : def.weapon.reloadT;
      b.spin = b.heat = b.vent = b.fired = 0;
      b.fireAt = null; // what it has been told to shoot: { target, x, y, z }, target 0 for a spot on the ground
      b.holdFire = false; // told to shoot nothing but that
    }
    if (def.turns) b.off = false; // switched off by the player (Synthesizers; missing in saves from before there was a switch)
    if (def.loads) b.stock = 0; // missiles it has ready (missiles.js)
    if (def.shield) {
      b.shield = 0;       // the strength of its dome: it has to fill up before there is one
      b.domed = false;
    }
    if (def.exit) {
      // Just past the strip, unless that is off the map.
      const e = def.exit;
      b.rally.x = Math.min(w.map.worldW - 1, (tx + e.dx + e.w / 2) * TILE);
      b.rally.y = Math.min(w.map.worldH - 1, (ty + e.dy + e.h + 1.5) * TILE);
    }
    this.eachTile(b, (i) => {
      if (this.owner[i]) throw new Error(`${type} at ${tx},${ty} is on top of another building`);
    });
    this.eachTile(b, (i) => { this.owner[i] = b.id; });
    this.markStrip(b, 1);
    this.block(b, true);
    w.buildings.push(b);
    w.byId.set(b.id, b);
    this.relink();
    return b;
  }

  /** Buildings that have just come down give their tiles back. */
  clear(gone) {
    const w = this.world;
    for (const b of gone) {
      this.eachTile(b, (i) => { this.owner[i] = 0; });
      this.markStrip(b, -1);
      this.block(b, false);
      w.byId.delete(b.id);
    }
    w.buildings = w.buildings.filter((b) => !b.dead);
    this.relink();
  }

  /** Its tiles are no longer to be walked on, or are again: but for whoever steps over such things. */
  block(b, on) {
    const { role } = BUILDING_DEFS[b.type];
    for (const cls of CLASS_NAMES) if (!MOVE_CLASSES[cls].over.includes(role)) this.world.grids[cls].block(b.tx, b.ty, b.w, b.h, on);
  }

  eachTile(b, fn) {
    for (let y = b.ty; y < b.ty + b.h; y++) for (let x = b.tx; x < b.tx + b.w; x++) fn(y * this.W + x);
  }

  /** Claim (+1) or give up (-1) a factory's exit strip. */
  markStrip(b, by) {
    const e = BUILDING_DEFS[b.type].exit;
    if (!e) return;
    for (let y = b.ty + e.dy; y < b.ty + e.dy + e.h; y++) {
      for (let x = b.tx + e.dx; x < b.tx + e.dx + e.w; x++) if (this.inMap(x, y)) this.strips[y * this.W + x] += by;
    }
  }

  /** Buildings are levelled up to the highest ground under them, so none is half buried. */
  baseHeight(def, tx, ty) {
    let z = 0;
    for (let y = 0; y <= def.h * 2; y++) {
      for (let x = 0; x <= def.w * 2; x++) z = Math.max(z, groundZ(this.world.map, (tx + x / 2) * TILE, (ty + y / 2) * TILE));
    }
    return z;
  }

  // --- neighbours ---

  /** Ids of the buildings sharing an edge with a rectangle of tiles, lowest first. Corners don't count. */
  touching(tx, ty, w, h) {
    const ids = [];
    const look = (x, y) => {
      const id = this.at(x, y);
      if (id && !ids.includes(id)) ids.push(id);
    };
    for (let x = tx; x < tx + w; x++) {
      look(x, ty - 1);
      look(x, ty + h);
    }
    for (let y = ty; y < ty + h; y++) {
      look(tx - 1, y);
      look(tx + w, y);
    }
    return ids.sort((a, b) => a - b);
  }

  /**
   * Work out every building's helpers and bonus afresh. It goes by what stands
   * where and nothing else, so neither the order things were built in nor
   * another bonus can make a difference.
   */
  relink() {
    const { buildings, byId } = this.world;
    for (const b of buildings) {
      b.links = [];
      b.bonus = {};
      if (!finished(b)) continue;
      const near = this.touching(b.tx, b.ty, b.w, b.h).map((id) => byId.get(id)).filter((o) => o.team === b.team && finished(o));
      for (const rule of NEIGHBOUR_RULES) {
        if (rule.taker !== BUILDING_DEFS[b.type].role) continue;
        const givers = near.filter((o) => BUILDING_DEFS[o.type].role === rule.giver).slice(0, rule.cap);
        for (const o of givers) b.links.push({ id: o.id, rule: rule.key });
        if (givers.length) b.bonus[rule.key] = bonusOf(rule, givers.length);
      }
    }
  }

  /** The links a building here would make with finished neighbours, leaving out any past a cap. */
  neighbourPreview(team, type, tx, ty) {
    const def = BUILDING_DEFS[type], out = [];
    if (!def) return out;
    const near = this.touching(tx, ty, def.w, def.h).map((id) => this.world.byId.get(id)).filter((o) => o.team === team && finished(o));
    for (const rule of NEIGHBOUR_RULES) {
      let had = 0;
      for (const o of near) {
        const role = BUILDING_DEFS[o.type].role;
        if (rule.giver === def.role && rule.taker === role && o.links.filter((l) => l.rule === rule.key).length < rule.cap) {
          out.push({ from: 'new', to: 'old', id: o.id, rule: rule.key, step: rule.step });
        }
        if (rule.giver === role && rule.taker === def.role && had < rule.cap) {
          had++;
          out.push({ from: 'old', to: 'new', id: o.id, rule: rule.key, step: rule.step });
        }
      }
    }
    return out;
  }

  // --- starting bases ---

  /** A small finished base for a team: Extractors on its nearest deposits, two turrets in front of its start, the rest behind. */
  startingBase(team) {
    const { map } = this.world, s = map.starts[team];
    const away = (p) => (p.x - s.x) * (p.x - s.x) + (p.y - s.y) * (p.y - s.y);
    const near = map.deposits.map((p, i) => ({ p, i, d: away(p) })).sort((a, b) => a.d - b.d || a.i - b.i);
    const def = BUILDING_DEFS.extractor;
    let dug = 0;
    for (const { p } of near) {
      if (dug === BASE_EXTRACTORS) break;
      // Of the ways to cover it, the furthest from the start that's free: the middle stays open.
      const ways = [];
      for (let ty = p.ty - def.h + 1; ty <= p.ty; ty++) {
        for (let tx = p.tx - def.w + 1; tx <= p.tx; tx++) {
          ways.push({ tx, ty, k: ways.length, d: away({ x: (tx + def.w / 2) * TILE, y: (ty + def.h / 2) * TILE }) });
        }
      }
      ways.sort((a, b) => b.d - a.d || a.k - b.k);
      const way = ways.find((c) => this.roomFor([['extractor', 0, 0]], c.tx, c.ty));
      if (!way) continue;
      this.raise('extractor', team, way.tx, way.ty, 1);
      dug++;
    }

    let fx = map.worldW / 2 - s.x, fy = map.worldH / 2 - s.y;
    const len = Math.sqrt(fx * fx + fy * fy) || 1;
    fx /= len;
    fy /= len;
    const ax = s.x / TILE - fx * BASE_BEHIND, ay = s.y / TILE - fy * BASE_BEHIND;
    // All together if there's room; on awkward ground, each wherever it fits.
    if (!this.placeGroup(BASE_CLUSTER, team, ax, ay)) {
      for (const [type] of BASE_CLUSTER) this.placeGroup([[type, 0, 0]], team, ax, ay);
    }
    for (const [type, right] of BASE_GUNS) {
      const { w, h } = BUILDING_DEFS[type], sx = s.x / TILE - w / 2, sy = s.y / TILE - h / 2;
      this.placeGroup([[type, 0, 0]], team, sx + fx * GUNS_AHEAD - fy * right, sy + fy * GUNS_AHEAD + fx * right,
        (tx, ty) => (tx - sx) * fx + (ty - sy) * fy >= GUNS_AHEAD / 2 && !this.nearDoor(tx, ty, w, h));
    }
  }

  /** Is a rectangle of tiles in front of a factory's way out, or close beside it? */
  nearDoor(tx, ty, w, h) {
    for (let y = ty - DOORWAY; y < ty + h + DOORWAY; y++) {
      for (let x = tx - DOORWAY; x < tx + w + DOORWAY; x++) if (this.inMap(x, y) && this.strips[y * this.W + x]) return true;
    }
    return false;
  }

  /** May every piece go here, with nobody standing in the way? */
  roomFor(pieces, tx, ty) {
    return pieces.every(([type, dx, dy]) => this.canPlace(type, tx + dx, ty + dy).ok &&
      !this.unitsOn(tx + dx, ty + dy, BUILDING_DEFS[type].w, BUILDING_DEFS[type].h).length);
  }

  /** Put up a group of finished buildings as near tile (ax, ay) as there's room for, where `fits` agrees. */
  placeGroup(pieces, team, ax, ay, fits = () => true) {
    const spots = [];
    for (let dy = -BASE_SEARCH; dy <= BASE_SEARCH; dy++) {
      for (let dx = -BASE_SEARCH; dx <= BASE_SEARCH; dx++) {
        spots.push({ tx: Math.round(ax) + dx, ty: Math.round(ay) + dy, k: spots.length, d: dx * dx + dy * dy });
      }
    }
    spots.sort((a, b) => a.d - b.d || a.k - b.k);
    const at = spots.find((p) => fits(p.tx, p.ty) && this.roomFor(pieces, p.tx, p.ty));
    if (!at) return false;
    for (const [type, dx, dy] of pieces) this.raise(type, team, at.tx + dx, at.ty + dy, 1);
    return true;
  }
}

/** What so many neighbours are worth, without the dust of adding 0.1 three times. */
const bonusOf = (rule, n) => Math.round(rule.step * n * 1000) / 1000;
