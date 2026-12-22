// Builders and factories at work, one tick at a time, after combat: who is
// standing at which site, what each job would use, and (once the economy has
// said how much of that it can have) how far each one gets.
//
// A builder walks to a `build` order's place like an attacker to its target,
// and stops in range. The site goes up as soon as nobody is standing there, and
// from then on the order is a `help` order: carry on with that building.

import { TILE, TICK_RATE } from './constants.js';
import { BUILDING_DEFS, UNIT_DEFS } from './defs.js';
import { QUARTER_TURN } from './fmath.js';
import { groundZ } from './map.js';
import { finished } from './buildings.js';
import { wallMargin, footprintDist2 } from './movement.js';

const SITE_HEALTH = 0.1;     // share of its health a site has when it's started; the rest comes with the work
const DONE = 1 - 1e-9;       // near enough: hundreds of small steps don't add up to exactly 1
const EXIT_GAP = 2;          // world units between a new bot and whoever is standing on the strip
const RALLY_GAP = 26;        // between the places new bots stop at
const RALLY_RINGS = 6;

/** Health of an undamaged building this far along. */
export const siteHealth = (def, built) => def.hp * (SITE_HEALTH + (1 - SITE_HEALTH) * Math.min(1, built));

export class Construction {
  constructor(world) {
    this.world = world;
  }

  step() {
    const w = this.world, jobs = [];
    for (const b of w.buildings) {
      b.effort = 0;
      b.working = false;
    }
    for (const u of w.entities) if (UNIT_DEFS[u.type].builds) this.tend(u);
    for (const b of w.buildings) {
      const job = finished(b) ? this.factoryJob(b) : this.siteJob(b);
      if (job) jobs.push(job);
    }
    w.economy.step(jobs);
    let done = false;
    for (const j of jobs) {
      if (j.site) done = this.raiseSite(j) || done;
      else j.b.progress = Math.min(1, j.b.progress + j.part * j.rate);
    }
    if (done) w.plots.relink();
    for (const b of w.buildings) if (b.queue.length && b.progress >= DONE) this.release(b);
  }

  // --- builders ---

  /** One builder: is it at its site, and working? Sets u.building, and u.halt while it's in place. */
  tend(u) {
    const w = this.world, def = UNIT_DEFS[u.type];
    u.building = 0;
    if (!w.combat) u.halt = false; // combat clears it otherwise
    for (;;) {
      const order = u.orders[0];
      if (!order || (order.kind !== 'build' && order.kind !== 'help')) return;
      const site = this.siteOf(u, order);
      if (!site) {
        w.mover.nextOrder(u); // finished, gone, or no longer allowed
        continue;
      }
      if (footprintDist2(site, u.x, u.y) > def.buildRange * def.buildRange) return;
      u.halt = true;
      if (u.speed > 0) return; // still pulling up
      if (order.kind === 'build' && !this.start(u, order)) return;
      const b = w.byId.get(order.target);
      u.building = b.id;
      b.effort += def.workRate;
      return;
    }
  }

  /** What a build or help order is about: a building, or the place for one. Null if there's nothing left to do. */
  siteOf(u, order) {
    const w = this.world;
    if (order.kind === 'help') {
      const b = w.byId.get(order.target);
      return b && b.team === u.team && !finished(b) ? b : null;
    }
    // Somebody else on our side may have started this very building.
    const b = w.plots.sameSite(u.team, order.building, order.tx, order.ty);
    if (b) {
      order.kind = 'help';
      order.target = b.id;
      return b;
    }
    if (!w.canPlace(u.team, order.building, order.tx, order.ty).ok) return null;
    const def = BUILDING_DEFS[order.building];
    return { x: order.x, y: order.y, w: def.w, h: def.h };
  }

  /** Start a site if nobody is standing on it. True if it's up. */
  start(u, order) {
    const w = this.world, { building, tx, ty } = order, def = BUILDING_DEFS[building];
    const inTheWay = w.plots.unitsOn(tx, ty, def.w, def.h);
    if (inTheWay.length) {
      if (inTheWay.includes(u)) {
        // The builder itself: out first, then back to this order.
        const to = w.plots.spotBeside(u, tx, ty, def.w, def.h, u.x, u.y);
        const field = to && w.fieldTowards(u, u.x, u.y, to.x, to.y);
        if (field) {
          u.halt = false;
          w.cutIn(u, { kind: 'move', x: to.x, y: to.y, field, target: 0, exact: true });
        }
      }
      this.clearOff(u.team, inTheWay, tx, ty, def.w, def.h);
      return false;
    }
    const b = w.plots.raise(building, u.team, tx, ty, 0);
    b.hp = siteHealth(def, 0);
    order.kind = 'help';
    order.target = b.id;
    w.events.push({ type: 'site', id: b.id, team: b.team, building, x: b.x, y: b.y, z: b.z });
    return true;
  }

  /** Idle units of this side standing on a rectangle of tiles step off it. */
  clearOff(team, units, tx, ty, tw, th) {
    const w = this.world, shared = {};
    for (const u of units) {
      if (u.team !== team || u.orders.length) continue;
      const to = w.plots.spotBeside(u, tx, ty, tw, th, u.x, u.y);
      if (!to) continue;
      // They can all see where they're going, so one field a region does for everybody.
      const { cls } = UNIT_DEFS[u.type], key = `${cls} ${w.grids[cls].compAt(u.x, u.y)}`;
      const field = (shared[key] ??= w.fieldTowards(u, u.x, u.y, to.x, to.y));
      if (field) w.giveOrder(u, { kind: 'move', x: to.x, y: to.y, field, target: 0 }, false);
    }
  }

