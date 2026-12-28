// Shots, flashes, explosions, smoke and scorch marks. Looks only: the sim emits
// events and carries on, and nothing here feeds back into it.
//
// Every effect is a record with a birth time, and where its bits are now is
// worked out from its age, so there is nothing to update each frame. The clock is
// simulation time (tick 12.4, say, in ms), so effects pause with the game and
// line up with the interpolated units.
//
// Soft shapes are pre-drawn sprites; hard ones (tracers, sparks) are gathered
// into one path per colour. That keeps hundreds of shots to a few dozen calls.

import { TAU, TICK_MS, TILE } from '../sim/constants.js';
import { BUILDING_DEFS, GIANT, MISSILE_DEFS, RIFT, UNIT_DEFS, WEAPONS } from '../sim/defs.js';
import { groundZ } from '../sim/map.js';
import { hash2i } from '../sim/rng.js';
import { TASK_COLORS, soundness } from './bases.js';

const LIFT = 0.42;            // how far up the screen a unit of height moves a lobbed shell
const FLAT_Z = 24;            // below this height above ground, shots are drawn where they are
const MAX_BITS = 700;         // live effects; the oldest go first, but for a Sunfall's: whatever that flattens would crowd it out
const MAX_SCORCH = 260;
const SCORCH_MS = 75000;
const FROM_FOG = 300;         // a beam out of the dark is drawn from no nearer than this
const WRECK_SMOKE_MS = 14000;
const PACE = 92;              // world units a giant covers with a step of each foot
const VIOLET = '201,160,255'; // light with Isotope in it
const GLASS = '196,240,255';  // and a dome's

const sprites = {};

/** A soft round sprite from gradient stops, 64 px across. */
function soft(stops) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [at, colour] of stops) grad.addColorStop(at, colour);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return c;
}

