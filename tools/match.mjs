// Opponents against each other: who wins, when, and what each side did.
//   node tools/match.mjs hard normal                     20 games on small maps, sides swapped every other game
//   node tools/match.mjs normal normal --size medium --seeds 1-40 --start army --jobs 6
//   node tools/match.mjs normal hard --watch --seeds 7   one game, minute by minute
//   --minutes 40   when to call a game a draw       --list   a line for every game
//   --fog off      everybody sees everything
//   --temper steady   the same temperament for both, to compare anything else fairly
//   node tools/match.mjs hard hard:heavy=1,siege=0       a level against itself with some of its numbers (levels.js) changed
//   node tools/match.mjs hard hard:needle=3              and with a unit's name, how much it likes to make those (`taste`)
// `nobody` is a side that does nothing. For tuning and balance; the checks are in ai-checks.mjs.

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { World } from '../game/src/sim/world.js';
import { MAP_SIZES, TICK_RATE } from '../game/src/sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS } from '../game/src/sim/defs.js';
import { finished } from '../game/src/sim/common.js';
import { Opponent } from '../game/src/ai/opponent.js';
import { TEMPERS, tempersOf } from '../game/src/ai/levels.js';

const MINUTE = 60 * TICK_RATE;
const OVERRUN = 0.7; // a base down to this share of the most it ever was has other worries than a full store
const BIG = 0.6; // an army with this share of all it may have has no business staying at home

/** The world a game is played in. `start`: 'prime', or 'army' with a base each, as on the start page; and `fog`, unless it's false. */
export const arenaFor = ({ seed, size = 'small', start = 'prime', map = null, fog = true }) =>
  new World({ seed, size: MAP_SIZES[size], map, startingForces: start, bases: start === 'army' ? [0, 1] : [], victory: 'prime', fog });

/** Keeps an eye on one side: how long anything stands about, and how its attacks go. */
class Observer {
  constructor(world, team, foe) {
    Object.assign(this, { world, team, foe, attacks: [], open: new Map(), army: 0, base: 0 });
    this.first = -1;                                           // tick of the first attack
    this.full = this.fullRun = this.idle = this.idleRun = 0;   // longest stretch, in seconds: a full store, a builder with nothing to do
    this.asleep = this.asleepRun = 0;                          // a factory with nothing to make while there's Alloy
    this.home = this.homeRun = 0;                              // a big army and no attack
    this.shut = this.shutRun = 0;                              // and somebody of ours who can't walk home
    this.radar = -1;                                           // tick of the first Radar Mast
  }

  second() {
    const { world: w, team, foe } = this, e = w.econ[team];
    const mine = w.entities.filter((u) => u.team === team), army = mine.filter((u) => !UNIT_DEFS[u.type].builds);
    this.army = Math.max(this.army, army.length);
    const stretch = (what, on) => {
      this[`${what}Run`] = on ? this[`${what}Run`] + 1 : 0;
      this[what] = Math.max(this[what], this[`${what}Run`]);
    };
    // With all the army it may have there's nothing to make. What it does with that army is `home`.
    const done = foe?.army && army.length >= 0.95 * foe.skill.army, base = w.buildings.filter((b) => b.team === team).length;
    this.base = Math.max(this.base, base);
    stretch('full', !done && base > OVERRUN * this.base && e.alloy > 0.98 * e.alloyMax);
    stretch('idle', !done && mine.some((u) => UNIT_DEFS[u.type].builds && !u.orders.length));
    stretch('asleep', !done && e.alloy > 0.5 * e.alloyMax && w.buildings.some((b) => b.team === team && finished(b) && BUILDING_DEFS[b.type].builds && !b.queue.length));
    if (this.radar < 0 && w.buildings.some((b) => b.team === team && b.type === 'radarMast' && finished(b))) this.radar = w.tick;
    if (!foe?.army) return;
    stretch('home', w.tick >= foe.army.first && army.length >= BIG * foe.skill.army && !foe.army.groups.some((g) => g.kind === 'attack'));
    if (w.tick % 200 === 0) this.shutIn = this.anyShutIn(mine);
    stretch('shut', this.shutIn);
    for (const g of foe.army.groups) {
      if (!this.open.has(g)) {
        this.open.set(g, { kind: g.kind, joins: !!g.joins, at: w.tick, n: g.ids.length, worth: Math.round(g.worth()), to: g.target.prime ? 'Prime' : 'base', homeward: 0, close: -1 });
        if (g.kind === 'attack' && this.first < 0) this.first = w.tick;
      }
      const a = this.open.get(g);
      if (g.state === 'back' && !a.homeward) a.homeward = w.tick;
      // How many of them are together when the fighting starts.
      if (g.fighting && a.close < 0 && g.kind === 'attack') a.close = g.units().filter((u) => (u.x - g.at.x) * (u.x - g.at.x) + (u.y - g.at.y) * (u.y - g.at.y) < 640 * 640).length / g.units().length;
    }
    for (const [g, a] of this.open) {
      if (foe.army.groups.includes(g)) continue;
      this.open.delete(g);
      this.attacks.push({ ...a, end: w.tick, left: g.ids.filter((id) => w.byId.has(id)).length });
    }
  }

