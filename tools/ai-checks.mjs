// Checks for the computer opponent, run by headless.mjs: does it play by the rules, does
// it win what it should, does it ever stop, and what does it cost.
//
// Most of this is whole games, so it runs in up to six processes, a job each: about a
// minute. A job returns what it found; the main thread does the judging and the printing.

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { World } from '../game/src/sim/world.js';
import { TICK_RATE, TILE } from '../game/src/sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS } from '../game/src/sim/defs.js';
import { finished } from '../game/src/sim/common.js';
import { Opponent, LEVELS } from '../game/src/ai/opponent.js';
import { SKILL, TEMPERS, tempersOf } from '../game/src/ai/levels.js';
import { arenaFor, clock, median, playGame } from './match.mjs';
import { madeMap } from './combat-checks.mjs';
import { apart, spot } from './t1-checks.mjs';

const WORKERS = 6;
const MINUTE = 60 * TICK_RATE;
const KEYS = LEVELS.map((l) => l.key);

export async function aiChecks(check) {
  const jobs = [];
  const add = (what, job) => jobs.push({ what, ...job });
  // Long ones first, so that no process is left with one at the end.
  for (const size of ['large', 'medium', 'small']) {
    for (const level of KEYS) {
      for (const start of ['prime', 'army']) {
        for (const side of [0, 1]) add('game', { set: 'nobody', seed: 3 + side, size, start, levels: side ? [null, level] : [level, null], minutes: 40 });
      }
    }
  }
  for (let k = 0; k < LIKE; k++) add('game', { set: 'like', seed: 20 + k, size: 'small', start: k % 4 === 3 ? 'army' : 'prime', levels: ['normal', 'normal'], minutes: 55 });
  for (const [set, high, low] of STEPS) {
    for (let k = 0; k < PER_STEP; k++) add('game', { set, seed: 40 + k, size: 'small', start: k % 4 === 3 ? 'army' : 'prime', levels: k % 2 ? [low, high] : [high, low], minutes: 40 });
  }
  for (const seed of [1, 2]) add('replay', { seed, levels: seed % 2 ? ['hard', 'normal'] : ['easy', 'hard'], start: seed % 2 ? 'prime' : 'army' });
  for (const k of Object.keys(STUCK)) add('stuck', { k, level: 'normal' });
  for (const k of ['ourWall', 'penned', 'nothing', 'noDeposits']) for (const level of ['easy', 'hard', 'spin']) add('stuck', { k, level });
  add('replay', { seed: 3, levels: ['normal', 'hard'], start: 'prime', fog: false });
  add('replay', { seed: 4, levels: ['spin', 'hard'], start: 'prime' });
  for (const k of Object.keys(SCENES)) add('scene', { k });

  const results = await share(jobs);
  const of = (what, set) => results.filter((r) => r.what === what && (!set || r.set === set));
  rulesChecks(check, of('replay'));
  nobodyChecks(check, of('game', 'nobody'));
  stepChecks(check, of);
  likeChecks(check, of('game', 'like'));
  idleChecks(check, of('game'));
  fogChecks(check, of('game'));
  stuckChecks(check, of('stuck'));
  sceneChecks(check, of('scene'));
  varietyChecks(check);
  // Last, when nothing else is running. Full Spin looks half as often again as Hard, so it may take that much longer.
  timeChecks(check, 'hard', 0.15);
  timeChecks(check, 'spin', 0.225);
}

// --- It plays by the rules. ---

function replayJob({ seed, levels, start, fog = true }) {
  const TICKS = 13 * MINUTE, w = arenaFor({ seed, start, fog }), foes = levels.map((level, team) => new Opponent(w, team, level));
  const sums = [], bad = [], idle = {}, given = {};
  // Every command, as it's applied: whose is it, does everybody it names exist and belong to him, and does it change anything?
  const apply = w.applyCommand.bind(w);
  let from = -1;
  const submit = w.submit.bind(w);
  w.submit = (cmd) => {
    if (cmd.team !== from) bad.push(`team ${from} gave team ${cmd.team} an order`);
    return submit(cmd);
  };
  const stateOf = (o) => (o.kind === 'unit' ? [...o.orders, o.hold] : [...o.queue, o.rally?.x, o.rally?.y]);
  w.applyCommand = (cmd) => {
    const who = cmd.ids.map((id) => w.byId.get(id)).filter(Boolean);
    if (who.some((o) => o.team !== cmd.team)) bad.push(`an order for somebody else's ${cmd.type}`);
    const was = who.map(stateOf), falling = w.scrapping.length;
    apply(cmd);
    const changed = who.some((o, k) => {
      const now = stateOf(o);
      return now.length !== was[k].length || now.some((v, j) => v !== was[k][j]);
    });
    given[cmd.type] = (given[cmd.type] ?? 0) + 1;
    if (!changed && w.scrapping.length === falling) idle[cmd.type] = (idle[cmd.type] ?? 0) + 1;
  };
  while (w.tick < TICKS && !w.over) {
    for (const f of foes) {
      from = f.team;
      f.think();
    }
    w.step();
    if (w.tick % 500 === 0) sums.push(w.checksum());
  }
  // The same without it, from the log.
  const v = arenaFor({ seed, start, fog });
  for (const { tick, cmd } of w.commandLog) v.schedule(tick, cmd);
  let apartAt = -1;
  while (v.tick < w.tick) {
    v.step();
    if (v.tick % 500 === 0 && apartAt < 0 && v.checksum() !== sums[v.tick / 500 - 1]) apartAt = v.tick;
  }
  if (apartAt < 0 && v.checksum() !== w.checksum()) apartAt = v.tick;
  // And the same with it, again.
  const again = arenaFor({ seed, start, fog }), twins = levels.map((level, team) => new Opponent(again, team, level));
  while (again.tick < 5 * MINUTE) {
    for (const f of twins) f.think();
    again.step();
  }
  return { seed, levels, fog, bad: [...new Set(bad)], given, idle, ticks: w.tick, apartAt, twice: again.checksum() === sums[(5 * MINUTE) / 500 - 1], log: w.commandLog.length };
}

function rulesChecks(check, games) {
  const given = {}, idle = {};
  for (const g of games) {
    const tag = `seed ${g.seed}, ${g.levels.join(' against ')}:`;
    check(!g.bad.length, `${tag} ${g.bad.slice(0, 3).join('; ')}`);
    check(g.apartAt < 0, `${tag} the log without the opponents is another game by tick ${g.apartAt}`);
    check(g.twice, `${tag} the same game twice wasn't the same`);
    for (const [k, n] of Object.entries(g.given)) given[k] = (given[k] ?? 0) + n;
    for (const [k, n] of Object.entries(g.idle)) idle[k] = (idle[k] ?? 0) + n;
  }
  const all = sum(Object.values(given)), none = sum(Object.values(idle));
  check(none < 0.04 * all, `${none} of ${all} orders did nothing: ${JSON.stringify(idle)}`);
  for (const type of ['build', 'help', 'produce', 'rally', 'move', 'attackMove', 'attack', 'reclaim', 'surge']) check(given[type] > 0, `nobody ever gave the order ${type}`);
  console.log(`rules  ${games.length} games of ${games.map((g) => clock(g.ticks)).join(' and ')} replayed without the opponents, and played twice: the same; ${all} orders, all to their own, ${none} did nothing. One of them without fog`);
}

// --- Winning. ---

const LIKE = 12;           // games between two alike
const PER_STEP = 12;       // and between a level and the one below
const STEPS = [['step1', 'normal', 'easy'], ['step2', 'hard', 'normal'], ['step3', 'spin', 'hard']];
// Minutes in which somebody who does nothing has lost. The first few attacks are small on Easy and Normal.
const SOON = { easy: { small: 36, medium: 38, large: 40 }, normal: { small: 24, medium: 26, large: 30 }, hard: { small: 14, medium: 17, large: 22 }, spin: { small: 14, medium: 17, large: 22 } };

function gameJob({ set, ...game }) {
  const seen = { repaired: 0, scrapped: 0 };
  const r = playGame({
    ...game,
    each(w) {
      for (const e of w.events) if (e.type in seen) seen[e.type]++;
    },
  });
  return { set, ...r, seen };
}

