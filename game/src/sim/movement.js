// Unit movement, one tick at a time: pick a point to head for (string-pulled
// along the flow field), turn towards it at the unit's turn rate, speed up or
// brake, drive forward along the facing, slide along impassable tiles, then
// push overlapping units apart.
//
// Combat (combat.js) has two says in this, both set on the tick before:
// `halt` stops a unit that is where it wants to shoot from, and `face` turns a
// standing unit whose gun can't swing far enough. Construction uses `halt` too,
// for a unit that has reached what it's to work on.

import { TILE } from './constants.js';
import { UNIT_DEFS, BUILDING_DEFS } from './defs.js';
import { sin, cos, atan2, angleDiff, degrees, ANGLE_MASK, HALF_TURN } from './fmath.js';
import { UNREACHABLE, STEP_COST } from './flowfield.js';
import { hash2i } from './rng.js';
import { goBack } from './answer.js';
import { idle, edgeDist2, letGo, onWrecks, wallMargin } from './common.js';

const CELL = 64;                 // spatial hash cell, world units (bigger than any two radii)
const RETARGET_TICKS = 4;        // re-pick the steering point this often
const LOOKAHEAD = 12;            // flow-field steps tried when string-pulling
const DIRECT_RANGE = 1024;       // only try a straight line to the slot within this distance
const PASS_RADIUS = 28;          // a waypoint with more queued after it counts as reached this close
const STALL_TICKS = 30;          // 1.5 s without progress: follow the field tile by tile for a while
const UNSTICK_TICKS = 60;
const GIVE_UP_TICKS = 50;        // 2.5 s without progress near the goal: the slot is taken, stop
const TURN_ROUND = 1.3;          // ...or this many times as long as it takes to turn right round, for whoever is slow at that
const GIVE_UP_RANGE = 200;
const PROGRESS_STEP = 4;         // world units of improvement that count as progress
const CHASE_STUCK_TICKS = 160;   // 8 s in one place on an attack order: it can't be reached, drop it
const CHASE_STUCK_RANGE = 24;
const WRECK_STUCK_TICKS = 160;   // 8 s without getting nearer to a wreck that is close by: there's a crowd round it, leave it...
const WRECK_JAM_TICKS = 600;     // ...and 30 s if it's still a way off, held up by who knows what
const NEAR_GOAL_COST = 6 * STEP_COST; // within ~6 tiles of the goal, progress is distance to the slot
const PUSH_RATE = 0.4;           // share of an overlap removed per tick
const PUSH_MAX = 3;              // world units per tick, per unit
const IDLE_WEIGHT = 0.35;        // idle units are pushed aside more easily than moving ones
const AVOID_MAX = degrees(65);   // steering bias to pass something in the way
const EPS = 1e-6;

export class Mover {
  constructor(world) {
    this.world = world;
    const map = world.map;
    this.cw = Math.ceil(map.worldW / CELL);
    this.ch = Math.ceil(map.worldH / CELL);
    this.head = new Int32Array(this.cw * this.ch);
    this.next = new Int32Array(64);
    this.px = new Float64Array(64);
    this.py = new Float64Array(64);
  }

  step() {
    const units = this.world.entities;
    const n = units.length;
    if (this.next.length < n) {
      const cap = n * 2;
      this.next = new Int32Array(cap);
      this.px = new Float64Array(cap);
      this.py = new Float64Array(cap);
    }
    this.buildHash(units);
    for (let i = 0; i < n; i++) this.steer(units[i], i);
    this.buildHash(units);
    this.separate(units);
    for (let i = 0; i < n; i++) this.checkArrival(units[i]);
  }

  buildHash(units) {
    this.head.fill(-1);
    for (let i = 0; i < units.length; i++) {
      const c = this.cellOf(units[i].x, units[i].y);
      this.next[i] = this.head[c];
      this.head[c] = i;
    }
  }

  cellOf(x, y) {
    const cx = Math.min(this.cw - 1, Math.max(0, Math.floor(x / CELL)));
    const cy = Math.min(this.ch - 1, Math.max(0, Math.floor(y / CELL)));
    return cy * this.cw + cx;
  }

  // --- choosing where to go ---

