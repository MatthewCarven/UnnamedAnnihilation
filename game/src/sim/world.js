// The game world: map, units, buildings, commands and the fixed-rate tick. Nothing here
// knows about the screen. The renderer reads it and interpolates between ticks.
//
// Nothing outside the sim changes units or buildings directly. Players (and later the AI
// and the network) submit commands; the world applies them at the next tick
// boundary and keeps a log, so another world can replay a game exactly.
//
// Commands (plain data; `ids` are the units ordered, `queue` adds to the end of
// their orders instead of replacing them):
//   { type: 'move', team, ids, x, y, queue }        go there, shooting on the way where the gun allows
//   { type: 'attackMove', team, ids, x, y, queue }  go there, stopping to fight whatever comes in range
//   { type: 'attack', team, ids, target, queue }    chase and shoot one enemy unit or building: one they see, have on radar or remember
//   { type: 'stop', team, ids }                     drop all orders, and stay put until the next one
//   { type: 'surge', team, ids, x, y, target, queue }  the special shot, at a spot or (target > 0) a unit
//
//   { type: 'build', team, ids, building, tx, ty, queue }  put up a building with its top-left tile at (tx, ty)
//   { type: 'help', team, ids, target, queue }      do what one of your own units or buildings needs (needsHelp)
//   { type: 'reclaim', team, ids, target, queue }   builders: take the Alloy out of a wreck (`target`, a wreck's id)...
//   { type: 'reclaim', team, ids, x, y, r, queue }  ...or out of every wreck in a circle
//   { type: 'salvage', ... }                        both the same: fighting units strip wrecks to better their guns
// for factories (`ids` are the factories):
//   { type: 'produce', team, ids, unit, count }     1 to 20 more on the queue, or -1 to -20 for the last ones off it
//   { type: 'rally', team, ids, x, y }              where new units go
// for Sunfall Silos, `produce` with 'sunfall' as the unit, and
//   { type: 'launch', team, ids, x, y }             one missile, from one of them, to come down there (missiles.js)
// for turrets (`ids` are the turrets), which otherwise pick for themselves:
//   { type: 'attack', team, ids, target }           this one first, whenever it can be hit
//   { type: 'bombard', team, ids, x, y }            shell a spot on the ground, over and over: artillery only
//   { type: 'stop', team, ids }                     drop that, and pick for yourselves again
//   { type: 'holdFire', team, ids, on }             drop that, and shoot nothing you aren't told to; or no longer so
// for Synthesizers:
//   { type: 'switch', team, ids, on }               off: take no Power and make nothing, until switched on again
// and for any building:
//   { type: 'scrap', team, ids }                    take it down for some of its Alloy
// and for a whole side:
//   { type: 'resign', team }                        give up the game (ending.js)
//
// Each tick leaves `events` behind (shots, hits, deaths, vents, buildings
// started, finished, lost and scrapped, what has been repaired, wrecks used up, Rift vents taken, domes up and down, missiles made, launched, met and landed, and the end)
// for the renderer and the sound. The sim never reads them back.

import { generateMap, mapChecksum, groundZ } from './map.js';
import { Rng, hashWords } from './rng.js';
import { TILE } from './constants.js';
import { UNIT_DEFS, BUILDING_DEFS, BUILDING_TYPES, UNIT_TYPES, MISSILE_TYPES, NEIGHBOUR_RULES, CLASS_NAMES, AREA_MAX, GIANT, makesOf } from './defs.js';
import { atan2 } from './fmath.js';
import { buildClassGrids } from './grid.js';
import { FieldCache } from './flowfield.js';
import { planFormation } from './formation.js';
import { Mover, beginLeg } from './movement.js';
import { Combat } from './combat.js';
import { Plots } from './buildings.js';
import { Economy } from './economy.js';
import { Construction, siteHealth } from './construction.js';
import { keepPaths } from './repath.js';
import { windAt } from './wind.js';
import { Wreckage } from './wrecks.js';
import { Rifts } from './rifts.js';
import { Missiles } from './missiles.js';
import { Ending } from './ending.js';
import { Sight } from './sight.js';
import { idle, onWrecks, ownIdea, wallMargin } from './common.js';

const QUEUE_MAX = 100; // units waiting in one factory

// What each side can start with, laid out from its start towards the map centre:
// [type, world units forward, world units to the right].
const STARTING_FORCES = {
  prime: [['prime', 0, 0]],
  army: [
    ['prime', 0, 0],
    ['highball', -56, -36], ['drumroll', -56, 36],
    ['gadfly', 8, -110], ['gadfly', 8, 110],
    ['stovepipe', 32, -48], ['stovepipe', 32, 48],
    ['trooper', 72, -100], ['chatter', 72, -60], ['trooper', 72, -20],
    ['trooper', 72, 20], ['chatter', 72, 60], ['trooper', 72, 100],
    ['anvil', 118, -92], ['riveter', 118, -46], ['anvil', 118, 0], ['riveter', 118, 46], ['anvil', 118, 92],
  ],
};

