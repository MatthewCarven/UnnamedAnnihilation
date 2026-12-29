// The computer opponent. It plays like a player: it reads the world as its own side knows it
// (sim/sight.js: with fog, what it can't see it doesn't know), and changes it only by submitting
// its own side's commands. See docs/m4-step1.md, and docs/m5-step2.md for the fog.
//
//   levels.js     the numbers that make a level, and a temperament
//   land.js       the lie of the land: distances, the road, what can be built on
//   view.js       what it sees at each look: who is where, and how strong
//   intel.js      in the fog: whom it has seen before, marks on the radar, where the Prime may be
//   places.js     where buildings go
//   economy.js    what to put up next, and who does it
//   late.js       what Isotope goes on: giants, guns that reach across the map, Sunfalls; and what stops the enemy's
//   bigguns.js    what a gun that reaches that far shoots at
//   factories.js  what to make
//   army.js       the reserve, defence, when and where to attack
//   group.js      an attack or a raid under way
//   scout.js      somebody who goes and has a look
//   vents.js      which Rift vent to take next, and the squads that do it
//   prime.js      looking after the Prime
//   ducking.js    getting out from under a Sunfall
//
// It thinks in rounds. A round starts with a look at everything, and is then worked off one
// chore a tick, so no tick has much to do. Orders that need a path go out one a tick too:
// working out a path is the dearest thing a tick can be asked for.
//
// Same rules as src/sim/: no DOM, no clocks, no Math.random, no engine-rounded Math.

import { TICK_RATE } from '../sim/constants.js';
import { UNIT_DEFS } from '../sim/defs.js';
import { Rng, hash2i } from '../sim/rng.js';
import { SKILL, tempersOf } from './levels.js';
import { Land, apart } from './land.js';
import { Intel } from './intel.js';
import { View } from './view.js';
import { Places } from './places.js';
import { Economy } from './economy.js';
import { Factories } from './factories.js';
import { Army } from './army.js';
import { PrimeMind } from './prime.js';
import { aimBigGuns } from './bigguns.js';
import { Late } from './late.js';
import { Ducking } from './ducking.js';

/** Easiest first. `about` is for the menu. */
export const LEVELS = Object.freeze([
  { key: 'easy', name: 'Easy', about: 'Takes its time and attacks late, in small groups' },
  { key: 'normal', name: 'Normal', about: 'Expands, defends itself and presses when it can' },
  { key: 'hard', name: 'Hard', about: 'Quick, greedy and hard to shake off' },
  // help: what the player starts with on top of the rest (`extras` in world.js). It plays by the rules, but it's in many places at once, and nobody else is.
  { key: 'spin', name: 'Full Spin', about: 'Bred from thousands of games. You get two extra builders, and ten minutes before it attacks', help: ['builderBot', 'builderRover'] },
].map(Object.freeze));

const SURVEY = 3 * TICK_RATE;       // between looks at what changes slowly
const SCARED = 360;                 // a builder runs from fighters this near

export class Opponent {
  /** tweak: numbers of levels.js to play with instead of the level's own, and a `temper`, for trying things out (tools/match.mjs, tools/breed.mjs). */
  constructor(world, team, level = 'normal', tweak = null) {
    this.real = world;         // never read: see `world`
    this.team = team;
    this.level = level;
    const skill = SKILL[level] ?? SKILL.normal;
    const { temper = null, ...numbers } = tweak ?? {};
    this.skill = tweak ? { ...skill, ...numbers } : skill;
    const rank = LEVELS.findIndex((l) => l.key === level);
    this.rng = new Rng(hash2i(team + 1, rank + 2, world.seed ^ 0x3a7e51c9));
    this.temper = this.rng.pick(tempersOf(level));
    if (temper) this.temper = temper;

    this.chores = [];
    this.outbox = [];          // orders waiting for a tick of their own
    this.fleeing = new Set();  // builders who have better things to do than build
    this.nextLook = 0;
    this.nextSurvey = 0;
    this.land = new Land(world, team);
    this.intel = new Intel(this);
    this.ducking = new Ducking(this);
    this.late = new Late(this);
    this.view = new View(this);
    this.places = new Places(this);
    this.economy = new Economy(this);
    this.army = new Army(this);
    this.factories = new Factories(this);
    this.prime = new PrimeMind(this);
  }