function nobodyChecks(check, games) {
  const lengths = {};
  for (const g of games) {
    const side = g.levels[0] ? 0 : 1, tag = `${g.levels[side]} as side ${'AB'[side]}, ${g.size}, ${g.start}, against nobody:`;
    check(g.winner === side, `${tag} ${g.over ? 'lost' : `not won in ${clock(g.tick)}`}`);
    check(g.tick <= SOON[g.levels[side]][g.size] * MINUTE, `${tag} took ${clock(g.tick)}`);
    (lengths[g.levels[side]] ??= []).push(g.tick);
  }
  console.log(`nobody ${games.length} games against a side that does nothing, on every size, with both starts, from both sides: all won, in ` +
    KEYS.map((k) => `${clock(median(lengths[k]))} (${k}, longest ${clock(Math.max(...lengths[k]))})`).join(', '));
}

function stepChecks(check, of) {
  const told = [];
  for (const [set, high, low] of STEPS) {
    const games = of('game', set), won = (level) => games.filter((g) => g.winner >= 0 && g.levels[g.winner] === level).length;
    check(won(high) >= 0.75 * games.length, `${high} won only ${won(high)} of ${games.length} against ${low}, who won ${won(low)}`);
    // The gentler one attacks later, too. Normal and Hard are close: Hard starts sooner, but with more. Not so Full Spin, which promises ten minutes, and then not one attack may come sooner.
    const firsts = (level) => games.map((g) => g.sides[g.levels.indexOf(level)].first).filter((t) => t >= 0), first = (level) => median(firsts(level));
    if (high === 'spin') check(firsts(high).length > 0 && Math.min(...firsts(high)) >= SKILL.spin.first, `${high} attacks first at ${clock(Math.min(...firsts(high)))}, before the ${clock(SKILL.spin.first)} it promises`);
    else check(first(low) + 60 * TICK_RATE >= first(high) || !(first(low) >= 0), `${low} attacks first at ${clock(first(low))}, ${high} at ${clock(first(high))}`);
    told.push(`${high} beat ${low} in ${won(high)} of ${games.length} (first attacks ${clock(first(high))} and ${clock(first(low))}, median length ${clock(median(games.map((g) => g.tick)))})`);
  }
  console.log(`levels ${told.join('; ')}`);
}

function likeChecks(check, games) {
  const side = (t) => games.filter((g) => g.winner === t).length, ended = games.filter((g) => g.over).length, n = games.length;
  // Twelve games can only show a gross difference; tools/match.mjs over hundreds is for the rest.
  check(Math.max(side(0), side(1)) <= n * 0.84, `alike, and side A won ${side(0)}, side B ${side(1)} of ${n}`);
  check(ended >= 0.9 * n, `only ${ended} of ${n} games between two alike ended`);
  console.log(`alike  ${n} games of normal against normal: ${ended} ended in 55 minutes, side A won ${side(0)}, side B ${side(1)}, median length ${clock(median(games.map((g) => g.tick)))}`);
}

// --- Never idle, in any of those games. ---

// Not counted: a side with all the army it may have. It has nothing to make, but it had better attack.
const MOST = { full: 100, idle: 90, asleep: 75, home: 360, shut: 45 }; // seconds on end
const SAYS = { full: 'the store was full', idle: 'a builder stood about', asleep: 'a factory stood still with Alloy in store', home: 'a big army stayed at home', shut: "somebody couldn't walk home" };

const SMALL = 5;      // so many attacks on Easy are small
const DEAREST = 400;  // Alloy for a Drumroll, which comes with a starting army

function idleChecks(check, games) {
  const worst = {}, attacks = [], grown = [], tally = { reclaimed: 0 }, seen = { repaired: 0, scrapped: 0 };
  for (const g of games) {
    for (const k of Object.keys(seen)) seen[k] += g.seen[k];
    g.levels.forEach((level, team) => {
      if (!level) return;
      const s = g.sides[team];
      for (const k of Object.keys(tally)) tally[k] += g.tally[team][k];
      // Everybody gets a while to build in peace.
      const early = s.attacks.find((a) => a.kind !== 'scout' && a.at < (a.kind === 'vent' ? SKILL[level].ventsAt : SKILL[level].first));
      check(!early, `${level}, side ${'AB'[team]}, seed ${g.seed}: ${early?.kind} at ${clock(early?.at ?? 0)}, too early`);
      check(!s.attacks.some((a) => a.kind === 'vent') || SKILL[level].vents > 0, `${level}, side ${'AB'[team]}, seed ${g.seed}: a squad went to a vent`);
      // Easy's first few attacks are small, and each at most 40% bigger than the last, give or take a unit. Its army would
      // be a massacre for somebody's first game.
      if (level === 'easy') {
        const { force } = SKILL.easy, waves = s.attacks.filter((a) => a.kind === 'attack' && !a.joins).sort((a, b) => a.at - b.at).slice(0, SMALL).map((a) => a.worth);
        const big = waves.findIndex((v, k) => v > (k ? 1.4 * Math.max(waves[k - 1], force * 1.4 ** (k - 1)) : force) + DEAREST);
        check(big < 0, `easy, side ${'AB'[team]}, seed ${g.seed} ${g.size} ${g.start} against ${g.levels[1 - team] ?? 'nobody'}: attacks worth ${waves.join(', ')} Alloy`);
        if (waves.length === SMALL) grown.push(waves);
      }
      if (level !== 'easy') attacks.push(...s.attacks.filter((a) => a.kind === 'attack' && a.close >= 0));
      for (const [k, most] of Object.entries(MOST)) {
        // Easy takes its time over everything: twice as long. And Full Spin spends less on factories: with an army to start with and
        // nobody to fight, its store can stay full for two minutes and a half. Against Hard it's never more than half a minute.
        const alone = level === 'spin' && k === 'full' && !g.levels[1 - team], limit = most * (level === 'easy' ? 2 : alone ? 1.6 : 1);
        check(s[k] <= limit, `${level}, side ${'AB'[team]}, seed ${g.seed} ${g.size} ${g.start} against ${g.levels[1 - team] ?? 'nobody'}: ${SAYS[k]} for ${s[k]} s`);
        worst[k] = Math.max(worst[k] ?? 0, s[k]);
      }
    });
  }
  const together = sum(attacks.map((a) => a.close)) / attacks.length;
  check(grown.length >= 5, `only ${grown.length} games in which Easy got through its small attacks`);
  check(together > 0.8, `only ${(100 * together).toFixed(0)}% of an attack was together when the fighting began`);
  check(seen.repaired > 0 && tally.reclaimed > 0, `never seen in ${games.length} games: ${JSON.stringify({ ...seen, ...tally })}`);
  console.log(`idle   longest in ${games.length} games: a full store ${worst.full} s, a builder ${worst.idle} s or a factory ${worst.asleep} s with nothing to do, a big army at home ${worst.home} s, ` +
    `anybody shut in ${worst.shut} s; ${(100 * together).toFixed(0)}% of an attack together when it met somebody (${attacks.length} attacks); Easy's first attacks ${(grown[0] ?? []).map((_, k) => median(grown.map((v) => v[k]))).join(', ')} Alloy`);
}

// --- In the fog. ---

// Nearly all those games are played in it. Whoever looks about at all has a scout out and a Radar Mast up before long,
// and its scouts live long enough to see something.
const SCOUTS_BY = 8 * MINUTE, MAST_BY = 12 * MINUTE;

function fogChecks(check, games) {
  const lives = [], masts = [];
  for (const g of games) {
    g.levels.forEach((level, team) => {
      if (!level || g.tick < MAST_BY) return;
      const { attacks, radar } = g.sides[team], scouts = attacks.filter((a) => a.kind === 'scout'), tag = `${level}, side ${'AB'[team]}, seed ${g.seed} ${g.size} ${g.start}`;
      check(SKILL[level].scouts > 0 === scouts.length > 0, `${tag}: ${scouts.length} scouts in ${clock(g.tick)}`);
      check(!scouts.length || Math.min(...scouts.map((a) => a.at)) < SCOUTS_BY, `${tag}: nobody went to look before ${clock(SCOUTS_BY)}`);
      check(SKILL[level].radars > 0 === radar >= 0, `${tag}: ${radar < 0 ? 'no Radar Mast' : 'a Radar Mast'} in ${clock(g.tick)}`);
      if (radar >= 0) masts.push(radar);
      lives.push(...scouts.map((a) => a.end - a.at));
    });
  }
  check(median(lives) > 40 * TICK_RATE, `half the scouts are gone in ${clock(median(lives))}`);
  console.log(`fog    ${lives.length} scouts sent out, half of them for more than ${clock(median(lives))}; the first Radar Mast up at ${clock(median(masts))} (never on Easy, which doesn't look about, nor on Full Spin, which does without)`);
}