// Where a side's extra units stand (`extras`), out of the way of either of those.
const EXTRAS_AT = [[-8, -56], [-8, 56]];

export class World {
  /**
   * map: a ready-made map instead of a generated one. combat: false leaves every
   * gun cold (movement tests). bases: teams that start with a small finished base.
   * startingForces: 'army', 'prime' (just that) or false; true is an army.
   * extras: by team, up to two types of units it starts with on top of that: [['builderBot', 'builderRover']] gives team 0 those.
   * victory: 'prime' and the side that loses its Prime has lost; null and it never ends.
   * fog: each side only sees what's in its sight (sight.js); without it, everybody sees everything.
   */
  constructor({ seed = 1, size = 192, startingForces = 'army', map = null, combat = true, bases = [], extras = [], victory = null, fog = false } = {}) {
    this.seed = seed >>> 0;
    this.map = map ?? generateMap({ seed: this.seed, size });
    this.mapSum = mapChecksum(this.map);
    this.rng = new Rng(this.seed ^ 0x5bd1e995);
    this.tick = 0;
    this.wind = windAt(this.map.wind, this.seed, 0); // the wind's speed now, between map.wind's min and max
    this.nextId = 1;
    this.entities = [];         // every unit, in id order
    this.buildings = [];        // every building, finished or not, in id order (ids are shared with units)
    this.byId = new Map();      // units and buildings: lookups only; never iterated
    this.shots = [];            // in the air, in firing order
    this.nextShotId = 1;
    // What the dead leave, in id order (their own count: they aren't in byId):
    // { id, kind, type, team, x, y, angle, turret, alloy, full, tick }, and w, h, built for a building's rubble.
    // `alloy` is what's left in it, `full` what there was
    this.wrecks = [];
    this.wreckage = new Wreckage(this);
    this.events = [];           // what happened in the last tick, for the renderer and sound
    this.grids = buildClassGrids(this.map);
    this.fields = new FieldCache(this.grids);
    this.mover = new Mover(this);
    this.combat = combat ? new Combat(this) : null;
    this.plots = new Plots(this);
    this.rifts = new Rifts(this); // Rift vents, and who holds them
    this.missiles = new Missiles(this); // Sunfalls in the air, and what goes up to meet them
    this.economy = new Economy(this);
    this.econ = this.economy.teams; // by team: stock, room, rates and shares
    this.over = null;           // how it ended: { winner, beaten, why, tick } (ending.js)
    this.sight = new Sight(this, fog);
    // By team, what it has done so far, until the game is over: units made and lost, buildings finished
    // and lost, marks gained, Alloy come in (all of it), of which out of wrecks, and Isotope.
    this.tally = this.econ.map(() => ({ made: 0, lost: 0, built: 0, fallen: 0, marks: 0, alloy: 0, reclaimed: 0, isotope: 0 }));
    this.construction = new Construction(this);
    this.ending = new Ending(this, victory);
    this.scrapping = [];        // buildings told this tick to come down
    this.pending = [];          // commands waiting for their tick
    this.commandLog = [];       // { tick, cmd } as applied
    this.seq = 0;

    if (startingForces) this.map.starts.forEach((_, team) => this.spawnStartingForce(team, startingForces === true ? 'army' : startingForces));
    extras.forEach((types, team) => this.spawnAround(team, types.map((type, k) => [type, ...EXTRAS_AT[k]])));
    for (const team of bases) this.plots.startingBase(team);
    this.economy.countRoom();
    this.sight.step();
  }

  spawnStartingForce(team, force) {
    this.spawnAround(team, STARTING_FORCES[force]);
  }

  /** Units round a team's start, facing the middle of the map: [type, forward, to the right] each. */
  spawnAround(team, units) {
    const s = this.map.starts[team];
    let fx = this.map.worldW / 2 - s.x, fy = this.map.worldH / 2 - s.y;
    const len = Math.sqrt(fx * fx + fy * fy) || 1;
    fx /= len;
    fy /= len;
    const angle = atan2(fy, fx);
    for (const [type, fwd, right] of units) {
      this.spawnUnit(type, team, s.x + fx * fwd - fy * right, s.y + fy * fwd + fx * right, angle);
    }
  }