  /** The game is over: so are the attacks still under way. */
  close() {
    for (const [g, a] of this.open) this.attacks.push({ ...a, end: this.world.tick, left: g.ids.filter((id) => this.world.byId.has(id)).length });
    this.open.clear();
  }

  /** Is there anybody who can't walk to the middle of the base, though the ground would let him? */
  anyShutIn(mine) {
    const { ways } = this.foe.land, { grids } = this.world;
    return mine.some((u) => {
      const { cls } = UNIT_DEFS[u.type], { home } = ways[cls], { comp } = grids[cls], i = this.foe.land.tileAt(u.x, u.y);
      return home.goal >= 0 && comp[home.goal] >= 0 && home.reachable(i) && comp[i] >= 0 && comp[i] !== comp[home.goal];
    });
  }
}

/** An opponent by its level: 'hard', or 'hard:heavy=1,siege=0' for one with other numbers. */
function opponentFor(world, team, level, temper) {
  if (!level || level === 'nobody') return null;
  const [key, more = ''] = level.split(':');
  const tweak = Object.fromEntries(more.split(',').filter(Boolean).map((s) => s.split('=')).map(([k, v]) => [k, Number(v)]));
  const taste = Object.fromEntries(Object.entries(tweak).filter(([k]) => UNIT_DEFS[k]));
  for (const k in taste) delete tweak[k];
  const foe = new Opponent(world, team, key, tweak);
  const own = [...tempersOf(key), ...TEMPERS].find((t) => t.key === temper) ?? foe.temper;
  foe.temper = { ...own, taste: { ...own.taste, ...taste } };
  for (const k in taste) if (Number.isNaN(taste[k])) throw new Error(`${level}: ${k} isn't a number`);
  for (const k in tweak) if (Number.isNaN(tweak[k])) throw new Error(`${level}: ${k} isn't a number`);
  return foe;
}

/** Play one game. `ready(world, foes)` before it starts. `levels` by team, null for a side that does nothing. `each(world, foes, observers)` once a second. */
export function playGame({ levels, minutes = 40, temper = '', ready = () => {}, each = () => {}, ...where }) {
  const w = arenaFor(where), foes = levels.map((level, team) => opponentFor(w, team, level, temper));
  ready(w, foes);
  const watch = foes.map((f, team) => new Observer(w, team, f));
  const spent = { think: 0, worstThink: 0, tick: 0, worstTick: 0 };
  while (!w.over && w.tick < minutes * MINUTE) {
    const t0 = performance.now();
    for (const f of foes) f?.think();
    const t1 = performance.now();
    w.step();
    const t2 = performance.now();
    spent.think += t1 - t0;
    spent.tick += t2 - t0;
    spent.worstThink = Math.max(spent.worstThink, t1 - t0);
    spent.worstTick = Math.max(spent.worstTick, t2 - t0);
    if (w.tick % TICK_RATE === 0) {
      for (const o of watch) o.second();
      each(w, foes, watch);
    }
  }
  for (const o of watch) o.close();
  return {
    ...where, levels, tick: w.tick, winner: w.over ? w.over.winner : -1, over: !!w.over, tally: w.tally,
    tempers: foes.map((f) => f?.temper.key), spent: { ...spent, think: spent.think / w.tick, tick: spent.tick / w.tick },
    sides: watch.map(({ first, full, idle, asleep, home, shut, radar, army, attacks }) => ({ first, full, idle, asleep, home, shut, radar, army, attacks })),
  };
}

