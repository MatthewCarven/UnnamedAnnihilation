// Where buildings go.
//
// Everything stands two tiles from its neighbours, so that units can walk between and one
// blast doesn't take the lot. Generators and Silos may lean against a factory instead,
// for the neighbour bonus. And nothing goes where it would cut the ground round it in two:
// that way a base can't wall itself in, however long the game.

import { TILE } from '../sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS } from '../sim/defs.js';
import { edgeDist2 } from '../sim/common.js';
import { nearestOpen } from './land.js';

const GAP = 2;           // tiles between a building and the next
const TRIES = 8;         // of the best places, look closely at this many
const LEAN_MAX = { generator: 3, silo: 3 }; // as many as a factory gets a bonus from

export class Places {
  constructor(mind) {
    this.mind = mind;
    this.team = mind.team;
    this.land = mind.land;
  }

  get world() {
    return this.mind.world;
  }

  /** The top-left tile for a building near a point, no more than `r` tiles off: { tx, ty }, or null. */
  find(type, at, r, builder) {
    const def = BUILDING_DEFS[type], { W, H, good, turned } = this.land, { plots } = this.world;
    const ax = Math.floor(at.x / TILE - def.w / 2), ay = Math.floor(at.y / TILE - def.h / 2);
    // How many bad tiles, and how many taken ones, there are above and to the left of each tile
    // of the window: then any rectangle can be asked about with four look-ups.
    const pad = GAP + 8, x0 = ax - r - pad, y0 = ay - r - pad, n = 2 * (r + pad) + 1;
    const bad = new Int32Array((n + 1) * (n + 1)), taken = new Int32Array((n + 1) * (n + 1));
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const x = x0 + i, y = y0 + j, on = x >= 0 && y >= 0 && x < W && y < H, k = y * W + x;
        const used = on && (plots.at(x, y) || plots.strips[k]) ? 1 : 0, at1 = (j + 1) * (n + 1) + i + 1;
        bad[at1] = (on && good[k] && !used ? 0 : 1) + bad[at1 - 1] + bad[at1 - n - 1] - bad[at1 - n - 2];
        taken[at1] = used + taken[at1 - 1] + taken[at1 - n - 1] - taken[at1 - n - 2];
      }
    }
    const sum = (t, x, y, w, h) => {
      const i = x - x0, j = y - y0;
      return t[(j + h) * (n + 1) + i + w] - t[j * (n + 1) + i + w] - t[(j + h) * (n + 1) + i] + t[j * (n + 1) + i];
    };
    const spots = [], e = def.exit;
    for (let k = 0; k < (2 * r + 1) * (2 * r + 1); k++) {
      const q = turned ? (2 * r + 1) * (2 * r + 1) - 1 - k : k;
      const tx = ax - r + (q % (2 * r + 1)), ty = ay - r + Math.floor(q / (2 * r + 1));
      const dx = tx - ax, dy = ty - ay, d = dx * dx + dy * dy;
      if (d > r * r || (spots.length === TRIES && d >= spots[TRIES - 1].d)) continue;
      if (sum(bad, tx, ty, def.w, def.h) || sum(taken, tx - GAP, ty - GAP, def.w + 2 * GAP, def.h + 2 * GAP)) continue;
      if (e && sum(taken, tx + e.dx - 1, ty + e.dy, e.w + 2, e.h + GAP + 1)) continue;
      if (spots.length === TRIES) spots.pop();
      let j = spots.length;
      while (j > 0 && spots[j - 1].d > d) j--;
      spots.splice(j, 0, { tx, ty, d });
    }
    return spots.find((s) => this.fits(type, s.tx, s.ty, builder)) ?? null;
  }

  /** A place for something a factory gets a bonus from, against its side: { tx, ty }, or null. */
  leaning(type, yards, builder) {
    const def = BUILDING_DEFS[type], most = LEAN_MAX[def.role];
    if (!most) return null;
    for (const y of yards) {
      const beside = this.world.plots.touching(y.tx, y.ty, y.w, y.h).filter((id) => BUILDING_DEFS[this.world.byId.get(id).type].role === def.role);
      if (beside.length >= most) continue;
      const left = y.tx - def.w, right = y.tx + y.w, up = y.ty - def.h, low = y.ty + y.h - def.h;
      const sides = [[left, y.ty], [right, y.ty], [y.tx, up], [right - def.w, up], [left, low], [right, low]];
      for (const [tx, ty] of sides) {
        if (this.aloof(tx, ty, def, y) && this.fits(type, tx, ty, builder)) return { tx, ty };
      }
    }
    return null;
  }

  /** Is a place two tiles from everything but one factory and what leans on that? */
  aloof(tx, ty, def, yard) {
    const { plots } = this.world, { good, W } = this.land;
    for (let y = ty - GAP; y < ty + def.h + GAP; y++) {
      for (let x = tx - GAP; x < tx + def.w + GAP; x++) {
        const inside = x >= tx && y >= ty && x < tx + def.w && y < ty + def.h;
        if (inside && (!plots.inMap(x, y) || !good[y * W + x])) return false;
        const id = plots.at(x, y);
        if (!id || id === yard.id) continue;
        const o = this.world.byId.get(id);
        if (!plots.touching(o.tx, o.ty, o.w, o.h).includes(yard.id)) return false;
      }
    }
    return true;
  }

  /** The best way to cover a deposit or a vent, or null. A Rift vent has a middle, and that's where a Tap goes. */
  over(type, p, builder) {
    const def = BUILDING_DEFS[type], ways = [];
    if (def.on === 'rift') {
      const at = this.world.footprintAt(type, p.x, p.y, this.team);
      return this.world.canPlace(this.team, type, at.tx, at.ty).ok && this.canReach(type, at.tx, at.ty, builder) ? at : null;
    }
    for (let k = 0; k < def.w * def.h; k++) {
      const q = this.land.turned ? def.w * def.h - 1 - k : k;
      const tx = p.tx - (q % def.w), ty = p.ty - Math.floor(q / def.w);
      if (!this.world.canPlace(this.team, type, tx, ty).ok) continue;
      // Clear of its neighbours if it can be, and never where it would shut something in if there's another way.
      const crowd = this.world.plots.touching(tx, ty, def.w, def.h).length + (this.cuts(tx, ty, def.w, def.h) ? 10 : 0);
      ways.push({ tx, ty, k, crowd });
    }
    ways.sort((a, b) => a.crowd - b.crowd || a.k - b.k);
    return ways.find((s) => this.canReach(type, s.tx, s.ty, builder)) ?? null;
  }

  /** May it go here, can its builder get at it, and does it leave the ground round it in one piece? */
  fits(type, tx, ty, builder) {
    const { w, h, exit: e } = BUILDING_DEFS[type];
    if (!this.world.canPlace(this.team, type, tx, ty).ok || this.cuts(tx, ty, w, h)) return false;
    if (e) {
      // What it makes has to be able to walk out, and home.
      const { grids } = this.world, { cls } = UNIT_DEFS[BUILDING_DEFS[type].builds[0]];
      const out = grids[cls].compAt((tx + e.dx + e.w / 2) * TILE, (ty + e.dy + e.h + 0.5) * TILE);
      if (out < 0 || out !== this.homeRegion(cls)) return false;
    }
    return this.canReach(type, tx, ty, builder);
  }

  /** The region the base is in, for a movement class; its very middle may be built on. */
  homeRegion(cls) {
    const { home } = this.land, grid = this.world.grids[cls], there = grid.compAt(home.x, home.y);
    return there >= 0 ? there : grid.comp[nearestOpen(grid, home)] ?? -1;
  }

  /** Would a building here cut the ground round it in two? Going once round it, the open tiles must be all in one stretch. */
  cuts(tx, ty, w, h) {
    const ring = [];
    for (let x = tx - 1; x < tx + w; x++) ring.push([x, ty - 1]);
    for (let y = ty - 1; y < ty + h; y++) ring.push([tx + w, y]);
    for (let x = tx + w; x > tx - 1; x--) ring.push([x, ty + h]);
    for (let y = ty + h; y > ty - 1; y--) ring.push([tx - 1, y]);
    for (const grid of [this.world.grids.bot, this.world.grids.vehicle]) {
      let edges = 0;
      for (let k = 0; k < ring.length; k++) {
        const [x, y] = ring[k], [px, py] = ring[(k || ring.length) - 1];
        if (grid.ok(x, y) && !grid.ok(px, py)) edges++;
      }
      if (edges > 1) return true;
    }
    return false;
  }

  /** Can a builder get near enough to work on a building here? */
  canReach(type, tx, ty, builder) {
    if (!builder) return true;
    const def = BUILDING_DEFS[type], { cls, buildRange } = UNIT_DEFS[builder.type], grid = this.world.grids[cls];
    const site = { x: (tx + def.w / 2) * TILE, y: (ty + def.h / 2) * TILE, w: def.w, h: def.h };
    if (edgeDist2(site, builder.x, builder.y) <= buildRange * buildRange) return true;
    const comp = grid.compAt(builder.x, builder.y);
    if (comp < 0) return false;
    const goal = grid.nearestInComp(site.x, site.y, comp);
    if (goal < 0) return false;
    const end = this.land.middle(goal);
    return edgeDist2(site, end.x, end.y) <= buildRange * buildRange;
  }

  /**
   * One of our own buildings that shuts something in: the base from the enemy's, or a unit from the
   * base. Null if every way there was on the bare ground is still there, or it isn't us who's in it.
   */
  inTheWay(units) {
    const { land, world } = this;
    for (const [cls, { home, away }] of Object.entries(land.ways)) {
      if (home.goal < 0) continue;
      const base = land.middle(home.goal);
      const shut = land.linked[cls] ? this.shutting(cls, away, base) : null;
      if (shut) return shut;
      for (const u of units) {
        if (UNIT_DEFS[u.type].cls !== cls || world.grids[cls].compAt(u.x, u.y) < 0) continue;
        const b = this.shutting(cls, home, u);
        if (b) return b;
      }
    }
    return null;
  }

  /** The first of our buildings that cuts the way from a place to where a field leads; null if there's a way round, or the enemy's cut it too. */
  shutting(cls, field, from) {
    const { land, world } = this, { comp } = world.grids[cls], { plots, byId } = world;
    const start = land.tileAt(from.x, from.y), here = comp[start];
    if (field.goal < 0 || here < 0 || !field.reachable(start) || here === comp[field.goal]) return null;
    let last = start, cut = [];
    for (const i of land.walk(field, start)) {
      const x = i % land.W, y = Math.floor(i / land.W), px = last % land.W, py = Math.floor(last / land.W);
      last = i;
      if (comp[i] === here) {
        cut = []; // it can be walked round so far
        continue;
      }
      // Going cornerwise, the two tiles beside the step count as well.
      for (const id of [plots.at(x, y), plots.at(px, y), plots.at(x, py)]) if (id) cut.push(byId.get(id));
      if (comp[i] >= 0) return cut.length && cut.every((b) => b.team === this.team) ? cut[0] : null; // the other side
    }
    return null; // the goal itself is built on, that's all
  }

  /** Points a base grows round. `ahead`, `aside` in tiles: towards the enemy, and to the right of that. */
  from(ahead, aside, p = this.land.home) {
    const { front } = this.land;
    return { x: p.x + (front.x * ahead - front.y * aside) * TILE, y: p.y + (front.y * ahead + front.x * aside) * TILE };
  }
}