  spawnUnit(type, team, x, y, angle = 0) {
    const def = UNIT_DEFS[type];
    if (!def) throw new Error(`unknown unit type ${type}`);
    angle &= 0xffff;
    const u = {
      id: this.nextId++, kind: 'unit', type, team,
      x, y, z: groundZ(this.map, x, y), angle, speed: 0,
      prevX: x, prevY: y, prevAngle: angle,
      orders: [],            // [{ kind, x, y, field, target, seen }]: the first is current. The two a unit
                             // gives itself, answer and return, are described in answer.js; reclaim and salvage in wrecks.js
      hp: def.hp, dmgIn: 0, dead: false,
      turret: angle, prevTurret: angle, // absolute heading, not relative to the hull
      target: 0, scanAt: 0,  // id of what it's shooting at, and when to look again
      cool: 0,               // ticks (at full rate) until it can fire; a gun that needs Power may load slower
      spin: 0, heat: 0, vent: 0, // rotary only: 0..1, 0..1, ticks of venting left
      fired: 0,              // shots so far of a salvo
      charge: 0,             // ticks (with all the Power it needs) until the special is ready
      hold: false,           // told to stop: it stays put until its next order
      building: 0, task: '', // builders: id of the unit or building it's working on right now, and what it's doing
                             // there: 'build', 'repair' or 'assist'. Or 'reclaim' or 'salvage', and then it's at a wreck:
      wreck: 0, strip: 0,    // id of the wreck it's working on right now, and how far it is with stripping it, 0..1
      marks: 0,              // wrecks it has stripped: each makes its shots hit harder
      effort: 0,             // work rate of the builders repairing it this tick
      halt: false, wasHalted: false, face: -1, // combat's say in movement
      seenBy: this.sight.own(team), blipTo: 0, knownTo: 0, exposed: 0, // who sees it: sight.js
      stuckX: x, stuckY: y,
      tgtX: x, tgtY: y,      // steering point
      direct: false, retargetAt: 0, progBest: Infinity, progTick: 0, progMode: -1, unstickUntil: 0,
    };
    this.entities.push(u);
    this.byId.set(u.id, u);
    return u;
  }

  /** Put up a building without asking whether it may go there: for tests and starting bases only. */
  spawnBuilding(type, team, tx, ty, built = 1) {
    const b = this.plots.raise(type, team, tx, ty, built);
    b.hp = siteHealth(BUILDING_DEFS[type], built);
    this.economy.countRoom();
    return b;
  }

  // --- questions the screen asks (none of these change anything) ---

  /** Top-left tile of a building's footprint for a cursor at a world point: { tx, ty }. */
  footprintAt(type, x, y, team) {
    return this.plots.footprintAt(type, x, y, team);
  }

  /** May this building go here? { ok, why, tiles, strip, old }, one yes or no a tile, row by row; `old` is one of your own that makes way for it, or null. */
  canPlace(team, type, tx, ty) {
    return this.plots.canPlace(type, tx, ty, team);
  }

  /** The world as one side knows it: for the screen and the opponent, to look at and nothing more (sight.js). The world itself if there's no fog. */
  known(team) {
    return this.sight.known(team);
  }

  /** Could this turret ever hit what is there: a building by its id, or a spot on the ground? A unit may come in range, so: yes. */
  inReach(b, target, x, y) {
    return !!this.combat && this.combat.inReach(b, target, x, y);
  }

  /** The neighbour bonuses a building here would give and get: [{ from, to, id, rule, step }]. */
  neighbourPreview(team, type, tx, ty) {
    return this.plots.neighbourPreview(team, type, tx, ty);
  }

  /** Power a second a generator is making now, neighbours and wind included. */
  powerOf(b) {
    return this.economy.powerOf(b);
  }

  /** What a builder of this side would do about a unit or building: 'build', 'repair', 'assist' or ''. */
  needsHelp(team, id) {
    return this.construction.needsHelp(team, id);
  }

  /** Add to a side's tally, while the game is on. */
  count(team, what, n = 1) {
    if (!this.over) this.tally[team][what] += n;
  }

  /** A wreck by its id, or null. */
  wreck(id) {
    return this.wreckage.byId.get(id) ?? null;
  }

  /** The wrecks with their middles in a circle, in id order. */
  wrecksIn(x, y, r) {
    return this.wreckage.inCircle({ x, y, r });
  }

  /** The wrecks a building here would have to clear away first, in id order. */
  wrecksUnder(type, tx, ty) {
    const def = BUILDING_DEFS[type];
    return def ? this.wreckage.under(tx, ty, def.w, def.h) : [];
  }

  /**
   * Why a unit can't better its gun with this wreck: 'noGun' (it has none), 'unarmed' (nor had the
   * wreck), 'small' (not enough left in it) or 'marks' (it has them all). '' if it can.
   */
  whyNotSalvage(u, k) {
    return this.wreckage.whyNotSalvage(u, k);
  }

  // --- commands ---

  /** Queue a command for the next tick. The only way the UI changes the world. */
  submit(cmd) {
    return this.schedule(this.tick + 1, cmd);
  }