/** Play many games in `jobs` worker threads. Results come back in the order asked for. */
export function playAll(games, jobs = 6) {
  const results = new Array(games.length);
  let next = 0, busy = 0;
  return new Promise((done, fail) => {
    if (!games.length) done(results);
    for (let k = 0; k < Math.min(jobs, games.length); k++) {
      const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { matchWorker: true } });
      const feed = () => {
        if (next < games.length) worker.postMessage({ k: next, game: games[next++] });
        else {
          worker.terminate();
          if (--busy === 0) done(results);
        }
      };
      busy++;
      worker.on('message', ({ k: at, result }) => {
        results[at] = result;
        feed();
      });
      worker.on('error', fail);
      feed();
    }
  });
}

if (!isMainThread && workerData?.matchWorker) {
  parentPort.on('message', ({ k, game }) => parentPort.postMessage({ k, result: playGame(game) }));
}

export const clock = (tick) => (tick < 0 ? '-' : `${Math.floor(tick / MINUTE)}:${String(Math.floor((tick % MINUTE) / TICK_RATE)).padStart(2, '0')}`);
export const median = (list) => (list.length ? [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] : NaN);

/** A minute-by-minute account of one game. */
function report(options) {
  const line = (w, foe, o, team) => {
    const e = w.econ[team], has = (type) => w.buildings.filter((b) => b.team === team && b.type === type && finished(b)).length;
    const mine = w.entities.filter((u) => u.team === team), army = {};
    for (const u of mine) if (!UNIT_DEFS[u.type].builds) army[u.type.slice(0, 2)] = (army[u.type.slice(0, 2)] ?? 0) + 1;
    const prime = mine.find((u) => u.type === 'prime');
    return `  ${team ? 'B' : 'A'} alloy ${e.alloy.toFixed(0).padStart(4)}/${e.alloyMax} +${e.alloyIn.toFixed(0).padStart(2)} -${e.alloyOut.toFixed(0).padStart(3)}  ` +
      `power ${e.power.toFixed(0).padStart(4)}/${e.powerMax} +${e.powerIn.toFixed(0).padStart(3)} -${e.powerOut.toFixed(0).padStart(3)}  ` +
      `ext ${has('extractor')}+${has('deepExtractor')}d gen ${has('solar')}s${has('wind')}w${has('geo')}g${has('fusionPlant')}f yards ${has('botYard')}b${has('motorYard')}m${has('heavyYard')}h${has('advancedYard')}a guns ${has('pulseTower') + has('spinnerPost')}+${has('limelight') + has('turnstile')} big ${has('longreach')}l${has('downpour')}d radar ${has('radarMast')}+${has('longRadar')} jam ${has('jammerTower')} store ${has('silo')}s${has('battery')}b  ` +
      `builders ${mine.filter((u) => UNIT_DEFS[u.type].builds && u !== prime && !u.type.startsWith('adv')).length}+${mine.filter((u) => u.type.startsWith('adv')).length}  prime ${prime ? Math.round(prime.hp / 35) : 0}% ${prime?.orders[0]?.kind ?? '-'}  ` +
      `army ${Object.entries(army).map(([k, n]) => `${k}${n}`).join(' ') || '-'}  ` +
      `${foe ? foe.army.groups.map((g) => `${g.kind}(${g.ids.length} ${g.state} ${g.stop + 1}/${g.stops.length})`).join(' ') : ''}`;
  };
  let told = [0, 0];
  const tell = (watch) => watch.forEach((o, team) => {
    for (const a of o.attacks.slice(told[team])) console.log(`        ${team ? 'B' : 'A'} ${a.kind} of ${clock(a.at)} on the ${a.to}: ${a.n} units (${a.worth}), turned back ${a.homeward ? clock(a.homeward) : 'never'}, over ${clock(a.end)}, ${a.left} left`);
    told[team] = o.attacks.length;
  });
  const r = playGame({
    ...options,
    each(w, foes, watch) {
      tell(watch);
      if (w.tick % MINUTE) return;
      console.log(clock(w.tick));
      foes.forEach((f, team) => console.log(line(w, f, watch[team], team)));
    },
  });
  console.log(`${r.over ? `${r.winner < 0 ? 'a draw' : `${'AB'[r.winner]} (${r.levels[r.winner]}) won`}` : 'no end'} at ${clock(r.tick)}; tempers ${r.tempers.join(' and ')}`);
  r.sides.forEach((s, t) => console.log(`  ${'AB'[t]} first attack ${clock(s.first)}, longest full store ${s.full} s, idle builder ${s.idle} s, idle factory ${s.asleep} s, big army at home ${s.home} s, shut in ${s.shut} s; ${JSON.stringify(r.tally[t], (k, v) => (typeof v === 'number' ? Math.round(v) : v))}`));
  console.log(`  think ${r.spent.think.toFixed(3)} ms a tick, worst ${r.spent.worstThink.toFixed(1)}; with the step ${r.spent.tick.toFixed(3)}, worst ${r.spent.worstTick.toFixed(1)}`);
}

