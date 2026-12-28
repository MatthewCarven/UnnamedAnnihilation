// Combat, one tick at a time, after movement: every unit and every turret picks
// a target, turns its gun and maybe fires; shots in the air fly and hit what they
// meet; then all of the tick's damage lands at once and the dead leave the game.
// Last, idle units that were shot at see about it (answer.js).
//
// Damage waits for the end of the tick so that nobody gains from being earlier
// in the list: two units that kill each other in the same tick both die.
//
// Units are upright cylinders and buildings upright boxes on whole tiles: how far
// away a building is, and whether a shot or a blast touches it, goes by the
// nearest point of its footprint.
//
// A turret is a building with a gun, and goes through the same code as a unit:
// where it says `u` for whoever is shooting, it may be either.
//
// Power: some guns need it to load, or to spin. Combat comes before the economy in
// a tick, so a gun's tick is in two halves. Here it fires what is loaded and says
// what it would use to go on at full speed (`wants`). Then the economy finds out
// how much of that there is, and hands each gun its share (`load`), which does
// exactly the loading that much Power pays for and says what it took. So nothing
// is loaded without being paid for, in the same tick, or paid for and not loaded.
//
// In the fog (sight.js) a gun can be aimed at what somebody on its side sees. Lobbed fire can also be aimed at a
// blip on the radar, though it lands wide, and at a building that is only remembered.
//
// Heights (z) are world units above sea level. Direct fire flies dead straight.
// Arc weapons lob: launch slope fixed, speed solved, so only sqrt is needed.

import { UNIT_DEFS, BUILDING_DEFS, WIDEST } from './defs.js';
import { heightAt, groundZ } from './map.js';
import { sin, cos, atan2, angleDiff, degrees, ANGLE_MASK } from './fmath.js';
import { SEA_LEVEL, TILE } from './constants.js';
import { follow } from './repath.js';
import { Shields } from './shields.js';
import { answerFire, goBack, quarry } from './answer.js';
import { damageOf, defOf, finished, footprintDist2, idle, isJob, ownIdea } from './common.js';

const CELL = 128;                 // spatial hash cell for target and hit searches, world units
const MAX_RADIUS = WIDEST;        // no unit is wider than this
const HIGH_GROUND = 0.6;          // extra range per unit of height above the target...
const HIGH_GROUND_MAX = 0.2;      // ...up to this share of the weapon's range
const AIM_HEIGHT = 0.55;          // aim this far up the target
const AIM_TOL = degrees(3);       // fire once the turret is this close to the aim
const SCAN_TICKS = 6;             // look for a (better) target this often, plus 0-4 ticks at random
const SCAN_BEST = 6;              // try this many of the best candidates against the terrain
const KEEP_TARGET = 0.75;         // a target already chosen counts as this much closer
const CHASE_IN = 0.93;            // a chase ends once this far inside the weapon's range
const LOS_STEP = 10;              // world units between line-of-sight samples
const SHOT_STEP = 9;              // and between terrain samples along a shot's path
const OVERFLY = 1.2;              // a direct shot that hits nothing goes this far past its range
const RIM = 0.2;                  // share of splash damage left at the rim
const SIEGE_UNITS = 2;            // for a siege gun a unit counts as this many times as far off as a building, and more when it moves
const BLIND = 55;                 // a shell aimed at a blip strays by up to so much more: nobody sees where they land
const STEADY_SPEED = 0.05;        // slower than this (per tick) counts as standing still

const isWall = (t) => t.kind === 'building' && BUILDING_DEFS[t.type].role === 'wall';

/** On these orders a unit stops for whatever comes in range. */
const stopsToFight = (order) => order.kind === 'attackMove' || ownIdea(order);

export class Combat {
  constructor(world) {
    this.world = world;
    const map = world.map;
    this.cw = Math.ceil(map.worldW / CELL);
    this.ch = Math.ceil(map.worldH / CELL);
    this.head = new Int32Array(this.cw * this.ch);
    this.next = new Int32Array(64);
    this.units = [];  // who is in the hash
    this.hurts = [];  // this tick: { who, by }, for anybody who might answer fire
    this.wants = [];  // this tick: { by, wp, power }, the Power guns could use, and { by, fill, power } for Bell Jars
    this.shields = new Shields(world);
    // The buildings, by how they get shot at: like units, after them, or last of all.
    this.turrets = [];
    this.others = [];
    this.walls = [];
    this.best = new Array(SCAN_BEST).fill(null);
    this.bestScore = new Float64Array(SCAN_BEST);
    // The last aim worked out: a heading, how far, the height difference, the arc, and whether it's only at a blip.
    this.aim = { angle: 0, dist: 0, dz: 0, x: 0, y: 0, z: 0, climb: 0, blind: false };
  }

  step() {
    const units = this.world.entities;
    this.buildHash(units);
    this.sortBuildings();
    this.wants.length = this.hurts.length = 0;
    this.shields.gather(this.wants);
    for (const u of units) this.operate(u);
    for (const b of this.turrets) this.engage(b, BUILDING_DEFS[b.type].weapon, null, true);
    this.flyShots();
    this.world.missiles.step();
    this.settle();
    this.shields.settle();
    if (this.hurts.length) answerFire(this, this.hurts);
  }