// --- Out of every corner. ---

const SIZE = 96;
const mirrored = (list) => [...list, ...list.map((d) => spot(SIZE - 1 - d.tx, SIZE - 1 - d.ty, { richness: 1 }))];
const DIGS = mirrored([[12, 40], [12, 56], [20, 48], [24, 34], [24, 62], [34, 48]].map(([x, y]) => spot(x, y, { richness: 1 })));
const inWall = (x) => x >= 45 && x <= 50;
const FIELDS = {
  open: madeMap(SIZE, () => 60, { deposits: DIGS }),
  gorge: madeMap(SIZE, (x, y) => (inWall(x) && Math.abs(y - 47.5) > 2 ? 400 : 60), { deposits: DIGS }), // cliffs, and a pass four tiles wide
  sea: madeMap(SIZE, (x) => (inWall(x) ? -40 : 60), { deposits: DIGS }),
  rifts: madeMap(SIZE, () => 60, { deposits: DIGS, rifts: [spot(30, 30), spot(47.5, 47.5), spot(SIZE - 31, SIZE - 31)] }),
  steep: madeMap(SIZE, (x) => 60 + 25.6 * Math.max(0, 5 - Math.abs(x - 47.5)), { deposits: DIGS }), // a ridge only bots can climb
};
const field = (name, more = {}) => new World({ seed: 3, map: FIELDS[name], startingForces: 'prime', victory: 'prime', ...more });
const wall = (w, team, xs) => {
  for (const x of xs) for (let y = 44; y < 52; y++) if (w.canPlace(team, 'barricade', x, y).ok) w.spawnBuilding('barricade', team, x, y);
  return w;
};
const pen = (w, team) => {
  const p = w.entities.find((u) => u.team === 0), cx = Math.floor(p.x / TILE), cy = Math.floor(p.y / TILE);
  for (let y = cy - 3; y <= cy + 3; y++) for (let x = cx - 3; x <= cx + 3; x++) if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) === 3) w.spawnBuilding('barricade', team, x, y);
  return w;
};
const without = (w, gone) => {
  for (const u of w.entities) if (gone(u)) u.dmgIn += u.hp;
  return w;
};

// Each: the world, and what has to have come of it (true, or what's wrong). `minutes` at most; it stops when `done`.
const WON = { minutes: 25, done: (w) => !!w.over, good: (w) => w.over?.winner === 0 || 'not won' };
const mine = (w, type) => w.buildings.filter((b) => b.team === 0 && b.type === type && finished(b)).length;
const crew = (w) => w.entities.filter((u) => u.team === 0 && UNIT_DEFS[u.type].builds && u.type !== 'prime').length;
const STUCK = {
  open: { say: 'nothing in the way', set: () => field('open'), ...WON },
  nothing: { say: 'no Alloy and no Power', set: () => { const w = field('open'); Object.assign(w.econ[0], { alloy: 0, power: 0 }); return w; }, ...WON },
  noDeposits: { say: 'no deposits', set: () => new World({ seed: 3, map: { ...FIELDS.open, deposits: [] }, startingForces: 'prime', victory: 'prime' }), ...WON },
  oneDeposit: { say: 'one deposit', set: () => new World({ seed: 3, map: { ...FIELDS.open, deposits: [DIGS[0]] }, startingForces: 'prime', victory: 'prime' }), ...WON },
  steep: { say: 'a way for bots only', set: () => field('steep'), ...WON },
  gorge: { say: 'a narrow pass', set: () => field('gorge'), ...WON },
  theirWall: { say: "the enemy's wall in the pass", set: () => wall(field('gorge'), 1, [48]), ...WON },
  ourWall: { say: 'our own wall in the pass', set: () => wall(field('gorge'), 0, [48]), ...WON },
  thickWall: { say: 'four of our own deep', set: () => wall(field('gorge'), 0, [46, 47, 48, 49]), ...WON },
  bothWalls: { say: "ours and the enemy's", set: () => wall(wall(field('gorge'), 0, [47]), 1, [49]), ...WON },
  penned: { say: 'Prime shut in by our own', set: () => pen(field('open'), 0), ...WON },
  pennedIn: { say: 'Prime shut in by the enemy', set: () => pen(field('open'), 1), ...WON },
  // Nobody can get across: the base should still be built up, and nothing silly done.
  sea: { say: 'an island for a base', set: () => field('sea'), minutes: 12, done: () => false,
    good: (w) => (mine(w, 'extractor') >= 5 && mine(w, 'botYard') > 0 && w.commandLog.length < 400) || `${mine(w, 'extractor')} Extractors, ${w.commandLog.length} orders` },
  noBuilders: { say: 'no builders and no Prime', set: () => new World({ seed: 3, map: FIELDS.open, startingForces: false, bases: [0] }), minutes: 8, done: () => false,
    good: (w) => (crew(w) >= 2 && mine(w, 'extractor') >= 5) || `${crew(w)} builders, ${mine(w, 'extractor')} Extractors` },
  noFactory: { say: 'no factory, then the builders gone too', set: () => without(field('open', { startingForces: 'army' }), (u) => u.type !== 'prime' && UNIT_DEFS[u.type].builds), ...WON },
  armyOnly: { say: 'only an army left', set: () => {
    const w = without(new World({ seed: 3, map: FIELDS.open, startingForces: 'army' }), (u) => UNIT_DEFS[u.type].builds);
    w.spawnBuilding('solar', 1, 82, 46);
    return w;
  }, minutes: 12, done: (w) => !w.buildings.length, good: (w) => !w.buildings.length || "the enemy's last building still stands" },
};

function stuckJob({ k, level }) {
  const { set, minutes, done, good } = STUCK[k], w = set(), f = new Opponent(w, 0, level);
  // Counted from when it may attack, give or take: Easy waits longest. And two seconds more than it needs, for whatever was set up to come true.
  const most = minutes * MINUTE + (done(w) || k === 'sea' || k === 'noBuilders' ? 0 : SKILL[level].first - SKILL.hard.first);
  while (w.tick < most && !(w.tick > 40 && done(w))) {
    f.think();
    w.step();
  }
  return { k, level, good: good(w), tick: w.tick, scrapped: w.commandLog.filter(({ cmd }) => cmd.type === 'scrap').length };
}

function stuckChecks(check, cases) {
  for (const c of cases) {
    check(c.good === true, `${STUCK[c.k].say}, ${c.level}: ${c.good} after ${clock(c.tick)}`);
    // It pulls down what shuts it in and nothing else.
    const most = { ourWall: 1, thickWall: 4, bothWalls: 1, penned: 1 }[c.k] ?? 0;
    check(c.scrapped <= most, `${STUCK[c.k].say}, ${c.level}: it pulled down ${c.scrapped} of its own`);
  }
  console.log(`stuck  ${Object.values(STUCK).map((s) => s.say).join(', ')}: out of all of them (${cases.length} games)`);
}

// --- What it does in a tight spot, set up by hand. ---

/** A world without starting units, an opponent for side 0 with a base, and whatever `set` adds. */
function scene(set, { level = 'normal', temper = 'steady', map = 'open', bases = [0], fog = false, tweak = null } = {}) {
  const w = new World({ seed: 5, map: FIELDS[map], startingForces: false, bases, fog }), extra = set(w);
  const f = new Opponent(w, 0, level, tweak);
  f.temper = TEMPERS.find((t) => t.key === temper);
  // `due`: as if it were time for an attack, and had only just become so.
  return { w, f, ...extra, due: () => { f.army.first = f.army.rested = f.army.ready = 0; }, run: (seconds, each = () => {}) => {
    for (let k = 0; k < seconds * TICK_RATE; k++) {
      f.think();
      w.step();
      each();
    }
  } };
}
const squad = (w, type, team, n, x, y) => Array.from({ length: n }, (_, k) => w.spawnUnit(type, team, x + 34 * (k % 5), y + 34 * Math.floor(k / 5)));
const start = FIELDS.open.starts[0];
const living = (w, team, type) => w.entities.filter((u) => u.team === team && (!type || u.type === type));
const armed = (w) => living(w, 0).filter((u) => !UNIT_DEFS[u.type].builds);

