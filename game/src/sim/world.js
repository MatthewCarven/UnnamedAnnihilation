// The game world: map, units, commands and the fixed-rate tick. Nothing here
// knows about the screen. The renderer reads it and interpolates between ticks.
//
// Nothing outside the sim changes units directly. Players (and later the AI
// and the network) submit commands; the world applies them at the next tick
// boundary and keeps a log, so another world can replay a game exactly.
//
// Commands (plain data; `ids` are the units ordered, `queue` adds to the end of
// their orders instead of replacing them):
//   { type: 'move', team, ids, x, y, queue }        go there, shooting on the way where the gun allows
//   { type: 'attackMove', team, ids, x, y, queue }  go there, stopping to fight whatever comes in range
//   { type: 'attack', team, ids, target, queue }    chase and shoot one enemy unit
//   { type: 'stop', team, ids }                     drop all orders
//   { type: 'surge', team, ids, x, y, target, queue }  the special shot, at a spot or (target > 0) a unit
//
// Each tick leaves `events` behind (shots, hits, deaths, vents) for the renderer
// and the sound. The sim never reads them back.

import { generateMap, mapChecksum, groundZ } from './map.js';
import { Rng, hashWords } from './rng.js';
import { TILE } from './constants.js';
import { UNIT_DEFS, CLASS_NAMES } from './defs.js';
import { atan2 } from './fmath.js';
import { buildClassGrids } from './grid.js';
import { FieldCache } from './flowfield.js';
import { planFormation } from './formation.js';
import { Mover, beginLeg, wallMargin } from './movement.js';
import { Combat } from './combat.js';
import { Plots } from './buildings.js';
import { Economy } from './economy.js';

// Each side's opening force, laid out from its start towards the map centre:
// [type, world units forward, world units to the right].
const STARTING_FORCE = [
  ['prime', 0, 0],
  ['howler', -56, -36], ['drumfire', -56, 36],
  ['gadfly', 8, -110], ['gadfly', 8, 110],
  ['stovepipe', 32, -48], ['stovepipe', 32, 48],
  ['trooper', 72, -100], ['chatter', 72, -60], ['trooper', 72, -20],
  ['trooper', 72, 20], ['chatter', 72, 60], ['trooper', 72, 100],
  ['anvil', 118, -92], ['riveter', 118, -46], ['anvil', 118, 0], ['riveter', 118, 46], ['anvil', 118, 92],
];

export class World {
  /**
   * map: a ready-made map instead of a generated one. combat: false leaves every
   * gun cold (movement tests). bases: teams that start with a small finished base.
   */
  constructor({ seed = 1, size = 192, startingForces = true, map = null, combat = true, bases = [] } = {}) {
    this.seed = seed >>> 0;
    this.map = map ?? generateMap({ seed: this.seed, size });
    this.mapSum = mapChecksum(this.map);
    this.rng = new Rng(this.seed ^ 0x5bd1e995);
    this.tick = 0;
    this.nextId = 1;
    this.entities = [];         // every unit, in id order
    this.buildings = [];        // every building, finished or not, in id order (ids are shared with units)
    this.byId = new Map();      // units and buildings: lookups only; never iterated
    this.shots = [];            // in the air, in firing order
    this.nextShotId = 1;
    this.wrecks = [];           // { id, type, team, x, y, angle, turret, alloy, tick }: scenery until M3's reclaim
    this.nextWreckId = 1;
    this.events = [];           // what happened in the last tick, for the renderer and sound
    this.grids = buildClassGrids(this.map);
    this.fields = new FieldCache(this.grids);
    this.mover = new Mover(this);
    this.combat = combat ? new Combat(this) : null;
    this.plots = new Plots(this);
    this.economy = new Economy(this);
    this.econ = this.economy.teams; // by team: stock, room, rates and shares
    this.pending = [];          // commands waiting for their tick
    this.commandLog = [];       // { tick, cmd } as applied
    this.seq = 0;

    if (startingForces) this.map.starts.forEach((_, team) => this.spawnStartingForce(team));
    for (const team of bases) this.plots.startingBase(team);
    this.economy.countRoom();
  }

