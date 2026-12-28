// Builders and factories at work, one tick at a time, after combat: who is
// standing at which job, what each job would use, and (once the economy has
// said how much of that it can have) how far each one gets.
//
// A builder walks to a `build` order's place like an attacker to its target,
// and stops in range. The site goes up as soon as nobody is standing there, and
// from then on the order is a `help` order.
//
// A `help` order does whatever its target needs just then: carry on with a site,
// repair what is damaged, speed up a factory. So everybody at one target is doing
// the same thing in any one tick, and one number, `effort`, holds what their work
// adds up to. What it needs can change from tick to tick.
//
// Whatever makes missiles (`loads` in defs.js) is a factory too, but keeps what it makes. A Parasol
// sees to it by itself that there's always one on the way until it's full.
//
// A `reclaim` order is the same with a wreck in the place of the site, and so is clearing
// the wrecks off a site before it's started. Fighting units at a wreck are in wrecks.js.

import { TILE, TICK_RATE } from './constants.js';
import { BUILDING_DEFS, UNIT_DEFS, MADE, REPAIR_SHARE, SCRAP_SHARE, GIANT } from './defs.js';
import { QUARTER_TURN } from './fmath.js';
import { groundZ } from './map.js';
import { follow } from './repath.js';
import { defOf, finished, edgeDist2, idle, letGo, standsAt, wallMargin } from './common.js';

const SITE_HEALTH = 0.1;     // share of its health a site has when it's started; the rest comes with the work
const DONE = 1 - 1e-9;       // near enough: hundreds of small steps don't add up to exactly 1
const FOLLOW_IN = 0.7;       // a builder after a unit that walks about gets this far inside its range before it stops
const EXIT_GAP = 2;          // world units between a new bot and whoever is standing on the strip
const RALLY_GAP = 26;        // between the places new bots stop at
const RALLY_RINGS = 6;

/** Is this a builder standing where it means to work, or is working already? */
const atJob = (u) => u.halt && u.speed === 0 && (u.orders[0]?.kind === 'build' || u.orders[0]?.kind === 'help');

/** Health of an undamaged building this far along. */
export const siteHealth = (def, built) => def.hp * (SITE_HEALTH + (1 - SITE_HEALTH) * Math.min(1, built));

export class Construction {
  constructor(world) {
    this.world = world;
    this.digs = []; // this tick: { by, k, spill }, the builders at wrecks (economy.js shares out what they take)
  }

  step() {
    const w = this.world, jobs = [], starts = [], stripped = [];
    this.digs.length = 0;
    this.takeDown();
    for (const b of w.buildings) {
      b.effort = 0;
      b.working = false;
    }
    for (const u of w.entities) u.effort = 0;
    for (const u of w.entities) {
      if (u.orders.length && u.orders[0].kind === 'salvage') {
        if (w.wreckage.strip(u)) stripped.push(u);
      } else if (UNIT_DEFS[u.type].builds) {
        this.tend(u, starts);
      }
    }
    // Two sides may want the same ground, and be done clearing it in the same tick: lots decide who goes first.
    if (starts.some((u) => u.team !== starts[0].team)) {
      const lot = w.econ.map(() => w.rng.next());
      starts.sort((a, b) => lot[a.team] - lot[b.team] || a.id - b.id);
    }
    for (const u of starts) this.tend(u);
    w.wreckage.reward(stripped); // and then there's nothing there to reclaim
    const digs = this.digs.filter((d) => w.wreck(d.k.id));
    const add = (job) => { if (job) jobs.push(job); };
    for (const b of w.buildings) {
      if (!finished(b)) {
        add(this.siteJob(b));
        continue;
      }
      add(this.repairJob(b));
      add(this.factoryJob(b));
    }
    for (const u of w.entities) add(this.repairJob(u));
    w.economy.step(jobs, digs);
    w.wreckage.clearEmpty(digs);

    const done = [];
    let built = false;
    for (const j of jobs) {
      if (j.kind === 'make') j.on.progress = Math.min(1, j.on.progress + j.part * j.rate);
      else if (j.kind === 'repair' ? this.mend(j) : this.raiseSite(j)) done.push(j.on.id);
      if (j.kind === 'build' && finished(j.on)) built = true;
    }
    if (built) w.plots.relink();
    if (done.length) for (const u of w.entities) if (done.includes(u.building)) this.carryOn(u);
    for (const b of w.buildings) if (b.queue.length && b.progress >= DONE) this.release(b);
    w.wreckage.moveOn();
  }