  /** Queue a command for a given tick (replays, and lockstep later). */
  schedule(tick, cmd) {
    const c = cleanCommand(cmd);
    if (!c || !Number.isInteger(tick)) return false;
    this.pending.push({ tick, seq: this.seq++, cmd: c });
    return true;
  }

  applyCommand(cmd) {
    if (this.over?.beaten.includes(cmd.team)) return;
    if (cmd.type === 'resign') {
      this.ending.resign(cmd.team);
      return;
    }
    const units = [], factories = [], guns = [], silos = [];
    for (const id of cmd.ids) {
      const o = this.byId.get(id);
      if (!o || o.team !== cmd.team) continue;
      if (o.kind === 'unit') units.push(o);
      else if (cmd.type === 'scrap') this.scrapping.push(o);
      else if (BUILDING_DEFS[o.type].builds) factories.push(o);
      else if (BUILDING_DEFS[o.type].loads) silos.push(o);
      else if (BUILDING_DEFS[o.type].weapon) guns.push(o);
      else if (BUILDING_DEFS[o.type].turns && cmd.type === 'switch') o.off = !cmd.on;
    }
    if (cmd.type === 'produce') for (const b of [...factories, ...silos]) this.applyProduce(cmd, b);
    if (cmd.type === 'launch' && this.combat) {
      const { x, y } = this.onMap(cmd.x, cmd.y);
      this.missiles.launch(silos, x, y);
    }
    if (cmd.type === 'rally') for (const b of factories) b.rally = this.onMap(cmd.x, cmd.y);
    if (guns.length) this.applyToGuns(cmd, guns);
    if (!units.length) return;
    switch (cmd.type) {
      case 'move':
      case 'attackMove': this.applyMove(cmd, units); break;
      case 'attack': this.applyAttack(cmd, units); break;
      case 'stop': this.applyStop(units); break;
      case 'surge': this.applySurge(cmd, units); break;
      case 'build': this.applyBuild(cmd, units); break;
      case 'help': this.applyHelp(cmd, units); break;
      case 'reclaim':
      case 'salvage': this.applyWrecks(cmd, units); break;
    }
  }

  onMap(x, y) {
    return { x: Math.min(this.map.worldW - 1e-3, Math.max(0, x)), y: Math.min(this.map.worldH - 1e-3, Math.max(0, y)) };
  }

  /**
   * Where a unit will be when it starts on a new order: here, or at its last
   * queued stop. If that stop is somewhere nobody can stand (a building going up,
   * or one to be shot at) it will still be on this side of it, so: here. The same
   * if all it's doing is answering fire: the new order replaces that. And a wreck, or a
   * circle of them, may be somewhere this unit can't stand.
   */
  legStart(u, queue) {
    const last = queue && !idle(u) ? u.orders[u.orders.length - 1] : null;
    if (!last) return u;
    const grid = this.grids[UNIT_DEFS[u.type].cls], there = grid.compAt(last.x, last.y);
    return there >= 0 && (!onWrecks(last) || there === grid.compAt(u.x, u.y)) ? last : u;
  }

  /** Path for one unit towards a point: a field to the nearest tile its region has. Null if it stands nowhere. */
  fieldTowards(u, fromX, fromY, x, y) {
    const cls = UNIT_DEFS[u.type].cls, grid = this.grids[cls];
    const comp = grid.compAt(fromX, fromY);
    if (comp < 0) return null;
    return this.fields.get(cls, grid.nearestInComp(x, y, comp));
  }

  applyAttack(cmd, units) {
    const foe = this.byId.get(cmd.target), gone = this.sight.ghost(cmd.team, cmd.target);
    if (gone) { // it isn't there any more, but they'll have to go and see
      this.applyMove({ ...cmd, type: 'attackMove', x: gone.x, y: gone.y }, units);
      return;
    }
    if (!foe || foe.team === cmd.team || !this.sight.found(cmd.team, foe)) return;
    for (const u of units) {
      if (!UNIT_DEFS[u.type].weapon) continue;
      const from = this.legStart(u, cmd.queue);
      const field = this.fieldTowards(u, from.x, from.y, foe.x, foe.y);
      if (field) this.command(u, { kind: 'attack', x: foe.x, y: foe.y, field, target: foe.id }, cmd.queue);
    }
  }

