// Checks for saving a game and taking it up again (game/src/save/), run by headless.mjs: whatever can hang on a game
// comes back, what comes back plays on exactly as the first does, and a save that can't be taken up says so.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Opponent } from '../game/src/ai/opponent.js';
import { freeze, thaw } from '../game/src/save/freeze.js';
import { gameOf, saveOf } from '../game/src/save/game.js';
import { CLASSES } from '../game/src/save/known.js';
import { STAMP } from '../game/src/save/stamp.js';
import { MAP_SIZES } from '../game/src/sim/constants.js';
import { BUILDING_DEFS, BUILDING_TYPES, UNIT_DEFS, WEAPONS } from '../game/src/sim/defs.js';
import { World } from '../game/src/sim/world.js';
import { placeNear } from './base-checks.mjs';
import { headStart } from './t1-checks.mjs';
import { stampNow } from './stamp.mjs';

export function saveChecks(check) {
  oddChecks(check);
  classChecks(check);
  gameChecks(check);
  crowdChecks(check);
  oldChecks(check);
}

const throws = (does) => {
  try {
    does();
    return '';
  } catch (e) {
    return String(e.message);
  }
};

// --- Every kind of thing there is, by itself. ---
function oddChecks(check) {
  const shared = { n: 1 }, key = { k: 1 }, sparse = [1, , 3]; // eslint-disable-line no-sparse-arrays
  const all = {
    numbers: [0, -0, NaN, Infinity, -Infinity, 0.1 + 0.2, 5e-324, 2 ** 53 + 2], words: ['', 'h', 'u', 'c', 'höhe', '\u2028'], plain: [true, false, null, undefined], sparse, empty: [[], {}, new Map(), new Set()],
    twice: [shared, shared], map: new Map([[key, shared], ['b', 2], [3, NaN]]), set: new Set([key, 'x', -0]), typed: [new Float64Array([1.5, NaN, -0]), new Uint8Array([1, 2, 3]), new Int32Array(0)],
    frozen: Object.freeze({ list: Object.freeze([1, shared]) }), constant: [UNIT_DEFS.anvil, WEAPONS, BUILDING_DEFS.downpour.weapon],
  };
  all.itself = all;
  const got = thaw(freeze(all)), same = (a, b) => a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  check(same(got.numbers, all.numbers) && same(got.words, all.words) && same(got.plain, all.plain), 'odd: numbers, words or nothing came back as something else');
  check(got.sparse.length === 3 && !(1 in got.sparse) && got.sparse[2] === 3, 'odd: a hole in a list was filled');
  check(got.itself === got && got.twice[0] === got.twice[1] && got.twice[0] !== shared && got.map.get([...got.set][0]) === got.twice[0], 'odd: what was one thing is two');
  check([...got.map.keys()].slice(1).join() === 'b,3' && Number.isNaN(got.map.get(3)) && got.set.size === 3, 'odd: a map or a set came back otherwise');
  check(got.typed.every((a, i) => a.constructor === all.typed[i].constructor && same([...a], [...all.typed[i]])), 'odd: numbers in an array came back otherwise');
  check(Object.isFrozen(got.frozen) && Object.isFrozen(got.frozen.list) && got.frozen.list[1] === got.twice[0] && !Object.isFrozen(got.twice), 'odd: what may not be changed can be, or the other way round');
  check(same(got.constant, all.constant), "odd: a constant isn't the constant any more");
  const buffer = new ArrayBuffer(16), named = Object.assign([1], { name: 2 });
  const bad = { 'a function': { a: [() => 1] }, 'a Date': { d: new Date(0) }, 'one buffer': [new Uint8Array(buffer), new Int32Array(buffer)], hidden: Object.defineProperty({}, 'x', { value: 1 }), 'a name': [named], 'a symbol': { s: Symbol('s') } };
  for (const [what, v] of Object.entries(bad)) check(throws(() => freeze(v)).includes(what), `odd: ${what} was taken: "${throws(() => freeze(v))}"`);
  check(throws(() => freeze({ a: { b: [0, () => 1] } })).includes('game.a.b.1'), 'odd: it doesn\'t say where the trouble is');
  for (const junk of [new Uint8Array(0), new Uint8Array(100), new TextEncoder().encode('{"game":1}')]) check(throws(() => thaw(junk)) !== '', 'odd: rubbish was taken for a save');
  console.log(`odd    numbers, words, lists, maps and constants come back as they were; ${Object.keys(bad).length} things that couldn't are refused, and so is rubbish`);
}

