// A few hints for a first game. Each comes when it's of use, goes when it has been done (or
// put away), and never comes back: which ones are over with is remembered between visits. One that's
// left lying makes room for the others after a while, and gets another chance in the next game.
//
// `when` says it's time and `done` that there's no need any more; both look at a summary of
// the player's side, made after every tick that matters (see `look`). `done` and `text` also get
// the summary from when the hint came up. One with `short` is about running out of that: it takes the
// place of whatever hint is up, and goes once there's enough again.

import { BUILDING_DEFS, NEIGHBOUR_RULES, UNIT_DEFS } from '../sim/defs.js';
import { recall, remember } from './options.js';
import { plannedBuilds } from './placing.js';
import { PLAYER_TEAM } from './selection.js';
import { button, el } from './pages.js';
import { TopBar } from './topbar.js';

const EVERY = 5;           // ticks between looks at the whole side
const BREAK_MS = 1200;     // between one hint going and the next coming
const STAY_MS = 75000;     // how long one waits to be followed
const READ_MS = 12000;     // and how long one about a shortage stays at least, once that's over
const SHORT = 8;           // looks a shortage must last for its hint: 2 seconds
const SHORT_MOST = 20;     // and at most this many without one until it counts as over: 5 seconds

const LESS_POWER = Math.round(NEIGHBOUR_RULES.find((r) => r.key === 'factoryPower').step * 100);
const FEWER = "make fewer units for now: right-click them in your yard's menu";
const capital = (text) => text[0].toUpperCase() + text.slice(1);

const TIPS = [
  {
    key: 'shortPower',
    short: 'power',
    when: (s) => s.short.power >= SHORT,
    done: (s, was) => s.generators > was.generators,
    text: (s, was) => `Short of Power? ${was.windy ? 'Wind Turbines' : 'Solar Arrays'} need none to build, so put up one or two. Each one touching a yard also saves that yard ${LESS_POWER}%.${was.making ? ` Or ${FEWER}.` : ''}`,
  },
  {
    key: 'shortAlloy',
    short: 'alloy',
    when: (s) => s.short.alloy >= SHORT,
    done: (s, was) => s.digs > was.digs || (s.did.has('reclaim') && !was.did.has('reclaim')),
    text: (s, was) => {
      const ways = [];
      if (was.deposits > 0) ways.push('dig up another deposit');
      if (was.wrecks > 0 && was.builders > 0) ways.push('take some out of a wreck: select a builder and right-click it');
      ways.push(was.making ? FEWER : 'finish one thing before you start the next');
      return `Short of Alloy? ${ways.map(capital).join('. Or ').replace(/Or ([A-Z])/g, (_, c) => `Or ${c.toLowerCase()}`)}.`;
    },
  },
  {
    key: 'dig',
    when: (s) => s.prime,
    done: (s) => s.digs > 0,
    text: (s) => `First, Alloy. ${s.building ? 'Pick' : 'Click your Prime (or press Q), pick'} the Extractor, then click one of the pale deposits nearby.`,
  },
  {
    key: 'power',
    when: (s) => s.digs > 0,
    done: (s) => s.generators > 0,
    text: (s) => (s.windy
      ? 'Now Power, or the work slows down. It blows hard here, so Wind Turbines do well.'
      : 'Now Power, or the work slows down. Build a Solar Array or two.'),
  },
  {
    key: 'more',
    when: (s) => s.generators > 0,
    done: (s) => s.digs >= 3,
    text: () => 'Dig up the other deposits too. Hold Shift to place several in one go.',
  },
  {
    key: 'yard',
    when: (s) => s.digs >= 2 && s.generators >= 1 && s.alloy > 250,
    done: (s) => s.has.botYard + s.has.motorYard > 0,
    text: () => 'Time for a Bot Yard. It makes builders to help you, and troops to fight.',
  },
  {
    key: 'make',
    when: (s) => s.yards > 0,
    done: (s) => s.making || s.units > 0,
    text: () => 'Your yard is ready. Click it, and make a Builder Bot first, then Troopers.',
  },
  {
    key: 'dark',
    when: (s) => s.fog && s.yards > 0 && s.generators >= 2 && s.fighters >= 2,
    done: (s) => s.has.radarMast + s.has.longRadar > 0,
    text: () => 'You only see what your own can see. A Radar Mast marks whoever comes near in the dark, though not who they are.',
  },
  {
    key: 'fight',
    when: (s) => s.fighters >= 6,
    done: (s) => s.did.has('attackMove'),
    text: () => 'Z selects everybody who fights. Then press F and click: they go there, and fight whatever they meet.',
  },
  {
    key: 'wrecks',
    when: (s) => s.wrecks >= 3 && s.builders > 0,
    done: (s) => s.did.has('reclaim') || s.did.has('salvage'),
    text: () => 'Wrecks hold Alloy. Select a builder and right-click one to take it.',
  },
  {
    key: 'level2',
    when: (s) => s.yards > 0 && s.digs >= 6 && s.generators >= 4 && s.fighters >= 6,
    done: (s) => s.advanced,
    text: () => 'Ready for bigger things? Your yard can make an Advanced Builder. It puts up tech level 2: heavy tanks, stronger towers, and guns that reach a third of the map.',
  },
  {
    key: 'vents',
    when: (s) => s.fighters >= 6 && s.generators >= 3,
    done: (s) => s.vents > 0,
    text: () => 'See the violet diamonds on the small map? Those are Rift vents. Keep some units beside one for 10 seconds with no enemy there, and it pays you Isotope from then on.',
  },
  {
    key: 'giants',
    when: (s) => s.isotope >= 250 && s.advanced,
    done: (s) => s.has.crucible > 0,
    text: () => 'You have the Isotope for something big. An Advanced Builder can put up a Crucible, and that makes giants. An Isotope Tap on a vent you hold brings in five times as much.',
  },
];