/** As if somebody had launched a Sunfall from far off, to come down here in so many seconds. */
const sunfall = (w, team, x, y, secs) => {
  const from = { x, y: y + 3000, z: 100 }, m = { id: w.missiles.nextId++, team, by: 0, ...from, prevX: x, prevY: from.y, prevZ: 100, from, to: { x, y, z: 60 }, at: w.tick, lands: w.tick + secs * TICK_RATE, met: false };
  w.missiles.list.push(m);
  return m;
};
const plenty = (w) => {
  const e = w.econ[0];
  Object.assign(e, { alloy: e.alloyMax, power: e.powerMax, isotope: e.isotopeMax });
};
/** A base for side 0 with a factory of tech level 2, and somebody who can put up what comes after that. */
const grown = (w) => {
  w.spawnUnit('prime', 0, start.x, start.y + 100);
  squad(w, 'anvil', 0, 20, start.x + 250, start.y - 60);
  squad(w, 'advancedRover', 0, 2, start.x + 150, start.y + 150);
  for (let k = 0; k < 3; k++) w.spawnBuilding('vault', 0, 3 + 6 * k, 70);
  for (let k = 0; k < 4; k++) w.spawnBuilding('fusionPlant', 0, 3 + 7 * k, 80);
  w.spawnBuilding('heavyYard', 0, 20, 60);
};