  // --- builders ---

  /** What a builder of this side would do about a unit or a building: 'build', 'repair', 'assist', or '' for nothing. */
  needsHelp(team, id) {
    const o = this.world.byId.get(id);
    if (!o || o.team !== team) return '';
    if (o.kind === 'building' && !finished(o)) return 'build';
    if (o.hp < defOf(o).hp) return 'repair';
    return o.kind === 'building' && (BUILDING_DEFS[o.type].builds || BUILDING_DEFS[o.type].loads) ? 'assist' : '';
  }

  /** What there is still to do about a builder's own help order; '' if it's over. */
  taskOf(u, order) {
    const task = this.needsHelp(u.team, order.target);
    if (order.building) return task === 'build' ? task : ''; // it was an order to put this up, and no more than that
    // Assisting never ends by itself, so it makes way for later orders when there's nothing to make.
    if (task === 'assist' && u.orders.length > 1 && !this.world.byId.get(order.target).queue.length) return '';
    return task;
  }

  /**
   * One builder: is it in place, and working? Sets u.building or u.wreck, and u.task, and u.halt
   * while it's in place. One that could put up its site now goes on the list of `starts` instead,
   * if there is one.
   */
  tend(u, starts = null) {
    const w = this.world, def = UNIT_DEFS[u.type];
    letGo(u);
    u.building = 0;
    u.task = '';
    if (!w.combat) u.halt = false; // combat clears it otherwise
    for (;;) {
      const order = u.orders[0];
      if (!order || (order.kind !== 'build' && order.kind !== 'help' && order.kind !== 'reclaim')) return;
      u.halt = false;
      const digging = order.kind === 'reclaim', site = digging ? w.wreck(order.target) : this.siteOf(u, order);
      if (!site) {
        if (digging) return; // its turn has just come: it gets a wreck before anybody moves (wrecks.js)
        w.mover.nextOrder(u); // finished, gone, or no longer allowed
        continue;
      }
      // A unit may walk off while it's being repaired. Going right up to it before
      // stopping, and staying till it's out of range, beats stopping and starting.
      const patient = !digging && site.kind === 'unit';
      const reach = def.buildRange * (patient && !u.wasHalted ? FOLLOW_IN : 1);
      u.wasHalted = edgeDist2(site, u.x, u.y) <= reach * reach;
      if (!u.wasHalted) {
        if (patient) follow(w, u, order);
        return;
      }
      u.halt = true;
      if (u.speed > 0) return; // still pulling up
      if (digging) {
        this.dig(u, site, false);
        return;
      }
      if (order.kind === 'build') {
        const lying = w.wrecksUnder(order.building, order.tx, order.ty);
        if (lying.length) {
          // All together at one, then the next. A friend stripping one may finish that first.
          const k = lying.find((q) => !w.entities.some((o) => o.wreck === q.id && o.task === 'salvage' && o.team === u.team));
          if (k) this.dig(u, k, true);
          return;
        }
        if (starts) {
          starts.push(u);
          return;
        }
        if (!this.start(u, order)) return;
      }
      const on = w.byId.get(order.target);
      u.building = on.id;
      u.task = this.taskOf(u, order);
      on.effort += def.workRate;
      return;
    }
  }

  /** A builder at a wreck. `spill`: it comes out whether there's room for the Alloy or not. */
  dig(u, k, spill) {
    u.wreck = k.id;
    u.task = 'reclaim';
    this.digs.push({ by: u, k, spill });
  }

  /** Something is finished, or whole again: its builders see what's next, there or in their orders. */
  carryOn(u) {
    u.task = this.taskOf(u, u.orders[0]);
    if (u.task) return;
    u.building = 0;
    this.world.mover.nextOrder(u);
  }