  steer(u, i) {
    const w = this.world, def = UNIT_DEFS[u.type], grid = w.grids[def.cls];
    const order = u.orders[0];
    let targetSpeed = 0;
    if (order && !u.halt) {
      if (w.tick >= u.retargetAt) this.retarget(u, def, grid, order);
      const dx = u.tgtX - u.x, dy = u.tgtY - u.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      let desired = dist > EPS ? atan2(dy, dx) : u.angle;
      if (w.tick >= u.unstickUntil && dist > def.radius * 3) desired = this.avoid(u, def, desired, i);
      const diff = angleDiff(u.angle, desired);
      const turn = Math.max(-def.turnT, Math.min(def.turnT, diff));
      u.angle = (u.angle + turn) & ANGLE_MASK;
      // Slow down while still turning: full speed facing the target, none beyond 90 degrees.
      const c = cos(diff - turn);
      targetSpeed = c > 0 ? def.speedT * c * c : 0;
      if (u.direct && u.orders.length === 1) {
        // Brake to stop on the slot: v^2 = 2 a d.
        targetSpeed = Math.min(targetSpeed, Math.sqrt(2 * def.brakeT * dist));
      }
    } else if (u.face >= 0) {
      const diff = angleDiff(u.angle, u.face);
      u.angle = (u.angle + Math.max(-def.turnT, Math.min(def.turnT, diff))) & ANGLE_MASK;
    }
    const dv = targetSpeed - u.speed;
    u.speed += dv > 0 ? Math.min(dv, def.accelT) : Math.max(dv, -def.brakeT);
    if (u.speed < EPS) {
      u.speed = 0;
      return;
    }
    this.moveBy(u, grid, cos(u.angle) * u.speed, sin(u.angle) * u.speed, wallMargin(def));
  }

  /** Pick the point to steer at: the slot if the way is clear, else the farthest visible point along the field. */
  retarget(u, def, grid, order) {
    const w = this.world;
    u.retargetAt = w.tick + RETARGET_TICKS - ((w.tick + u.id) & (RETARGET_TICKS - 1)); // spread units over ticks
    const m = wallMargin(def) - 0.5;
    const unstuck = w.tick < u.unstickUntil;
    const dx = order.x - u.x, dy = order.y - u.y;
    if (!unstuck && dx * dx + dy * dy < DIRECT_RANGE * DIRECT_RANGE && grid.clearLine(u.x, u.y, order.x, order.y, m)) {
      u.tgtX = order.x;
      u.tgtY = order.y;
      u.direct = true;
      return;
    }
    if (!order.field) {
      // Off answering fire, with no path yet and somewhere it can't see: ask for one, and wait here.
      order.lost = true;
      u.tgtX = u.x;
      u.tgtY = u.y;
      u.direct = true;
      return;
    }
    u.direct = false;
    const f = order.field, W = grid.W;
    const t = Math.floor(u.y / TILE) * W + Math.floor(u.x / TILE);
    if (!f.reachable(t) || f.dir[t] < 0) {
      // On the goal tile (or off the field): head for the slot and let sliding cope.
      u.tgtX = order.x;
      u.tgtY = order.y;
      u.direct = f.dir[t] < 0 && f.reachable(t);
      return;
    }
    let cur = t;
    for (let k = 0; k < LOOKAHEAD; k++) {
      cur = f.next(cur);
      if (cur < 0) break;
      const cx = ((cur % W) + 0.5) * TILE, cy = (Math.floor(cur / W) + 0.5) * TILE;
      // The first step is always fine: it's a neighbour, and diagonals need both sides open.
      if (k > 0 && !grid.clearLine(u.x, u.y, cx, cy, m)) break;
      u.tgtX = cx;
      u.tgtY = cy;
      if (unstuck) break;
    }
  }