  buildHash(units) {
    const map = this.world.map;
    this.units = units;
    if (this.next.length < units.length) this.next = new Int32Array(units.length * 2);
    this.head.fill(-1);
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      u.z = groundZ(map, u.x, u.y);
      const c = this.clampY(u.y) * this.cw + this.clampX(u.x);
      this.next[i] = this.head[c];
      this.head[c] = i;
    }
  }

  /** An unfinished turret is only a building. */
  sortBuildings() {
    this.turrets.length = this.others.length = this.walls.length = 0;
    for (const b of this.world.buildings) {
      const def = BUILDING_DEFS[b.type];
      (def.role === 'wall' ? this.walls : def.weapon && finished(b) ? this.turrets : this.others).push(b);
    }
  }

  clampX(x) { return Math.min(this.cw - 1, Math.max(0, Math.floor(x / CELL))); }
  clampY(y) { return Math.min(this.ch - 1, Math.max(0, Math.floor(y / CELL))); }

  /** Everybody in the cells within `far` of a unit or a building (so: check the distance), the dead of this tick too. */
  eachNear(o, far, fn) {
    const dx = far + ((o.w ?? 0) * TILE) / 2, dy = far + ((o.h ?? 0) * TILE) / 2;
    const x0 = this.clampX(o.x - dx), x1 = this.clampX(o.x + dx);
    const y0 = this.clampY(o.y - dy), y1 = this.clampY(o.y + dy);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (let j = this.head[cy * this.cw + cx]; j >= 0; j = this.next[j]) fn(this.units[j]);
      }
    }
  }

  // --- one unit's turn: target, turret, trigger ---

  operate(u) {
    const w = this.world, def = UNIT_DEFS[u.type], wp = def.weapon;
    u.halt = false;
    u.face = -1;
    if (u.charge > 0) this.want(u, def.special, def.special.powerT);

    let order = u.orders[0];
    const job = u.wreck ? w.wreck(u.wreck) : u.building && order && order.kind === 'help' ? order : null;
    if (job) {
      // At work: the gun hand is on the job. It stands still, faces it and holds its fire.
      u.halt = true;
      u.target = 0;
      const dx = job.x - u.x, dy = job.y - u.y;
      u.face = dx * dx + dy * dy > 1 ? atan2(dy, dx) : u.angle; // or it's standing right on it
      if (wp) {
        this.traverse(u, wp, u.face, false);
        this.coolGun(u, wp);
      }
    }
    if (!wp) u.turret = u.angle; // a builder without a gun: nothing to point
    if (!wp || u.halt) return;
    while (order && order.kind === 'attack' && !w.byId.has(order.target)) {
      w.mover.nextOrder(u); // it's dead: on to the next order
      order = u.orders[0];
    }
    if (order && order.kind === 'answer' && !quarry(w, u)) {
      goBack(w, u); // it's dead, or has got away
      order = u.orders[0];
    }

    if (order && order.kind === 'surge' && this.useSpecial(u, def, order)) {
      this.coolGun(u, wp);
      return;
    }

    // The ordered target if it can be hit from here, else whatever is in range.
    let t = null;
    if (order && (order.kind === 'attack' || order.kind === 'answer')) {
      const foe = w.byId.get(order.target), spotted = this.spots(u, wp, foe), found = w.sight.found(u.team, foe);
      if (found) {
        order.x = foe.x;
        order.y = foe.y;
      }
      if (spotted && this.canHit(u, wp, foe, u.wasHalted ? 1 : CHASE_IN)) {
        t = foe;
        u.halt = true;
        u.target = foe.id;
      } else if (spotted && this.tooClose(u, wp, foe)) {
        u.halt = true; // under its minimum range: walking up to it won't help
      } else if (found || !w.sight.sees(u.team, order.x, order.y)) {
        follow(w, u, order);
      } else { // nothing where it was last seen
        if (order.kind === 'answer') goBack(w, u);
        else w.mover.nextOrder(u);
        order = u.orders[0];
      }
    }
    if (!t) t = this.autoTarget(u, wp, order);
    if (t && order && stopsToFight(order)) u.halt = true;
    // Units going to a job keep their own count of when they have stopped (construction.js).
    if (!order || !isJob(order)) u.wasHalted = u.halt;
    this.engage(u, wp, t, u.halt || !order);
  }

  /** Point the gun at a target, or home, and shoot if it bears. A turret picks its target here, and leaves its gun where it was after. */
  engage(u, wp, t, standing) {
    const turret = u.kind === 'building';
    let spot = null;
    if (turret) {
      t = this.toldTo(u, wp);
      if (!t && u.fireAt && !u.fireAt.target) spot = u.fireAt;
      else if (!t && u.holdFire) u.target = 0;
      else t ??= this.autoTarget(u, wp, null);
    }
    let aimed = false;
    if (t || spot) {
      if (t) this.aimAt(u, wp, t);
      else {
        this.aim.blind = false; // it's on the map
        this.aimAtPoint(u, spot.x, spot.y, spot.z);
      }
      aimed = this.traverse(u, wp, this.aim.angle, standing);
    } else if (!turret) {
      this.traverse(u, wp, u.angle, false);
    }
    this.trigger(u, wp, aimed && (!wp.steady || turret || u.speed <= STEADY_SPEED));
  }

  /** The target a turret has been given, if it can be hit just now. With one that's gone, the order is over. */
  toldTo(b, wp) {
    if (!b.fireAt) return null;
    const { target } = b.fireAt, foe = target ? this.world.byId.get(target) : null;
    if (!foe) {
      b.target = 0;
      if (target) b.fireAt = null;
      return null;
    }
    if (!this.spots(b, wp, foe) || !this.canHit(b, wp, foe)) return null;
    b.target = foe.id;
    return foe;
  }

  /** Could a turret ever hit a building (by its id), or a spot on the ground? Units come and go, so of them: yes. */
  inReach(b, target, x, y) {
    const wp = BUILDING_DEFS[b.type].weapon, foe = target ? this.world.byId.get(target) : null;
    if (foe) return foe.kind === 'unit' || this.canHit(b, wp, foe);
    const ground = groundZ(this.world.map, x, y);
    return !target && !!wp.arc && this.canReach(b, wp, x, y, ground, ground, 0, 1);
  }

  /**
   * Turn the turret towards an absolute heading. Turrets with a limited swing
   * stop at its edge; a unit that isn't going anywhere then turns its hull too.
   * True once the gun bears.
   */
  traverse(u, wp, want, turnHull) {
    if (wp.swingT >= 32768) {
      const diff = angleDiff(u.turret, want);
      u.turret = (u.turret + Math.max(-wp.turnT, Math.min(wp.turnT, diff))) & ANGLE_MASK;
    } else {
      // Work relative to the hull, so the turret never takes the way round the back.
      const swing = wp.swingT;
      const rel = Math.max(-swing, Math.min(swing, angleDiff(u.angle, u.turret)));
      const relWant = angleDiff(u.angle, want);
      if (turnHull && (relWant > swing || relWant < -swing)) u.face = want;
      const goal = Math.max(-swing, Math.min(swing, relWant));
      u.turret = (u.angle + rel + Math.max(-wp.turnT, Math.min(wp.turnT, goal - rel))) & ANGLE_MASK;
    }
    const off = angleDiff(u.turret, want);
    return off <= AIM_TOL && off >= -AIM_TOL;
  }

  /**
   * Pull the trigger, or don't: reload, spin and heat all move on by one tick,
   * apart from what waits for Power (see `load`).
   */
  trigger(u, wp, firing) {
    const r = wp.rotary;
    let rate = 1;
    if (r) {
      if (u.vent > 0) {
        u.vent--;
        u.heat = u.vent / r.ventT;
        firing = false;
      }
      u.spin = firing ? Math.min(1, u.spin + r.upT) : Math.max(0, u.spin - r.downT);
      if (!firing && u.vent === 0) u.heat = Math.max(0, u.heat - r.coolT);
      rate = r.minRate + (1 - r.minRate) * u.spin;
    }
    if (firing) {
      while (u.cool <= 0) {
        this.fire(u, wp);
        if (wp.burst > 1 && ++u.fired < wp.burst) {
          u.cool += wp.gapT;
        } else {
          u.fired = 0;
          u.cool += wp.reloadT;
        }
        if (r) {
          u.heat += r.heatPerShot;
          if (u.heat >= 1) {
            u.heat = 1;
            u.vent = r.ventT;
            this.world.events.push({ type: 'vent', id: u.id, x: u.x, y: u.y, z: u.z });
            break;
          }
        }
      }
    }
    if (!wp.power || (r && !firing)) {
      // It costs nothing. While it's firing, what's left over counts towards the next round.
      u.cool = firing ? u.cool - rate : Math.max(0, u.cool - rate);
    } else if (r) {
      u.cool -= r.minRate; // turning over cold is free
      this.want(u, wp, wp.powerT * u.spin);
    } else if (u.cool > 0) {
      this.want(u, wp, wp.powerT); // a plain gun loads, target or no target, until it's loaded
    }
  }

  /** Ask for Power: what a gun could use this tick at full speed. Generators beside a turret make it need less. */
  want(u, wp, power) {
    this.wants.push({ by: u, wp, power: power * (1 - (u.bonus?.gunPower ?? 0)) });
  }

  /** Here is `share` (0..1) of what a gun wanted. It does that much loading, and says how much Power it used. */
  load({ by: u, wp, power, fill }, share) {
    if (fill) {
      this.shields.fill(u, fill * share);
      return power * share;
    }
    if (wp.rotary) {
      u.cool -= (1 - wp.rotary.minRate) * u.spin * share;
      return power * share;
    }
    // Ticks of loading: no more than there are to go.
    const timer = wp.cooldownT ? 'charge' : 'cool';
    const done = Math.min(u[timer], share);
    u[timer] -= done;
    return power * done;
  }

  coolGun(u, wp) {
    this.trigger(u, wp, false);
  }

  // --- choosing targets ---

  /** May u's gun be aimed at this at all? Somebody on its side has to see it; for lobbed fire, a blip or a building they know of will do. */
  spots(u, wp, t) {
    return ((wp.arc ? t.seenBy | t.blipTo | t.knownTo : t.seenBy) & (1 << u.team)) !== 0;
  }

  /** How far the weapon reaches from u to something at height z. */
  reach(wp, uz, z) {
    const up = (uz - z) * HIGH_GROUND;
    return wp.range + (up > 0 ? Math.min(up, wp.range * HIGH_GROUND_MAX) : 0);
  }

  /** In range (scaled by `slack`), and no hill in the way? */
  canHit(u, wp, t, slack = 1) {
    if (t.kind === 'building') {
      const far = this.reach(wp, u.z, t.z) * slack, d2 = footprintDist2(t, u.x, u.y);
      if (d2 > far * far || d2 < wp.minRange * wp.minRange) return false;
      return this.wayClear(u, wp, t.x, t.y, t.z + BUILDING_DEFS[t.type].height * AIM_HEIGHT);
    }
    const d = UNIT_DEFS[t.type];
    return this.canReach(u, wp, t.x, t.y, t.z, t.z + d.height * AIM_HEIGHT, d.radius, slack);
  }

  tooClose(u, wp, t) {
    if (t.kind === 'building') return footprintDist2(t, u.x, u.y) < wp.minRange * wp.minRange;
    const dx = t.x - u.x, dy = t.y - u.y;
    return dx * dx + dy * dy < wp.minRange * wp.minRange;
  }

  canReach(u, wp, x, y, ground, z, radius, slack) {
    const dx = x - u.x, dy = y - u.y;
    const d2 = dx * dx + dy * dy;
    const far = this.reach(wp, u.z, ground) * slack + radius;
    if (d2 > far * far || d2 < wp.minRange * wp.minRange) return false;
    return this.wayClear(u, wp, x, y, z);
  }

  /** Can a shot get from u's gun to a point without meeting a hill? */
  wayClear(u, wp, x, y, z) {
    const mz = u.z + wp.muzzle[1];
    if (wp.arc) return this.pickClimb(wp, u.x, u.y, mz, x, y, z) > 0;
    return this.lineClear(u.x, u.y, mz, x, y, z);
  }

  /** Nothing but air on the straight line between two points? */
  lineClear(x0, y0, z0, x1, y1, z1) {
    const map = this.world.map;
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    const n = Math.ceil(Math.sqrt(dx * dx + dy * dy) / LOS_STEP);
    for (let k = 1; k < n; k++) {
      const f = k / n;
      if (groundZ(map, x0 + dx * f, y0 + dy * f) > z0 + dz * f) return false;
    }
    return true;
  }

  /** The unit's own choice of target, looked over every few ticks. */
  autoTarget(u, wp, order) {
    const w = this.world;
    let t = u.target ? w.byId.get(u.target) : null;
    if (t && (!this.spots(u, wp, t) || !this.canHit(u, wp, t) || (order && isWall(t)))) t = null;
    if (!t && u.target) {
      u.target = 0;
      u.scanAt = w.tick; // lost it: look again now
    }
    if (w.tick < u.scanAt) return t;
    // Random gaps, so neither side always gets to look first.
    u.scanAt = w.tick + SCAN_TICKS + w.rng.int(0, 4);
    const found = this.scan(u, wp, order, t);
    if (found) {
      u.target = found.id;
      return found;
    }
    return t;
  }

  /** The best enemy that can be hit from here, or null: units and turrets first, then other buildings, then walls. */
  scan(u, wp, order, current) {
    const units = this.world.entities;
    const best = this.best;
    const onTheMove = order && !stopsToFight(order);
    let n = 0;
    const far = wp.range * (1 + HIGH_GROUND_MAX) + MAX_RADIUS;
    const limited = onTheMove && wp.swingT < 32768;
    if (onTheMove && wp.steady) return null;
    const x0 = this.clampX(u.x - far), x1 = this.clampX(u.x + far);
    const y0 = this.clampY(u.y - far), y1 = this.clampY(u.y + far);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (let j = this.head[cy * this.cw + cx]; j >= 0; j = this.next[j]) {
          const o = units[j];
          if (o.team === u.team || !this.spots(u, wp, o)) continue;
          const dx = o.x - u.x, dy = o.y - u.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > far * far || d2 < wp.minRange * wp.minRange) continue;
          const od = UNIT_DEFS[o.type];
          let s = Math.sqrt(d2);
          if (s > this.reach(wp, u.z, o.z) + od.radius) continue;
          // Under way, a gun that can't turn all the way round only looks where it can point.
          if (limited && Math.abs(angleDiff(u.angle, atan2(dy, dx))) > wp.swingT) continue;
          if (wp.vs) s /= wp.vs[od.cls] ?? 1;
          if (wp.siege) s *= SIEGE_UNITS * (1 + o.speed);
          else if (wp.arc) s *= 1 + o.speed * 0.2; // shells are slow: prefer what stands still
          if (o === current) s *= KEEP_TARGET;
          n = this.shortlist(o, s, n);
        }
      }
    }
    n = this.listBuildings(this.turrets, u, wp, limited, current, n);
    if (wp.siege) n = this.listBuildings(this.others, u, wp, limited, current, n); // to a siege gun a building is a building
    for (let k = 0; k < n; k++) if (this.canHit(u, wp, best[k])) return best[k];

    // Nobody who shoots back: a building, then. A Barricade only for want of anything better to do.
    n = this.listBuildings(this.others, u, wp, limited, current, 0);
    for (let k = 0; k < n; k++) if (this.canHit(u, wp, best[k])) return best[k];
    if (order) return null;
    n = this.listBuildings(this.walls, u, wp, limited, current, 0);
    for (let k = 0; k < n; k++) if (this.canHit(u, wp, best[k])) return best[k];
    return null;
  }

  /** Add the enemy buildings in a list that are in range to the shortlist, by how near they are. */
  listBuildings(list, u, wp, limited, current, n) {
    for (const b of list) {
      if (b.team === u.team || !this.spots(u, wp, b)) continue;
      const d2 = footprintDist2(b, u.x, u.y), far = this.reach(wp, u.z, b.z);
      if (d2 > far * far || d2 < wp.minRange * wp.minRange) continue;
      if (limited && Math.abs(angleDiff(u.angle, atan2(b.y - u.y, b.x - u.x))) > wp.swingT) continue;
      let s = Math.sqrt(d2);
      if (wp.vs) s /= wp.vs.building ?? 1;
      n = this.shortlist(b, b === current ? s * KEEP_TARGET : s, n);
    }
    return n;
  }

  /** Keep the few best (lowest) scores, in order; equal scores: the lower id. Returns how many are kept, from `n` before. */
  shortlist(o, s, n) {
    const { best, bestScore: score } = this;
    if (n === best.length && (s > score[n - 1] || (s === score[n - 1] && o.id > best[n - 1].id))) return n;
    let k = n < best.length ? n++ : n - 1;
    while (k > 0 && (score[k - 1] > s || (score[k - 1] === s && best[k - 1].id > o.id))) {
      score[k] = score[k - 1];
      best[k] = best[k - 1];
      k--;
    }
    score[k] = s;
    best[k] = o;
    return n;
  }

  // --- aiming ---

  /** Where to point to hit a unit, leading it if it moves. Fills this.aim. */
  aimAt(u, wp, t) {
    this.aim.blind = !((t.seenBy | t.knownTo) & (1 << u.team));
    if (t.kind === 'building') {
      this.aimAtPoint(u, t.x, t.y, t.z + BUILDING_DEFS[t.type].height * AIM_HEIGHT);
      return;
    }
    const d = UNIT_DEFS[t.type];
    const vx = cos(t.angle) * t.speed, vy = sin(t.angle) * t.speed;
    let x = t.x, y = t.y;
    if (t.speed > 0) {
      // Flight time depends on where it will be: a few rounds settle it.
      for (let k = 0; k < 3; k++) {
        const time = this.flightTime(u, wp, x, y, t.z);
        x = t.x + vx * time;
        y = t.y + vy * time;
      }
    }
    this.aimAtPoint(u, x, y, groundZ(this.world.map, x, y) + d.height * AIM_HEIGHT);
  }

  aimAtPoint(u, x, y, z) {
    const a = this.aim;
    a.x = x;
    a.y = y;
    a.z = z;
    const dx = x - u.x, dy = y - u.y;
    a.dist = Math.sqrt(dx * dx + dy * dy);
    a.angle = a.dist > 1e-6 ? atan2(dy, dx) : u.turret;
  }

  /** Ticks for a shot to reach (x, y). */
  flightTime(u, wp, x, y, z) {
    const dx = x - u.x, dy = y - u.y;
    const d = Math.max(0, Math.sqrt(dx * dx + dy * dy) - wp.muzzle[0]);
    if (!wp.arc) return d / wp.speedT;
    const drop = d * wp.arc.climbs[0] - (z - u.z - wp.muzzle[1]);
    return drop > 0 ? Math.sqrt((2 * drop) / wp.gravityT) : 0;
  }

  /**
   * The flattest launch slope whose arc from (x0, y0, z0) to (x1, y1, z1) clears
   * the ground, or 0 if none does. The arc: height = climb*s - drop*(s/d)^2.
   */
  pickClimb(wp, x0, y0, z0, x1, y1, z1) {
    const map = this.world.map;
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    const d = Math.sqrt(dx * dx + dy * dy);
    const n = Math.max(8, Math.ceil(d / 24));
    for (const climb of wp.arc.climbs) {
      const drop = d * climb - dz;
      if (drop <= 0) continue;
      let clear = true;
      for (let k = 1; k < n && clear; k++) {
        const f = k / n;
        clear = groundZ(map, x0 + dx * f, y0 + dy * f) <= z0 + d * climb * f - drop * f * f;
      }
      if (clear) return climb;
    }
    return 0;
  }

  // --- firing ---

  /** Fire at this.aim, with the weapon's scatter. */
  fire(u, wp) {
    const a = this.aim, rng = this.world.rng;
    if (!wp.arc) {
      const off = Math.round((rng.next() + rng.next() - 1) * wp.spreadT);
      const arm = wp.arms && (u.fired % 2 ? wp.arms : -wp.arms); // right and left in turn
      const tilt = (rng.next() + rng.next() - 1) * sin(wp.spreadT) * 0.5;
      this.launch(u, wp, (a.angle + off) & ANGLE_MASK, a.dist, a.z, tilt, arm);
      return;
    }
    const way = rng.int(0, ANGLE_MASK), r = Math.sqrt(rng.next()) * (wp.arc.scatter * a.dist + (a.blind ? BLIND : 0));
    this.lob(u, wp, a.x + cos(way) * r, a.y + sin(way) * r, a.z);
  }

  /** A straight shot along `angle` that would be at height z after `dist`. From `arm` to the right of the middle, it still goes there. */
  launch(u, wp, angle, dist, z, tilt = 0, arm = 0) {
    const fwd = wp.muzzle[0], sx = u.x - sin(angle) * arm, sy = u.y + cos(angle) * arm;
    if (arm) angle = (angle - atan2(arm, Math.max(fwd, dist))) & ANGLE_MASK;
    const c = cos(angle), s = sin(angle);
    const x = sx + c * fwd, y = sy + s * fwd, mz = u.z + wp.muzzle[1];
    const slope = (z - mz) / Math.max(1, dist - fwd) + tilt;
    const v = wp.speedT / Math.sqrt(1 + slope * slope);
    const life = Math.ceil((this.reach(wp, u.z, z) * OVERFLY) / wp.speedT);
    return this.addShot(u, wp, x, y, mz, c * v, s * v, slope * v, life);
  }

  /** A lobbed shot that would land on (x, y, z). */
  lob(u, wp, x, y, z) {
    let dx = x - u.x, dy = y - u.y;
    const far = Math.sqrt(dx * dx + dy * dy) || 1;
    dx /= far;
    dy /= far;
    const fwd = Math.min(wp.muzzle[0], far * 0.5);
    const mx = u.x + dx * fwd, my = u.y + dy * fwd, mz = u.z + wp.muzzle[1];
    const d = far - fwd;
    // Prefer an arc that clears the ground; failing that, the steepest one.
    const climbs = wp.arc.climbs;
    const climb = this.pickClimb(wp, mx, my, mz, x, y, z) || climbs[climbs.length - 1];
    const drop = Math.max(1, d * climb - (z - mz));
    const time = Math.sqrt((2 * drop) / wp.gravityT);
    const v = d / time;
    return this.addShot(u, wp, mx, my, mz, dx * v, dy * v, climb * v, Math.ceil(time) + 200);
  }

  addShot(u, wp, x, y, z, vx, vy, vz, life) {
    const w = this.world;
    const p = {
      id: w.nextShotId++, wp, team: u.team, owner: u.id, damage: damageOf(u, wp), // as it is now, whatever becomes of the unit
      x, y, z, vx, vy, vz, prevX: x, prevY: y, prevZ: z, life,
    };
    w.shots.push(p);
    w.events.push({ type: 'shot', id: u.id, team: u.team, weapon: wp.key, siege: wp.siege, shot: p.id, x, y, z, vx, vy });
    return p;
  }

  /** The Prime's Surge Shot: walk into range, turn to face, fire once. True while it has the turret. */
  useSpecial(u, def, order) {
    const w = this.world, sp = def.special;
    let foe = order.target ? w.byId.get(order.target) : null;
    if (foe && !this.spots(u, sp, foe)) foe = null; // out of sight: at the last place, then
    if (foe) {
      order.x = foe.x;
      order.y = foe.y;
    }
    const ground = groundZ(w.map, order.x, order.y);
    const z = ground + (foe ? defOf(foe).height * AIM_HEIGHT : 4);
    const slack = u.wasHalted ? 1 : CHASE_IN;
    const inReach = foe && foe.kind === 'building'
      ? this.canHit(u, sp, foe, slack)
      : this.canReach(u, sp, order.x, order.y, ground, z, 0, slack);
    if (!inReach) {
      if (foe) follow(w, u, order);
      u.wasHalted = false;
      return false;
    }
    u.halt = true;
    u.wasHalted = true;
    if (u.charge > 0) return false; // queued up and not ready: stand by, and use the rifle meanwhile
    if (foe) this.aimAt(u, sp, foe);
    else this.aimAtPoint(u, order.x, order.y, z);
    if (this.traverse(u, sp, this.aim.angle, true)) {
      const p = this.launch(u, sp, this.aim.angle, this.aim.dist, this.aim.z);
      // Aimed at a spot on the ground: go off there, not somewhere past it.
      if (!foe) p.life = Math.max(1, Math.ceil((this.aim.dist - sp.muzzle[0]) / sp.speedT));
      u.charge = sp.cooldownT; // the next one has to be paid for: see `load`
      w.mover.nextOrder(u);
    }
    return true;
  }

  // --- shots in the air ---

  flyShots() {
    const shots = this.world.shots;
    let kept = 0;
    for (let i = 0; i < shots.length; i++) if (this.fly(shots[i])) shots[kept++] = shots[i];
    shots.length = kept;
  }

  /** Move a shot by one tick. False once it has hit something or run out. */
  fly(p) {
    const w = this.world, wp = p.wp;
    const x0 = p.x, y0 = p.y, z0 = p.z;
    let vz = p.vz;
    if (wp.arc) {
      vz -= wp.gravityT / 2;     // exact for constant gravity, whatever the tick length
      p.vz -= wp.gravityT;
    }
    const x1 = x0 + p.vx, y1 = y0 + p.vy, z1 = z0 + vz;
    p.prevX = x0;
    p.prevY = y0;
    p.prevZ = z0;
    p.x = x1;
    p.y = y1;
    p.z = z1;
    p.life--;

    let f = this.groundHit(x0, y0, z0, x1, y1, z1); // share of the step flown, > 1 if nothing hit
    let what = 'ground', victim = null;
    const hit = this.unitHit(p, x0, y0, z0, x1, y1, z1);
    if (hit && this.hitAt <= f) {
      f = this.hitAt;
      what = 'unit';
      victim = hit;
    }
    const wall = w.buildings.length ? this.buildingHit(p, x0, y0, z0, x1, y1, z1) : null;
    if (wall && this.hitAt < f) {
      f = this.hitAt;
      what = 'building';
      victim = wall;
    }
    const dome = this.shields.up.length ? this.shields.meet(p, x0, y0, z0, x1, y1, z1) : null;
    if (dome && this.shields.f < f) {
      f = this.shields.f;
      what = 'dome';
      victim = dome;
    }
    if (f > 1) {
      if (p.life > 0) return true;
      f = 1;
      what = 'air';
    }
    const x = x0 + (x1 - x0) * f, y = y0 + (y1 - y0) * f, z = z0 + (z1 - z0) * f;
    if (what === 'ground' && heightAt(w.map, x, y) < SEA_LEVEL) what = 'water';
    if (victim) {
      const damage = p.damage * (wp.vs ? wp.vs[defOf(victim).cls] ?? 1 : 1);
      if (what === 'dome') this.shields.take(victim, damage);
      else victim.dmgIn += damage;
      this.noteHurt(victim, p.owner);
    }
    if (wp.splash && what !== 'dome') this.splash(x, y, z, p.damage, wp.splash, wp.vs, wp.hurtsFriends ? -1 : p.team, victim, p.owner);
    w.events.push({
      type: 'hit', weapon: wp.key, shot: p.id, team: p.team, what, id: victim ? victim.id : 0,
      x, y, z, px: x0, py: y0, pz: z0, f,
    });
    return false;
  }

  /** How far along the step the shot meets the ground, or 2 if it doesn't. */
  groundHit(x0, y0, z0, x1, y1, z1) {
    const map = this.world.map;
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    const n = Math.max(1, Math.ceil(Math.sqrt(dx * dx + dy * dy) / SHOT_STEP));
    let lo = 0;
    for (let k = 1; k <= n; k++) {
      const f = k / n;
      if (groundZ(map, x0 + dx * f, y0 + dy * f) < z0 + dz * f) {
        lo = f;
        continue;
      }
      let hi = f;
      for (let j = 0; j < 4; j++) {
        const mid = (lo + hi) / 2;
        if (groundZ(map, x0 + dx * mid, y0 + dy * mid) < z0 + dz * mid) lo = mid;
        else hi = mid;
      }
      return hi;
    }
    return 2;
  }

  /** The first enemy the shot meets on this step (units are upright cylinders). Sets this.hitAt. */
  unitHit(p, x0, y0, z0, x1, y1, z1) {
    const units = this.world.entities, size = p.wp.size;
    const pad = MAX_RADIUS + size;
    const cx0 = this.clampX(Math.min(x0, x1) - pad), cx1 = this.clampX(Math.max(x0, x1) + pad);
    const cy0 = this.clampY(Math.min(y0, y1) - pad), cy1 = this.clampY(Math.max(y0, y1) + pad);
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    const a = dx * dx + dy * dy;
    let best = null, bestF = 2;
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let j = this.head[cy * this.cw + cx]; j >= 0; j = this.next[j]) {
          const o = units[j];
          if (o.team === p.team) continue; // shots pass their own side by
          const d = UNIT_DEFS[o.type];
          const r = d.radius + size;
          const ex = x0 - o.x, ey = y0 - o.y;
          const c = ex * ex + ey * ey - r * r;
          let tIn = 0, tOut = 1;
          if (a > 1e-12) {
            const b = ex * dx + ey * dy;
            const disc = b * b - a * c;
            if (disc < 0) continue;
            const root = Math.sqrt(disc);
            tIn = Math.max(0, (-b - root) / a);
            tOut = Math.min(1, (-b + root) / a);
            if (tIn > tOut) continue;
          } else if (c > 0) {
            continue;
          }
          const top = o.z + d.height + size;
          const zIn = z0 + dz * tIn, zOut = z0 + dz * tOut;
          let f = tIn;
          if (zIn > top) {
            if (zOut > top) continue;             // passes overhead
            f = tIn + ((tOut - tIn) * (zIn - top)) / (zIn - zOut); // comes down on it
          }
          if (f < bestF || (f === bestF && o.id < best.id)) {
            bestF = f;
            best = o;
          }
        }
      }
    }
    this.hitAt = bestF;
    return best;
  }

  /** The first enemy building the shot meets on this step, looked up by tile. Sets this.hitAt. */
  buildingHit(p, x0, y0, z0, x1, y1, z1) {
    const { plots, byId } = this.world, size = p.wp.size;
    const tx0 = Math.floor((Math.min(x0, x1) - size) / TILE), tx1 = Math.floor((Math.max(x0, x1) + size) / TILE);
    const ty0 = Math.floor((Math.min(y0, y1) - size) / TILE), ty1 = Math.floor((Math.max(y0, y1) + size) / TILE);
    let best = null, bestF = 2, seen = 0;
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const id = plots.at(tx, ty);
        if (!id || id === seen) continue;
        seen = id;
        const b = byId.get(id);
        if (b.team === p.team) continue;
        const f = enterBox(b, size, BUILDING_DEFS[b.type].height, x0, y0, z0, x1, y1, z1);
        if (f < bestF || (f === bestF && best && b.id < best.id)) {
          bestF = f;
          best = b;
        }
      }
    }
    this.hitAt = bestF;
    return best;
  }

  // --- damage ---

  /** Everything within `radius` takes damage, less towards the rim. Team `spare` is left out (-1: nobody is). */
  splash(x, y, z, damage, radius, vs, spare, victim, owner) {
    const units = this.world.entities;
    const pad = radius + MAX_RADIUS;
    const cx0 = this.clampX(x - pad), cx1 = this.clampX(x + pad);
    const cy0 = this.clampY(y - pad), cy1 = this.clampY(y + pad);
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        for (let j = this.head[cy * this.cw + cx]; j >= 0; j = this.next[j]) {
          const o = units[j];
          if (o === victim || o.id === owner || o.team === spare || o.dead) continue;
          const d = UNIT_DEFS[o.type];
          const dx = o.x - x, dy = o.y - y;
          const flat = Math.max(0, Math.sqrt(dx * dx + dy * dy) - d.radius);
          const up = z > o.z + d.height ? z - o.z - d.height : z < o.z ? o.z - z : 0;
          const dist = Math.sqrt(flat * flat + up * up);
          if (dist >= radius) continue;
          const share = 1 - (1 - RIM) * (dist / radius);
          o.dmgIn += damage * share * (vs ? vs[d.cls] ?? 1 : 1);
          this.noteHurt(o, owner);
        }
      }
    }
    for (const b of this.world.buildings) {
      if (b === victim || b.team === spare || b.dead) continue;
      const flat2 = footprintDist2(b, x, y);
      if (flat2 >= radius * radius) continue;
      const top = b.z + BUILDING_DEFS[b.type].height;
      const up = z > top ? z - top : 0;
      const dist = Math.sqrt(flat2 + up * up);
      if (dist >= radius) continue;
      b.dmgIn += damage * (1 - (1 - RIM) * (dist / radius)) * (vs ? vs.building ?? 1 : 1);
      this.noteHurt(b, owner);
    }
  }

  /** Remember who hurt whom, if it's somebody who would do something about it. Blasts have no owner. */
  noteHurt(who, by) {
    if (by) this.world.sight.expose(by, who.team);
    if (by && (who.kind === 'building' || idle(who))) this.hurts.push({ who, by });
  }

  /** Land the tick's damage all at once. Deaths can set off blasts that kill more, until it's quiet. */
  settle() {
    const w = this.world, units = w.entities, { buildings } = w;
    let any = false;
    for (;;) {
      const dead = [];
      takeDamage(units, dead);
      takeDamage(buildings, dead);
      if (!dead.length) break;
      any = true;
      for (const o of dead) {
        if (o.kind === 'building') this.collapse(o);
        else this.die(o);
      }
    }
    if (!any) return;
    for (const u of units) if (u.dead) w.byId.delete(u.id);
    w.entities = units.filter((u) => !u.dead);
    const gone = buildings.filter((b) => b.dead);
    if (gone.length) w.plots.clear(gone);
  }

  die(u) {
    const w = this.world, def = UNIT_DEFS[u.type];
    u.hp = 0;
    w.count(u.team, 'lost');
    w.wreckage.add({
      kind: 'unit', type: u.type, team: u.team, x: u.x, y: u.y,
      angle: u.angle, turret: u.turret, alloy: def.wreck, tick: w.tick,
    });
    w.events.push({ type: 'death', id: u.id, unit: u.type, team: u.team, x: u.x, y: u.y, z: u.z });
    if (def.blast) this.splash(u.x, u.y, u.z, def.blast.damage, def.blast.splash, null, -1, u, 0);
  }

  /** A building comes down: rubble, and a blast if it had anything in it to blow. */
  collapse(b) {
    const w = this.world, def = BUILDING_DEFS[b.type];
    b.hp = 0;
    if (finished(b)) w.count(b.team, 'fallen');
    w.wreckage.add({
      kind: 'building', type: b.type, team: b.team, x: b.x, y: b.y,
      angle: 0, turret: 0, w: b.w, h: b.h, built: b.built, alloy: Math.floor(def.wreck * b.built), tick: w.tick,
    });
    w.events.push({ type: 'collapse', id: b.id, team: b.team, building: b.type, x: b.x, y: b.y, z: b.z, w: b.w, h: b.h, built: b.built });
    if (def.blast && b.built > 0) this.splash(b.x, b.y, b.z, def.blast.damage * b.built, def.blast.splash, null, -1, b, 0);
  }
}