  /** What a turret is to shoot at, if it ever could; or that it's to pick for itself again, or to shoot nothing by its own choice. */
  applyToGuns(cmd, guns) {
    if (cmd.type === 'holdFire') {
      for (const b of guns) {
        b.holdFire = cmd.on;
        if (cmd.on) b.fireAt = null;
      }
      return;
    }
    const { type, target = 0 } = cmd, foe = type === 'attack' ? this.byId.get(target) : null;
    if (type === 'attack' ? !foe || foe.team === cmd.team || !this.sight.found(cmd.team, foe) : type !== 'bombard' && type !== 'stop') return;
    for (const b of guns) {
      if (type === 'stop') b.fireAt = null;
      else if (this.inReach(b, target, cmd.x, cmd.y)) b.fireAt = foe ? { target, x: foe.x, y: foe.y, z: foe.z } : { target: 0, x: cmd.x, y: cmd.y, z: groundZ(this.map, cmd.x, cmd.y) };
    }
  }

  /** Builders that can make it go and put up a building, if it may go there as things stand. */
  applyBuild(cmd, units) {
    const { building, tx, ty } = cmd, def = BUILDING_DEFS[building];
    if (!this.canPlace(cmd.team, building, tx, ty).ok && !this.plots.sameSite(cmd.team, building, tx, ty)) return;
    const x = (tx + def.w / 2) * TILE, y = (ty + def.h / 2) * TILE;
    for (const u of units) {
      if (!UNIT_DEFS[u.type].builds?.includes(building)) continue;
      const from = this.legStart(u, cmd.queue);
      const field = this.fieldTowards(u, from.x, from.y, x, y);
      if (field) this.command(u, { kind: 'build', x, y, field, target: 0, building, tx, ty }, cmd.queue);
    }
  }

  applyHelp(cmd, units) {
    if (!this.needsHelp(cmd.team, cmd.target)) return;
    const o = this.byId.get(cmd.target);
    for (const u of units) {
      if (!UNIT_DEFS[u.type].builds || u === o) continue; // nobody repairs itself
      const from = this.legStart(u, cmd.queue);
      const field = this.fieldTowards(u, from.x, from.y, o.x, o.y);
      if (field) this.command(u, { kind: 'help', x: o.x, y: o.y, field, target: o.id }, cmd.queue);
    }
  }

  /** To a wreck, or a circle of them, with those who can do it at all, and (for one wreck) to this one. */
  applyWrecks(cmd, units) {
    const { type: kind, target } = cmd, { wreckage } = this;
    const k = target ? this.wreck(target) : null;
    if (target && !k) return;
    const { x, y } = k ?? this.onMap(cmd.x, cmd.y), area = k ? null : Object.freeze({ x: cmd.x, y: cmd.y, r: cmd.r });
    for (const u of units) {
      if (!wreckage.able(u, kind) || (k && (!wreckage.useful(u, kind, k) || wreckage.wayTo(u, kind, k) < 0))) continue;
      // No path yet, nor a wreck of the circle to go to: see wrecks.js. `passed` are those it has given up on.
      this.command(u, { kind, x, y, field: null, goal: -1, lost: false, target: k ? k.id : 0, area, passed: [] }, cmd.queue);
    }
  }

  /** More on a factory's queue, or the last ones of a type off it. What was spent on a half-made one is lost. */
  applyProduce(cmd, b) {
    if (!makesOf(b.type)?.includes(cmd.unit)) return;
    for (let k = 0; k < cmd.count && b.queue.length < QUEUE_MAX; k++) b.queue.push(cmd.unit);
    for (let k = 0; k > cmd.count; k--) {
      const at = b.queue.lastIndexOf(cmd.unit);
      if (at < 0) return;
      b.queue.splice(at, 1);
      if (at === 0) b.progress = 0;
    }
  }

  applyStop(units) {
    for (const u of units) {
      u.orders.length = 0;
      u.hold = true;
      beginLeg(u, this.tick);
    }
  }

  /**
   * One Surge Shot each from the units that have it. It cuts in ahead of the
   * current orders, which carry on afterwards; queued, it waits its turn. One
   * that isn't recharged ignores the order unless it's queued.
   */
  applySurge(cmd, units) {
    let target = 0;
    let { x, y } = this.onMap(cmd.x, cmd.y);
    if (cmd.target) {
      const foe = this.byId.get(cmd.target);
      if (foe && foe.team !== cmd.team && this.sight.found(cmd.team, foe)) {
        target = foe.id;
        x = foe.x;
        y = foe.y;
      }
    }
    for (const u of units) {
      if (!UNIT_DEFS[u.type].special) continue;
      const from = this.legStart(u, cmd.queue);
      const field = this.fieldTowards(u, from.x, from.y, x, y);
      if (!field) continue;
      const order = { kind: 'surge', x, y, field, target };
      if (cmd.queue) {
        this.command(u, order, true);
      } else if (u.charge <= 0) {
        if (u.orders.length && (u.orders[0].kind === 'surge' || ownIdea(u.orders[0]))) u.orders.shift(); // re-aimed
        u.hold = false;
        this.cutIn(u, order);
      }
    }
  }