// --- Every class there is has a name for saves, and the stamp is of this version. ---
function classChecks(check) {
  const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'game', 'src'), missing = [];
  let n = 0;
  for (const dir of ['sim', 'ai']) {
    for (const f of fs.readdirSync(path.join(src, dir)).filter((x) => x.endsWith('.js'))) {
      for (const [, name] of fs.readFileSync(path.join(src, dir, f), 'utf8').matchAll(/^\s*(?:export )?(?:default )?class (\w+)/gm)) {
        n++;
        if (!CLASSES[dir === 'ai' && name === 'Economy' ? 'Household' : name]) missing.push(`${dir}/${f}: ${name}`);
      }
    }
  }
  check(!missing.length && n === Object.keys(CLASSES).length, `classes: ${n} there, ${Object.keys(CLASSES).length} known to saves, missing ${missing.join(', ') || 'none'}`);
  check(STAMP === stampNow(), `stamp: ${STAMP} is of an older version, this is ${stampNow()}. Run node tools/stamp.mjs`);
  console.log(`names  ${n} classes known to saves; the rules are version ${STAMP}`);
}

/** Play on: the opponents think before each tick, as in a game. */
const play = ({ world, foe }, ticks, each = () => {}) => {
  for (let i = 0; i < ticks && !world.over; i++) {
    for (const f of foe) f.think();
    each(world);
    world.step();
  }
};

/**
 * Save a game, and play the copy on, and only then the game: anything the two still shared would show. Both sides' opponents
 * are in it, as a list. Returns the copy, for the next time round to go on with that.
 */
function saveAndCompare(check, tag, game, ticks, each) {
  const { world } = game, before = world.checksum();
  for (const f of game.foe) f.startAfresh();
  world.sight.forget();
  const bytes = freeze({ ...game, sum: before }), copy = gameOf(bytes);
  check(world.checksum() === before && copy.world !== world && copy.foe.every((f) => f.real === copy.world), `${tag}: saving changed the game, or the copy isn't on its own`);
  play(copy, ticks, each);
  check(world.checksum() === before, `${tag}: playing the copy changed the game`);
  play(game, ticks, each);
  const ok = copy.world.tick === world.tick && copy.world.checksum() === world.checksum();
  check(ok, `${tag}: ${ticks} ticks on, the copy has gone another way`);
  return { copy: { world: copy.world, foe: copy.foe }, bytes: bytes.length };
}

// --- Games between opponents of every level, saved at odd moments, and each time it's the copy that goes on. ---
function gameChecks(check) {
  let saves = 0, most = 0;
  for (const [seed, size, start, fog, levels] of [[31, 'small', 'prime', true, ['hard', 'spin']], [32, 'small', 'army', true, ['normal', 'easy']], [33, 'medium', 'army', false, ['spin', 'hard']]]) {
    const world = new World({ seed, size: MAP_SIZES[size], startingForces: start, bases: start === 'army' ? [0, 1] : [], extras: [['builderBot', 'builderRover']], victory: 'prime', fog });
    let game = { world, foe: levels.map((l, team) => new Opponent(world, team, l)) };
    const tag = `game ${seed}, ${levels.join(' v ')}`;
    play(game, 1);
    for (const wait of [2400, 1501, 1777, 903]) {
      play(game, wait);
      const { copy, bytes } = saveAndCompare(check, `${tag}, saved at ${game.world.tick}`, game, 160);
      game = copy;
      saves++;
      most = Math.max(most, bytes);
    }
    // Its orders are all still there: from the beginning, without anybody thinking.
    const again = new World({ seed, size: MAP_SIZES[size], startingForces: start, bases: start === 'army' ? [0, 1] : [], extras: [['builderBot', 'builderRover']], victory: 'prime', fog });
    for (const { tick, cmd } of game.world.commandLog) again.schedule(tick, cmd);
    while (again.tick < game.world.tick) again.step();
    check(again.checksum() === game.world.checksum(), `${tag}: after four saves its orders don't make the same game`);
  }
  console.log(`games  saved ${saves} times in 3 games and gone on with from the save, all as if nothing had been, and still to be replayed; ${(most / 1e6).toFixed(0)} MB at most, before packing`);
}