  /** Bend the heading to get past the nearest slow or oncoming unit in the way. */
  avoid(u, def, desired, i) {
    const units = this.world.entities;
    const fx = cos(desired), fy = sin(desired);
    const look = def.radius + 10 + u.speed * 10;
    const x0 = Math.max(0, Math.floor((u.x - look) / CELL)), x1 = Math.min(this.cw - 1, Math.floor((u.x + look) / CELL));
    const y0 = Math.max(0, Math.floor((u.y - look) / CELL)), y1 = Math.min(this.ch - 1, Math.floor((u.y + look) / CELL));
    let bestAlong = Infinity, bestLat = 0, bestClear = 1;
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (let j = this.head[cy * this.cw + cx]; j >= 0; j = this.next[j]) {
          if (j === i) continue;
          const o = units[j];
          const rx = o.x - u.x, ry = o.y - u.y;
          const along = rx * fx + ry * fy;
          if (along <= 0 || along > look || along >= bestAlong) continue;
          const lat = ry * fx - rx * fy; // + means to our right
          const clear = def.radius + UNIT_DEFS[o.type].radius + 4;
          if (lat >= clear || lat <= -clear) continue;
          // Friends going our way at about our speed aren't obstacles.
          if (o.speed > 0 && (cos(o.angle) * fx + sin(o.angle) * fy) * o.speed >= 0.7 * u.speed) continue;
          bestAlong = along;
          bestLat = lat;
          bestClear = clear;
        }
      }
    }
    if (bestAlong === Infinity) return desired;
    const urgency = 1 - bestAlong / look;
    const overlap = 1 - Math.abs(bestLat) / bestClear;
    const bias = Math.round(AVOID_MAX * Math.min(1, 0.35 + urgency) * (0.4 + 0.6 * overlap));
    // Pass on the side away from it; dead ahead, keep right.
    return (desired + (bestLat > 1 ? -bias : bias)) & ANGLE_MASK;
  }

  // --- moving ---

  /** Move by (dx, dy), x then y, stopping short of impassable tiles: units slide along edges. */
  moveBy(u, grid, dx, dy, m) {
    if (dx !== 0) {
      let nx = u.x + dx;
      const probe = nx + (dx > 0 ? m : -m);
      if (!grid.okAt(probe, u.y)) {
        const tx = Math.floor(probe / TILE);
        nx = dx > 0 ? tx * TILE - m - EPS : (tx + 1) * TILE + m + EPS;
      }
      if (grid.okAt(nx, u.y)) u.x = nx;
    }
    if (dy !== 0) {
      let ny = u.y + dy;
      const probe = ny + (dy > 0 ? m : -m);
      if (!grid.okAt(u.x, probe)) {
        const ty = Math.floor(probe / TILE);
        ny = dy > 0 ? ty * TILE - m - EPS : (ty + 1) * TILE + m + EPS;
      }
      if (grid.okAt(u.x, ny)) u.y = ny;
    }
  }

  /** Soft collisions: overlapping units are pushed apart a little each tick. */
  separate(units) {
    const n = units.length, px = this.px, py = this.py;
    px.fill(0, 0, n);
    py.fill(0, 0, n);
    let any = false;
    for (let i = 0; i < n; i++) {
      const u = units[i], du = UNIT_DEFS[u.type];
      const ccx = Math.min(this.cw - 1, Math.max(0, Math.floor(u.x / CELL)));
      const ccy = Math.min(this.ch - 1, Math.max(0, Math.floor(u.y / CELL)));
      for (let cy = Math.max(0, ccy - 1); cy <= Math.min(this.ch - 1, ccy + 1); cy++) {
        for (let cx = Math.max(0, ccx - 1); cx <= Math.min(this.cw - 1, ccx + 1); cx++) {
          for (let j = this.head[cy * this.cw + cx]; j >= 0; j = this.next[j]) {
            if (j <= i) continue;
            const o = units[j], dO = UNIT_DEFS[o.type];
            const min = du.radius + dO.radius + 1;
            let dx = o.x - u.x, dy = o.y - u.y;
            const d2 = dx * dx + dy * dy;
            if (d2 >= min * min) continue;
            let d = Math.sqrt(d2);
            if (d < EPS) {
              const a = hash2i(u.id, o.id, 0x51ed) & ANGLE_MASK; // exactly on top: a fixed made-up direction
              dx = cos(a);
              dy = sin(a);
              d = 0;
            } else {
              dx /= d;
              dy /= d;
            }
            const push = Math.min((min - d) * PUSH_RATE, PUSH_MAX);
            const mu = du.mass * (idle(u) ? IDLE_WEIGHT : 1);
            const mo = dO.mass * (idle(o) ? IDLE_WEIGHT : 1);
            const su = push * mo / (mu + mo), so = push * mu / (mu + mo);
            px[i] -= dx * su;
            py[i] -= dy * su;
            px[j] += dx * so;
            py[j] += dy * so;
            any = true;
          }
        }
      }
    }
    if (!any) return;
    for (let i = 0; i < n; i++) {
      let x = px[i], y = py[i];
      if (x === 0 && y === 0) continue;
      const len = Math.sqrt(x * x + y * y);
      if (len > PUSH_MAX) {
        x *= PUSH_MAX / len;
        y *= PUSH_MAX / len;
      }
      const u = units[i], def = UNIT_DEFS[u.type];
      this.moveBy(u, this.world.grids[def.cls], x, y, wallMargin(def));
    }
  }

  // --- arriving ---

  checkArrival(u) {
    const order = u.orders[0];
    if (!order) return;
    const w = this.world, def = UNIT_DEFS[u.type];
    if (u.halt || (order.lost && !order.field)) {
      u.progTick = w.tick; // standing to shoot is not being stuck, nor is waiting for a path
      return;
    }
    if (order.kind !== 'move' && order.kind !== 'attackMove' && order.kind !== 'return' && !onWrecks(order)) {
      this.checkChase(u, def, order);
      return;
    }
    const dx = order.x - u.x, dy = order.y - u.y;
    const d = Math.sqrt(dx * dx + dy * dy), stalled = this.stalledFor(u, order, d);

    if (onWrecks(order)) {
      // It is halted once it's there, like a builder at its site.
      if (stalled >= (d < GIVE_UP_RANGE ? WRECK_STUCK_TICKS : WRECK_JAM_TICKS)) {
        w.wreckage.passOver(u);
        return;
      }
    } else {
      const last = u.orders.length === 1 || order.exact; // exact: right to the spot, whatever comes next
      const reach = last ? Math.max(3, def.radius * 0.4) : Math.max(PASS_RADIUS, def.radius * 2);
      if (d < reach || (d < GIVE_UP_RANGE && stalled >= Math.max(GIVE_UP_TICKS, (TURN_ROUND * HALF_TURN) / def.turnT))) {
        this.nextOrder(u);
        return;
      }
    }
    if (stalled >= STALL_TICKS && w.tick >= u.unstickUntil) {
      u.unstickUntil = w.tick + UNSTICK_TICKS;
      u.retargetAt = w.tick;
    }
  }

  /** Ticks since a unit last got nearer to its order's place, which is `d` away: by path while that is far, straight near the end. */
  stalledFor(u, order, d) {
    const w = this.world;
    const t = Math.floor(u.y / TILE) * w.map.W + Math.floor(u.x / TILE);
    const fd = order.field ? order.field.dist[t] : UNREACHABLE;
    const near = fd === UNREACHABLE || fd <= NEAR_GOAL_COST;
    const mode = near ? 1 : 0;
    const prog = near ? d : fd * (TILE / STEP_COST);
    if (mode !== u.progMode) {
      u.progMode = mode;
      u.progBest = prog;
      u.progTick = w.tick;
    } else if (prog < u.progBest - PROGRESS_STEP) {
      u.progBest = prog;
      u.progTick = w.tick;
    }
    return w.tick - u.progTick;
  }

  /** An attacker or a builder on its way never "arrives": it is halted in range. Watch only for being stuck. */
  checkChase(u, def, order) {
    const w = this.world;
    const dx = u.x - u.stuckX, dy = u.y - u.stuckY;
    if (u.progMode !== 2 || dx * dx + dy * dy > CHASE_STUCK_RANGE * CHASE_STUCK_RANGE) {
      u.progMode = 2;
      u.stuckX = u.x;
      u.stuckY = u.y;
      u.progTick = w.tick;
      return;
    }
    const stalled = w.tick - u.progTick;
    if (stalled >= CHASE_STUCK_TICKS) {
      if (order.kind === 'answer') {
        goBack(w, u);
        return;
      }
      // Held up by a crowd: keep trying. Nowhere to go (it's on an island, or on
      // a plateau this unit can't climb): give up.
      if (!this.canGetTo(u, def, order)) {
        this.nextOrder(u);
        return;
      }
      u.progTick = w.tick;
    } else if (stalled >= STALL_TICKS && w.tick >= u.unstickUntil) {
      u.unstickUntil = w.tick + UNSTICK_TICKS;
      u.retargetAt = w.tick;
    }
  }

  /** Is there any way for a unit to get within reach of what its order is about? */
  canGetTo(u, def, order) {
    const w = this.world, grid = w.grids[def.cls], work = order.kind === 'build' || order.kind === 'help';
    let place = w.byId.get(order.target);
    if (order.kind === 'build') place = { x: order.x, y: order.y, w: BUILDING_DEFS[order.building].w, h: BUILDING_DEFS[order.building].h };
    if (!work && (!place || place.kind !== 'building')) return grid.compAt(order.x, order.y) === grid.compAt(u.x, u.y);
    if (!place) return false;
    // A building stands on tiles nobody can walk on, so go by the end of the path: is that close enough?
    const reach = work ? def.buildRange : def.weapon.range, goal = order.field.goal;
    const gx = ((goal % grid.W) + 0.5) * TILE, gy = (Math.floor(goal / grid.W) + 0.5) * TILE;
    return edgeDist2(place, gx, gy) <= reach * reach;
  }

  nextOrder(u) {
    u.orders.shift();
    beginLeg(u, this.world.tick);
  }
}

/** Reset steering state for a unit's new current order. Whatever it was doing to a wreck, it has stopped. */
export function beginLeg(u, tick) {
  letGo(u);
  u.retargetAt = tick;
  u.progBest = Infinity;
  u.progTick = tick;
  u.progMode = -1;
  u.unstickUntil = 0;
  u.direct = false;
}