  applyMove(cmd, units) {
    const kind = cmd.type;
    const map = this.map;
    const { x: px, y: py } = this.onMap(cmd.x, cmd.y);
    const tileCentre = (i) => ({ x: ((i % map.W) + 0.5) * TILE, y: (Math.floor(i / map.W) + 0.5) * TILE });

    const starts = units.map((u) => {
      const from = this.legStart(u, cmd.queue);
      return { x: from.x, y: from.y };
    });

    // Per class: the region the first unit of that class is in, the goal tile
    // in that region nearest the click, and a flow field to it.
    const plans = {};
    for (const cls of CLASS_NAMES) {
      const k = units.findIndex((u) => UNIT_DEFS[u.type].cls === cls);
      if (k < 0) continue;
      const grid = this.grids[cls];
      const comp = grid.compAt(starts[k].x, starts[k].y);
      if (comp < 0) continue;
      const goal = grid.nearestInComp(px, py, comp);
      plans[cls] = { grid, comp, goal, field: this.fields.get(cls, goal) };
    }

    // Formation centre: the click itself if every class can stand there, else
    // the goal tile that had to move furthest from it.
    let gx = px, gy = py, worst = -1;
    for (const cls of CLASS_NAMES) {
      const p = plans[cls];
      if (!p) continue;
      if (p.grid.compAt(px, py) === p.comp) continue;
      const c = tileCentre(p.goal);
      const d = (c.x - px) * (c.x - px) + (c.y - py) * (c.y - py);
      if (d > worst) {
        worst = d;
        gx = c.x;
        gy = c.y;
      }
    }

    const main = [], strays = [];
    units.forEach((u, i) => {
      const def = UNIT_DEFS[u.type], p = plans[def.cls];
      const entry = { unit: u, def, radius: def.radius, sx: starts[i].x, sy: starts[i].y };
      if (p && p.grid.compAt(entry.sx, entry.sy) === p.comp) main.push(entry);
      else strays.push(entry);
    });

    // A slot must be in the region, with room to stand clear of walls, and in
    // a straight line from the centre, so a unit that gets near the goal can
    // walk on to its slot.
    const margins = {};
    for (const e of main) margins[e.def.cls] = Math.max(margins[e.def.cls] ?? 0, wallMargin(e.def));
    const present = CLASS_NAMES.filter((cls) => margins[cls] !== undefined);
    const valid = (x, y) => {
      if (x < 0 || y < 0 || x >= map.worldW || y >= map.worldH) return false;
      const t = Math.floor(y / TILE) * map.W + Math.floor(x / TILE);
      for (const cls of present) {
        const p = plans[cls], g = p.grid, m = margins[cls];
        if (p.comp !== g.comp[t]) return false;
        if (!g.okAt(x - m, y) || !g.okAt(x + m, y) || !g.okAt(x, y - m) || !g.okAt(x, y + m)) return false;
        if (!g.rayClear(gx, gy, x, y)) return false;
      }
      return true;
    };
    // Giants stand together in front, where there's room, or behind if they shell from afar: the rest needn't keep as far apart as they do.
    const big = main.filter((e) => e.radius > GIANT), others = main.filter((e) => e.radius <= GIANT), far = (e) => e.def.weapon?.minRange > 0;
    const slots = new Map(), put = (list, x, y) => planFormation(list, x, y, valid).forEach((s, i) => slots.set(list[i], s));
    if (others.length) put(others, gx, gy);
    let middle = others; // who has the place itself
    for (const [giants, way] of [[big.filter((e) => !far(e)), 1], [big.filter(far), -1]]) {
      if (!giants.length) continue;
      const at = middle.length ? this.offFrom(main, middle, giants, gx, gy, way) : null;
      if (at && valid(at.x, at.y)) put(giants, at.x, at.y);
      else put(giants, gx, gy);
      if (!middle.length) middle = giants;
    }
    const kindFor = (def) => (def.weapon ? kind : 'move'); // nothing to stop and fight with
    for (const e of main) this.command(e.unit, { kind: kindFor(e.def), x: slots.get(e).x, y: slots.get(e).y, field: plans[e.def.cls].field, target: 0 }, cmd.queue);

    // Units in another region (an island, a plateau only bots reach) go as
    // near the click as their own region allows.
    for (const e of strays) {
      const field = this.fieldTowards(e.unit, e.sx, e.sy, px, py);
      if (!field) continue;
      const c = tileCentre(field.goal);
      this.command(e.unit, { kind: kindFor(e.def), x: c.x, y: c.y, field, target: 0 }, cmd.queue);
    }
  }