export const SCENES = {
  // A Sunfall coming down on the base: everybody walks out of the ring in time, nobody walks in, and then it's back to work. Easy stays where it is.
  sunfall() {
    const under = (level, secs, own = false) => {
      const s = scene((w) => {
        w.spawnUnit('prime', 0, start.x, start.y + 100);
        squad(w, 'trooper', 0, 20, start.x + 120, start.y - 60);
        squad(w, 'slab', 0, 5, start.x - 60, start.y - 200);
        squad(w, 'builderBot', 0, 3, start.x + 60, start.y + 60);
        for (const b of w.buildings) b.hp = 1e7;
      }, { level, tweak: { first: 1e9 } });
      s.run(5);
      const had = living(s.w, 0);
      sunfall(s.w, own ? 0 : 1, start.x, start.y, secs);
      let late = 0, told = s.w.commandLog.length, wrong = 0;
      s.run(secs, () => {
        if (s.w.missiles.list.length) late = living(s.w, 0).filter((u) => apart(u, start) < 420).length;
        // Nobody is sent in there, and those on the way out get no other order.
        for (; told < s.w.commandLog.length; told++) {
          const { cmd } = s.w.commandLog[told], to = s.w.byId.get(cmd.target) ?? (cmd.tx === undefined ? cmd : { x: cmd.tx * TILE, y: cmd.ty * TILE });
          if (level !== 'easy' && s.w.byId.get(cmd.ids[0])?.kind === 'unit' && s.f.ducking.rings.length && (apart(to, start) < 420 || (cmd.type !== 'move' && cmd.ids.some((id) => s.f.ducking.gone.has(id))))) wrong++;
        }
      });
      s.run(2);
      wrong += s.f.ducking.gone.size;
      const left = had.filter((u) => !u.dead), hurt = left.filter((u) => u.hp < UNIT_DEFS[u.type].hp - 1).length, prime = left.some((u) => u.type === 'prime');
      s.run(25);
      return { lost: had.length - left.length, hurt, late, wrong, prime, busy: living(s.w, 0).filter((u) => UNIT_DEFS[u.type].builds && u.orders.length).length };
    };
    for (const level of ['normal', 'hard']) {
      const r = under(level, 22);
      if (r.lost || r.hurt || r.late || r.wrong || !r.prime) return `${level}: ${JSON.stringify(r)}`;
      if (r.busy < 2) return `${level}: only ${r.busy} builders at work half a minute after it`;
    }
    const own = under('normal', 22, true), easy = under('easy', 22);
    if (own.lost) return `${own.lost} lost to one of its own`;
    return !easy.prime || 'on Easy the Prime got away';
  },
  // Whatever else it has in mind: whoever is getting out of a ring gets no other order, and nobody is sent into one.
  sentIn() {
    let inside, outside;
    const s = scene((w) => {
      w.spawnUnit('prime', 0, start.x - 200, start.y);
      inside = w.spawnUnit('trooper', 0, start.x + 700, start.y);
      outside = w.spawnUnit('trooper', 0, start.x + 100, start.y);
    }, { tweak: { first: 1e9 } });
    sunfall(s.w, 1, inside.x, inside.y, 22);
    s.run(3);
    const taken = (cmd) => {
      const had = s.w.pending.length;
      s.f.submit(cmd);
      return s.w.pending.slice(had).flatMap((p) => p.cmd.ids).length;
    };
    const far = { x: start.x + 100, y: start.y + 700 }, both = [inside.id, outside.id];
    const got = [taken({ type: 'attackMove', ids: both, ...far }), taken({ type: 'move', ids: [inside.id], ...far }), taken({ type: 'move', ids: [outside.id], x: start.x + 800, y: start.y }), taken({ type: 'build', ids: [outside.id], building: 'solar', tx: Math.floor(start.x / TILE) + 20, ty: Math.floor(start.y / TILE) })].join();
    s.run(25);
    return (got === '1,0,0,0' && taken({ type: 'move', ids: both, ...far }) === 2 && !inside.dead) || `orders that got through: ${got}`;
  },
  // With a Parasol that has it, nobody need move.
  covered() {
    const s = scene((w) => {
      w.spawnBuilding('parasol', 0, 20, 34).stock = 1;
      squad(w, 'trooper', 0, 12, start.x + 120, start.y - 60);
      w.spawnUnit('prime', 0, start.x, start.y + 100);
    }, { tweak: { first: 1e9 } });
    s.run(5);
    sunfall(s.w, 1, start.x, start.y, 22);
    let ran = 0;
    s.run(24, () => { ran = Math.max(ran, s.f.ducking.gone.size); });
    return (!ran && living(s.w, 0, 'trooper').length === 12) || `${ran} ran from one the Parasol had, ${living(s.w, 0, 'trooper').length} of 12 left`;
  },
  // Its own go where they do most, as many at once as it takes to get past a Parasol, and not where its own army is.
  launches() {
    const send = (set, stock = 3) => {
      const s = scene((w) => {
        grown(w);
        w.spawnBuilding('sunfallSilo', 0, 3, 40).stock = stock;
        for (let k = 0; k < 3; k++) w.spawnBuilding('heavyYard', 1, 74, 30 + 7 * k);
        w.spawnBuilding('longreach', 1, 81, 34);
        w.spawnBuilding('longreach', 1, 81, 41);
        w.spawnBuilding('solar', 1, 60, 80);
        set?.(w);
      }, { level: 'hard', tweak: { first: 1e9 } });
      s.run(12);
      const at = s.w.commandLog.filter(({ cmd }) => cmd.type === 'launch').map(({ cmd }) => cmd);
      return { n: at.length, near: at.every((c) => apart(c, { x: 77 * TILE, y: 38 * TILE }) < 330) };
    };
    const bare = send(), shaded = send((w) => { w.spawnBuilding('parasol', 1, 80, 60); }), few = send((w) => { w.spawnBuilding('parasol', 1, 80, 60); }, 2), friends = send((w) => { squad(w, 'steeplejack', 0, 2, 70 * TILE, 38 * TILE); });
    const good = bare.n === 1 && bare.near && shaded.n === 3 && shaded.near && few.n === 0 && friends.n === 0;
    return good || `launched ${bare.n} at a base, ${shaded.n} past a Parasol, ${few.n} with only two, ${friends.n} at its own: ${JSON.stringify([bare, shaded])}`;
  },
  // In the fog it still remembers what it has just flattened. The next one goes somewhere else.
  struck() {
    const s = scene((w) => {
      grown(w);
      w.spawnBuilding('sunfallSilo', 0, 3, 40).stock = 2;
      for (const ty of [14, 72]) {
        for (let k = 0; k < 2; k++) w.spawnBuilding('longreach', 1, 74, ty + 4 * k);
        w.spawnBuilding('heavyYard', 1, 78, ty);
      }
      return { eyes: [16, 74].map((ty) => w.spawnUnit('gadfly', 0, 68 * TILE, ty * TILE)) };
    }, { level: 'hard', fog: true, tweak: { first: 1e9, scouts: 0, siege: 0, raids: 0 } });
    s.w.step();
    for (const u of s.eyes) u.dmgIn += u.hp;
    s.run(70);
    const at = s.w.commandLog.filter(({ cmd }) => cmd.type === 'launch').map(({ cmd }) => cmd);
    return (at.length === 2 && apart(...at) > 1000) || `${at.length} launched, at ${at.map((c) => `${Math.round(c.x)}, ${Math.round(c.y)}`).join(' and ')}`;
  },
  // What its Isotope goes on is a matter of temperament, and there's more than one thing in the end. Without a Tap to pay for it it's always giants.
  finishes() {
    const first = {};
    for (const [temper, type, tap = true] of [['steady', 'crucible'], ['raider', 'sunfallSilo'], ['digger', 'skybreaker'], ['raider', 'crucible', false]]) {
      const s = scene((w) => {
        grown(w);
        for (let k = 0; k < 6; k++) w.spawnBuilding('heavyYard', 1, 78, 12 + 9 * k);
        if (tap) w.spawnBuilding('isotopeTap', 0, 29, 29);
        w.rifts.list[0].holder = tap ? 0 : 1;
      }, { level: 'hard', temper, map: 'rifts', tweak: { techAt: 0, first: 1e9, vents: 0, synths: 0 } });
      const late = {};
      s.run(420, () => {
        plenty(s.w);
        if (!tap) s.w.econ[0].isotopeIn = 0;
        for (const b of s.w.buildings) if (b.team === 0 && ['crucible', 'sunfallSilo', 'skybreaker'].includes(b.type)) late[b.type] ||= s.w.tick;
      });
      first[temper] = Object.keys(late).join('+');
      if (!first[temper].startsWith(type) || Object.keys(late).length < 2) return `${temper} put up ${first[temper] || 'nothing'}, not ${type} first`;
    }
    return true;
  },
  // Something that shells it calls for a Bell Jar, over the best of the base; a Sunfall Silo, or a launch, for a Parasol. Nothing, for nothing.
  answers() {
    const up = (set, level = 'hard') => {
      const s = scene((w) => {
        grown(w);
        set?.(w);
      }, { level, tweak: { techAt: 0, first: 1e9, giants: 0 } });
      if (set === null) sunfall(s.w, 1, 90 * TILE, 85 * TILE, 5);
      s.run(240, () => {
        plenty(s.w);
        s.w.econ[0].isotope = 700;
      });
      return ['bellJar', 'parasol'].map((t) => s.w.buildings.filter((b) => b.team === 0 && b.type === t && finished(b)).length).join();
    };
    const quiet = up(undefined), gun = up((w) => { w.spawnBuilding('longreach', 1, 88, 40); }), silo = up((w) => { w.spawnBuilding('sunfallSilo', 1, 88, 40); }), flown = up(null);
    return (quiet === '0,0' && gun === '2,0' && silo === '0,2' && flown === '0,2') || `Bell Jars and Parasols: ${quiet} for nothing, ${gun} for a Longreach, ${silo} for a silo, ${flown} for a launch`;
  },
  // A dome takes what a Longreach shoots at anything under it: it picks something that has none.
  domed() {
    const at = (dome) => {
      const s = scene((w) => {
        w.spawnUnit('prime', 0, start.x, start.y + 100);
        w.spawnBuilding('longreach', 0, 24, 40);
        for (let k = 0; k < 2; k++) w.spawnBuilding('heavyYard', 1, 66, 28 + 7 * k);
        w.spawnBuilding('botYard', 1, 66, 62);
        if (dome) Object.assign(w.spawnBuilding('bellJar', 1, 73, 33), { shield: 8000, domed: true });
      }, { tweak: { first: 1e9 } });
      s.run(8);
      return s.w.byId.get(s.w.buildings.find((b) => b.type === 'longreach').fireAt?.target)?.type;
    };
    return (at(false) === 'heavyYard' && at(true) === 'botYard') || `it shells a ${at(false)}, and with a dome over that a ${at(true)}`;
  },
  // Three Troopers at an Extractor far out: beaten off, with what it takes and not with everybody.
  defence() {
    let dig;
    const s = scene((w) => {
      const at = w.footprintAt('extractor', DIGS[5].x, DIGS[5].y);
      dig = w.spawnBuilding('extractor', 0, at.tx, at.ty);
      squad(w, 'trooper', 0, 25, start.x + 200, start.y - 60);
      w.spawnUnit('prime', 0, start.x, start.y + 80);
    });
    s.run(3);
    squad(s.w, 'trooper', 1, 3, dig.x + 260, dig.y);
    let most = 0;
    s.run(45, () => { most = Math.max(most, armed(s.w).filter((u) => apart(u, dig) < 420).length); });
    if (living(s.w, 1).length) return `${living(s.w, 1).length} of three Troopers are still there`;
    if (dig.dead) return 'the Extractor was lost';
    return most <= 15 || `${most} of 25 went to meet three`;
  },
  // More than it can take on out there: nobody walks into it one by one.
  hopeless() {
    let dig;
    const s = scene((w) => {
      const at = w.footprintAt('extractor', DIGS[5].x, DIGS[5].y);
      dig = w.spawnBuilding('extractor', 0, at.tx, at.ty);
      squad(w, 'trooper', 0, 5, start.x + 200, start.y - 60);
      w.spawnUnit('prime', 0, start.x, start.y + 80);
      squad(w, 'anvil', 1, 20, dig.x + 300, dig.y - 80);
    });
    s.run(20);
    return living(s.w, 0, 'trooper').length >= 5 || `${5 - living(s.w, 0, 'trooper').length} of five Troopers walked into twenty Anvils`;
  },
  // On their way to an Extractor far out: met there before they have it in range. (Nobody waits till it's hit.)
  coming() {
    let dig;
    const s = scene((w) => {
      const at = w.footprintAt('extractor', DIGS[5].x, DIGS[5].y);
      dig = w.spawnBuilding('extractor', 0, at.tx, at.ty);
      squad(w, 'trooper', 0, 20, start.x + 200, start.y - 60);
      w.spawnUnit('prime', 0, start.x, start.y + 80);
    });
    const foes = squad(s.w, 'anvil', 1, 4, dig.x + 1250, dig.y - 40);
    s.w.submit({ type: 'attackMove', team: 1, ids: foes.map((u) => u.id), x: dig.x + 40, y: dig.y });
    const gap = () => Math.min(...foes.map((u) => (u.dead ? 0 : apart(u, dig))));
    let there = -1, off = -1;
    s.run(30, () => {
      if (off < 0 && armed(s.w).filter((u) => u.orders.length).length >= 5) off = gap();
      if (there < 0 && armed(s.w).filter((u) => apart(u, dig) < 420).length >= 5) there = gap();
    });
    if (there < 0) return 'nobody went to meet four Anvils on their way';
    if (off < 750) return `they set off when the Anvils were ${off.toFixed(0)} off`;
    return (there > 300 && !dig.dead) || `they were there when the Anvils were ${there.toFixed(0)} off${dig.dead ? ', and lost it' : ''}`;
  },
  // It will be gone long before anybody can be there: they stay where they are.
  tooLate() {
    let dig;
    const s = scene((w) => {
      const at = w.footprintAt('extractor', DIGS[5].x, DIGS[5].y);
      dig = w.spawnBuilding('extractor', 0, at.tx, at.ty);
      dig.hp *= 0.1;
      squad(w, 'trooper', 0, 25, start.x + 200, start.y - 60);
      w.spawnUnit('prime', 0, start.x, start.y + 80);
      squad(w, 'trooper', 1, 6, dig.x + 200, dig.y - 60);
    });
    let out = 0;
    s.run(4, () => { out = Math.max(out, armed(s.w).filter((u) => u.orders.length).length); });
    return out === 0 || `${out} set off for an Extractor with seconds to live`;
  },
  // The Prime backs off before it's shot at, hurt or not, one Trooper or ten. In a corner it shoots.
  prime() {
    for (const [hp, n] of [[900, 10], [3500, 10], [3500, 1]]) {
      const s = scene((w) => ({ p: w.spawnUnit('prime', 0, start.x + 160, start.y + 90) }));
      s.run(12); // it has work to do, and would be staying where it is
      Object.assign(s.p, { hp, charge: 1e6 }); // and no Surge Shot, or it would see to that first
      squad(s.w, 'trooper', 1, n, s.p.x + 480, s.p.y);
      s.w.submit({ type: 'attack', team: 1, ids: living(s.w, 1).map((u) => u.id), target: s.p.id });
      s.run(12);
      const tag = `a Prime with ${hp} health and ${n} Trooper${n > 1 ? 's' : ''} coming`;
      if (s.p.dead) return `${tag} stayed till it was dead`;
      if (s.p.hp < hp - 60) return `${tag} waited till it had lost ${(hp - s.p.hp).toFixed(0)}`;
    }
    return true;
  },
  // Each wave is 40% bigger than the one before.
  waves() {
    const s = scene((w) => {
      w.spawnUnit('prime', 0, start.x, start.y + 100);
      squad(w, 'trooper', 0, 35, start.x + 200, start.y - 60);
      w.spawnBuilding('solar', 1, 80, 40).hp = 1e7; // it has to last
    }, { level: 'easy' });
    const sent = [];
    for (let k = 0; k < 3; k++) {
      s.f.army.first = s.f.army.rested = 0;
      s.f.army.ready = s.w.tick;
      const had = new Set(s.f.army.groups);
      let g = null;
      let total = 0;
      s.run(30, () => {
        if (g) return;
        g = s.f.army.groups.find((o) => o.kind === 'attack' && !had.has(o));
        total = g?.worth();
      });
      if (!g) return `no attack after ${sent.length} of three`;
      sent.push(Math.round(total));
      for (const id of g.ids) { const u = s.w.byId.get(id); if (u) u.dmgIn += u.hp; }
      s.run(9);
    }
    return (sent[1] >= 1.35 * sent[0] && sent[2] >= 1.35 * sent[1]) || `waves worth ${sent.join(', ')} Alloy`;
  },
  // Eight in a bunch are worth a Surge Shot, one Trooper isn't.
  surge() {
    const shots = (n) => {
      const s = scene((w) => ({ p: w.spawnUnit('prime', 0, start.x + 500, start.y) }));
      for (let k = 0; k < n; k++) s.w.spawnUnit('trooper', 1, s.p.x + 230 + 22 * (k % 3), s.p.y + 22 * Math.floor(k / 3));
      s.run(6);
      return s.w.commandLog.filter(({ cmd }) => cmd.type === 'surge').length;
    };
    const [many, one] = [shots(8), shots(1)];
    return (many > 0 && one === 0) || `${many} Surge Shots at eight Troopers, ${one} at one`;
  },
  // What was left half done, damaged or lost is seen to.
  upkeep() {
    let site, hurt;
    const s = scene((w) => {
      w.spawnUnit('prime', 0, start.x + 160, start.y + 100);
      site = w.spawnBuilding('solar', 0, 20, 40, 0.4);
      hurt = w.buildings.find((b) => b.team === 0 && b.type === 'botYard');
      hurt.hp *= 0.4;
    });
    s.run(90);
    if (!finished(site)) return `a site without a builder is still at ${(100 * site.built).toFixed(0)}%`;
    if (hurt.hp < 0.95 * BUILDING_DEFS.botYard.hp) return 'a damaged Bot Yard was left as it was';
    const digs = () => s.w.buildings.filter((b) => b.team === 0 && b.type === 'extractor').length, had = digs();
    for (const b of s.w.buildings) if (b.team === 0 && (b.type === 'extractor' || b.type === 'botYard')) b.dmgIn += b.hp;
    s.run(150);
    if (!mine(s.w, 'botYard')) return 'a lost Bot Yard was never put back';
    return digs() >= Math.min(had, 4) || `${digs()} Extractors after losing ${had}`;
  },
  // Wrecks at home are Alloy; wrecks at the enemy's feet are a trap.
  reclaim() {
    const s = scene((w) => {
      for (let k = 0; k < 3; k++) w.spawnUnit('builderBot', 0, start.x + 60 * k, start.y + 90);
      for (const u of squad(w, 'anvil', 1, 8, start.x + 420, start.y)) u.dmgIn += u.hp;
      for (const u of squad(w, 'anvil', 1, 8, start.x + 1300, start.y)) u.dmgIn += u.hp;
      Object.assign(w.econ[0], { alloy: 50, power: w.econ[0].powerMax });
    });
    s.run(1);
    squad(s.w, 'anvil', 1, 10, start.x + 1300, start.y + 150);
    let nearest = Infinity;
    s.run(60, () => { for (const u of living(s.w, 0, 'builderBot')) nearest = Math.min(nearest, apart(u, { x: start.x + 1300, y: start.y })); });
    if (s.w.tally[0].reclaimed < 60) return `only ${s.w.tally[0].reclaimed.toFixed(0)} Alloy out of the wrecks at home`;
    return nearest > 500 || 'a builder went for wrecks among enemy Anvils';
  },
  // It makes what beats what the enemy has: so not the same against two different armies. Easy doesn't look.
  counter() {
    const made = (level, type) => {
      const s = scene((w) => {
        w.spawnUnit('prime', 0, start.x + 160, start.y + 100);
        w.spawnBuilding('motorYard', 0, 22, 52);
        squad(w, type, 1, 30, 2600, 1300);
      }, { level });
      const n = {};
      s.run(240, () => {
        Object.assign(s.w.econ[0], { alloy: s.w.econ[0].alloyMax, power: s.w.econ[0].powerMax });
        for (const e of s.w.events) if (e.type === 'produced') n[e.unit] = (n[e.unit] ?? 0) + 1;
      });
      return (n.trooper ?? 0) / ((n.trooper ?? 0) + (n.chatter ?? 0) + (n.stovepipe ?? 0) || 1); // of what the Bot Yard makes

    };
    const lean = (level) => made(level, 'stovepipe') - made(level, 'anvil'); // Troopers beat the one and lose to the other
    const hard = lean('hard'), easy = lean('easy');
    return (hard > 0.1 && Math.abs(easy) < 0.05) || `Troopers' share against Stovepipes less that against Anvils: hard ${hard.toFixed(2)}, easy ${easy.toFixed(2)}`;
  },
  // Chatters live on Power: hardly any without it.
  gatlings() {
    const share = (power) => {
      const s = scene((w) => { w.spawnUnit('prime', 0, start.x + 160, start.y + 100); }, { temper: 'swarm' });
      const n = { chatter: 0, all: 0 };
      s.run(150, () => {
        Object.assign(s.w.econ[0], { alloy: s.w.econ[0].alloyMax, power: power ? s.w.econ[0].powerMax : Math.min(s.w.econ[0].power, 60) });
        if (!power) for (const b of s.w.buildings) if (b.type === 'solar') b.dmgIn += b.hp;
        for (const e of s.w.events) if (e.type === 'produced' && !UNIT_DEFS[e.unit].builds) { n.all++; if (e.unit === 'chatter') n.chatter++; }
      });
      return { ...n, share: n.chatter / (n.all || 1) };
    };
    const rich = share(true), poor = share(false);
    return (rich.chatter > 0 && poor.share < 0.7 * rich.share) || `Chatters: ${rich.chatter} of ${rich.all} with Power, ${poor.chatter} of ${poor.all} without`;
  },
  // A few Gadflies after an Extractor nobody watches, and not after one with turrets.
  raid() {
    let lonely, watched;
    const s = scene((w) => {
      w.spawnUnit('prime', 0, start.x + 100, start.y + 100);
      const place = (d) => { const at = w.footprintAt('extractor', d.x, d.y); return w.spawnBuilding('extractor', 1, at.tx, at.ty); };
      lonely = place(DIGS[9]);
      watched = place(DIGS[10]);
      for (const k of [-3, 3]) w.spawnBuilding('pulseTower', 1, watched.tx + k, watched.ty + 3);
      squad(w, 'gadfly', 0, 7, start.x + 250, start.y);
    }, { temper: 'raider' });
    s.f.army.raidAt = s.f.army.first = 0;
    s.f.army.rested = Infinity;
    s.run(110);
    if (!lonely.dead) return 'a lonely Extractor was left alone';
    return !watched.dead || 'they took on two Pulse Towers';
  },
  // Well ahead, with the enemy's Prime in reach: that is where they go.
  finish() {
    const s = scene((w) => {
      w.spawnUnit('prime', 0, start.x, start.y + 100);
      squad(w, 'anvil', 0, 30, start.x + 300, start.y - 60);
      w.spawnUnit('prime', 1, 2300, 2500);
      w.spawnBuilding('solar', 1, 80, 40);
    });
    s.due();
    s.f.army.sent = 9; // the time for small attacks is over
    s.run(120);
    return !living(s.w, 1, 'prime').length || "thirty Anvils left the enemy's Prime alone";
  },
  // Fast and slow in one attack: they get there together.
  together() {
    const at = { x: 80 * TILE, y: 40 * TILE }, s = scene((w) => {
      w.spawnUnit('prime', 0, start.x, start.y + 100);
      squad(w, 'anvil', 0, 10, start.x + 300, start.y - 60);
      squad(w, 'gadfly', 0, 8, start.x + 300, start.y + 60);
      w.spawnBuilding('solar', 1, 80, 40).hp = 1e7;
    });
    s.due();
    s.f.army.sent = 9;
    let near = -1;
    s.run(90, () => {
      const g = s.f.army.groups.find((o) => o.kind === 'attack');
      if (near >= 0 || !g) return;
      const us = g.units(), first = us.sort((a, b) => apart(a, at) - apart(b, at))[0];
      if (apart(first, at) < 450) near = us.filter((u) => apart(u, first) < 500).length / us.length;
    });
    if (near < 0) return 'nobody got there';
    return near >= 0.7 || `only ${(100 * near).toFixed(0)}% were there when the first arrived`;
  },
  // Two places as far off as each other, neither guarded: two Extractors come before a Bot Yard that cost four times as much.
  soft() {
    const s = scene((w) => {
      w.spawnUnit('prime', 0, start.x, start.y + 100);
      w.spawnBuilding('botYard', 1, 90, 30);
      for (const k of [10, 11]) {
        const at = w.footprintAt('extractor', DIGS[k].x, DIGS[k].y);
        w.spawnBuilding('extractor', 1, at.tx, at.ty);
      }
    });
    s.run(4);
    const yard = s.w.buildings.find((b) => b.team === 1 && b.type === 'botYard'), digs = s.w.buildings.filter((b) => b.team === 1 && b.type === 'extractor');
    const mid = { x: (digs[0].x + digs[1].x) / 2, y: (digs[0].y + digs[1].y) / 2 };
    const target = s.f.army.pick(1000, 1, { x: (yard.x + mid.x) / 2, y: (yard.y + mid.y) / 2 });
    return (target && apart(target, mid) < apart(target, yard)) || 'they went for the Bot Yard';
  },
  // Attacked by more than it bargained for: it comes home with something left.
  retreat() {
    const s = scene((w) => {
      w.spawnUnit('prime', 0, start.x, start.y + 100);
      squad(w, 'anvil', 0, 12, start.x + 300, start.y - 60);
      w.spawnBuilding('solar', 1, 70, 46);
    });
    s.due();
    s.run(14);
    if (!s.f.army.groups.length) return 'nobody set off';
    const ids = [...s.f.army.groups[0].ids];
    squad(s.w, 'anvil', 1, 40, 2150, 1400);
    s.run(75);
    const left = ids.filter((id) => s.w.byId.has(id)).length;
    return left >= ids.length * 0.4 || `${left} of ${ids.length} came home from forty Anvils`;
  },
  // A scout turns away from Troopers about to have it in range, but not from a Highball half a screen off, or it would never see a thing.
  lookout() {
    const scared = (type, n, off) => {
      const s = scene((w) => ({ g: w.spawnUnit('gadfly', 0, start.x + 300, start.y), p: w.spawnUnit('prime', 0, start.x, start.y + 100) }), { fog: true });
      s.run(8);
      if (!s.f.army.groups.some((g) => g.kind === 'scout')) return null;
      for (const u of squad(s.w, type, 1, n, s.g.x + off, s.g.y)) u.hold = true;
      s.run(2.5);
      return s.f.intel.scares.length > 0;
    };
    const [troopers, highball] = [scared('trooper', 3, 300), scared('highball', 1, 550)];
    if (troopers === null) return 'nobody went to look';
    return (troopers && !highball) || `it ran from Troopers 300 off: ${troopers}; from a Highball 550 off: ${highball}`;
  },
  // What it can't see makes no difference to it: two games that differ only out of its sight, order for order the same.
  blind() {
    const orders = [['anvil', 'fusionPlant', 2700, 700], ['trooper', 'barricade', 2300, 2600]].map(([type, building, x, y]) => {
      const s = scene((w) => {
        w.spawnUnit('prime', 0, start.x + 160, start.y + 100);
        squad(w, type, 1, 25, x, y);
        w.spawnBuilding(building, 1, 78, 20);
      }, { level: 'hard', fog: true, tweak: { scouts: 0, radars: 0, first: 1e9 } });
      for (const u of living(s.w, 1)) u.hold = true; // or they would come and be seen
      let seen = 0;
      s.run(300, () => { if (s.w.tick % 20 === 0) seen += [...s.w.known(0).entities, ...s.w.known(0).buildings].filter((o) => o.team === 1).length; });
      return { seen, log: s.w.commandLog.map(({ tick, cmd }) => `${tick} ${JSON.stringify(cmd)}`) };
    });
    const [a, b] = orders;
    if (a.seen || b.seen) return 'the two games were to differ out of its sight only';
    if (a.log.length < 60) return `only ${a.log.length} orders in five minutes`;
    const k = a.log.findIndex((o, i) => o !== b.log[i]);
    return (k < 0 && a.log.length === b.log.length) || `its order ${k} depends on what it can't see: ${a.log[k]} or ${b.log[k]}`;
  },
  // Their Prime isn't at their start, or by anything of theirs: it's looked for, and found.
  seek() {
    const s = scene((w) => {
      w.spawnUnit('prime', 0, start.x, start.y + 100);
      squad(w, 'anvil', 0, 25, start.x + 300, start.y - 60);
      squad(w, 'gadfly', 0, 4, start.x + 300, start.y + 120);
      w.spawnUnit('prime', 1, 1500, 2850);
    }, { fog: true });
    s.due();
    s.f.army.sent = 9;
    let at = -1;
    s.run(600, () => { if (at < 0 && !living(s.w, 1, 'prime').length) at = s.w.tick; });
    return at >= 0 || 'a Prime in a far corner was still there after ten minutes';
  },
  // Somebody it saw and sees no more still counts, for a while; and an enemy it knows nothing of is taken to have an army too.
  recall() {
    const s = scene((w) => {
      w.spawnUnit('prime', 0, start.x + 160, start.y + 100);
      squad(w, 'trooper', 0, 10, start.x + 200, start.y - 60);
    }, { fog: true, tweak: { scouts: 0, radars: 0 } });
    s.run(3);
    const before = s.f.view.power;
    if (!(before.theirs > 0.5 * before.mine)) return `never having seen anybody, it reckons with ${before.theirs.toFixed(0)} against its own ${before.mine.toFixed(0)}`;
    const foes = squad(s.w, 'slab', 1, 4, start.x + 650, start.y - 60);
    s.run(3);
    const during = s.f.view.power.theirs;
    s.w.submit({ type: 'move', team: 1, ids: foes.map((u) => u.id), x: 2700, y: 1500 });
    s.run(50);
    if (s.f.view.foe.fighters.length) return 'the Slabs are still in sight';
    const after = s.f.view.power.theirs;
    return after > 0.7 * during || `four Slabs are worth ${during.toFixed(0)} in sight and ${after.toFixed(0)} just after`;
  },
  // Artillery and the big guns shoot at what the radar shows: a Longreach with a Radar Mast by it, and nobody near enough to see.
  farsight() {
    const hits = (mast) => {
      const s = scene((w) => {
        w.spawnUnit('prime', 0, start.x, start.y + 100);
        w.spawnBuilding('longreach', 0, 24, 40);
        if (mast) w.spawnBuilding('longRadar', 0, 14, 30);
        for (let k = 0; k < 4; k++) w.spawnBuilding('botYard', 1, 66, 30 + 6 * k);
      }, { fog: true, tweak: { scouts: 0, radars: 0, first: 1e9 } });
      const goal = s.w.buildings.filter((b) => b.team === 1), full = goal.reduce((sum, b) => sum + b.hp, 0);
      s.run(90, () => { s.w.econ[0].power = s.w.econ[0].powerMax; });
      return full - goal.reduce((sum, b) => sum + Math.max(0, b.hp), 0);
    };
    const [radar, none] = [hits(true), hits(false)];
    return (radar > 500 && none === 0) || `a Longreach did ${radar.toFixed(0)} damage with radar, ${none.toFixed(0)} without`;
  },
  // A few of them take the vents on its side and in the middle, one after the other, and leave the enemy's; and one that is taken from it, it takes back.
  vents() {
    const s = scene((w) => {
      w.spawnUnit('prime', 0, start.x, start.y + 100);
      squad(w, 'trooper', 0, 14, start.x + 250, start.y - 60);
    }, { map: 'rifts', tweak: { ventsAt: 0, first: 1e9, guns: 0 } });
    const { list } = s.w.rifts, held = () => list.map((r) => r.holder).join();
    let most = 0;
    s.run(150, () => { most = Math.max(most, ...s.f.army.groups.filter((g) => g.kind === 'vent').map((g) => g.ids.length)); });
    if (held() !== '0,0,-1') return `it holds ${held()} of three vents`;
    if (most > 7) return `${most} of 14 went to take an empty vent`;
    squad(s.w, 'trooper', 1, 2, list[0].x, list[0].y);
    for (const u of living(s.w, 1)) u.hold = true;
    let lost = false;
    s.run(110, () => { lost ||= list[0].holder === 1; });
    if (living(s.w, 1).length) return 'two Troopers are still at its vent';
    return list[0].holder === 0 || `the vent they took is ${list[0].holder}'s`;
  },
  // Easy leaves them all alone; it's for people who are still finding out what Alloy is.
  novents() {
    const s = scene((w) => {
      w.spawnUnit('prime', 0, start.x, start.y + 100);
      squad(w, 'trooper', 0, 14, start.x + 250, start.y - 60);
    }, { map: 'rifts', level: 'easy', tweak: { first: 1e9 } });
    s.w.rifts.list[0].holder = 0;
    s.run(120);
    return !s.f.army.groups.some((g) => g.kind === 'vent') && !mine(s.w, 'isotopeTap') || 'Easy went for a vent';
  },
  // With a vent, an Advanced Builder and plenty of everything: a Tap on the vent, a Crucible, and giants out of that, which go along to attack.
  giants() {
    const s = scene((w) => {
      w.spawnUnit('prime', 0, start.x, start.y + 100);
      squad(w, 'anvil', 0, 20, start.x + 250, start.y - 60);
      squad(w, 'advancedRover', 0, 2, start.x + 150, start.y + 150);
      for (let k = 0; k < 3; k++) w.spawnBuilding('vault', 0, 3 + 6 * k, 70);
      for (let k = 0; k < 4; k++) w.spawnBuilding('fusionPlant', 0, 3 + 7 * k, 80);
      w.spawnBuilding('heavyYard', 0, 20, 60);
      w.spawnBuilding('botYard', 1, 80, 45);
    }, { map: 'rifts', level: 'hard', tweak: { ventsAt: 0, techAt: 0, first: 300 * TICK_RATE } }); // no attack before there's a giant to go with it
    const seen = { isotopeTap: 0, crucible: 0, giant: 0, out: 0 };
    s.w.econ[0].isotope = 1000;
    s.run(600, () => {
      const e = s.w.econ[0];
      e.alloy = e.alloyMax;
      e.power = e.powerMax;
      if (s.w.tick % 20 || seen.out) return;
      for (const t of ['isotopeTap', 'crucible']) if (mine(s.w, t)) seen[t] ||= s.w.tick;
      const big = armed(s.w).filter((u) => UNIT_DEFS[u.type].cls === 'walker');
      if (big.length) seen.giant ||= s.w.tick;
      if (big.some((u) => u.x > 60 * TILE)) seen.out = s.w.tick;
    });
    const missing = Object.keys(seen).filter((k) => !seen[k]);
    return !missing.length || `in ten minutes with plenty of everything: no ${missing.join(', no ')}`;
  },
  // A builder with the enemy upon it runs.
  scatter() {
    const s = scene((w) => ({ b: w.spawnUnit('builderBot', 0, start.x + 1000, start.y) }));
    s.w.spawnUnit('prime', 0, start.x, start.y);
    s.run(1);
    squad(s.w, 'riveter', 1, 3, s.b.x + 330, s.b.y);
    s.run(6);
    return (!s.b.dead && s.b.x < start.x + 850) || (s.b.dead ? 'a builder waited to be shot' : `a builder is still ${(s.b.x - start.x).toFixed(0)} from home`);
  },
};