  /** The world as this side knows it. Everything in src/ai/ asks here, afresh every tick. */
  get world() {
    return this.real.known(this.team);
  }

  /** Once before every tick of the world. */
  think() {
    const { world } = this;
    if (world.over) return;
    this.intel.note();
    this.late.note();
    if (this.outbox.length) {
      this.submit(this.outbox.shift());
      return;
    }
    if (!this.chores.length) {
      if (world.tick < this.nextLook) return;
      this.nextLook = world.tick + this.skill.look;
      this.chores = this.round();
    }
    this.chores.shift()();
  }

  /** Drop what's left of this round and begin another at the next turn. For a save (save/game.js): chores and wants are functions, and can't be written down. */
  startAfresh() {
    if (this.chores.length) this.nextLook = this.nextSurvey = 0;
    this.chores = [];
    this.economy.wants = [];
  }

  /** A round's chores: look, look after what can't wait, then the army, then the base. */
  round() {
    const { view, army, economy, skill } = this, chores = [];
    chores.push(() => {
      this.fleeing.clear();
      view.look();
    });
    chores.push(() => {
      this.ducking.run();
      this.prime.run();
      this.scatter();
    });
    chores.push(() => army.defend());
    for (const g of army.groups) chores.push(() => army.lead(g));
    chores.push(() => {
      army.muster();
      army.launch();
      army.vents.launch();
      army.scout();
      army.cover();
    });
    if (this.world.tick >= this.nextSurvey) {
      this.nextSurvey = this.world.tick + SURVEY;
      chores.push(() => view.survey());
      chores.push(() => this.openUp());
      chores.push(() => aimBigGuns(this));
    }
    chores.push(() => economy.plan());
    for (let k = 0; k < skill.hands; k++) chores.push(() => economy.hand(1));
    chores.push(() => {
      this.factories.run();
      this.late.run();
    });
    return chores;
  }

  /** Builders with enemies close by and no friends run for home. */
  scatter() {
    const { view, places } = this;
    for (const u of view.me.builders) {
      if (u.type === 'prime' || u.dead) continue;
      const foes = view.theirs(u.x, u.y, SCARED);
      if (!foes || foes < view.ours(u.x, u.y, SCARED)) continue;
      this.fleeing.add(u.id);
      const to = places.from(-4, 0), o = u.orders[0];
      if ((o?.kind === 'move' && apart(o, to) < 200) || apart(u, to) < 150) continue;
      this.order({ type: 'move', ids: [u.id], x: to.x, y: to.y });
    }
  }

  /** Shut in by a building of our own: it comes down. One at a time, and then we look again. */
  openUp() {
    const { places, view } = this, b = places.inTheWay([...view.me.builders, ...view.me.fighters]);
    if (b) this.submit({ type: 'scrap', ids: [b.id] });
  }

  // --- giving orders ---

  submit(cmd) {
    const { ducking, ...order } = this.ducking.allow(cmd) ?? {};
    if (order.type) this.world.submit({ ...order, team: this.team });
  }

  /** An order somebody needs a path for: it waits for a tick of its own. */
  order(cmd) {
    this.outbox.push(cmd);
  }

  /**
   * A crowd to one place. Vehicles, bots and giants separately: they need a path each, and that way
   * those don't all fall in the same tick.
   */
  march(units, type, { x, y }) {
    for (const cls of ['vehicle', 'crawler', 'bot', 'walker']) {
      const ids = units.filter((u) => UNIT_DEFS[u.type].cls === cls).map((u) => u.id);
      if (ids.length) this.order({ type, ids, x, y });
    }
  }
}