  /** The middle of a formation of giants ahead of the one round (gx, gy), or with `way` -1 behind it. */
  offFrom(all, others, giants, gx, gy, way) {
    const mean = (k) => all.reduce((sum, e) => sum + e[k], 0) / all.length, dx = gx - mean('sx'), dy = gy - mean('sy');
    const len = Math.sqrt(dx * dx + dy * dy), deep = (list) => Math.ceil(list.length / Math.ceil(Math.sqrt(list.length))) * (Math.max(...list.map((e) => e.radius)) + 6);
    const off = way * (deep(others) + deep(giants));
    return len < 1 ? null : { x: gx + (dx / len) * off, y: gy + (dy / len) * off };
  }

  /** An order from the player. It ends a unit's holding, and whatever it was doing of its own accord. */
  command(u, order, queue) {
    u.hold = false;
    this.giveOrder(u, order, queue && !idle(u));
  }

  giveOrder(u, order, queue) {
    order.seen = this.grids[UNIT_DEFS[u.type].cls].version; // its path and place are good as of now (repath.js)
    if (!queue) u.orders.length = 0;
    u.orders.push(order);
    if (u.orders.length === 1) beginLeg(u, this.tick);
  }

  /** An order ahead of the current ones, which carry on afterwards. */
  cutIn(u, order) {
    order.seen = this.grids[UNIT_DEFS[u.type].cls].version;
    u.orders.unshift(order);
    beginLeg(u, this.tick);
  }

  // --- the tick ---

  step() {
    this.tick++;
    this.wind = windAt(this.map.wind, this.seed, this.tick);
    this.events = [];
    if (this.pending.length) {
      const due = [], later = [];
      for (const p of this.pending) (p.tick <= this.tick ? due : later).push(p);
      if (due.length) {
        this.pending = later;
        due.sort((a, b) => a.tick - b.tick || a.seq - b.seq);
        for (const p of due) {
          this.commandLog.push({ tick: this.tick, cmd: p.cmd });
          this.applyCommand(p.cmd);
        }
      }
    }
    for (const e of this.entities) {
      e.prevX = e.x;
      e.prevY = e.y;
      e.prevAngle = e.angle;
      e.prevTurret = e.turret;
    }
    for (const b of this.buildings) if (b.turret !== undefined) b.prevTurret = b.turret;
    this.wreckage.assign();
    keepPaths(this);
    this.mover.step();
    this.sight.step();
    if (this.combat) this.combat.step();
    this.rifts.step();
    this.construction.step();
    this.ending.step();
  }

  /** Hash of the whole simulation state, for determinism checks. */
  checksum() {
    const words = [this.tick, this.mapSum, this.rng.state, this.entities.length, this.shots.length, this.wrecks.length, this.wreckage.nextId];
    const f = new Float64Array(1), w = new Uint32Array(f.buffer);
    const put = (v) => {
      f[0] = v;
      words.push(w[0], w[1]);
    };
    for (const e of this.entities) {
      words.push(
        e.id, e.team, e.angle, e.turret, e.orders.length, e.target, e.scanAt, e.vent,
        (e.halt ? 1 : 0) | (e.wasHalted ? 2 : 0) | (e.hold ? 4 : 0) | (e.direct ? 8 : 0), e.face, e.building,
        e.retargetAt, e.progTick, e.progMode, e.unstickUntil, e.wreck, e.marks, e.fired,
      );
      put(e.strip);
      put(e.stuckX);
      put(e.stuckY);
      put(e.tgtX);
      put(e.tgtY);
      put(e.progBest);
      put(e.x);
      put(e.y);
      put(e.speed);
      put(e.hp);
      put(e.cool);
      put(e.charge);
      put(e.spin);
      put(e.heat);
      for (const o of e.orders) {
        words.push(ORDER_KINDS.indexOf(o.kind), o.target, o.field ? o.field.goal : -1, o.field ? o.field.version : -1, o.seen, o.exact ? 1 : 0);
        put(o.x);
        put(o.y);
        if (o.goal !== undefined) words.push(o.goal, o.lost ? 1 : 0);
        if (o.passed) words.push(o.passed.length, ...o.passed);
        if (o.area) {
          put(o.area.x);
          put(o.area.y);
          put(o.area.r);
        }
        if (o.post) {
          put(o.post.x);
          put(o.post.y);
        }
        if (o.building) words.push(BUILDING_TYPES.indexOf(o.building), o.tx, o.ty);
      }
    }
    for (const b of this.buildings) {
      words.push(b.id, b.team, BUILDING_TYPES.indexOf(b.type), b.tx, b.ty, b.working ? 1 : 0, b.links.length, b.queue.length);
      for (const l of b.links) words.push(l.id, NEIGHBOUR_RULES.findIndex((r) => r.key === l.rule));
      for (const type of b.queue) words.push(UNIT_TYPES.indexOf(type));
      if (b.stock !== undefined) words.push(b.stock);
      if (b.off) words.push(1); // only then, or the sums in older saves and replays would no longer be right
      put(b.hp);
      put(b.built);
      put(b.progress);
      put(b.rally.x);
      put(b.rally.y);
      if (b.shield !== undefined) {
        words.push(b.domed ? 1 : 0);
        put(b.shield);
      }
      if (b.turret === undefined) continue;
      words.push(b.turret, b.target, b.scanAt, b.vent, b.fireAt ? b.fireAt.target : -1, b.holdFire ? 1 : 0);
      put(b.cool);
      put(b.spin);
      put(b.heat);
      if (b.fireAt) {
        put(b.fireAt.x);
        put(b.fireAt.y);
      }
    }
    for (const e of this.econ) {
      put(e.alloy);
      put(e.power);
      put(e.isotope);
      words.push(e.blackout);
    }
    this.rifts.state(words);
    this.missiles.state(words, put);
    this.sight.state(words);
    for (const t of this.tally) for (const n of Object.values(t)) put(n);
    if (this.over) words.push(this.over.tick, this.over.winner);
    for (const team of this.ending.resigned) words.push(team);
    for (const at of this.ending.last) {
      put(at ? at.x : -1);
      put(at ? at.y : -1);
    }
    for (const p of this.shots) {
      words.push(p.id, p.team, p.owner, p.life);
      put(p.x);
      put(p.y);
      put(p.z);
      put(p.vx);
      put(p.vy);
      put(p.vz);
      put(p.damage);
    }
    for (const k of this.wrecks) {
      words.push(k.id, k.team, k.angle, k.turret, (k.kind === 'building' ? BUILDING_TYPES : UNIT_TYPES).indexOf(k.type), k.w ?? 0, k.h ?? 0);
      put(k.alloy);
      put(k.full);
      put(k.x);
      put(k.y);
    }
    return hashWords(words);
  }
}