  // --- jobs: what a tick's work would come to at full speed ---

  siteJob(b) {
    if (!b.effort) return null;
    const def = BUILDING_DEFS[b.type];
    const part = Math.min(1 - b.built, b.effort / (def.work * TICK_RATE));
    return { site: true, b, part, team: b.team, alloy: def.cost.alloy * part, power: def.cost.power * part, rate: 0 };
  }

  factoryJob(b) {
    const def = BUILDING_DEFS[b.type];
    if (!def.builds) return null;
    if (!b.queue.length) b.progress = 0;
    if (!b.queue.length || b.progress >= DONE) return null; // nothing to do, or waiting for room outside
    b.working = true;
    const { cost, work } = UNIT_DEFS[b.queue[0]];
    const part = Math.min(1 - b.progress, def.workRate / (work * TICK_RATE));
    return {
      site: false, b, part, team: b.team, rate: 0,
      alloy: cost.alloy * part * (1 - (b.bonus.factoryAlloy ?? 0)),
      power: cost.power * part * (1 - (b.bonus.factoryPower ?? 0)),
    };
  }

  /** Put a tick's work into a site. True if that finished it. */
  raiseSite({ b, part, rate }) {
    const w = this.world, def = BUILDING_DEFS[b.type];
    const before = siteHealth(def, b.built);
    b.built += part * rate;
    if (b.built >= DONE) b.built = 1;
    b.hp += siteHealth(def, b.built) - before;
    if (!finished(b)) return false;
    if (b.hp > def.hp - 1e-6) b.hp = def.hp; // never been hit: exactly full
    w.events.push({ type: 'built', id: b.id, team: b.team, building: b.type, x: b.x, y: b.y, z: b.z });
    for (const u of w.entities) {
      if (u.building !== b.id) continue;
      u.building = 0;
      w.mover.nextOrder(u);
    }
    return true;
  }

  // --- factories ---

  /** A finished bot steps out onto the strip, if there's room, and heads for the rally point. */
  release(b) {
    const w = this.world, type = b.queue[0], def = UNIT_DEFS[type], e = BUILDING_DEFS[b.type].exit;
    const tx = b.tx + e.dx, ty = b.ty + e.dy;
    const spot = this.exitSpot(tx, ty, e, def);
    if (!spot) {
      b.progress = 1;
      this.clearOff(b.team, w.plots.unitsOn(tx, ty, e.w, e.h), tx, ty, e.w, e.h);
      return;
    }
    b.queue.shift();
    b.progress = 0;
    const u = w.spawnUnit(type, b.team, spot.x, spot.y, QUARTER_TURN);
    w.events.push({ type: 'produced', id: u.id, by: b.id, team: b.team, unit: type, x: u.x, y: u.y, z: groundZ(w.map, u.x, u.y) });
    this.sendToRally(b, u, def);
  }

  /** The first free tile of the strip: nearest the building, middle before the ends. */
  exitSpot(tx, ty, e, def) {
    const w = this.world, grid = w.grids[def.cls];
    const columns = [];
    for (let k = 0; k < e.w; k++) columns.push(k);
    const mid = (e.w - 1) / 2;
    columns.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid) || a - b);
    for (let row = 0; row < e.h; row++) {
      for (const k of columns) {
        const x = (tx + k + 0.5) * TILE, y = (ty + row + 0.5) * TILE;
        if (!grid.roomAt(x, y, wallMargin(def))) continue;
        const taken = w.entities.some((u) => {
          const gap = def.radius + UNIT_DEFS[u.type].radius + EXIT_GAP;
          return (u.x - x) * (u.x - x) + (u.y - y) * (u.y - y) < gap * gap;
        });
        if (!taken) return { x, y };
      }
    }
    return null;
  }

  /** Off to the rally point, or the nearest place round it that nobody else is stopping at. */
  sendToRally(b, u, def) {
    const w = this.world, grid = w.grids[def.cls], m = wallMargin(def);
    const field = w.fieldTowards(u, u.x, u.y, b.rally.x, b.rally.y);
    if (!field) return;
    let { x: gx, y: gy } = b.rally;
    if (grid.compAt(gx, gy) !== grid.compAt(u.x, u.y)) {
      gx = ((field.goal % w.map.W) + 0.5) * TILE;
      gy = (Math.floor(field.goal / w.map.W) + 0.5) * TILE;
    }
    const ends = [];
    for (const o of w.entities) {
      if (o !== u) ends.push(o.orders.length ? o.orders[o.orders.length - 1] : o);
    }
    let x = gx, y = gy;
    const free = (px, py) => {
      if (!grid.roomAt(px, py, m) || !grid.rayClear(gx, gy, px, py)) return false;
      if (w.plots.strips[Math.floor(py / TILE) * w.map.W + Math.floor(px / TILE)]) return false;
      return !ends.some((o) => (o.x - px) * (o.x - px) + (o.y - py) * (o.y - py) < RALLY_GAP * RALLY_GAP * 0.8);
    };
    search:
    for (let r = 0; r <= RALLY_RINGS; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (!free(gx + dx * RALLY_GAP, gy + dy * RALLY_GAP)) continue;
          x = gx + dx * RALLY_GAP;
          y = gy + dy * RALLY_GAP;
          break search;
        }
      }
    }
    w.giveOrder(u, { kind: 'move', x, y, field, target: 0 }, false);
  }
}