/** Take this round's damage off everything in a list, and add whatever that kills to `dead`. */
function takeDamage(list, dead) {
  for (const o of list) {
    if (o.dmgIn === 0) continue;
    if (!o.dead) {
      o.hp -= o.dmgIn;
      if (o.hp <= 0) {
        o.dead = true;
        dead.push(o);
      }
    }
    o.dmgIn = 0;
  }
}

/**
 * How far along a step (0..1) a shot meets a building, or 2 if it misses. The
 * building is a box, `size` bigger all round; a shot can come in at the side or
 * down through the roof.
 */
function enterBox(b, size, height, x0, y0, z0, x1, y1, z1) {
  const hx = (b.w * TILE) / 2 + size, hy = (b.h * TILE) / 2 + size;
  let tIn = 0, tOut = 1;
  for (const [from, d, mid, half] of [[x0, x1 - x0, b.x, hx], [y0, y1 - y0, b.y, hy]]) {
    if (Math.abs(d) < 1e-12) {
      if (from < mid - half || from > mid + half) return 2;
      continue;
    }
    const a = (mid - half - from) / d, c = (mid + half - from) / d;
    tIn = Math.max(tIn, Math.min(a, c));
    tOut = Math.min(tOut, Math.max(a, c));
    if (tIn > tOut) return 2;
  }
  const top = b.z + height + size;
  const zIn = z0 + (z1 - z0) * tIn, zOut = z0 + (z1 - z0) * tOut;
  if (zIn <= top) return tIn;
  if (zOut > top) return 2; // passes overhead
  return tIn + ((tOut - tIn) * (zIn - top)) / (zIn - zOut);
}