export class Tips {
  constructor(root) {
    const was = recall().tips;
    this.over = new Set(Array.isArray(was) ? was.filter((k) => typeof k === 'string') : []);
    this.root = root;
    this.text = el('p', '', root);
    this.text.setAttribute('role', 'status');
    const go = el('div', 'go', root);
    for (const [name, does] of [['Got it', () => this.finish(this.now)], ['No more hints', () => this.stop()]]) button(go, '', name, does).tabIndex = -1;
    this.reset();
  }

  reset() {
    this.did = new Set();      // orders the player has given in this game
    this.passed = new Set();   // hints not followed in this game
    this.now = this.was = null; // the one that's up, and how things were when it came
    this.short = { alloy: 0, power: 0 }; // looks with too little, less those with enough since
    this.clock = this.quietTill = this.since = 0;
    this.root.hidden = true;
  }

  note(order) {
    this.did.add(order);
  }

  /** What there is to go by. Planned buildings count: the hint has done its job once the order is given. */
  look(world, selection) {
    const mine = (list) => list.filter((o) => o.team === PLAYER_TEAM), units = mine(world.entities), buildings = mine(world.buildings);
    const has = Object.fromEntries(Object.keys(BUILDING_DEFS).map((k) => [k, 0]));
    for (const b of buildings) has[b.type]++;
    for (const o of plannedBuilds(world, PLAYER_TEAM)) has[o.building]++;
    const { min, max } = world.map.wind, wind = BUILDING_DEFS.wind, solar = BUILDING_DEFS.solar;
    const yards = buildings.filter((b) => b.built >= 1 && BUILDING_DEFS[b.type].builds);
    return {
      has, did: new Set(this.did), fog: !!world.fog, short: { ...this.short },
      deposits: world.map.deposits.filter((d) => !world.plots.at(d.tx, d.ty)).length,
      prime: units.some((u) => u.type === 'prime'),
      building: selection.builders(world).length > 0,
      windy: (wind.wind * (min + max)) / 2 / wind.cost.alloy > solar.makes.power / solar.cost.alloy,
      digs: has.extractor + has.deepExtractor,
      generators: has.solar + has.wind + has.geo + has.fusionPlant,
      advanced: units.some((u) => UNIT_DEFS[u.type].builds?.some((t) => BUILDING_DEFS[t].tier > 1)) || yards.some((b) => b.queue.some((t) => t.startsWith('advanced'))),
      alloy: world.econ[PLAYER_TEAM].alloy,
      isotope: world.econ[PLAYER_TEAM].isotope,
      vents: world.rifts.list.filter((r) => r.holder === PLAYER_TEAM).length,
      yards: yards.length,
      making: yards.some((b) => b.queue.length),
      units: units.length - units.filter((u) => u.type === 'prime').length,
      builders: units.filter((u) => UNIT_DEFS[u.type].builds).length,
      fighters: units.filter((u) => UNIT_DEFS[u.type].weapon && !UNIT_DEFS[u.type].builds).length,
      wrecks: world.wrecks.length,
    };
  }

  /** After every tick. clock: ms of play so far. */
  step(world, selection, clock) {
    this.clock = clock;
    if (this.over.size >= TIPS.length || world.tick % EVERY) return;
    if (world.over) {
      this.hide();
      return;
    }
    for (const key in this.short) this.short[key] = Math.max(0, Math.min(SHORT_MOST, this.short[key] + (TopBar.stalled(world.econ[PLAYER_TEAM], key) ? 1 : -1)));
    const s = this.look(world, selection);
    for (const t of TIPS) if (!this.over.has(t.key) && (t === this.now ? t.done(s, this.was) : t.when(s) && t.done(s, s))) this.finish(t);
    const past = this.now?.short && !this.short[this.now.short] && clock - this.since > READ_MS;
    if (this.now && (past || clock - this.since > STAY_MS)) {
      this.passed.add(this.now.key);
      this.hide();
      this.quietTill = clock + BREAK_MS;
    }
    const next = this.now?.short ? null : TIPS.find((t) => !this.over.has(t.key) && !this.passed.has(t.key) && t.when(s));
    if (next && next !== this.now && (next.short || (!this.now && clock >= this.quietTill))) {
      this.now = next;
      this.was = s;
      this.since = clock;
      this.root.hidden = false;
    }
    if (!this.now) return;
    const text = this.now.text(s, this.was);
    if (this.text.textContent !== text) this.text.textContent = text;
  }

  finish(tip) {
    if (!tip) return;
    this.over.add(tip.key);
    remember({ tips: [...this.over] });
    if (tip !== this.now) return;
    this.hide();
    this.quietTill = this.clock + BREAK_MS;
  }

  stop() {
    for (const t of TIPS) this.over.add(t.key);
    remember({ tips: [...this.over] });
    this.hide();
  }

  hide() {
    this.now = this.was = null;
    this.root.hidden = true;
  }
}