async function main(args) {
  const value = (name, or) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : or);
  const flags = new Set(['--size', '--seeds', '--start', '--jobs', '--minutes', '--temper', '--fog']);
  const plain = args.filter((a, i) => !a.startsWith('--') && !flags.has(args[i - 1]));
  const [a = 'normal', b = 'normal'] = plain, [from, to = from] = value('seeds', '1-20').split('-').map(Number);
  const size = value('size', 'small'), start = value('start', 'prime'), minutes = Number(value('minutes', 40)), temper = value('temper', ''), fog = value('fog', 'on') !== 'off';
  if (args.includes('--watch')) {
    report({ seed: from, size, start, levels: [a, b], minutes, temper, fog });
    return;
  }
  const games = [];
  for (let seed = from; seed <= to; seed++) games.push({ seed, size, start, minutes, temper, fog, levels: seed % 2 ? [a, b] : [b, a] });
  const began = performance.now(), results = await playAll(games, Number(value('jobs', 6)));
  if (args.includes('--list')) {
    for (const r of results) {
      const who = (t) => `${r.levels[t]}/${r.tempers[t] ?? '-'}`;
      console.log(`seed ${String(r.seed).padStart(3)}  ${who(0).padEnd(15)} ${who(1).padEnd(15)} ${(r.over ? (r.winner < 0 ? 'draw' : `${'AB'[r.winner]} ${r.levels[r.winner]}`) : 'no end').padEnd(9)} ${clock(r.tick).padStart(5)}  ` +
        r.sides.map((s, t) => `${'AB'[t]}: attack ${clock(s.first)}, army ${s.army}, made ${r.tally[t].made}, full ${s.full}, idle ${s.idle}/${s.asleep}, home ${s.home}${s.shut ? `, SHUT IN ${s.shut}` : ''}`).join('  '));
    }
  }
  const won = (level) => results.filter((r) => r.winner >= 0 && r.levels[r.winner] === level).length;
  const side = (t) => results.filter((r) => r.winner === t).length, ended = results.filter((r) => r.over);
  const ticks = results.reduce((s, r) => s + r.tick, 0), mean = (of) => results.reduce((s, r) => s + of(r) * r.tick, 0) / ticks;
  console.log(`${size}, ${start}, ${results.length} games: ${a === b ? '' : `${a} won ${won(a)}, ${b} won ${won(b)}; `}side A won ${side(0)}, side B ${side(1)}; ` +
    `${results.length - ended.length} without an end, ${ended.filter((r) => r.winner < 0).length} drawn; ` +
    `median length ${clock(median(ended.map((r) => r.tick)))}, longest ${clock(Math.max(...results.map((r) => r.tick)))}`);
  // How each temperament did, against all the others.
  const tempers = [...new Set(results.flatMap((r) => r.tempers))].filter(Boolean).sort().map((key) => {
    const met = ended.filter((r) => r.tempers.includes(key) && r.tempers[0] !== r.tempers[1]);
    return met.length ? `${key} ${met.filter((r) => r.tempers[r.winner] === key).length}/${met.length}` : '';
  }).filter(Boolean);
  if (tempers.length) console.log(`  won by temperament: ${tempers.join(', ')}`);
  console.log(`  think ${mean((r) => r.spent.think).toFixed(3)} ms a tick for both, worst ${Math.max(...results.map((r) => r.spent.worstThink)).toFixed(1)}; ` +
    `with the step ${mean((r) => r.spent.tick).toFixed(3)}, worst ${Math.max(...results.map((r) => r.spent.worstTick)).toFixed(1)}; ${((performance.now() - began) / 1000).toFixed(0)} s`);
}

if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
