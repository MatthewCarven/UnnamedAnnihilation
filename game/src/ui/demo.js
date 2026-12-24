// What goes on behind the start page: a small world of its own, with the real rules and the
// real artwork, in which blue keeps coming out from under the menu to storm an orange
// base. Nobody plays it: this file gives both sides their orders, and starts it over once
// it has run its course. For anyone who'd rather things didn't move it's one still picture.

import { World } from '../sim/world.js';
import { generateMap } from '../sim/map.js';
import { MAP_SIZES, TICK_MS } from '../sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS } from '../sim/defs.js';
import { idle } from '../sim/common.js';
import { bakeTerrain } from '../render/terrain.js';
import { Camera } from '../render/camera.js';
import { calm } from './pages.js';

const SEED = 28;               // a plateau by a lake, with a rocky hill on the way in
const BLUE = 0, ORANGE = 1;
const WARM_UP = 420;           // ticks before anybody sees it: they should be at it already
const LASTS = 20 * 200;        // and then it starts over
const WAVE_EVERY = 230;
const WAVES = [
  ['trooper', 'trooper', 'chatter', 'gadfly', 'gadfly', 'anvil', 'trooper'],
  ['anvil', 'riveter', 'anvil', 'trooper', 'chatter', 'stovepipe', 'stovepipe'],
  ['highball', 'trooper', 'chatter', 'trooper', 'riveter', 'gadfly', 'gadfly'],
];
const GUARDS = ['anvil', 'chatter', 'trooper', 'trooper', 'riveter', 'stovepipe'];
/** More turrets than a starting base has: [type, tiles right of the start, tiles below it]. */
const TOWERS = [['pulseTower', -9, -4], ['spinnerPost', -9, 2], ['pulseTower', -7, 6], ['spinnerPost', -4, -8]];

export class Demo {
  constructor(renderer) {
    this.renderer = renderer;
    this.camera = new Camera();
    this.map = null;
    this.terrain = null;      // kept, so coming back to the page costs nothing
    this.world = null;
    this.acc = 0;
    this.on = false;
  }

  /** Get everything ready, a slice at a time, and put it on. Resolves once it can be drawn; false if the page has gone meanwhile. */
  async show() {
    this.on = true;
    if (!this.terrain) {
      this.map ??= generateMap({ seed: SEED, size: MAP_SIZES.small });
      const terrain = await bakeTerrain(this.map);
      this.terrain ??= terrain;
    }
    if (!this.on) return false;
    this.renderer.setTerrain(this.terrain, this.map);
    this.camera.setWorld(this.map.worldW, this.map.worldH);
    this.begin();
    return true;
  }

  hide() {
    this.on = false;
    this.world = null;
  }

  begin() {
    this.renderer.effects.reset();
    this.world = new World({ seed: SEED, map: this.map, startingForces: false, bases: [ORANGE] });
    this.acc = 0;
    const s = this.map.starts[ORANGE], w = this.world;
    for (const [type, dx, dy] of TOWERS) {
      const { tx, ty } = w.footprintAt(type, s.x + dx * 32, s.y + dy * 32);
      if (w.canPlace(ORANGE, type, tx, ty).ok) w.spawnBuilding(type, ORANGE, tx, ty);
    }
    w.spawnUnit('prime', ORANGE, s.x + 40, s.y, 32768);
    for (const dy of [-60, 60]) w.spawnUnit('builderBot', ORANGE, s.x + 90, s.y + dy, 32768);
    for (let k = 0; k < WARM_UP; k++) this.step();
  }

  /** Units in a loose block, facing `angle`, sent to fight their way to a point. */
  send(team, types, x, y, angle, to) {
    const w = this.world, ids = [];
    types.forEach((type, k) => {
      const at = { x: x - 34 * Math.floor(k / 4), y: y + 38 * ((k % 4) - 1.5) };
      if (w.grids[UNIT_DEFS[type].cls].okAt(at.x, at.y)) ids.push(w.spawnUnit(type, team, at.x, at.y, angle).id);
    });
    w.submit({ type: 'attackMove', team, ids, x: to.x, y: to.y });
  }

  step() {
    const w = this.world, s = this.map.starts[ORANGE], t = w.tick;
    if (t % WAVE_EVERY === 0) {
      const wave = Math.floor(t / WAVE_EVERY);
      this.send(BLUE, WAVES[wave % WAVES.length], s.x - 1050, s.y + [-120, 160, 20][wave % 3], 0, { x: s.x - 60, y: s.y });
      const guards = w.entities.filter((u) => u.team === ORANGE && UNIT_DEFS[u.type].weapon).length;
      if (guards < 9) this.send(ORANGE, GUARDS, s.x + 60, s.y - 170, 32768, { x: s.x - 210, y: s.y + [60, -80, 0][wave % 3] });
      Object.assign(w.econ[ORANGE], { alloy: w.econ[ORANGE].alloyMax, power: w.econ[ORANGE].powerMax });
      Object.assign(w.econ[BLUE], { alloy: w.econ[BLUE].alloyMax, power: w.econ[BLUE].powerMax });
    }
    if (t % 40 === 7) this.mend();
    w.step();
    this.renderer.effects.consume(w);
  }

  /** Orange's builders put right what's broken, nearest first. */
  mend() {
    const w = this.world;
    const hurt = w.buildings.filter((b) => b.team === ORANGE && b.hp < BUILDING_DEFS[b.type].hp * 0.9);
    for (const u of w.entities) {
      if (u.team !== ORANGE || !UNIT_DEFS[u.type].builds || !idle(u) || !hurt.length) continue;
      const far = (b) => (b.x - u.x) * (b.x - u.x) + (b.y - u.y) * (b.y - u.y);
      w.submit({ type: 'help', team: ORANGE, ids: [u.id], target: hurt.reduce((a, b) => (far(b) < far(a) ? b : a)).id });
    }
  }

  /** The base stands clear of the menu, which covers the left of the window up to `covered` pixels. */
  aim(width, height, covered, now) {
    const cam = this.camera, s = this.map.starts[ORANGE];
    cam.zoom = Math.max(0.6, Math.min(1.2, height / 960));
    cam.setView(width, height);
    const middle = covered + (width - covered) * 0.72; // where on the screen it should be
    const sway = calm() ? 0 : now / 9000;
    cam.centreOn(s.x - 40 + (width / 2 - middle) / cam.zoom + 26 * Math.sin(sway), s.y + 16 * Math.sin(sway * 1.7));
  }

  /** dt: ms since the last frame, or 0 for a still one. */
  frame(dt, now, width, height, covered) {
    if (!this.world) return;
    if (!calm()) this.acc += dt;
    for (let n = 0; this.acc >= TICK_MS && n < 3; n++) {
      this.step();
      this.acc -= TICK_MS;
    }
    if (this.acc >= TICK_MS) this.acc = 0;
    if (this.world.tick > WARM_UP + LASTS) this.begin();
    this.aim(width, height, covered, now);
    this.renderer.draw(this.world, this.camera, this.acc / TICK_MS, now);
  }
}