  spawnStartingForce(team) {
    const s = this.map.starts[team];
    let fx = this.map.worldW / 2 - s.x, fy = this.map.worldH / 2 - s.y;
    const len = Math.sqrt(fx * fx + fy * fy) || 1;
    fx /= len;
    fy /= len;
    const angle = atan2(fy, fx);
    for (const [type, fwd, right] of STARTING_FORCE) {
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
      orders: [],            // [{ kind, x, y, field, target }]: the first is current
      hp: def.hp, dmgIn: 0, dead: false,
      turret: angle, prevTurret: angle, // absolute heading, not relative to the hull
      target: 0, scanAt: 0,  // id of what it's shooting at, and when to look again
      cool: 0,               // ticks (at full rate) until it can fire
      spin: 0, heat: 0, vent: 0, // rotary only: 0..1, 0..1, ticks of venting left
      charge: 0,             // ticks until the special is ready
      halt: false, wasHalted: false, face: -1, // combat's say in movement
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
    this.economy.countRoom();
    return b;
  }

  // --- questions the screen asks (none of these change anything) ---

  /** Top-left tile of a building's footprint for a cursor at a world point: { tx, ty }. */
  footprintAt(type, x, y) {
    return this.plots.footprintAt(type, x, y);
  }

  /** May this building go here? { ok, why, tiles, strip }, one yes or no a tile, row by row. */
  canPlace(team, type, tx, ty) {
    void team; // everyone sees everything until there is fog
    return this.plots.canPlace(type, tx, ty);
  }

  /** The neighbour bonuses a building here would give and get: [{ from, to, id, rule, step }]. */
  neighbourPreview(team, type, tx, ty) {
    return this.plots.neighbourPreview(team, type, tx, ty);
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
    const units = [];
    for (const id of cmd.ids) {
      const u = this.byId.get(id);
      if (u && u.kind === 'unit' && u.team === cmd.team) units.push(u);
    }
    if (!units.length) return;
    switch (cmd.type) {
      case 'move':
      case 'attackMove': this.applyMove(cmd, units); break;
      case 'attack': this.applyAttack(cmd, units); break;
      case 'stop': this.applyStop(units); break;
      case 'surge': this.applySurge(cmd, units); break;
    }
  }

  /** Path for one unit towards a point: a field to the nearest tile its region has. Null if it stands nowhere. */
  fieldTowards(u, fromX, fromY, x, y) {
    const cls = UNIT_DEFS[u.type].cls, grid = this.grids[cls];
    const comp = grid.compAt(fromX, fromY);
    if (comp < 0) return null;
    return this.fields.get(cls, grid.nearestInComp(x, y, comp));
  }

  applyAttack(cmd, units) {
    const foe = this.byId.get(cmd.target);
    if (!foe || foe.kind !== 'unit' || foe.team === cmd.team) return;
    for (const u of units) {
      const last = cmd.queue && u.orders.length ? u.orders[u.orders.length - 1] : u;
      const field = this.fieldTowards(u, last.x, last.y, foe.x, foe.y);
      if (field) this.giveOrder(u, { kind: 'attack', x: foe.x, y: foe.y, field, target: foe.id }, cmd.queue);
    }
  }

  applyStop(units) {
    for (const u of units) {
      u.orders.length = 0;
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
    let x = Math.min(this.map.worldW - 1e-3, Math.max(0, cmd.x));
    let y = Math.min(this.map.worldH - 1e-3, Math.max(0, cmd.y));
    if (cmd.target) {
      const foe = this.byId.get(cmd.target);
      if (foe && foe.kind === 'unit' && foe.team !== cmd.team) {
        target = foe.id;
        x = foe.x;
        y = foe.y;
      }
    }
    for (const u of units) {
      if (!UNIT_DEFS[u.type].special) continue;
      const last = cmd.queue && u.orders.length ? u.orders[u.orders.length - 1] : u;
      const field = this.fieldTowards(u, last.x, last.y, x, y);
      if (!field) continue;
      const order = { kind: 'surge', x, y, field, target };
      if (cmd.queue) {
        this.giveOrder(u, order, true);
      } else if (u.charge <= 0) {
        if (u.orders.length && u.orders[0].kind === 'surge') u.orders.shift(); // re-aimed
        u.orders.unshift(order);
        beginLeg(u, this.tick);
      }
    }
  }

  applyMove(cmd, units) {
    const kind = cmd.type;
    const map = this.map;
    const px = Math.min(map.worldW - 1e-3, Math.max(0, cmd.x));
    const py = Math.min(map.worldH - 1e-3, Math.max(0, cmd.y));
    const tileCentre = (i) => ({ x: ((i % map.W) + 0.5) * TILE, y: (Math.floor(i / map.W) + 0.5) * TILE });

    // Where each unit starts this leg: here, or its last queued stop.
    const legStart = (u) => {
      const last = cmd.queue && u.orders.length ? u.orders[u.orders.length - 1] : null;
      return last ? { x: last.x, y: last.y } : { x: u.x, y: u.y };
    };
    const starts = units.map(legStart);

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
    const slots = main.length ? planFormation(main, gx, gy, valid) : [];
    main.forEach((e, i) => this.giveOrder(e.unit, { kind, x: slots[i].x, y: slots[i].y, field: plans[e.def.cls].field, target: 0 }, cmd.queue));

    // Units in another region (an island, a plateau only bots reach) go as
    // near the click as their own region allows.
    for (const e of strays) {
      const field = this.fieldTowards(e.unit, e.sx, e.sy, px, py);
      if (!field) continue;
      const c = tileCentre(field.goal);
      this.giveOrder(e.unit, { kind, x: c.x, y: c.y, field, target: 0 }, cmd.queue);
    }
  }

  giveOrder(u, order, queue) {
    if (!queue) u.orders.length = 0;
    u.orders.push(order);
    if (u.orders.length === 1) beginLeg(u, this.tick);
  }

  // --- the tick ---

  step() {
    this.tick++;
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
    this.mover.step();
    if (this.combat) this.combat.step();
  }

  /** Hash of the whole simulation state, for determinism checks. */
  checksum() {
    const words = [this.tick, this.mapSum, this.rng.state, this.entities.length, this.shots.length, this.wrecks.length];
    const f = new Float64Array(1), w = new Uint32Array(f.buffer);
    const put = (v) => {
      f[0] = v;
      words.push(w[0], w[1]);
    };
    for (const e of this.entities) {
      words.push(
        e.id, e.team, e.angle, e.turret, e.orders.length, e.target, e.scanAt, e.vent, e.charge,
        (e.halt ? 1 : 0) | (e.wasHalted ? 2 : 0), e.face,
      );
      put(e.x);
      put(e.y);
      put(e.speed);
      put(e.hp);
      put(e.cool);
      put(e.spin);
      put(e.heat);
      for (const o of e.orders) {
        words.push(ORDER_KINDS.indexOf(o.kind), o.target, o.field.goal);
        put(o.x);
        put(o.y);
      }
    }
    for (const p of this.shots) {
      words.push(p.id, p.team, p.owner, p.life);
      put(p.x);
      put(p.y);
      put(p.z);
      put(p.vx);
      put(p.vy);
      put(p.vz);
    }
    for (const k of this.wrecks) {
      words.push(k.id, k.team, k.angle, k.turret, k.alloy);
      put(k.x);
      put(k.y);
    }
    return hashWords(words);
  }
}

const ORDER_KINDS = ['move', 'attackMove', 'attack', 'surge'];

/** A validated, copied command, or null. Commands are plain data, so they can be logged and sent. */
function cleanCommand(cmd) {
  if (!cmd) return null;
  const { type, team } = cmd;
  if (!Number.isInteger(team) || team < 0 || team > 15) return null;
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
      return Object.freeze({ type, team, ids });
    case 'surge':
      return atPoint
        ? Object.freeze({ type, team, ids, x: cmd.x, y: cmd.y, target: isId(cmd.target) ? cmd.target : 0, queue })
        : null;
    default:
      return null;
  }
}