function sceneChecks(check, scenes) {
  for (const { k, good } of scenes) check(good === true, `${k}: ${good}`);
  console.log(`scenes ${scenes.length} set up by hand: ${scenes.map((s) => s.k).join(', ')}`);
}

// --- Not the same game twice. ---
function varietyChecks(check) {
  const maps = Array.from({ length: 30 }, (_, k) => arenaFor({ seed: k + 1 }));
  for (const level of KEYS) {
    const seen = {};
    for (const w of maps) for (const team of [0, 1]) {
      const { key } = new Opponent(w, team, level).temper;
      seen[key] = (seen[key] ?? 0) + 1;
    }
    check(tempersOf(level).every((t) => seen[t.key] >= 3), `${level}, temperaments in 60 draws: ${JSON.stringify(seen)}`);
  }
  // And an unknown level is Normal, not a crash.
  check(new Opponent(maps[0], 0, 'nightmare').skill === new Opponent(maps[0], 0, 'normal').skill, 'an unknown level is not Normal');
  console.log(`tempers ${KEYS.map((level) => `${level}: ${tempersOf(level).map((t) => t.key).join(', ')}`).join('; ')}. All of them come up`);
}

// --- What it costs. ---
function timeChecks(check, level, limit) {
  const w = arenaFor({ seed: 6, size: 'medium', start: 'army' }), foes = [0, 1].map((t) => new Opponent(w, t, level)), thinks = [], ticks = [];
  // Two hundred units from the start, and no game over: both are out for each other the whole time.
  w.ending.step = () => {};
  for (const [team, s] of w.map.starts.entries()) for (let k = 0; k < 80; k++) w.spawnUnit(['trooper', 'chatter', 'anvil', 'stovepipe'][k % 4], team, s.x + (team ? -1 : 1) * (150 + 32 * (k % 10)), s.y + 32 * (Math.floor(k / 10) - 4));
  let units = 0;
  while (w.tick < 9000) {
    const t0 = performance.now();
    foes[0].think();
    const t1 = performance.now();
    foes[1].think();
    const t2 = performance.now();
    w.step();
    const t3 = performance.now();
    units += w.entities.length / 9000;
    if (w.tick < 200) continue; // still warming up
    thinks.push(t1 - t0, t2 - t1);
    ticks.push(t3 - t0);
  }
  thinks.sort((a, b) => a - b);
  ticks.sort((a, b) => a - b);
  const mean = sum(thinks) / thinks.length, rare = thinks[Math.floor(0.9999 * thinks.length)], worst = thinks.at(-1);
  check(mean < limit, `${level}: a think costs ${mean.toFixed(3)} ms on average`);
  // The very worst is as often the machine's doing (rubbish collection, somebody else's work) as ours.
  check(rare < 12, `${level}: one think in ten thousand takes ${rare.toFixed(1)} ms`);
  console.log(`cost   ${level}, ${units.toFixed(0)} units on average: a think ${mean.toFixed(3)} ms, one in 10,000 over ${rare.toFixed(1)}, worst ${worst.toFixed(1)}; ` +
    `a tick with both and the step ${(sum(ticks) / ticks.length).toFixed(2)}, one in 1000 over ${ticks[Math.floor(0.999 * ticks.length)].toFixed(1)}, worst ${ticks.at(-1).toFixed(1)}`);
}

// --- Sharing the work out. ---

const sum = (list) => list.reduce((a, b) => a + b, 0);
const JOBS = { game: gameJob, replay: replayJob, stuck: stuckJob, scene: ({ k }) => ({ k, good: SCENES[k]() }) };

function share(jobs) {
  const results = new Array(jobs.length);
  let next = 0, busy = 0;
  return new Promise((done, fail) => {
    for (let k = 0; k < Math.min(WORKERS, jobs.length); k++) {
      const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { aiChecks: true } });
      const feed = () => {
        if (next < jobs.length) worker.postMessage({ at: next, job: jobs[next++] });
        else {
          worker.terminate();
          if (--busy === 0) done(results);
        }
      };
      busy++;
      worker.on('message', ({ at, result }) => {
        results[at] = { what: jobs[at].what, ...result };
        feed();
      });
      worker.on('error', fail);
      feed();
    }
  });
}

if (!isMainThread && workerData?.aiChecks) {
  parentPort.on('message', ({ at, job: { what, ...job } }) => parentPort.postMessage({ at, result: JOBS[what](job) }));
}