const ORDER_KINDS = ['move', 'attackMove', 'attack', 'surge', 'build', 'help', 'answer', 'return', 'reclaim', 'salvage'];

/** A validated, copied command, or null. Commands are plain data, so they can be logged and sent. */
function cleanCommand(cmd) {
  if (!cmd) return null;
  const { type, team } = cmd;
  if (!Number.isInteger(team) || team < 0 || team > 15) return null;
  if (type === 'resign') return Object.freeze({ type, team, ids: Object.freeze([]) });
  if (!Array.isArray(cmd.ids)) return null;
  const isId = (id) => Number.isInteger(id) && id > 0;
  const ids = Object.freeze([...new Set(cmd.ids.filter(isId))].sort((a, b) => a - b));
  if (!ids.length) return null;
  const queue = !!cmd.queue;
  const atPoint = Number.isFinite(cmd.x) && Number.isFinite(cmd.y);
  switch (type) {
    case 'move':
    case 'attackMove':
      return atPoint ? Object.freeze({ type, team, ids, x: cmd.x, y: cmd.y, queue }) : null;
    case 'attack':
      return isId(cmd.target) ? Object.freeze({ type, team, ids, target: cmd.target, queue }) : null;
    case 'stop':
    case 'scrap':
      return Object.freeze({ type, team, ids });
    case 'holdFire':
    case 'switch':
      return typeof cmd.on === 'boolean' ? Object.freeze({ type, team, ids, on: cmd.on }) : null;
    case 'surge':
      return atPoint
        ? Object.freeze({ type, team, ids, x: cmd.x, y: cmd.y, target: isId(cmd.target) ? cmd.target : 0, queue })
        : null;
    case 'build':
      return BUILDING_TYPES.includes(cmd.building) && Number.isInteger(cmd.tx) && Number.isInteger(cmd.ty)
        ? Object.freeze({ type, team, ids, building: cmd.building, tx: cmd.tx, ty: cmd.ty, queue })
        : null;
    case 'help':
      return isId(cmd.target) ? Object.freeze({ type, team, ids, target: cmd.target, queue }) : null;
    case 'reclaim':
    case 'salvage':
      if (cmd.target) return isId(cmd.target) ? Object.freeze({ type, team, ids, target: cmd.target, queue }) : null;
      return atPoint && Number.isFinite(cmd.r) && cmd.r > 0 && cmd.r <= AREA_MAX
        ? Object.freeze({ type, team, ids, x: cmd.x, y: cmd.y, r: cmd.r, queue })
        : null;
    case 'produce': {
      const { unit, count } = cmd;
      return (UNIT_TYPES.includes(unit) || MISSILE_TYPES.includes(unit)) && Number.isInteger(count) && count !== 0 && count >= -20 && count <= 20
        ? Object.freeze({ type, team, ids, unit, count })
        : null;
    }
    case 'rally':
    case 'launch':
    case 'bombard':
      return atPoint ? Object.freeze({ type, team, ids, x: cmd.x, y: cmd.y }) : null;
    default:
      return null;
  }
}