  /** What a build or help order is about: a unit, a building, or the place for one. Null if there's nothing left to do. */
  siteOf(u, order) {
    const w = this.world;
    if (order.kind === 'help') {
      if (!this.taskOf(u, order)) return null;
      const o = w.byId.get(order.target);
      order.x = o.x;
      order.y = o.y;
      return o;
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
    if (!w.plots.canPlace(building, tx, ty, u.team, true).ok) { // there's something they couldn't have known about
      w.mover.nextOrder(u);
      return false;
    }
    const inTheWay = w.plots.unitsOn(tx, ty, def.w, def.h);
    if (inTheWay.length) {
      if (inTheWay.includes(u)) {
        // The builder itself: out first, then back to this order.
        const to = w.plots.spotBeside(u, tx, ty, def.w, def.h, u.x, u.y);
        const field = to && w.fieldTowards(u, u.x, u.y, to.x, to.y);
        if (field) {
          u.halt = u.wasHalted = false;
          w.cutIn(u, { kind: 'move', x: to.x, y: to.y, field, target: 0, exact: true });
        }
      }
      this.clearOff(u.team, inTheWay, tx, ty, def.w, def.h);
      return false;
    }
    const old = w.plots.makesWay(building, tx, ty, u.team);
    if (old) this.bringDown([old]);
    const b = w.plots.raise(building, u.team, tx, ty, 0);
    b.hp = siteHealth(def, 0);
    order.kind = 'help';
    order.target = b.id;
    w.events.push({ type: 'site', id: b.id, team: b.team, building, x: b.x, y: b.y, z: b.z });
    return true;
  }

  /**
   * Idle units of this side standing on a rectangle of tiles step off it. One told to hold goes on
   * holding, there. So do units reclaiming, who might otherwise wait there for room in the store for ever,
   * and builders in place at a job: two on each other's sites would wait for each other for ever.
   */
  clearOff(team, units, tx, ty, tw, th) {
    const w = this.world, shared = {};
    for (const u of units) {
      if (u.team !== team || !(idle(u) || (u.wreck && u.orders[0].kind === 'reclaim') || atJob(u))) continue;
      const to = w.plots.spotBeside(u, tx, ty, tw, th, u.x, u.y);
      if (!to) continue;
      // They can all see where they're going, so one field a region does for everybody.
      const { cls } = UNIT_DEFS[u.type], key = `${cls} ${w.grids[cls].compAt(u.x, u.y)}`;
      const field = (shared[key] ??= w.fieldTowards(u, u.x, u.y, to.x, to.y));
      // One that is off answering fire, or reclaiming, goes on with that afterwards.
      if (field) w.cutIn(u, { kind: 'move', x: to.x, y: to.y, field, target: 0, exact: true });
    }
  }

  // --- jobs: what a tick's work would come to at full speed ---

  siteJob(b) {
    if (!b.effort) return null;
    const def = BUILDING_DEFS[b.type];
    const part = Math.min(1 - b.built, b.effort / (def.work * TICK_RATE));
    return { kind: 'build', on: b, part, team: b.team, alloy: def.cost.alloy * part, power: def.cost.power * part, isotope: def.cost.isotope * part, rate: 0 };
  }

  /** Putting health back: `part` is the share of the whole. Isotope is only for making things. */
  repairJob(o) {
    if (!o.effort) return null;
    const { hp, cost, work } = defOf(o);
    if (o.hp >= hp) return null; // its builders are here for something else
    const part = Math.min(1 - o.hp / hp, o.effort / (work * REPAIR_SHARE * TICK_RATE));
    return { kind: 'repair', on: o, part, team: o.team, alloy: cost.alloy * REPAIR_SHARE * part, power: cost.power * REPAIR_SHARE * part, isotope: 0, rate: 0 };
  }

  factoryJob(b) {
    const def = BUILDING_DEFS[b.type], { loads } = def;
    if (!def.builds && !loads) return null;
    if (loads?.alone && b.stock + b.queue.length < loads.room) b.queue.push(loads.type);
    if (!b.queue.length) b.progress = 0;
    if (!b.queue.length || b.progress >= DONE || (loads && b.stock >= loads.room)) return null; // nothing to do, or waiting for room outside or in
    b.working = true;
    const { cost, work } = MADE[b.queue[0]];
    const helpers = b.hp >= def.hp ? b.effort : 0; // damaged, they are repairing it instead
    const part = Math.min(1 - b.progress, (def.workRate + helpers) / (work * TICK_RATE));
    return {
      kind: 'make', on: b, part, team: b.team, rate: 0,
      alloy: cost.alloy * part * (1 - (b.bonus.factoryAlloy ?? 0)),
      power: cost.power * part * (1 - (b.bonus.factoryPower ?? 0)),
      isotope: cost.isotope * part,
    };
  }

  /** Put a tick's work into a site. True if that finished it. */
  raiseSite({ on: b, part, rate }) {
    const w = this.world, def = BUILDING_DEFS[b.type];
    const before = siteHealth(def, b.built);
    b.built += part * rate;
    if (b.built >= DONE) b.built = 1;
    b.hp += siteHealth(def, b.built) - before;
    if (!finished(b)) return false;
    if (b.hp > def.hp - 1e-6) b.hp = def.hp; // never been hit: exactly full
    w.count(b.team, 'built');
    w.events.push({ type: 'built', id: b.id, team: b.team, building: b.type, x: b.x, y: b.y, z: b.z });
    return true;
  }

  /** Put a tick's repairs into a unit or a building. True if it's whole again. */
  mend({ on: o, part, rate }) {
    const w = this.world, { hp } = defOf(o);
    o.hp += hp * part * rate;
    if (o.hp < hp * DONE) return false;
    o.hp = hp;
    w.events.push({ type: 'repaired', id: o.id, team: o.team, x: o.x, y: o.y, z: o.kind === 'building' ? o.z : groundZ(w.map, o.x, o.y) });
    return true;
  }

  /**
   * Buildings told to come down (world.scrapping) do so quietly, and give back
   * some of their Alloy. This comes after the tick's damage, so one that was
   * shot to pieces first gives nothing, and before anybody works on it again.
   */
  takeDown() {
    this.bringDown(this.world.scrapping);
    this.world.scrapping.length = 0;
  }

  bringDown(list) {
    const w = this.world, gone = [];
    for (const b of list) {
      if (b.dead) continue; // or it was in the list twice
      b.dead = true;
      gone.push(b);
      const def = BUILDING_DEFS[b.type];
      w.econ[b.team].alloy += SCRAP_SHARE * def.cost.alloy * b.built * Math.min(1, b.hp / siteHealth(def, b.built));
      w.events.push({ type: 'scrapped', id: b.id, team: b.team, building: b.type, x: b.x, y: b.y, z: b.z, w: b.w, h: b.h, built: b.built });
    }
    if (gone.length) w.plots.clear(gone);
  }

  // --- factories ---

  /** A finished bot steps out onto the strip, if there's room, and heads for the rally point. A missile stays in. */
  release(b) {
    if (BUILDING_DEFS[b.type].loads) {
      b.queue.shift();
      b.progress = 0;
      b.stock++;
      this.world.events.push({ type: 'loaded', id: b.id, team: b.team, building: b.type, x: b.x, y: b.y });
      return;
    }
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
    w.count(u.team, 'made');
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
    for (let row = def.radius > GIANT ? 1 : 0; row < e.h; row++) { // a giant clears the building it comes out of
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
    // What's wide keeps further off, and so does everybody else from it.
    const ends = [], apart = (r) => (r > GIANT + 8 ? r * r : RALLY_GAP * RALLY_GAP * 0.8), step = def.radius > GIANT ? def.radius * 2 + 8 : RALLY_GAP;
    for (const o of w.entities) {
      if (o !== u) ends.push({ ...standsAt(o), near: apart(UNIT_DEFS[o.type].radius + def.radius) });
    }
    let x = gx, y = gy;
    const free = (px, py) => {
      if (!grid.roomAt(px, py, m) || !grid.rayClear(gx, gy, px, py)) return false;
      if (w.plots.strips[Math.floor(py / TILE) * w.map.W + Math.floor(px / TILE)]) return false;
      return !ends.some((o) => (o.x - px) * (o.x - px) + (o.y - py) * (o.y - py) < o.near);
    };
    search:
    for (let r = 0; r <= RALLY_RINGS; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (!free(gx + dx * step, gy + dy * step)) continue;
          x = gx + dx * step;
          y = gy + dy * step;
          break search;
        }
      }
    }
    w.giveOrder(u, { kind: 'move', x, y, field, target: 0 }, false);
  }
}
