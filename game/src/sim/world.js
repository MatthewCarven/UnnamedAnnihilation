// The game world: map, units, commands and the fixed-rate tick. Nothing here
// knows about the screen. The renderer reads it and interpolates between ticks.
//
// Nothing outside the sim changes units directly. Players (and later the AI
// and the network) submit commands; the world applies them at the next tick
// boundary and keeps a log, so another world can replay a game exactly.

import { generateMap, mapChecksum } from './map.js';
import { Rng, hashWords } from './rng.js';
import { TILE } from './constants.js';
import { UNIT_DEFS, CLASS_NAMES } from './defs.js';
import { atan2 } from './fmath.js';
import { buildClassGrids } from './grid.js';
import { FieldCache } from './flowfield.js';
import { planFormation } from './formation.js';
import { Mover, beginLeg, wallMargin } from './movement.js';

// Each side's opening force, laid out from its start towards the map centre:
// [type, world units forward, world units to the right].
const STARTING_FORCE = [
  ['prime', 0, 0],
  ['skimmer', 8, -80], ['skimmer', 8, 80],
  ['trooper', 64, -60], ['trooper', 64, -20], ['trooper', 64, 20], ['trooper', 64, 60],
  ['brawler', 112, -48], ['brawler', 112, 0], ['brawler', 112, 48],
];

export class World {
  constructor({ seed = 1, size = 192, startingForces = true } = {}) {
    this.seed = seed >>> 0;
    this.map = generateMap({ seed: this.seed, size });
    this.mapSum = mapChecksum(this.map);
    this.rng = new Rng(this.seed ^ 0x5bd1e995);
    this.tick = 0;
    this.nextId = 1;
    this.entities = [];         // every unit, in id order
    this.byId = new Map();      // lookups only; never iterated
    this.grids = buildClassGrids(this.map);
    this.fields = new FieldCache(this.grids);
    this.mover = new Mover(this);
    this.pending = [];          // commands waiting for their tick
    this.commandLog = [];       // { tick, cmd } as applied
    this.seq = 0;

    if (startingForces) this.map.starts.forEach((_, team) => this.spawnStartingForce(team));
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
    if (!UNIT_DEFS[type]) throw new Error(`unknown unit type ${type}`);
    const u = {
      id: this.nextId++, kind: 'unit', type, team,
      x, y, angle: angle & 0xffff, speed: 0,
      prevX: x, prevY: y, prevAngle: angle & 0xffff,
      orders: [],            // [{ x, y, field }]: the first is current
      tgtX: x, tgtY: y,      // steering point
      direct: false, retargetAt: 0, progBest: Infinity, progTick: 0, progMode: -1, unstickUntil: 0,
    };
    this.entities.push(u);
    this.byId.set(u.id, u);
    return u;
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
    if (cmd.type === 'move') this.applyMove(cmd);
  }

  applyMove(cmd) {
    const units = [];
    for (const id of cmd.ids) {
      const u = this.byId.get(id);
      if (u && u.team === cmd.team) units.push(u);
    }
    if (!units.length) return;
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
    main.forEach((e, i) => this.giveOrder(e.unit, { x: slots[i].x, y: slots[i].y, field: plans[e.def.cls].field }, cmd.queue));

    // Units in another region (an island, a plateau only bots reach) go as
    // near the click as their own region allows.
    for (const e of strays) {
      const grid = this.grids[e.def.cls];
      const comp = grid.compAt(e.sx, e.sy);
      if (comp < 0) continue;
      const goal = grid.nearestInComp(px, py, comp);
      const c = tileCentre(goal);
      this.giveOrder(e.unit, { x: c.x, y: c.y, field: this.fields.get(e.def.cls, goal) }, cmd.queue);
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
    }
    this.mover.step();
  }

  /** Hash of the whole simulation state, for determinism checks. */
  checksum() {
    const words = [this.tick, this.mapSum];
    const f = new Float64Array(1), w = new Uint32Array(f.buffer);
    const put = (v) => {
      f[0] = v;
      words.push(w[0], w[1]);
    };
    for (const e of this.entities) {
      words.push(e.id, e.angle, e.orders.length);
      put(e.x);
      put(e.y);
      put(e.speed);
      if (e.orders.length) {
        put(e.orders[0].x);
        put(e.orders[0].y);
      }
    }
    return hashWords(words);
  }
}

/** A validated, copied command, or null. Commands are plain data, so they can be logged and sent. */
function cleanCommand(cmd) {
  if (!cmd || cmd.type !== 'move') return null;
  const team = cmd.team;
  if (!Number.isInteger(team) || team < 0 || team > 15) return null;
  if (!Array.isArray(cmd.ids) || !Number.isFinite(cmd.x) || !Number.isFinite(cmd.y)) return null;
  const ids = [...new Set(cmd.ids.filter((id) => Number.isInteger(id) && id > 0))].sort((a, b) => a - b);
  if (!ids.length) return null;
  return Object.freeze({ type: 'move', team, ids: Object.freeze(ids), x: cmd.x, y: cmd.y, queue: !!cmd.queue });
}