// --- Every unit and every building at once, with all there is in the air. ---
function crowdChecks(check) {
  const seen = new Set();
  let saves = 0;
  for (const [seed, fog] of [[6, true], [16, false]]) {
    const world = headStart(seed, fog);
    for (const [team, s] of world.map.starts.entries()) {
      for (const type of BUILDING_TYPES) {
        const { on, w, h, loads, shield } = BUILDING_DEFS[type];
        if (on) continue;
        const at = placeNear(world, type, s.tx, s.ty, (x, y) => !world.plots.unitsOn(x, y, w, h).length), b = at && world.spawnBuilding(type, team, at.tx, at.ty);
        if (b && loads) b.stock = loads.room;
        if (b && shield) Object.assign(b, { shield: shield.strength ?? b.shield, domed: true });
      }
      for (const [k, type] of Object.keys(UNIT_DEFS).filter((t) => t !== 'prime').entries()) world.spawnUnit(type, team, s.x + 40 * (k % 6) - 100, s.y + 60 * Math.floor(k / 6) - 60);
    }
    const gift = (w) => { if (w.tick % 100 === 0) for (const e of w.econ) Object.assign(e, { alloy: e.alloyMax, power: e.powerMax, isotope: e.isotopeMax }); };
    let game = { world, foe: ['hard', 'spin'].map((l, team) => new Opponent(world, team, l, { techAt: 0, first: 0, siege: 2 })) };
    for (const wait of [333, 901, 1203, 777]) {
      play(game, wait, gift);
      const silo = game.world.buildings.find((b) => b.type === 'sunfallSilo' && b.stock > 0), to = silo && game.world.map.starts[1 - silo.team];
      if (silo) game.world.submit({ type: 'launch', team: silo.team, ids: [silo.id], x: to.x + 300, y: to.y });
      play(game, 60, gift);
      const { world: w } = game;
      for (const [what, there] of Object.entries({ shots: w.shots.length, missiles: w.missiles.list.length, wrecks: w.wrecks.length, domes: w.buildings.some((b) => b.domed), giants: w.entities.some((u) => UNIT_DEFS[u.type].cls === 'walker') })) if (there) seen.add(what);
      w.submit({ type: 'stop', team: 0, ids: w.entities.filter((u) => u.team === 0).slice(0, 5).map((u) => u.id) }); // waits for the next tick, in the save too
      if (w.buildings.some((b) => b.off)) seen.add('a Synthesizer off');
      w.submit({ type: 'switch', team: 0, ids: w.buildings.filter((b) => b.team === 0 && b.type === 'synthesizer').map((b) => b.id), on: saves % 2 === 1 });
      game = saveAndCompare(check, `crowd ${seed}, saved at ${w.tick}`, game, 400, gift).copy;
      saves++;
    }
  }
  check(seen.size === 6, `crowd: never there when it was saved: ${['shots', 'missiles', 'wrecks', 'domes', 'giants', 'a Synthesizer off'].filter((x) => !seen.has(x)).join(', ')}`);
  console.log(`crowd  every unit and building there is, saved ${saves} times with ${[...seen].join(', ')}: the copies play on the same`);
}

// --- Saves from another version of the game, and broken ones. ---
function oldChecks(check) {
  const world = new World({ seed: 5, size: MAP_SIZES.small, startingForces: 'prime', victory: 'prime', fog: true }), foe = new Opponent(world, 1, 'normal');
  for (let i = 0; i < 900; i++) {
    foe.think();
    world.step();
  }
  const screen = { zoom: 0.7, selected: [1, 2] }, bytes = saveOf({ world, foe, screen }), got = gameOf(bytes);
  check(got.screen.zoom === 0.7 && got.screen.selected.join() === '1,2' && got.foe.level === 'normal' && got.world.tick === 900, 'old: the screen or the opponent is lost');
  check(gameOf(saveOf({ world, foe: null })).foe === null, 'old: somebody plays where nobody did');
  check(gameOf(bytes, 'another').world.tick === 900, "old: a save of another version that's all right was refused, or had played on");
  const change = (from, to) => { // in the header, keeping its length
    const out = bytes.slice(), text = new TextDecoder('latin1').decode(out), at = text.indexOf(from);
    if (at < 0 || from.length !== to.length) throw new Error(`nothing to change: ${from}`);
    out.set(new TextEncoder().encode(to), at);
    return out;
  };
  check(throws(() => gameOf(change('"of":"Mover"', '"of":"Mower"'))).includes('no Mower'), 'old: a class that is no more was let through');
  check(throws(() => gameOf(change('levels.TEMPERS', 'levels.TEMPERT'))).includes('TEMPERT'), 'old: a constant that is no more was let through');
  check(throws(() => gameOf(change('"tick"', '"tock"'), 'another')) !== '', "old: a save without a tick was let through");
  check(throws(() => gameOf(bytes.subarray(0, 5000))) !== '', 'old: half a save was let through');
  console.log(`old    a save of another version is tried out first; one with things missing is refused`);
}