/** A blotchy sprite: a handful of soft blobs, for smoke, dust and scorch. */
function blotch(seed, colour, blobs, reach, size) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  for (let k = 0; k < blobs; k++) {
    const a = (hash2i(k, seed, 91) / 4294967296) * TAU, d = (hash2i(k, seed, 92) / 4294967296) * reach;
    const s = size * (0.6 + 0.7 * (hash2i(k, seed, 93) / 4294967296));
    const x = 32 + Math.cos(a) * d, y = 32 + Math.sin(a) * d;
    const grad = g.createRadialGradient(x, y, 0, x, y, s);
    grad.addColorStop(0, `rgba(${colour},0.55)`);
    grad.addColorStop(1, `rgba(${colour},0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }
  return c;
}

function makeSprites() {
  sprites.flash = soft([[0, 'rgba(255,255,245,1)'], [0.25, 'rgba(255,236,170,0.9)'], [0.6, 'rgba(255,170,70,0.35)'], [1, 'rgba(255,120,30,0)']]);
  sprites.fire = soft([[0, 'rgba(255,240,190,1)'], [0.35, 'rgba(255,165,60,0.95)'], [0.7, 'rgba(205,70,20,0.55)'], [1, 'rgba(120,30,10,0)']]);
  sprites.surge = soft([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(205,255,236,0.95)'], [0.6, 'rgba(60,225,175,0.45)'], [1, 'rgba(20,160,130,0)']]);
  sprites.pulse = soft([[0, 'rgba(255,255,255,1)'], [0.22, 'rgba(255,250,214,0.95)'], [0.55, 'rgba(255,222,110,0.4)'], [1, 'rgba(255,205,70,0)']]);
  sprites.rift = soft([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(235,215,255,0.95)'], [0.6, 'rgba(160,95,255,0.45)'], [1, 'rgba(110,50,220,0)']]);
  sprites.glint = soft([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(214,244,255,0.9)'], [0.6, 'rgba(110,205,255,0.38)'], [1, 'rgba(60,160,255,0)']]);
  sprites.smoke = [1, 2, 3].map((s) => blotch(s, '46,44,43', 7, 14, 17));
  sprites.haze = [11, 12, 13].map((s) => blotch(s, '150,144,138', 13, 14, 17)); // from damaged buildings: pale, to show against dark roofs
  sprites.dust = [4, 5].map((s) => blotch(s, '176,154,118', 6, 13, 16));
  sprites.steam = blotch(6, '232,238,242', 6, 13, 16);
  sprites.scorch = [7, 8, 9].map((s) => blotch(s, '14,12,11', 9, 15, 15));
}

const [MENDED, RECLAIMED, SALVAGED] = ['repair', 'reclaim', 'salvage'].map((task) => [1, 3, 5].map((k) => parseInt(TASK_COLORS[task].slice(k, k + 2), 16)).join(','));
const rand = (a, b) => hash2i(a, b, 4242) / 4294967296; // looks only

/** A Limelight's beam, from the gun to where it has got to: an edge in the team's colour (none once it's fading), yellow, and a white core. */
function drawBeam(ctx, x0, y0, x1, y1, p, width, strength) {
  ctx.lineCap = 'round';
  for (const [w, colour] of [[4.4, p ? `${p.base}66` : 'rgba(255,214,110,0.22)'], [2.1, 'rgba(255,222,120,0.85)'], [1, '#ffffff']]) {
    ctx.globalAlpha = strength;
    ctx.lineWidth = width * w;
    ctx.strokeStyle = colour;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** Where to draw a beam from that came out of the dark: far enough back along the way it came. */
function outOfFog({ x, y }, px, py) {
  const dx = px - x, dy = py - y, d = Math.hypot(dx, dy) || 1, k = Math.max(1, FROM_FOG / d);
  return { x: x + dx * k, y: y + dy * k };
}

export class Effects {
  constructor() {
    if (!sprites.flash) makeSprites();
    this.reset();
  }

  reset() {
    this.bits = [];       // { kind, x, y, t, life, size, ... }
    this.scorch = [];
    this.landing = [];    // shots that ended on the last tick: drawn up to where they hit
    this.beams = new Map(); // a Limelight's shot -> where it left the gun: it's drawn as a beam from there
    this.kick = new Map();  // unit id -> time of its last shot
    this.phase = new Map(); // rotary gun's id -> { a, prev }: how far its barrels have turned
    this.arm = new Map();   // giant's id -> which arm fired last, -1 the left or 1 the right
    this.walk = new Map();  // giant's id -> { a, prev, x, y }: how far it has walked, in radians, a full turn being a step with each foot
    this.struck = new Map(); // Bell Jar's id -> when its dome was last hit
    this.opened = new Map(); // and when that last went up
    this.footfalls = [];    // where one has put a foot down on the last tick: { x, y }
    this.wind = { a: 0, prev: 0 }; // how far every wind rotor has turned: they share one wind
    this.n = 0;
  }

  /** Simulation time at a point between the last two ticks. */
  static clock(world, alpha) {
    return (world.tick - 1 + alpha) * TICK_MS;
  }

  add(kind, x, y, t, life, size, extra) {
    this.bits.push({ kind, x, y, t, life, size, seed: this.n++, ...extra });
  }

  /** Take in what happened on the tick just stepped. Call once after every world.step(). */
  consume(world) {
    const now = (world.tick - 1) * TICK_MS;
    this.landing = [];
    for (const e of world.events) {
      if (e.type === 'shot') this.shot(e, now, world);
      else if (e.type === 'taken') this.taken(e, now);
      else if (e.type === 'hit') {
        const from = this.beams.get(e.shot) ?? (WEAPONS[e.weapon].look === 'lance' ? outOfFog(e, e.px, e.py) : undefined);
        this.landing.push(from ? { ...e, from } : e);
        if (from) this.beam(e, from, now + e.f * TICK_MS);
        this.hit(world, e, now + e.f * TICK_MS);
      } else if (e.type === 'death') this.death(e, now + TICK_MS);
      else if (e.type === 'collapse') this.collapse(e, now + TICK_MS);
      else if (e.type === 'scrapped') this.takenDown(e, now + TICK_MS);
      else if (e.type === 'repaired') this.mended(world, e, now + TICK_MS);
      else if (e.type === 'reclaimed') this.usedUp(e, now + TICK_MS, RECLAIMED, 10);
      else if (e.type === 'salvaged') this.stripped(world, e, now + TICK_MS);
      else if (e.type === 'site') this.groundbreak(e, now);
      else if (e.type === 'built') this.finish(e, now + TICK_MS);
      else if (e.type === 'produced') this.add('ring', e.x, e.y, now, 420, 20, { colour: '232,241,255', width: 2.2 });
      else if (e.type === 'launch') this.launch(e, now, 1);
      else if (e.type === 'guard') this.launch(e, now, 0.4);
      else if (e.type === 'intercepted') this.intercepted(world, e, now + TICK_MS);
      else if (e.type === 'landed') this.landed(e, now + TICK_MS);
      else if (e.type === 'domeUp') this.domeUp(e, now);
      else if (e.type === 'domeDown') this.domeDown(e, now + TICK_MS);
      else if (e.type === 'vent') {
        for (let k = 0; k < 7; k++) this.add('steam', e.x, e.y, now + k * 230, 900, 9 + 5 * rand(this.n, 1), { vx: (rand(this.n, 2) - 0.5) * 16, vy: -18 - 10 * rand(this.n, 3) });
      }
    }
    for (const p of world.shots) if (p.wp.look === 'lance' && !this.beams.has(p.id)) this.beams.set(p.id, outOfFog(p, p.prevX, p.prevY));
    for (const p of world.shots) { // a Longreach's shell leaves a trail across the sky
      if (!p.wp.siege || p.wp.rotary) continue;
      const up = Math.max(0, p.z - groundZ(world.map, p.x, p.y) - FLAT_Z) * LIFT;
      this.add('smoke', p.x, p.y - up, now + TICK_MS, 700, 7, { fade: 0.4 });
    }
    for (const [list, size] of [[world.missiles.list, 15], [world.missiles.guards, 7]]) {
      for (const m of list) this.add('smoke', m.x + (rand(this.n, 5) - 0.5) * size, m.y - this.up(world, m), now + TICK_MS, 100 * size, size, { vx: 8 * (rand(this.n, 6) - 0.5), vy: 8 * (rand(this.n, 7) - 0.5), fade: 0.5 });
    }
    this.footfalls = [];
    for (const u of world.entities) if (UNIT_DEFS[u.type].radius > GIANT) this.stride(u, now);
    // Barrels turn with the spin; the angle is ours alone.
    for (const u of world.entities) this.roll(u, UNIT_DEFS[u.type].weapon);
    for (const b of world.buildings) if (b.built >= 1) this.roll(b, BUILDING_DEFS[b.type].weapon);
    this.wind.prev = this.wind.a;
    this.wind.a += Math.min(0.42, 0.018 * (world.wind ?? 0)); // radians a tick, short of where three vanes seem to run backwards
    if (world.tick % 100 === 0) {
      for (const id of this.phase.keys()) if (!world.byId.has(id)) this.phase.delete(id);
      for (const list of [this.kick, this.arm, this.walk, this.struck, this.opened]) for (const id of list.keys()) if (!world.byId.has(id)) list.delete(id);
      for (const id of this.beams.keys()) if (!world.shots.some((p) => p.id === id)) this.beams.delete(id); // they came down in the dark
    }
    if (this.bits.length > 64 && world.tick % 10 === 0) this.bits = this.bits.filter((b) => now - b.t < b.life);
    if (this.bits.length > MAX_BITS) {
      let over = this.bits.length - MAX_BITS;
      this.bits = this.bits.filter((b) => b.keep || over-- <= 0);
    }
    if (this.scorch.length > MAX_SCORCH) this.scorch.splice(0, this.scorch.length - MAX_SCORCH);
  }

  /** Turn a rotary's barrels by a tick's worth. */
  roll(x, weapon) {
    if (!weapon?.rotary) return;
    const p = this.phase.get(x.id);
    if (p) {
      p.prev = p.a;
      p.a += x.spin * (weapon.arc ? 0.42 : 0.9); // radians a tick at full spin, slow enough to see
    } else {
      this.phase.set(x.id, { a: 0, prev: 0 });
    }
  }

  /** Walk a giant on by a tick's worth, turning on the spot included, and put a foot down when it's time. */
  stride(u, now) {
    let s = this.walk.get(u.id);
    if (!s) this.walk.set(u.id, (s = { a: 0, prev: 0, x: u.x, y: u.y }));
    const { radius } = UNIT_DEFS[u.type], turned = Math.abs(((u.angle - u.prevAngle + 98304) & 65535) - 32768) * (TAU / 65536);
    s.prev = s.a;
    s.a += ((Math.hypot(u.x - s.x, u.y - s.y) + turned * radius * 0.6) / PACE) * TAU;
    s.x = u.x;
    s.y = u.y;
    if (UNIT_DEFS[u.type].cls === 'crawler') { // no feet: dust from under its tracks as it goes
      if (u.speed > 4 && (u.id + Math.floor(now / TICK_MS)) % 9 === 0) {
        const b = (u.angle * TAU) / 65536, c = Math.cos(b), q = Math.sin(b), out = (rand(this.n, 1) < 0.5 ? -0.75 : 0.75) * radius;
        this.add('dust', u.x - c * radius - q * out, u.y - q * radius + c * out, now, 900, 13, { vx: -c * 14, vy: -q * 14 - 4, fade: 0.45 });
      }
      return;
    }
    const step = Math.floor(s.a / Math.PI - 0.5); // the foot is as far forward as it goes
    if (step === Math.floor(s.prev / Math.PI - 0.5)) return;
    const side = step % 2 ? -1 : 1, b = (u.angle * TAU) / 65536, c = Math.cos(b), q = Math.sin(b), ahead = 0.4 * radius, out = side * 0.5 * radius;
    const x = u.x + c * ahead - q * out, y = u.y + q * ahead + c * out, seed = this.n;
    this.footfalls.push({ x, y });
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * TAU + rand(seed, 1), v = 18 + 14 * rand(seed, k + 3);
      this.add('dust', x + Math.cos(a) * 12, y + Math.sin(a) * 8, now, 620 + 240 * rand(seed, k + 9), 11, { vx: Math.cos(a) * v, vy: Math.sin(a) * v - 4, fade: 0.5 });
    }
  }

  /** A Rift vent changes hands: light runs out to the edge of its circle. */
  taken(e, now) {
    this.add('rift', e.x, e.y, now, 700, 95);
    this.add('ring', e.x, e.y, now, 900, RIFT.radius, { colour: VIOLET, width: 7 });
    this.add('ring', e.x, e.y, now + 160, 900, RIFT.radius * 0.7, { colour: '255,255,255', width: 3 });
  }

  shot(e, now, world) {
    const wp = WEAPONS[e.weapon];
    this.kick.set(e.id, now);
    const v = Math.sqrt(e.vx * e.vx + e.vy * e.vy) || 1, dx = e.vx / v, dy = e.vy / v, by = wp.arms ? world.byId.get(e.id) : null;
    if (by) this.arm.set(e.id, (e.y - by.y) * dx - (e.x - by.x) * dy > 0 ? 1 : -1);
    const big = { bullet: wp.damage > 40 ? 17 : 7 + (wp.damage > 12 ? 4 : 0), shell: wp.damage > 300 ? 36 : wp.damage > 80 ? 20 : 13, mortar: 20, rocket: 11, missile: 15, surge: 34, pulse: 15, lance: 22, siege: (wp.rotary ? 34 : 62) * (wp.muzzle[0] > 60 ? 1.3 : 1) }[wp.look] ?? 9;
    const kind = { surge: 'surge', pulse: 'pulse', lance: 'pulse' }[wp.look] ?? 'flash';
    this.add(kind, e.x + dx * big * 0.3, e.y + dy * big * 0.3, now, { surge: 260, pulse: 130, lance: 200, siege: 170 }[wp.look] ?? 75, big, { dx, dy });
    if (wp.look === 'lance') this.beams.set(e.shot, { x: e.x, y: e.y });
    if (wp.look === 'siege' || wp.damage > 300) this.blast(e, dx, dy, now, wp.rotary || wp.look !== 'siege' ? 0.45 : wp.damage > 1000 ? 1.35 : 1, wp.muzzle[0]);
    if (wp.look === 'mortar' || wp.look === 'rocket' || wp.look === 'missile') {
      const back = wp.look === 'mortar' ? 1 : -1; // rockets blow out behind
      for (let k = 0; k < 3; k++) {
        this.add('smoke', e.x + dx * back * 8, e.y + dy * back * 8, now, 800 + 300 * k, 12, { vx: dx * back * (26 + 14 * k), vy: dy * back * (26 + 14 * k), fade: 0.5 });
      }
    }
  }

  /** A big gun going off: fire at the muzzle, smoke out ahead of it, and dust thrown up all round the gun. */
  blast(e, dx, dy, now, size, long) {
    const seed = this.n, puffs = Math.round(9 * size) + 1, ox = e.x - dx * long, oy = e.y - dy * long; // the middle of the gun
    this.add('fire', e.x + dx * 12, e.y + dy * 12, now, 260, 30 * size);
    for (let k = 0; k < puffs; k++) {
      const a = (rand(seed, k) - 0.5) * 1.1, c = Math.cos(a), q = Math.sin(a), v = (50 + 110 * rand(seed, k + 20)) * size, x = dx * c - dy * q, y = dy * c + dx * q;
      this.add('smoke', e.x + dx * 8, e.y + dy * 8, now + 40 * rand(seed, k + 40), 1100 + 900 * rand(seed, k + 60) * size, 17 + 12 * size, { vx: x * v, vy: y * v - 8, fade: 0.6 });
    }
    if (size < 1) return;
    this.add('ring', ox, oy, now, 420, 95 * size, { colour: '214,200,172', width: 4 });
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * TAU, x = Math.cos(a), y = Math.sin(a);
      this.add('dust', ox + x * long, oy + y * long, now + 30, 900 + 400 * rand(seed, k + 80), 19 * size, { vx: x * 52 * size, vy: y * 52 * size, fade: 0.5 });
    }
  }

  /** What is left of a beam once it has landed: it fades where it was. */
  beam(e, from, at) {
    this.beams.delete(e.shot);
    const dx = e.x - from.x, dy = e.y - from.y;
    this.add('beam', (e.x + from.x) / 2, (e.y + from.y) / 2, at, 260, Math.hypot(dx, dy) / 2, { from, to: { x: e.x, y: e.y }, team: e.team ?? 0 });
  }

  hit(world, e, at) {
    const wp = WEAPONS[e.weapon], { x, y } = e;
    const seed = this.n;
    if (e.what === 'dome') {
      this.stopped(world, e, at, wp);
      return;
    }
    if (wp.look === 'surge') {
      this.add('surge', x, y, at, 520, wp.splash * 1.5);
      this.add('ring', x, y, at, 480, wp.splash * 1.25, { colour: '150,255,222', width: 5 });
      for (let k = 0; k < 14; k++) this.add('spark', x, y, at, 420 + 260 * rand(seed, k), 0, { ang: rand(seed, k + 20) * TAU, speed: 150 + 190 * rand(seed, k + 40), colour: 1 });
      this.mark(x, y, wp.splash * 0.8, at);
      return;
    }
    if (e.what === 'water') {
      this.add('ring', x, y, at, 600, 8 + wp.splash * 0.7, { colour: '225,240,250', width: 1.6 });
      return;
    }
    if (wp.look === 'pulse' || wp.look === 'lance') {
      // A white-hot spot, a thin ring, and sparks thrown back the way it came.
      const back = Math.atan2(e.py - y, e.px - x), heavy = wp.look === 'lance';
      this.add('pulse', x, y, at, heavy ? 340 : 240, heavy ? 30 : 17);
      this.add('ring', x, y, at, heavy ? 340 : 260, heavy ? 25 : 15, { colour: '255,236,160', width: heavy ? 3.4 : 2.4 });
      for (let k = 0; k < (heavy ? 12 : 6); k++) this.add('spark', x, y, at, 190 + 170 * rand(seed, k), 0, { ang: back + (rand(seed, k + 9) - 0.5) * 2.6, speed: 100 + 130 * rand(seed, k + 5), colour: 0 });
      if (e.what === 'ground') this.mark(x, y, 8, at);
      return;
    }
    if (wp.splash && wp.look === 'bullet') { // a round that bursts, a dozen of them a second: a puff each
      this.add('flash', x, y, at, 70, wp.splash * 0.4, { dx: 0, dy: 0 });
      this.add('fire', x, y, at, 200, wp.splash * 0.42);
      for (let k = 0; k < 2; k++) this.add('spark', x, y, at, 170 + 130 * rand(seed, k), 0, { ang: rand(seed, k + 9) * TAU, speed: 70 + 80 * rand(seed, k + 5), colour: 0 });
      if (seed % 3 === 0) this.add('smoke', x, y, at + 40, 600 + 400 * rand(seed, 3), wp.splash * 0.5, { vx: 14 * (rand(seed, 4) - 0.5), vy: -12, fade: 0.5 });
      if (e.what === 'ground') this.mark(x, y, 8, at);
      return;
    }
    if (wp.splash) {
      const s = wp.splash;
      this.boom(x, y, at, s * 0.95);
      if (wp.siege) { // and earth thrown up round it
        const n = wp.rotary ? 6 : 14;
        this.add('ring', x, y, at, 460, s, { colour: '255,226,170', width: wp.rotary ? 3 : 6 });
        for (let k = 0; k < n; k++) {
          const a = (k / n) * TAU + rand(seed, k + 90), v = s * (0.5 + 0.6 * rand(seed, k + 110));
          this.add('dust', x, y, at + 40, 1000 + 700 * rand(seed, k + 130), 20 + s * 0.08, { vx: Math.cos(a) * v, vy: Math.sin(a) * v - 10, fade: 0.6 });
        }
      }
      if (e.what === 'ground') this.mark(x, y, s * 0.6, at);
      return;
    }
    if (e.what === 'unit' || e.what === 'building') {
      const back = Math.atan2(e.py - y, e.px - x);
      for (let k = 0; k < 3; k++) this.add('spark', x, y, at, 150 + 110 * rand(seed, k), 0, { ang: back + (rand(seed, k + 9) - 0.5) * 2, speed: 90 + 90 * rand(seed, k + 5), colour: 0 });
    } else if (e.what === 'ground') {
      this.add('dust', x, y, at, 420, 9);
    }
  }

  /** A dome has stopped a shot: the glass lights up there, and rings. A shell goes off on it, up in the air. */
  stopped(world, e, at, wp) {
    const y = e.y - (wp.arc ? Math.max(0, e.z - groundZ(world.map, e.x, e.y) - FLAT_Z) * LIFT : 0), { x } = e, seed = this.n;
    const size = 9 + Math.min(70, Math.sqrt(wp.damage) * 1.9);
    this.struck.set(e.id, at);
    this.add('glint', x, y, at, 190 + size * 4, size * 1.25);
    this.add('ring', x, y, at, 260 + size * 6, size * 1.5, { colour: GLASS, width: 1.6 + size * 0.05 });
    if (wp.splash > 40) this.boom(x, y, at, wp.splash * 0.5);
    if (wp.damage > 300) this.add('ring', x, y, at + 90, 700, size * 2.6, { colour: '255,255,255', width: 2.4 });
    const back = Math.atan2(e.py - e.y, e.px - e.x);
    for (let k = 0; k < Math.min(12, 2 + size / 7); k++) this.add('spark', x, y, at, 170 + 170 * rand(seed, k), 0, { ang: back + (rand(seed, k + 9) - 0.5) * 2.8, speed: 70 + 130 * rand(seed, k + 5), colour: 1 });
  }

  /** How far up the screen something in the air is drawn. */
  up(world, { x, y, z }) {
    return Math.max(0, z - groundZ(world.map, x, y) - FLAT_Z) * LIFT;
  }

  /** A missile leaves: fire in the hatch, and smoke rolling out all round. */
  launch(e, now, size) {
    const seed = this.n, n = Math.round(26 * size) + 4;
    this.add('flash', e.x, e.y, now, 420, 90 * size, { dx: 0, dy: 0 });
    this.add('fire', e.x, e.y, now, 1100, 62 * size);
    this.add('ring', e.x, e.y, now, 700, 150 * size, { colour: '232,222,204', width: 5 * size });
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU + rand(seed, k), v = (40 + 70 * rand(seed, k + 40)) * size;
      this.add(k % 2 ? 'smoke' : 'dust', e.x, e.y, now + 900 * rand(seed, k + 80) * size, 1500 + 1300 * rand(seed, k + 120), 16 + 26 * size, { vx: Math.cos(a) * v, vy: Math.sin(a) * v - 6, fade: 0.6 });
    }
  }

  /** Two missiles meet, high up: a flash, and bits raining out of it. Nothing on the ground feels it. */
  intercepted(world, e, at) {
    const y = e.y - this.up(world, e), { x } = e, seed = this.n;
    this.boom(x, y, at, 74);
    this.add('glint', x, y, at, 700, 120);
    this.add('ring', x, y, at, 900, 170, { colour: GLASS, width: 7 });
    this.add('ring', x, y, at + 80, 620, 100, { colour: '255,214,140', width: 4 });
    for (let k = 0; k < 26; k++) this.add('spark', x, y, at + 40 * rand(seed, k), 600 + 700 * rand(seed, k + 40), 0, { ang: rand(seed, k + 80) * TAU, speed: 70 + 210 * rand(seed, k + 120), colour: k % 2 });
    for (let k = 0; k < 7; k++) {
      const a = rand(seed, k + 160) * TAU, v = 30 + 60 * rand(seed, k + 170);
      this.add('smoke', x, y, at + 60, 1600 + 900 * rand(seed, k + 180), 20, { vx: Math.cos(a) * v, vy: Math.sin(a) * v + 34, fade: 0.55 });
    }
  }

  /** A Sunfall lands: a white light, a wall of dust as wide as the blast, fire all over it, and a column of smoke that stays a while. */
  landed({ x, y }, at) {
    const { splash: R } = MISSILE_DEFS.sunfall, seed = this.n, first = this.bits.length;
    this.add('flash', x, y, at, 900, R * 1.75, { dx: 0, dy: 0 });
    this.add('pulse', x, y, at, 1700, R * 0.95);
    this.add('fire', x, y, at + 80, 2600, R * 0.8);
    this.add('ring', x, y, at, 1000, R, { colour: '255,242,212', width: 24 });
    this.add('ring', x, y, at + 130, 1500, R * 0.82, { colour: '255,160,74', width: 13 });
    this.add('ring', x, y, at + 60, 2100, R * 1.4, { colour: '226,214,196', width: 5 });
    for (let k = 0; k < 14; k++) {
      const a = rand(seed, k) * TAU, d = R * 0.85 * Math.sqrt(rand(seed, k + 20));
      this.boom(x + Math.cos(a) * d, y + Math.sin(a) * d, at + 100 + d * 1.7, 42 + 46 * rand(seed, k + 40));
      if (k < 6) this.mark(x + Math.cos(a) * d, y + Math.sin(a) * d, R * (0.22 + 0.2 * rand(seed, k + 60)), at);
    }
    for (let k = 0; k < 36; k++) {
      const a = (k / 36) * TAU + 0.2 * rand(seed, k + 80), v = R * (0.55 + 0.3 * rand(seed, k + 120));
      this.add('dust', x + Math.cos(a) * R * 0.2, y + Math.sin(a) * R * 0.2, at + 60, 1700 + 1100 * rand(seed, k + 160), 58, { vx: Math.cos(a) * v, vy: Math.sin(a) * v, fade: 0.7 });
    }
    for (let k = 0; k < 24; k++) {
      const a = rand(seed, k + 200) * TAU, d = R * 0.32 * rand(seed, k + 230);
      this.add('smoke', x + Math.cos(a) * d, y + Math.sin(a) * d, at + 260 + 900 * rand(seed, k + 260), 3800 + 3600 * rand(seed, k + 290), 62 + 50 * rand(seed, k + 320), { vx: Math.cos(a) * 22, vy: Math.sin(a) * 14 - 22 - 26 * rand(seed, k + 350), fade: 0.8 });
    }
    for (let k = 0; k < 44; k++) this.add('spark', x, y, at, 800 + 900 * rand(seed, k + 380), 0, { ang: rand(seed, k + 430) * TAU, speed: 220 + 480 * rand(seed, k + 480), colour: 0 });
    for (let k = first; k < this.bits.length; k++) this.bits[k].keep = true;
    this.mark(x, y, R * 0.8, at);
    this.mark(x, y, R * 0.55, at);
    this.mark(x, y, R * 0.3, at);
  }

  /** A dome spreads out from its Bell Jar... */
  domeUp(e, now) {
    const { radius: R } = BUILDING_DEFS.bellJar.shield;
    this.opened.set(e.id, now);
    this.add('glint', e.x, e.y, now, 600, 70);
    this.add('ring', e.x, e.y, now, 800, R * 1.04, { colour: GLASS, width: 6 });
  }

  /** ...and goes to pieces: the rim flies apart, and what's left of the light runs back in. */
  domeDown(e, at) {
    const { radius: R } = BUILDING_DEFS.bellJar.shield, seed = this.n;
    this.opened.delete(e.id);
    this.add('ring', e.x, e.y, at, 620, R * 1.25, { colour: GLASS, width: 10 });
    this.add('ring', e.x, e.y, at + 60, 900, R * 1.1, { colour: '255,255,255', width: 3 });
    for (let k = 0; k < 28; k++) {
      const a = ((k + rand(seed, k)) / 28) * TAU, x = e.x + Math.cos(a) * R, y = e.y + Math.sin(a) * R;
      this.add('glint', x, y, at + 30 * rand(seed, k + 40), 260 + 340 * rand(seed, k + 80), 12 + 16 * rand(seed, k + 120));
      this.add('spark', x, y, at, 420 + 420 * rand(seed, k + 160), 0, { ang: a + (rand(seed, k + 200) - 0.5) * 1.6, speed: 90 + 170 * rand(seed, k + 240), colour: 1 });
    }
  }

  boom(x, y, at, size) {
    const seed = this.n;
    this.add('flash', x, y, at, 100, size * 0.6, { dx: 0, dy: 0 });
    this.add('fire', x, y, at, 330, size * 0.62);
    const puffs = size > 40 ? 5 : 2;
    for (let k = 0; k < puffs; k++) {
      const a = rand(seed, k) * TAU, v = size * (0.25 + 0.5 * rand(seed, k + 7));
      this.add('smoke', x, y, at + 50, 800 + 700 * rand(seed, k + 3), size * 0.55, { vx: Math.cos(a) * v, vy: Math.sin(a) * v - 12, fade: 0.75 });
    }
    if (size > 30) for (let k = 0; k < 6; k++) this.add('spark', x, y, at, 260 + 200 * rand(seed, k), 0, { ang: rand(seed, k + 30) * TAU, speed: size * (1.6 + 2 * rand(seed, k + 60)), colour: 0 });
  }

  death(e, at) {
    const d = UNIT_DEFS[e.unit], r = d.radius;
    if (!d.blast) {
      this.boom(e.x, e.y, at, r * 2.6);
      this.boom(e.x + r * 0.5, e.y - r * 0.4, at + 120, r * 1.7);
      this.mark(e.x, e.y, r * 1.7, at);
      return;
    }
    // The Prime: a white heart, a rolling ring as wide as the blast, fire in waves. A giant the same, in violet.
    const R = d.blast.splash, seed = this.n, giant = r > GIANT;
    this.add(giant ? 'rift' : 'surge', e.x, e.y, at, 900, R * 0.95);
    this.add('flash', e.x, e.y, at, 420, R * 1.1, { dx: 0, dy: 0 });
    this.add('ring', e.x, e.y, at, 900, R, { colour: '255,236,196', width: 12 });
    this.add('ring', e.x, e.y, at + 140, 1000, R * 0.8, { colour: giant ? VIOLET : '255,150,70', width: 7 });
    for (let k = 0; k < 14; k++) {
      const a = rand(seed, k) * TAU, dist = R * 0.75 * Math.sqrt(rand(seed, k + 20));
      this.boom(e.x + Math.cos(a) * dist, e.y + Math.sin(a) * dist, at + 90 + dist * 2.2, 34 + 40 * rand(seed, k + 40));
    }
    for (let k = 0; k < 30; k++) this.add('spark', e.x, e.y, at, 700 + 700 * rand(seed, k + 100), 0, { ang: rand(seed, k + 140) * TAU, speed: 160 + 330 * rand(seed, k + 180), colour: k % 3 === 0 ? 1 : 0 });
    this.mark(e.x, e.y, R * 0.6, at);
    this.mark(e.x, e.y, R * 0.35, at);
  }

  /** A building is started: dust along its edges. */
  groundbreak(e, at) {
    const d = BUILDING_DEFS[e.building], hw = (d.w * TILE) / 2, hh = (d.h * TILE) / 2, n = 4 + d.w * d.h, seed = this.n;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU, x = Math.cos(a), y = Math.sin(a), out = 1 / Math.max(Math.abs(x), Math.abs(y)); // round the rectangle
      this.add('dust', e.x + x * out * hw, e.y + y * out * hh, at + 60 * rand(seed, k), 750, 13, { vx: x * 26, vy: y * 26, fade: 0.55 });
    }
  }

  /** Finished: a ring of light, and a few sparks off the last weld. */
  finish(e, at) {
    const d = BUILDING_DEFS[e.building], r = Math.max(d.w, d.h) * TILE * 0.72, seed = this.n;
    this.add('ring', e.x, e.y, at, 620, r, { colour: '232,241,255', width: 4 });
    for (let k = 0; k < 6; k++) this.add('spark', e.x, e.y - (d.h * TILE) / 2, at, 300 + 200 * rand(seed, k), 0, { ang: rand(seed, k + 20) * TAU, speed: 60 + 60 * rand(seed, k + 40), colour: 0 });
  }

  /** Taken apart by its owner: no bang. Dust all round, and the pieces hop off it. */
  takenDown(e, at) {
    const hw = (e.w * TILE) / 2, hh = (e.h * TILE) / 2, n = 6 + 2 * e.w * e.h, seed = this.n;
    this.add('ring', e.x, e.y, at, 380, Math.max(hw, hh) * 1.15, { colour: '196,210,222', width: 3 });
    for (let k = 0; k < n; k++) {
      const x = (rand(seed, k) - 0.5) * 2 * hw, y = (rand(seed, k + 40) - 0.5) * 2 * hh;
      this.add('dust', e.x + x, e.y + y, at + 120 * rand(seed, k + 80), 800 + 500 * rand(seed, k + 90), 14, { vx: x * 0.5, vy: y * 0.5 - 8, fade: 0.65 });
      this.add('spark', e.x + x * 0.8, e.y + y * 0.8, at + 40 * k, 260, 0, { ang: -Math.PI / 2 + (rand(seed, k + 120) - 0.5) * 1.4, speed: 60 + 50 * rand(seed, k + 140), colour: 0 });
    }
  }

  /** As good as new: a green ring as wide as the thing itself. */
  mended(world, e, at) {
    const o = world.byId.get(e.id);
    if (!o) return;
    const r = o.kind === 'building' ? Math.max(o.w, o.h) * TILE * 0.7 : UNIT_DEFS[o.type].radius * 2;
    this.add('ring', e.x, e.y, at, 520, r, { colour: MENDED, width: 3 });
  }

  /** The last of a wreck: a small ring closing up what's left, and a little dust. */
  usedUp(e, at, colour, size) {
    const seed = this.n;
    this.add('ring', e.x, e.y, at, 380, size * 1.7, { colour, width: 2.2 });
    for (let k = 0; k < 3; k++) this.add('dust', e.x + (rand(seed, k) - 0.5) * size, e.y + (rand(seed, k + 9) - 0.5) * size, at, 620, size, { vx: (rand(seed, k + 20) - 0.5) * 22, vy: -8, fade: 0.45 });
  }

  /** A gun made better with a wreck's: the wreck falls to bits, and the unit rings with it. */
  stripped(world, e, at) {
    const u = world.byId.get(e.by), seed = this.n;
    this.usedUp(e, at, SALVAGED, 13);
    if (!u) return;
    const r = UNIT_DEFS[u.type].radius;
    this.add('ring', u.x, u.y, at + 80, 620, r * 2.6, { colour: SALVAGED, width: 4 });
    for (let k = 0; k < 7; k++) this.add('spark', u.x, u.y, at + 60, 320 + 200 * rand(seed, k), 0, { ang: rand(seed, k + 20) * TAU, speed: 70 + 80 * rand(seed, k + 40), colour: 0 });
  }

  /** A building comes down. The ones full of Power go up instead, as wide as the blast they do. */
  collapse(e, at) {
    const w = e.w * TILE, h = e.h * TILE, area = e.w * e.h, { blast } = BUILDING_DEFS[e.building], seed = this.n;
    const spot = (k) => [e.x + (rand(seed, k) - 0.5) * w * 0.85, e.y + (rand(seed, k + 50) - 0.5) * h * 0.85];
    if (e.built < 0.15) { // barely started: a puff
      this.boom(e.x, e.y, at, 18);
      return;
    }
    const booms = 2 + Math.round(area * 0.6);
    for (let k = 0; k < booms; k++) {
      const [x, y] = spot(k);
      this.boom(x, y, at + k * 70, 24 + 12 * rand(seed, k + 90));
    }
    // Dust rolls out from under it.
    const puffs = 6 + area;
    for (let k = 0; k < puffs; k++) {
      const a = (k / puffs) * TAU + rand(seed, k + 130), x = Math.cos(a), y = Math.sin(a);
      this.add('dust', e.x + x * w * 0.35, e.y + y * h * 0.35, at + 120, 1500 + 700 * rand(seed, k + 160), 24, { vx: x * 44, vy: y * 44, fade: 0.7 });
    }
    this.mark(e.x, e.y, Math.max(w, h) * 0.62, at);
    if (!blast) return;
    const R = blast.splash, power = 0.4 + 0.6 * e.built; // half built, it goes up with half the force
    this.add('flash', e.x, e.y, at, 300, R * 1.15 * power, { dx: 0, dy: 0 });
    this.add('fire', e.x, e.y, at, 620, R * 0.8 * power);
    this.add('ring', e.x, e.y, at, 620, R, { colour: '255,232,150', width: 8 });
    for (let k = 0; k < 7; k++) {
      const a = rand(seed, k + 200) * TAU, d = R * 0.7 * Math.sqrt(rand(seed, k + 210));
      this.boom(e.x + Math.cos(a) * d, e.y + Math.sin(a) * d, at + 60 + d * 2, 26 + 20 * rand(seed, k + 220));
    }
    for (let k = 0; k < 20; k++) this.add('spark', e.x, e.y, at, 450 + 500 * rand(seed, k + 240), 0, { ang: rand(seed, k + 270) * TAU, speed: 120 + 230 * rand(seed, k + 300), colour: 0 });
    this.mark(e.x, e.y, R * 0.7, at);
  }

  mark(x, y, size, t) {
    this.scorch.push({ x, y, size, t, k: this.scorch.length % 3 });
  }

  /** 1 just after a shot, running down to 0: recoil. */
  recoil(id, now, reload) {
    const t = this.kick.get(id);
    if (t === undefined || now < t) return 0;
    const back = Math.min(420, Math.max(60, reload * 350));
    return Math.max(0, 1 - (now - t) / back);
  }

  barrelPhase(id, alpha) {
    const p = this.phase.get(id);
    return p ? p.prev + (p.a - p.prev) * alpha : 0;
  }

  /** How far a giant has walked, in radians: see `legs` in units.js. */
  strideOf(id, alpha) {
    const s = this.walk.get(id);
    return s ? s.prev + (s.a - s.prev) * alpha : 0.7;
  }

  /** How far one on tracks has gone, in world units. */
  runOf(id, alpha) {
    return (this.strideOf(id, alpha) * PACE) / TAU;
  }

  /** How far round a Wind Turbine's rotor is, each a little out of step with the next. */
  rotor(id, alpha) {
    return this.wind.prev + (this.wind.a - this.wind.prev) * alpha + (id % 7) * 0.9;
  }

  // --- drawing ---

  /** Under the units: scorch marks. */
  drawGround(ctx, v, now) {
    for (const s of this.scorch) {
      const age = now - s.t;
      if (age < 0 || age > SCORCH_MS || s.x + s.size < v.x0 || s.x - s.size > v.x1 || s.y + s.size < v.y0 || s.y - s.size > v.y1) continue;
      ctx.globalAlpha = Math.min(1, age / 120) * Math.min(1, 1.6 * (1 - age / SCORCH_MS)) * 0.6;
      ctx.drawImage(sprites.scorch[s.k], s.x - s.size, s.y - s.size, s.size * 2, s.size * 2);
    }
    ctx.globalAlpha = 1;
  }

  /** Smoke from fresh wrecks. */
  drawWreckSmoke(ctx, v, world, now) {
    for (let i = world.wrecks.length - 1; i >= 0; i--) {
      const k = world.wrecks[i], age = now - k.tick * TICK_MS;
      if (age > WRECK_SMOKE_MS) break; // the rest are older
      if (age < 0 || k.x < v.x0 - 60 || k.x > v.x1 + 60 || k.y < v.y0 - 60 || k.y > v.y1 + 60) continue;
      const big = k.kind === 'building', r = big ? 13 : UNIT_DEFS[k.type].radius, thin = 1 - age / WRECK_SMOKE_MS;
      const plumes = big ? Math.max(1, Math.round((k.w * k.h * k.built) / 3)) : 1;
      for (let m = 0; m < plumes; m++) {
        const x = big ? k.x + (rand(k.id, m + 60) - 0.5) * k.w * TILE * 0.7 : k.x, y = big ? k.y + (rand(k.id, m + 70) - 0.5) * k.h * TILE * 0.7 : k.y;
        this.plume(ctx, sprites.smoke, x, y, r, 36, age, k.id + m * 17, 0.75 * thin);
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Three puffs climbing and thinning out, over and over. */
  plume(ctx, art, x, y, r, rise, age, seed, strength) {
    for (let n = 0; n < 3; n++) {
      const p = (age / 1700 + n / 3 + rand(seed, n)) % 1, s = r * (0.6 + 1.5 * p);
      ctx.globalAlpha = strength * (1 - p) * Math.min(1, p * 5);
      ctx.drawImage(art[n], x - s + p * rise * 0.4, y - s - p * rise, s * 2, s * 2);
    }
  }

  /** Where a building's nth hole is: always the same places, so damage builds up rather than jumping about. */
  hole(b, n) {
    return [b.x + (rand(b.id, n + 300) - 0.5) * b.w * TILE * 0.66, b.y + (rand(b.id, n + 330) - 0.5) * b.h * TILE * 0.6];
  }

  /** Burn marks on a damaged building. hurt is 0..1. */
  drawSoot(ctx, b, w, h, hurt) {
    const most = 2 + b.w * b.h, n = Math.ceil(most * hurt);
    for (let k = 0; k < n; k++) {
      const [x, y] = this.hole(b, k), s = 9 + 9 * rand(b.id, k + 360);
      ctx.globalAlpha = Math.min(1, most * hurt - k) * 0.85;
      ctx.drawImage(sprites.scorch[k % 3], x - s, y - s, s * 2, s * 2);
    }
    ctx.globalAlpha = 1;
  }

  /** Smoke from buildings under half their health, and flames in the holes of those nearly gone. */
  drawDamageSmoke(ctx, v, world, now) {
    if (v.z < 0.2) return;
    for (const b of world.buildings) {
      if (b.built < 0.3 || b.x < v.x0 - 90 || b.x > v.x1 + 90 || b.y < v.y0 - 90 || b.y > v.y1 + 90) continue;
      const left = soundness(b);
      if (left >= 0.5) continue;
      const fires = 1 + Math.round(((b.w * b.h) / 4) * (left < 0.25 ? 1.5 : 0.7));
      for (let k = 0; k < fires; k++) {
        const [x, y] = this.hole(b, k);
        if (left < 0.25) {
          const f = 0.7 + 0.3 * Math.sin(now / 70 + k * 2.1 + b.id), s = 10 * f;
          ctx.globalCompositeOperation = 'lighter';
          ctx.globalAlpha = 0.75 * f;
          ctx.drawImage(sprites.fire, x - s, y - s * 1.2, s * 2, s * 2);
          ctx.globalCompositeOperation = 'source-over';
        }
        this.plume(ctx, sprites.haze, x, y, 13, 62, (now + b.id * 311) * 0.7, b.id + k * 13, Math.min(1, 1.35 * (1 - left)));
      }
    }
    ctx.globalAlpha = 1;
  }

  /** Everything in the air. palettes: one per team. */
  drawShots(ctx, v, world, alpha, palettes, dpr) {
    const px = 1 / v.z, map = world.map;
    const thin = Math.max(1, 1.1 * dpr * px), fat = Math.max(1.8, 1.8 * dpr * px);
    const layers = {}; // look + team -> list of segments
    const lobbed = [], orbs = [], beams = [], missiles = [];
    const put = (wp, team, x, y, z, vx, vy, from) => {
      if (from) {
        beams.push([from.x, from.y, x, y, team]);
        return;
      }
      if (x < v.x0 - 60 || x > v.x1 + 60 || y < v.y0 - 60) return;
      const up = wp.arc ? Math.max(0, z - groundZ(map, x, y) - FLAT_Z) * LIFT : 0;
      if (y - up > v.y1 + 60) return;
      if (wp.look === 'missile') missiles.push([x, y - up, vx, vy, team]);
      if (wp.arc) lobbed.push([x, y, up, team, wp]);
      else if (wp.look === 'surge') orbs.push([x, y, vx, vy]);
      else (layers[wp.look + team] ??= []).push(x, y, vx, vy);
    };
    for (const p of world.shots) {
      const x = p.prevX + (p.x - p.prevX) * alpha, y = p.prevY + (p.y - p.prevY) * alpha, z = p.prevZ + (p.z - p.prevZ) * alpha;
      const climbs = p.wp.look === 'missile' ? (p.z - p.prevZ) * LIFT : 0; // it points where it's going, up and down as well
      put(p.wp, p.team, x, y, z, p.x - p.prevX, p.y - p.prevY - climbs, this.beams.get(p.id));
    }
    for (const e of this.landing) {
      if (alpha >= e.f) continue;
      const k = alpha / e.f;
      const step = 1 / Math.max(0.05, e.f);
      put(WEAPONS[e.weapon], e.team ?? 0, e.px + (e.x - e.px) * k, e.py + (e.y - e.py) * k, e.pz + (e.z - e.pz) * k, (e.x - e.px) * step, (e.y - e.py) * step, e.from);
    }
    for (const [x0, y0, x1, y1, team] of beams) drawBeam(ctx, x0, y0, x1, y1, palettes[team], fat, 1);

    ctx.lineCap = 'round';
    const streak = (list, len, width, colour, from = 0) => {
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (let i = 0; i < list.length; i += 4) {
        const vx = list[i + 2], vy = list[i + 3], m = 1 / (Math.sqrt(vx * vx + vy * vy) || 1);
        ctx.moveTo(list[i] - vx * m * from, list[i + 1] - vy * m * from);
        ctx.lineTo(list[i] - vx * m * (from + len), list[i + 1] - vy * m * (from + len));
      }
      ctx.stroke();
    };
    for (let team = 0; team < palettes.length; team++) {
      const p = palettes[team];
      const bullets = layers[`bullet${team}`], shells = layers[`shell${team}`], rockets = layers[`rocket${team}`], pulses = layers[`pulse${team}`];
      if (bullets) {
        streak(bullets, 13, thin * 1.5, p.light);
        streak(bullets, 6, thin * 0.8, '#fffbe6');
      }
      if (shells) {
        streak(shells, 17, fat * 1.25, p.light);
        streak(shells, 7, fat * 0.8, '#fff8dc');
      }
      if (pulses) {
        streak(pulses, 34, fat * 3, `${p.base}55`); // a soft edge in the team's colour
        streak(pulses, 27, fat * 1.5, p.pale);
        streak(pulses, 20, fat * 0.8, '#ffffff', 2);
      }
      if (rockets) {
        streak(rockets, 46, fat * 1.6, 'rgba(200,196,190,0.28)', 10);
        streak(rockets, 12, fat * 1.3, 'rgba(255,170,70,0.9)', 7);
        streak(rockets, 8, fat * 1.25, p.pale);
      }
    }
    for (let team = 0; team < palettes.length; team++) {
      const list = missiles.filter((m) => m[4] === team).flatMap((m) => m.slice(0, 4));
      if (!list.length) continue;
      streak(list, 90, fat * 2.6, 'rgba(205,202,196,0.2)', 14);
      streak(list, 46, fat * 1.9, 'rgba(214,210,204,0.3)', 12);
      streak(list, 15, fat * 1.7, 'rgba(255,170,70,0.95)', 9);
      streak(list, 11, fat * 1.7, palettes[team].pale);
    }
    if (lobbed.length) {
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      for (const [x, y, , , wp] of lobbed) {
        const s = Math.max(wp.size * 1.1, 1.2 * dpr * px);
        ctx.moveTo(x + s, y);
        ctx.arc(x, y, s, 0, TAU);
      }
      ctx.fill();
      for (let team = 0; team < palettes.length; team++) {
        for (const [grow, colour] of [[1.5, '#1b1d21'], [1, palettes[team].pale]]) {
          ctx.fillStyle = colour;
          ctx.beginPath();
          for (const [x, y, up, t, wp] of lobbed) {
            if (t !== team || wp.look === 'missile') continue;
            const s = Math.max(wp.size, 1.3 * dpr * px) * grow * (1 + up * 0.004); // nearer the eye, a little bigger
            ctx.moveTo(x + s, y - up);
            ctx.arc(x, y - up, s, 0, TAU);
          }
          ctx.fill();
        }
      }
    }
    for (const [x, y, vx, vy] of orbs) {
      // Surge Shot: a green-white lozenge trailing two strands that wind round each other.
      const m = 1 / (Math.sqrt(vx * vx + vy * vy) || 1), dx = vx * m, dy = vy * m;
      ctx.drawImage(sprites.surge, x - 17, y - 17, 34, 34);
      for (const side of [-1, 1]) {
        ctx.strokeStyle = side > 0 ? 'rgba(190,255,232,0.9)' : 'rgba(70,225,180,0.8)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let s = 0; s <= 44; s += 4) {
          const w = side * Math.sin((x + y) * 0.09 + s * 0.24) * 6 * (1 - s / 48);
          ctx.lineTo(x - dx * s - dy * w, y - dy * s + dx * w);
        }
        ctx.stroke();
      }
    }
  }

  /** Over the units: flashes, fire, smoke, sparks. Small stuff is skipped when zoomed far out. */
  drawAir(ctx, v, now, dpr) {
    const px = 1 / v.z, far = v.z < 0.3 * dpr;
    const sparks = [[], []];
    const glow = [];
    for (const b of this.bits) {
      const age = now - b.t;
      if (age < 0 || age >= b.life) continue;
      const pad = b.size + 60;
      if (b.x < v.x0 - pad || b.x > v.x1 + pad || b.y < v.y0 - pad || b.y > v.y1 + pad) continue;
      const k = age / b.life;
      switch (b.kind) {
        case 'smoke':
        case 'steam':
        case 'dust': {
          if (far && b.size < 16) break;
          const s = b.size * (0.5 + 1.1 * Math.sqrt(k)), t = age / 1000, slow = 1 - 0.45 * k;
          const x = b.x + (b.vx ?? 0) * t * slow, y = b.y + (b.vy ?? 0) * t * slow;
          ctx.globalAlpha = (b.fade ?? 0.8) * (1 - k) * Math.min(1, k * 8 + 0.2);
          const art = b.kind === 'smoke' ? sprites.smoke[b.seed % 3] : b.kind === 'dust' ? sprites.dust[b.seed % 2] : sprites.steam;
          ctx.drawImage(art, x - s, y - s, s * 2, s * 2);
          break;
        }
        case 'ring':
          ctx.globalAlpha = (1 - k) * 0.85;
          ctx.strokeStyle = `rgb(${b.colour})`;
          ctx.lineWidth = Math.max(px, b.width * (1 - 0.7 * k));
          ctx.beginPath();
          ctx.arc(b.x, b.y, b.size * (0.15 + 0.85 * Math.sqrt(k)), 0, TAU);
          ctx.stroke();
          break;
        case 'beam':
          drawBeam(ctx, b.from.x, b.from.y, b.to.x, b.to.y, null, Math.max(1.8, 1.8 * dpr * px) * (1 - 0.6 * k), (1 - k) * (1 - k));
          break;
        case 'spark':
          if (!far) sparks[b.colour].push(b, k);
          break;
        default:
          glow.push(b, k);
      }
    }
    ctx.globalAlpha = 1;
    // Light adds up: draw it over the smoke.
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < glow.length; i += 2) {
      const b = glow[i], k = glow[i + 1];
      if (far && b.size < 12) continue;
      ctx.globalAlpha = b.kind === 'fire' ? 1 - k * k : 1 - k;
      const s = b.size * (b.kind === 'flash' ? 1 : 0.55 + 0.45 * Math.sqrt(k));
      ctx.drawImage(sprites[b.kind], b.x - s, b.y - s, s * 2, s * 2);
    }
    ctx.globalAlpha = 1;
    ctx.lineCap = 'round';
    for (let c = 0; c < 2; c++) {
      if (!sparks[c].length) continue;
      ctx.strokeStyle = c ? 'rgba(170,255,226,0.9)' : 'rgba(255,214,130,0.9)';
      ctx.lineWidth = Math.max(1.1, 1.1 * dpr * px);
      ctx.beginPath();
      for (let i = 0; i < sparks[c].length; i += 2) {
        const b = sparks[c][i], k = sparks[c][i + 1], sec = (k * b.life) / 1000;
        const d = b.speed * sec * (1 - 0.5 * k), len = Math.min(d, b.speed * 0.05 * (1 - k));
        const cx = Math.cos(b.ang), cy = Math.sin(b.ang);
        ctx.moveTo(b.x + cx * d, b.y + cy * d);
        ctx.lineTo(b.x + cx * (d - len), b.y + cy * (d - len));
      }
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
  }
}
