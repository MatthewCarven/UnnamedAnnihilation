// Base-building checks, run by headless.mjs: economy, placing, neighbours,
// construction, factories, paths round buildings and fighting over them. Most
// use a small hand-made map so that only the thing under test varies.

import { World } from '../game/src/sim/world.js';
import { MAP_SIZES, SEA_LEVEL, TILE, TICK_RATE } from '../game/src/sim/constants.js';
import { UNIT_DEFS, BUILDING_DEFS, BUILDING_TYPES, NEIGHBOUR_RULES, START_ROOM, START_STOCK, WEAPONS, CLASS_NAMES } from '../game/src/sim/defs.js';
import { ClassGrid } from '../game/src/sim/grid.js';
import { Rng } from '../game/src/sim/rng.js';
import { madeMap, arena, dummy, lost, run, FLAT, MID, FOREVER } from './combat-checks.mjs';

const EAST = 0;
const SUN = BUILDING_DEFS.solar.makes.power, PRIME = UNIT_DEFS.prime.makes; // what they make a second
const spot = (tx, ty, more = {}) => ({ tx, ty, x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE, ...more });
const close = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
const events = (w, type) => w.events.filter((e) => e.type === type);
/** Distance from a point to a building's nearest edge, worked out here rather than by the sim. */
const edgeDist = (b, x, y) => {
  const nx = Math.min((b.tx + b.w) * TILE, Math.max(b.tx * TILE, x)), ny = Math.min((b.ty + b.h) * TILE, Math.max(b.ty * TILE, y));
  return Math.sqrt((x - nx) ** 2 + (y - ny) ** 2);
};
const rich = (w, team = 0) => Object.assign(w.econ[team], { alloy: w.econ[team].alloyMax, power: w.econ[team].powerMax });
/** Units whose centre is on a building's tile. */
const inside = (w) => w.entities.filter((u) => w.buildings.some((b) => edgeDist(b, u.x, u.y) === 0));
const flatten = (w, b) => {
  b.dmgIn = 1e12;
  w.step();
};

export function baseChecks(check) {
  economyChecks(check);
  placingChecks(check);
  neighbourChecks(check);
  builderChecks(check);
  yardChecks(check);
  pathChecks(check);
  fightChecks(check);
  startingBaseChecks(check);
  gameChecks(check);
  speedChecks(check);
}

// --- What things cost, how long they take, and what a stall does. ---
function economyChecks(check) {
  const DIG = madeMap(64, () => 60, { deposits: [spot(41, 41, { richness: 1.3 })], vents: [spot(49, 41)], rifts: [spot(57, 41)] });
  // One of each building, put up by a Prime, or by an Advanced Builder Bot if that's too much for it (the
  // Prime lives on then, for its trickle): paid for to the last unit, however little there is to pay with.
  // With plenty, the stock is topped up as it goes: some cost more than a side can hold.
  const times = [];
  for (const type of BUILDING_TYPES) {
    const def = BUILDING_DEFS[type];
    for (const start of [900, 0]) {
      const w = arena(DIG), e = w.econ[0];
      w.rifts.list[0].holder = def.on === 'rift' ? 0 : -1;
      const at = { deposit: 40, vent: 48, rift: 56 }[def.on] ?? 32;
      const ty = def.on ? 40 : at;
      const prime = w.spawnUnit('prime', 0, at * TILE - 120, ty * TILE);
      const p = def.tier > 1 ? w.spawnUnit('advancedBot', 0, at * TILE - 120, ty * TILE + 60) : prime;
      e.alloy = start;
      e.power = def.cost.power ? start : 0;
      w.submit({ type: 'build', team: 0, ids: [p.id], building: type, tx: at, ty });
      let from = 0, to = 0, b = null, low = Infinity, over = 0, falls = 0, lastHp = 0;
      const spent = { alloy: 0, power: 0 };
      for (let k = 0; k < Math.max(20000, 30 * def.cost.alloy) && !to; k++) {
        if (!from) e.alloy = e.power = 0;              // nothing saved up on the way there
        if (!start && e.power > 900) e.power = 500; // what overflows would look like spending
        if (start) Object.assign(e, { alloy: start, power: start });
        e.isotope = e.isotopeMax; // nothing here makes any
        const had = { ...e };
        w.step();
        low = Math.min(low, e.alloy, e.power);
        over = Math.max(over, e.alloy - e.alloyMax, e.power - e.powerMax);
        if (events(w, 'site').length) {
          from = w.tick;
          b = w.buildings[0];
        }
        if (!from) continue;
        // All there is coming in is the Prime's own trickle.
        spent.alloy += had.alloy + PRIME.alloy / TICK_RATE - e.alloy;
        spent.power += had.power + PRIME.power / TICK_RATE - e.power;
        if (b.hp < lastHp) falls++;
        lastHp = b.hp;
        if (events(w, 'built').length) to = w.tick;
      }
      const secs = (to - from + 1) / TICK_RATE;
      check(close(spent.alloy, def.cost.alloy, 1e-6) && close(spent.power, def.cost.power, 1e-6),
        `cost: ${type} from a stock of ${start} took ${spent.alloy.toFixed(3)} Alloy and ${spent.power.toFixed(3)} Power, expected ${def.cost.alloy} and ${def.cost.power}`);
      check(low >= 0 && over <= 0, `stock: went to ${low}, or ${over} over the cap, while building ${type}`);
      // With nothing in store it goes at the speed of the scarcer income.
      const slow = Math.max(def.work, def.cost.alloy / PRIME.alloy, def.cost.power / PRIME.power);
      const want = start ? def.work : slow;
      check(close(secs, want, want * 0.02 + 0.1), `time: ${type} from a stock of ${start} took ${secs.toFixed(1)} s, expected ${want}`);
      check(b && b.built === 1 && b.hp === def.hp && falls === 0, `health: ${type} finished at ${b?.hp} of ${def.hp}`);
      if (start) times.push(`${def.name} ${secs.toFixed(1)} s`);
    }
  }

  // A stall slows everybody alike, whoever comes first, and leaves alone those who don't use what's short.
  const stall = (order, alloy, power) => {
    const w = arena();
    const made = {};
    for (const what of order) {
      if (what === 'yard') made.yard = w.spawnBuilding('botYard', 0, 40, 40);
      else {
        const [ty, x] = what === 'solar' ? [20, 700] : [30, 700];
        const s = w.spawnBuilding(what, 0, 25, ty, 0), p = w.spawnUnit('prime', 0, x, (ty + 1) * TILE);
        w.submit({ type: 'help', team: 0, ids: [p.id], target: s.id });
        made[what] = s;
      }
    }
    w.submit({ type: 'produce', team: 0, ids: [made.yard.id], unit: 'trooper', count: 5 });
    run(w, 5);
    w.econ[0].alloy = alloy;
    w.econ[0].power = power;
    const before = [made.solar.built, made.silo.built, made.yard.progress];
    const jobs = [BUILDING_DEFS.solar.work, BUILDING_DEFS.silo.work, UNIT_DEFS.trooper.work];
    run(w, 20);
    // Seconds of work done in a second: 1 is full speed.
    return [made.solar.built, made.silo.built, made.yard.progress].map((v, i) => (v - before[i]) * jobs[i]);
  };
  // Wanted a second: Alloy 100/12 + 120/12 + 50/10, Power 0 + 300/12 + 400/10. Made: by two Primes.
  const alloyRate = (2 * PRIME.alloy) / (100 / 12 + 10 + 5), powerRate = (2 * PRIME.power) / (25 + 40);
  const short = stall(['solar', 'silo', 'yard'], 0, 1000), dark = stall(['solar', 'silo', 'yard'], 1000, 0);
  check(short.every((r) => close(r, alloyRate, 1e-9)), `stall: short of Alloy, jobs went at ${short.map((r) => r.toFixed(4))}, expected ${alloyRate.toFixed(4)}`);
  check(close(dark[0], 1, 1e-9) && close(dark[1], powerRate, 1e-9) && close(dark[2], powerRate, 1e-9),
    `stall: short of Power, jobs went at ${dark.map((r) => r.toFixed(4))}, expected 1, then ${powerRate.toFixed(4)}`);
  const turned = stall(['yard', 'silo', 'solar'], 0, 1000);
  check(turned.every((r, i) => close(r, short[i], 1e-12)), 'stall: the order things were put up in changed who got what');

  // Income, room, and what happens to what doesn't fit.
  const w = arena(DIG);
  const dig = w.spawnBuilding('extractor', 0, 41, 40), sun = w.spawnBuilding('solar', 0, 10, 10);
  const silo = w.spawnBuilding('silo', 0, 20, 10), cell = w.spawnBuilding('battery', 0, 30, 10);
  w.spawnBuilding('silo', 0, 20, 20, 0.99);
  w.spawnBuilding('solar', 0, 20, 30, 0.99);
  const e = w.econ[0];
  run(w, 1);
  check(close(e.alloyIn, 2 * 1.3) && close(e.powerIn, SUN), `income: ${e.alloyIn} Alloy and ${e.powerIn} Power a second from a 1.3 deposit and one Solar Array`);
  const most = { alloy: START_ROOM.alloy + 1000, power: START_ROOM.power + 2000 };
  check(e.alloyMax === most.alloy && e.powerMax === most.power, `room: ${e.alloyMax} and ${e.powerMax} with a Silo and a Battery (unfinished ones shouldn't count)`);
  e.alloy = most.alloy - 0.05;
  e.power = most.power - 0.05;
  run(w, 5);
  check(e.alloy === most.alloy && e.power === most.power, `overflow: ${e.alloy} and ${e.power} in store, against a cap of ${most.alloy} and ${most.power}`);
  flatten(w, silo);
  flatten(w, cell);
  check(e.alloyMax === START_ROOM.alloy && e.alloy === START_ROOM.alloy && e.powerMax === START_ROOM.power && e.power === START_ROOM.power, `room: ${e.alloy} of ${e.alloyMax} and ${e.power} of ${e.powerMax} left when the stores were lost`);
  flatten(w, dig);
  flatten(w, sun);
  check(e.alloyIn === 0 && e.powerIn === 0, 'income: still coming in from buildings that are gone');
  check(w.econ[1].alloy === START_STOCK.alloy && w.econ[1].alloyMax === START_ROOM.alloy, "economy: one side's buildings changed the other's stock");
  console.log(`econ   ${times.join(', ')}; exact cost from full and from nothing; stalls at ${(alloyRate * 100).toFixed(1)}% and ${(powerRate * 100).toFixed(1)}% shared evenly`);
}

// --- Where things may go. ---
/** The placing rules again, straight from the spec. */
function mayPlace(w, type, tx, ty) {
  const { map } = w, def = BUILDING_DEFS[type];
  const at = (x, y) => w.buildings.some((b) => x >= b.tx && y >= b.ty && x < b.tx + b.w && y < b.ty + b.h);
  // Factories, and how many rows down their exit strip starts: as wide as they are, 2 deep, or 3 for giants.
  const DOORS = { botYard: 3, motorYard: 4, heavyYard: 4, advancedYard: 3, crucible: 5 }, deep = (t) => (t === 'crucible' ? 3 : 2);
  const strip = (x, y) => w.buildings.some((b) => DOORS[b.type] && x >= b.tx && x < b.tx + b.w && y >= b.ty + DOORS[b.type] && y < b.ty + DOORS[b.type] + deep(b.type));
  if (type === 'deepExtractor') { // in the place of one of its own side's Extractors, or anywhere one could go
    return w.buildings.some((b) => b.type === 'extractor' && b.team === 0 && b.tx === tx && b.ty === ty && b.built === 1) || mayPlace(w, 'extractor', tx, ty);
  }
  const on = (list, x, y) => list.some((p) => Math.abs(p.tx - x) < 1 && Math.abs(p.ty - y) < 1);
  let dug = false, vented = 0;
  for (let y = ty; y < ty + def.h; y++) {
    for (let x = tx; x < tx + def.w; x++) {
      if (x < 0 || y < 0 || x >= map.W || y >= map.H) return false;
      const i = y * map.W + x;
      if (map.heights[i] < SEA_LEVEL || map.slope[i] > 0.35 || at(x, y) || strip(x, y)) return false;
      if (on(map.rifts, x, y)) {
        if (type !== 'isotopeTap') return false;
        vented++;
      }
      for (const [list, only] of [[map.deposits, 'extractor'], [map.vents, 'geo']]) {
        if (!on(list, x, y)) continue;
        if (type !== only) return false;
        dug = true;
      }
    }
  }
  if ((type === 'extractor' || type === 'geo') && !dug) return false;
  // The Rift vent in the middle takes four tiles, and those on either side of it one each. The Tap has to have all of it, and the vent be its side's.
  if (type === 'isotopeTap' && !w.rifts.list.some((r) => r.holder === 0 && r.x > tx * TILE && r.x < (tx + 3) * TILE && r.y > ty * TILE && r.y < (ty + 3) * TILE && vented === (Number.isInteger(r.place.tx) ? 1 : 4))) return false;
  if (DOORS[type]) {
    for (let y = ty + DOORS[type]; y < ty + DOORS[type] + deep(type); y++) {
      for (let x = tx; x < tx + def.w; x++) {
        if (y >= map.H || x >= map.W || at(x, y) || map.heights[y * map.W + x] < SEA_LEVEL || map.slope[y * map.W + x] > 0.6) return false;
      }
    }
  }
  return true;
}

function placingChecks(check) {
  // Water in the west, a slope vehicles can climb but nobody can build on in the south, a cliff in the east.
  const land = madeMap(64, (x, y) => (x < 4 ? -20 : x > 58 ? 60 + (x - 58) * 40 : y < 50 ? 60 : 60 + (y - 50) * 16), {
    deposits: [spot(20, 20, { richness: 1 })], rifts: [spot(30.5, 30.5)], vents: [spot(40, 20)],
  });
  const w = arena(land);
  w.spawnBuilding('silo', 1, 10, 10);
  const yard = w.spawnBuilding('botYard', 1, 10, 30); // its strip: 10-13 across, 33-34 down
  const cases = [
    ['solar', 14, 14, 'open ground'],
    ['solar', 12, 10, 'right beside another building'],
    ['battery', 14, 33, 'beside an exit strip'],
    ['battery', 10, 35, 'at the end of an exit strip'],
    ['extractor', 19, 19, 'its corner on a deposit'],
    ['extractor', 20, 20, 'its other corner on a deposit'],
    ['battery', 29, 30, 'beside a Rift vent'],
    ['botYard', 24, 47, 'its exit on a slope vehicles can climb'],
    ['solar', 24, -1, 'half off the map', /map/, [0, 0, 1, 1]],
    ['battery', 2, 14, 'in the sea', /water/, [0]],
    ['solar', 24, 53, 'on a slope', /steep/, [0, 0, 0, 0]],
    ['solar', 9, 9, 'on another building', /built/, [1, 1, 1, 0]],
    ['solar', 9, 33, 'in an exit strip', /factory/, [1, 0, 1, 0]],
    ['battery', 13, 34, 'in an exit strip', /factory/, [0]],
    ['solar', 19, 19, 'on a deposit', /deposit/, [1, 1, 1, 0]],
    ['extractor', 21, 20, 'beside a deposit', /deposit/, [0, 0, 0, 0]],
    ['battery', 30, 30, 'on a Rift vent', /Rift/, [0]],
    ['battery', 31, 31, 'on a Rift vent', /Rift/, [0]],
    ['solar', 40, 20, 'on a geothermal vent', /geothermal/, [0, 1, 1, 1]],
    ['botYard', 8, 6, 'its exit on another building', /way out/],
    ['botYard', 24, 48, 'on a slope', /steep/],
    ['botYard', 55, 20, 'at a cliff', /steep/],
  ];
  for (const [type, tx, ty, where, why, tiles] of cases) {
    const got = w.canPlace(0, type, tx, ty);
    const good = why ? !got.ok && why.test(got.why) && (!tiles || JSON.stringify(got.tiles.map(Number)) === JSON.stringify(tiles)) : got.ok && got.why === '' && got.tiles.every(Boolean);
    check(good, `placing: a ${type} ${where} (${tx}, ${ty}) should ${why ? 'not ' : ''}go: ${JSON.stringify(got)}`);
    check(got.tiles.length === BUILDING_DEFS[type].w * BUILDING_DEFS[type].h, `placing: ${got.tiles.length} tiles reported for a ${type}`);
  }
  const stripAt = w.canPlace(0, 'botYard', 8, 6).strip.map(Number).join('');
  check(stripAt === '11111100' || stripAt === '11110011', `placing: exit strip tiles ${stripAt} over a Silo in its last corner`);
  for (const [ty, ok] of [[59, true], [60, false]]) check(arena().canPlace(0, 'botYard', 10, ty).ok === ok, `placing: a Bot Yard at row ${ty} of 64: ${ok ? 'refused' : 'its exit is off the map'}`);
  // Exits: ground bots can climb but vehicles can't won't do.
  const crag = arena(madeMap(64, (x, y) => (y < 32 ? 60 : 60 + (y - 32) * 26)));
  check(!crag.canPlace(0, 'botYard', 20, 28).ok && crag.canPlace(0, 'botYard', 20, 26).ok, 'placing: an exit onto ground vehicles cannot cross');
  // The slope limit itself: 11 up in 32 is 0.34, 12 is 0.375.
  for (const [rise, ok] of [[11, true], [12, false]]) check(arena(madeMap(64, (x) => 20 + x * rise)).canPlace(0, 'solar', 20, 20).ok === ok, `placing: slope ${(rise / 32).toFixed(2)} should ${ok ? '' : 'not '}do`);
  flatten(w, yard);
  check(w.canPlace(0, 'solar', 9, 33).ok && w.canPlace(0, 'solar', 11, 31).ok, 'placing: a dead factory still keeps its tiles or its exit clear');
  for (const bad of [['castle', 5, 5], ['solar', 5.5, 5], ['solar', NaN, 5], ['solar']]) check(!w.canPlace(0, ...bad).ok, `placing: accepted ${bad}`);

  // Every tile of real maps, against the rules written out again above.
  let looked = 0, allowed = 0, wrong = 0;
  for (const seed of [3, 42]) {
    const g = new World({ seed, size: MAP_SIZES.small, bases: [0, 1] });
    g.rifts.list.forEach((r, k) => (r.holder = k === 1 ? 1 : 0)); // the first of the pair is the enemy's
    for (const type of BUILDING_TYPES) {
      for (let ty = -2; ty < g.map.H + 1; ty++) {
        for (let tx = -2; tx < g.map.W + 1; tx++) {
          const ok = g.canPlace(0, type, tx, ty).ok;
          looked++;
          if (ok) allowed++;
          if (ok !== mayPlace(g, type, tx, ty) && wrong++ < 3) check(false, `placing: seed ${seed}, a ${type} at ${tx}, ${ty}: canPlace says ${ok}`);
        }
      }
    }
  }
  check(wrong === 0 && allowed > 10000, `placing: ${wrong} of ${looked} places judged wrongly`);

  // The cursor: centred, and an Extractor jumps to a deposit within three tiles, to a place it can go.
  const f = arena(land);
  const at = (type, x, y) => JSON.stringify(f.footprintAt(type, x, y));
  check(at('solar', 15 * TILE + 3, 15 * TILE - 3) === '{"tx":14,"ty":14}' && at('battery', 15 * TILE + 3, 15 * TILE + 3) === '{"tx":15,"ty":15}' &&
    at('botYard', 15 * TILE, 15.5 * TILE) === '{"tx":13,"ty":14}', 'cursor: a footprint is not centred on it');
  check(at('solar', -50, 5000) === '{"tx":0,"ty":62}', 'cursor: a footprint ran off the map');
  let snapped = 0;
  for (const [dx, dy] of [[0, 0], [2, 1], [-2, -2], [0, -2.9], [2.9, 0]]) {
    const p = f.footprintAt('extractor', (20.5 + dx) * TILE, (20.5 + dy) * TILE);
    if (f.canPlace(0, 'extractor', p.tx, p.ty).ok) snapped++;
  }
  check(snapped === 5, `cursor: an Extractor snapped to its deposit from ${snapped} of 5 places`);
  check(at('extractor', 24.5 * TILE, 20.5 * TILE) === '{"tx":24,"ty":20}', 'cursor: an Extractor snapped to a deposit four tiles away');
  f.spawnBuilding('battery', 0, 21, 21);
  const round = f.footprintAt('extractor', 21.5 * TILE, 21.5 * TILE);
  check(f.canPlace(0, 'extractor', round.tx, round.ty).ok, 'cursor: an Extractor snapped onto a building with free ways round the deposit');
  console.log(`place  ${cases.length} hand-picked cases; ${looked} places on two maps judged as the spec does (${allowed} allowed); the cursor snaps to deposits`);
}

// --- Buildings that touch. ---
function neighbourChecks(check) {
  // The table as DESIGN.md has it.
  const TABLE = [['generator', 'factory', 0.1], ['generator', 'gun', 0.1], ['silo', 'factory', 0.05], ['silo', 'extractor', 0.05], ['battery', 'generator', 0.05]];
  check(NEIGHBOUR_RULES.length === 5 && TABLE.every(([giver, taker, step]) => NEIGHBOUR_RULES.some((r) => r.giver === giver && r.taker === taker && r.step === step && r.cap === 3)), 'neighbours: the table has changed');
  const OF = { generator: 'solar', factory: 'botYard', silo: 'silo', extractor: 'extractor', battery: 'battery', gun: 'pulseTower' };
  const DIG = madeMap(64, () => 60, { deposits: [spot(30, 30, { richness: 1 })] });
  const TX = 30, TY = 30;
  /** Places round a building at (30, 30) for something gw by gh: left, right, and above or below. */
  const round = (t, g) => (t.w === 4 ? [[-g.w, 0], [t.w, 0], [0, -g.h], [2, -g.h]] : [[-g.w, 0], [t.w, 0], [0, -g.h], [0, t.h]]).map(([dx, dy]) => [TX + dx, TY + dy]);
  /** What the taker uses or makes a second, all told. */
  const rate = (w, taker) => {
    if (taker === 'factory') {
      rich(w);
      w.submit({ type: 'produce', team: 0, ids: [w.buildings[0].id], unit: 'trooper', count: 1 });
    }
    w.step();
    return { ...w.econ[0] };
  };
  let rows = 0;
  for (const rule of NEIGHBOUR_RULES) {
    rows++;
    const giver = OF[rule.giver], taker = OF[rule.taker];
    const setUp = (places, change = {}) => {
      const w = arena(DIG);
      const t = w.spawnBuilding(taker, 0, TX, TY, change.taker ?? 1);
      const all = places.map(([x, y]) => w.spawnBuilding(giver, change.team ?? 0, x, y, change.giver ?? 1));
      return { w, t, all };
    };
    const sides = round(BUILDING_DEFS[taker], BUILDING_DEFS[giver]);
    for (let n = 1; n <= 4; n++) {
      const { w, t, all } = setUp(sides.slice(0, n));
      const want = Math.min(n, 3) * rule.step;
      check(close(t.bonus[rule.key] ?? 0, want, 1e-12) && t.links.length === Math.min(n, 3) && t.links.every((l) => l.rule === rule.key),
        `neighbours: ${n} ${giver} beside a ${taker} gave ${t.bonus[rule.key]}, expected ${want}`);
      check(all.every((g) => !g.links.length && !Object.keys(g.bonus).length), `neighbours: a ${giver} got something from a ${taker}`);
      // And it really does what it says.
      const e = rate(w, rule.taker);
      if (rule.key === 'gunPower') check(close(e.gunOut, (WEAPONS.pulse.power / WEAPONS.pulse.reload) * (1 - want)) && close(e.powerOut, e.gunOut) && e.gunShare === 1, `neighbours: a Pulse Tower beside ${n} ${giver} takes ${e.gunOut} Power a second to load`);
      if (rule.key === 'factoryPower') check(close(e.powerOut, 40 * (1 - want)) && close(e.alloyOut, 5), `neighbours: a Trooper beside ${n} ${giver} costs ${e.powerOut} Power a second`);
      if (rule.key === 'factoryAlloy') check(close(e.alloyOut, 5 * (1 - want)) && close(e.powerOut, 40), `neighbours: a Trooper beside ${n} ${giver} costs ${e.alloyOut} Alloy a second`);
      if (rule.key === 'extractorAlloy') check(close(e.alloyIn, 2 * (1 + want)), `neighbours: an Extractor beside ${n} ${giver} digs ${e.alloyIn} a second`);
      if (rule.key === 'generatorPower') check(close(e.powerIn, SUN * (1 + want)), `neighbours: a Solar Array beside ${n} ${giver} makes ${e.powerIn} a second`);
    }
    // Not across a corner, not from the enemy, not to or from anything unfinished.
    const g = BUILDING_DEFS[giver];
    const none = { corner: setUp([[TX - g.w, TY - g.h]]), apart: setUp([[TX - g.w - 1, TY]]), enemy: setUp([sides[0]], { team: 1 }), 'unfinished giver': setUp([sides[0]], { giver: 0.99 }), 'unfinished taker': setUp([sides[0]], { taker: 0.99 }) };
    for (const [what, { t }] of Object.entries(none)) check(!t.links.length && !Object.keys(t.bonus).length, `neighbours: ${giver} and ${taker}, ${what}: got ${JSON.stringify(t.bonus)}`);
    // It goes when the neighbour does.
    const { w, t, all } = setUp(sides.slice(0, 2));
    t.hp = FOREVER;
    all[1].hp = FOREVER;
    flatten(w, all[0]);
    check(close(t.bonus[rule.key] ?? 0, rule.step, 1e-12) && t.links.length === 1 && t.links[0].id === all[1].id, `neighbours: a dead ${giver} still helps a ${taker}`);
  }

  // No chaining: a Battery's gift to a Solar Array isn't passed on.
  {
    const w = arena();
    const yard = w.spawnBuilding('botYard', 0, 30, 30);
    w.spawnBuilding('solar', 0, 34, 30);
    for (const [x, y] of [[36, 30], [36, 31], [34, 29]]) w.spawnBuilding('battery', 0, x, y);
    const e = rate(w, 'factory');
    check(close(yard.bonus.factoryPower, 0.1, 1e-12) && close(e.powerOut, 36) && close(e.powerIn, SUN * 1.15), `neighbours: chained: the yard uses ${e.powerOut} Power, the Solar Array makes ${e.powerIn}`);
  }

  // The same whatever order it was all put up in, and the preview says what will happen.
  const rng = new Rng(5);
  let previews = 0, wrong = 0, links = 0;
  for (let k = 0; k < 40; k++) {
    // A tight random cluster.
    const w = arena(DIG);
    const plan = [];
    for (let tries = 0; tries < 500 && plan.length < 20; tries++) {
      const type = rng.pick(['solar', 'solar', 'battery', 'battery', 'silo', 'silo', 'botYard', 'extractor']);
      const tx = 30 + rng.int(-4, 4), ty = 30 + rng.int(-4, 4);
      if (!w.canPlace(0, type, tx, ty).ok) continue;
      const said = w.neighbourPreview(0, type, tx, ty);
      const had = new Map(w.buildings.map((b) => [b.id, b.links.length]));
      const b = w.spawnBuilding(type, 0, tx, ty);
      // What came of it: the new one's own links, and one more for each building it helps.
      const got = b.links.map((l) => `old new ${l.id} ${l.rule}`);
      for (const o of w.buildings) {
        if (o === b || o.links.length === had.get(o.id)) continue;
        got.push(...o.links.filter((l) => l.id === b.id).map((l) => `new old ${o.id} ${l.rule}`));
      }
      previews++;
      links += got.length;
      const told = said.map((l) => `${l.from} ${l.to} ${l.id} ${l.rule}`);
      if (told.sort().join() !== got.sort().join()) wrong++;
      if (said.some((l) => l.step !== NEIGHBOUR_RULES.find((r) => r.key === l.rule).step)) wrong++;
      plan.push([type, tx, ty]);
    }
    const bonuses = (v) => v.buildings.map((b) => `${b.tx},${b.ty} ${JSON.stringify(Object.entries(b.bonus).sort())}`).sort().join('\n');
    const first = bonuses(w);
    for (let turn = 0; turn < 3; turn++) {
      const order = plan.map((p) => ({ p, k: rng.next() })).sort((a, b) => a.k - b.k).map((o) => o.p);
      const v = arena(DIG);
      const sites = order.map(([type, tx, ty]) => v.spawnBuilding(type, 0, tx, ty, turn === 2 ? 0.5 : 1));
      if (turn === 2) {
        // Started in one order and finished in another.
        for (const s of sites.sort((a, b) => a.tx - b.tx || b.ty - a.ty)) s.built = 1;
        v.plots.relink();
      }
      check(bonuses(v) === first, `neighbours: cluster ${k} came out differently when built in another order`);
    }
  }
  check(wrong === 0 && links > 100, `neighbours: ${wrong} of ${previews} previews were wrong (${links} links in all)`);

  // The catch: a packed base burns down in one go.
  const burn = (gap) => {
    const w = arena();
    const all = [];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) all.push(w.spawnBuilding((r + c) % 2 ? 'solar' : 'battery', 0, 20 + c * (2 + gap), 20 + r * (2 + gap)));
    }
    flatten(w, all[0]);
    return 16 - w.buildings.length;
  };
  const packed = burn(0), spread = burn(4);
  check(packed >= 12 && spread === 1, `burning: one Battery hit took ${packed} of a packed 16 with it, ${spread} of a spread-out 16`);
  console.log(`neighb ${rows} rows at 1 to 4 neighbours, and what they do to the rates; no corners, enemies, unfinished or chains; ` +
    `${previews} previews right (${links} links); 40 clusters the same in any order; a hit Battery burns ${packed} of 16 packed, ${spread} spread out`);
}

// --- Builders. ---
function builderChecks(check) {
  /** A Prime told to build one thing. */
  const job = (type = 'silo', tx = 32, ty = 32, x = MID - 400, y = MID) => {
    const w = arena();
    const p = w.spawnUnit('prime', 0, x, y, EAST);
    w.submit({ type: 'build', team: 0, ids: [p.id], building: type, tx, ty });
    return { w, p };
  };
  const until = (w, ok, most = 4000) => {
    for (let k = 0; k < most; k++) {
      if (ok()) return true;
      w.step();
    }
    return ok();
  };
  const started = (w) => () => w.buildings.length > 0;

  // It walks into range and no further, works standing still with its gun quiet, and finishes.
  {
    const { w, p } = job();
    const foe = dummy(w, 'anvil', 1, MID - 180, MID + 150);
    check(until(w, started(w)), 'builder: never started');
    const b = w.buildings[0], from = edgeDist(b, p.x, p.y);
    check(from <= 110 && from > 80, `builder: started from ${from.toFixed(0)} away, its range is 110`);
    const x = p.x, y = p.y;
    let shots = 0, moved = 0, idle = 0;
    p.target = foe.id;
    until(w, () => {
      shots += events(w, 'shot').filter((e) => e.id === p.id && w.tick > 2 && p.building).length;
      moved = Math.max(moved, Math.abs(p.x - x), Math.abs(p.y - y));
      if (b.built > 0 && b.built < 1 && p.building !== b.id) idle++;
      return b.built === 1;
    });
    check(b.built === 1 && moved < 1 && idle === 0, `builder: moved ${moved.toFixed(1)} while working, idle for ${idle} ticks`);
    check(shots === 0, `builder: fired ${shots} shots while working`);
    check(p.building === 0 && !p.orders.length, 'builder: still at it after finishing');
    const had = lost(foe);
    run(w, 100);
    check(lost(foe) > had, 'builder: went on holding its fire after finishing');
  }

  // Several at once add up; one leaving stops its share; a site left alone waits; help takes it up again.
  {
    const time = (n) => {
      const w = arena();
      const ps = [];
      for (let k = 0; k < n; k++) ps.push(w.spawnUnit('prime', 0, MID - 80, MID - 60 + k * 60, EAST).id);
      w.submit({ type: 'build', team: 0, ids: ps, building: 'silo', tx: 32, ty: 32 });
      let from = 0, to = 0;
      run(w, 400, () => {
        if (events(w, 'site').length) from = w.tick;
        if (events(w, 'built').length) to = w.tick;
      });
      check(w.buildings.length === 1, `builders: ${n} on one order put up ${w.buildings.length} buildings`);
      return (to - from + 1) / TICK_RATE;
    };
    const one = time(1), three = time(3);
    check(close(one, 12, 0.1) && close(three, 4, 0.2), `builders: one took ${one} s, three ${three} s, expected 12 and 4`);

    const { w, p } = job('silo', 32, 32, MID - 80);
    run(w, 100);
    const b = w.buildings[0];
    w.submit({ type: 'move', team: 0, ids: [p.id], x: MID - 400, y: MID });
    run(w, 5);
    const left = b.built;
    run(w, 200);
    check(left > 0.3 && b.built === left && p.building === 0 && p.x < MID - 350, `builder: called away at ${left.toFixed(2)}, the site is at ${b.built.toFixed(2)}`);
    w.submit({ type: 'help', team: 0, ids: [p.id], target: b.id });
    check(until(w, () => b.built === 1), 'help: never finished the site');
    // A shot-up site keeps its damage.
    const c = w.spawnBuilding('silo', 0, 40, 32, 0.5);
    c.hp -= 100;
    w.submit({ type: 'help', team: 0, ids: [p.id], target: c.id });
    until(w, () => c.built === 1);
    check(close(c.hp, 400, 1e-6), `health: a Silo that lost 100 while going up finished with ${c.hp} of 500`);
  }

  // Nobody is built over: idle friends step off, the builder steps off itself, an enemy holds it up.
  {
    const crowd = (who) => {
      const { w, p } = job('botYard', 30, 30, 31 * TILE, 31 * TILE); // the Prime is standing on it
      for (const [team, type, n] of who) {
        for (let k = 0; k < n; k++) {
          const u = w.spawnUnit(type, team, 31 * TILE + (k % 5) * 20, 30.6 * TILE + Math.floor(k / 5) * 22, EAST);
          if (team) u.cool = u.hp = FOREVER;
        }
      }
      return { w, p };
    };
    const { w } = crowd([[0, 'trooper', 12], [0, 'anvil', 3]]);
    check(until(w, started(w), 900), 'stepping off: a Bot Yard was never started with friends on its place');
    const early = w.buildings.length ? w.entities.filter((u) => edgeDist(w.buildings[0], u.x, u.y) < 7.5).map((u) => u.type) : [];
    check(early.length === 0 && w.fields.built < 12, `stepping off: started over ${early}; ${w.fields.built} flow fields`);
    const took = w.tick;
    run(w, 200, () => { if (inside(w).length) check(false, `stepping off: ${inside(w)[0].type} inside a building at tick ${w.tick}`); });

    const held = crowd([[1, 'trooper', 1]]);
    held.p.cool = FOREVER;
    run(held.w, 400);
    check(!held.w.buildings.length && held.p.orders.length > 0, 'stepping off: built over an enemy, or gave up');
    held.w.entities.find((u) => u.team === 1).dmgIn = 1e12;
    check(until(held.w, started(held.w), 100), 'stepping off: never started after the enemy was gone');

    // Two builders, each standing where the other is to build: they'd wait for each other for ever.
    const swap = arena(), [a, b] = [30, 32].map((tx) => swap.spawnUnit('prime', 0, (tx + 1) * TILE, 31 * TILE, EAST));
    swap.submit({ type: 'build', team: 0, ids: [a.id], building: 'solar', tx: 32, ty: 30 });
    swap.submit({ type: 'build', team: 0, ids: [b.id], building: 'solar', tx: 30, ty: 30 });
    check(until(swap, () => swap.buildings.length === 2, 400), `stepping off: two builders on each other's places put up ${swap.buildings.length} of 2`);
    // And one that is busy with something that has no end: speeding up a factory.
    const busy = arena(), yard = busy.spawnBuilding('botYard', 0, 30, 30);
    yard.queue.push('trooper');
    const [helper, other] = [[35, 31], [38, 31]].map(([tx, ty]) => busy.spawnUnit('prime', 0, (tx + 0.5) * TILE, (ty + 0.5) * TILE, EAST));
    busy.submit({ type: 'help', team: 0, ids: [helper.id], target: yard.id });
    run(busy, 20);
    busy.submit({ type: 'build', team: 0, ids: [other.id], building: 'solar', tx: 35, ty: 31 });
    check(until(busy, () => busy.buildings.length === 2, 400), 'stepping off: a builder helping a factory stood on a site for ever');
    run(busy, 100);
    check(helper.building === yard.id, "stepping off: it didn't go on helping the factory");
    console.log(`build  starts within 110, stands still and quiet, 12 s alone and ${three().toFixed(1)} s with three; 16 friends cleared off a site in ${(took / TICK_RATE).toFixed(1)} s, an enemy holds it up`);
  }
  /** Seconds for three Primes to put up a Silo. */
  function three() {
    const w = arena();
    const ids = [-60, 0, 60].map((dy) => w.spawnUnit('prime', 0, MID - 80, MID + dy, EAST).id);
    w.submit({ type: 'build', team: 0, ids, building: 'silo', tx: 32, ty: 32 });
    let from = 0;
    while (!events(w, 'built').length && w.tick < 1000) {
      w.step();
      if (events(w, 'site').length) from = w.tick;
    }
    return (w.tick - from + 1) / TICK_RATE;
  }

  // Queues, and orders that stop making sense.
  {
    const w = arena();
    const p = w.spawnUnit('prime', 0, MID, MID, EAST), t = w.spawnUnit('trooper', 0, MID, MID + 100, EAST);
    const spots = [[34, 32], [28, 28], [36, 36]];
    for (const [tx, ty] of spots) w.submit({ type: 'build', team: 0, ids: [p.id, t.id], building: 'solar', tx, ty, queue: true });
    w.submit({ type: 'move', team: 0, ids: [p.id], x: MID - 300, y: MID, queue: true });
    run(w, 2);
    check(p.orders.length === 4 && !t.orders.length, `queue: the Prime has ${p.orders.length} orders of 4, a Trooper ${t.orders.length} of none`);
    check(p.orders[1].kind === 'build' && p.orders[1].building === 'solar' && p.orders[1].tx === 28 && close(p.orders[1].x, 29 * TILE) && close(p.orders[1].y, 29 * TILE), 'queue: a build order without its place');
    w.spawnBuilding('battery', 1, 29, 29).hp = FOREVER; // the second is no longer possible
    until(w, () => !p.orders.length, 2000);
    const made = w.buildings.filter((b) => b.type === 'solar').map((b) => `${b.tx},${b.ty}`).join(' ');
    check(made === '34,32 36,36' && Math.abs(p.x - (MID - 300)) < 10, `queue: put up ${made}, ended at ${p.x.toFixed(0)}`);

    const refused = [
      { type: 'build', team: 0, ids: [p.id], building: 'solar', tx: 34, ty: 33 },          // overlaps
      { type: 'build', team: 0, ids: [p.id], building: 'extractor', tx: 10, ty: 10 },      // no deposit
      { type: 'build', team: 1, ids: [p.id], building: 'solar', tx: 10, ty: 10 },          // not theirs
      { type: 'build', team: 0, ids: [t.id], building: 'solar', tx: 10, ty: 10 },          // can't build
      { type: 'help', team: 0, ids: [p.id], target: w.buildings.find((b) => b.team === 1).id },
      { type: 'help', team: 0, ids: [p.id], target: w.buildings.find((b) => b.team === 0).id }, // finished
      { type: 'help', team: 0, ids: [p.id], target: t.id },
      { type: 'move', team: 0, ids: [w.buildings[0].id], x: 5, y: 5 },
    ];
    for (const c of refused) {
      w.submit(c);
      run(w, 1);
      check(!p.orders.length && !t.orders.length, `orders: accepted ${JSON.stringify(c)}`);
    }
    const bad = [{ type: 'build', team: 0, ids: [1], building: 'castle', tx: 1, ty: 1 }, { type: 'build', team: 0, ids: [1], building: 'solar', tx: 1.5, ty: 1 }, { type: 'build', team: 0, ids: [1], building: 'solar', tx: 1 },
      { type: 'build', team: 0, ids: [1], building: 'toString', tx: 1, ty: 1 }, { type: 'help', team: 0, ids: [1] }, { type: 'produce', team: 0, ids: [1], unit: 'trooper', count: 0 }, { type: 'produce', team: 0, ids: [1], unit: 'trooper', count: 21 },
      { type: 'produce', team: 0, ids: [1], unit: 'trooper', count: 1.5 }, { type: 'produce', team: 0, ids: [1], unit: 'solar', count: 1 }, { type: 'rally', team: 0, ids: [1], x: 1 }];
    for (const c of bad) check(w.submit(c) === false, `commands: accepted ${JSON.stringify(c)}`);

    // A place nobody can get near: given up, not walked at for ever.
    const mesa = arena(madeMap(64, (tx, ty) => (Math.abs(tx - 40) < 12 && Math.abs(ty - 32) < 12 ? 200 : 40)));
    const q = mesa.spawnUnit('prime', 0, 500, MID, EAST);
    mesa.submit({ type: 'build', team: 0, ids: [q.id], building: 'solar', tx: 40, ty: 32 });
    run(mesa, 900);
    check(!q.orders.length && !mesa.buildings.length, 'builder: still trying to get up a cliff');

    // A Surge Shot cuts in, and the work carries on after it.
    const { w: v, p: s } = job('silo', 32, 32, MID - 80);
    run(v, 40);
    v.submit({ type: 'surge', team: 0, ids: [s.id], x: s.x, y: s.y - 200 });
    let fired = 0;
    until(v, () => {
      fired += events(v, 'shot').filter((e) => e.weapon === 'surge').length;
      return v.buildings[0].built === 1;
    }, 600);
    check(fired >= 1 && v.buildings[0].built === 1, `builder: ${fired} Surge Shots, site at ${v.buildings[0].built}`);
  }
}

// --- The Bot Yard. ---
/** Where a unit will end up. */
const stopOf = (u) => u.orders[u.orders.length - 1] ?? u;

function yardChecks(check) {
  const set = () => {
    const w = arena();
    const yard = w.spawnBuilding('botYard', 0, 30, 28);
    rich(w);
    const order = (unit, count) => w.submit({ type: 'produce', team: 0, ids: [yard.id], unit, count });
    return { w, yard, order };
  };
  const strip = { tx: 30, ty: 31, w: 4, h: 2 };
  {
    const { w, yard, order } = set();
    const e = w.econ[0];
    order('trooper', 2);
    order('chatter', 1);
    const out = [];
    const spent = { alloy: 0, power: 0 };
    let busy = 0;
    run(w, 900, () => {
      for (const p of events(w, 'produced')) {
        out.push([w.tick, p.unit]);
        check(edgeDist(strip, p.x, p.y) === 0 && p.by === yard.id && w.byId.get(p.id)?.type === p.unit && p.team === 0, `yard: ${JSON.stringify(p)}`);
      }
      spent.alloy += e.alloyOut / TICK_RATE;
      spent.power += e.powerOut / TICK_RATE;
      if (yard.working) busy++;
      rich(w);
    });
    check(JSON.stringify(out) === '[[200,"trooper"],[400,"trooper"],[680,"chatter"]]', `yard: turned out ${JSON.stringify(out)}, expected Troopers at 200 and 400 and a Chatter at 680`);
    check(close(spent.alloy, 170, 1e-6) && close(spent.power, 1360, 1e-6) && busy === 680, `yard: used ${spent.alloy} Alloy and ${spent.power} Power in ${busy} ticks`);
    check(!yard.queue.length && yard.progress === 0 && !yard.working, 'yard: not idle with nothing to do');
    const past = w.entities.every((u) => !u.orders.length && u.y > 33 * TILE && Math.abs(u.x - yard.rally.x) < 90 && Math.abs(u.y - yard.rally.y) < 90);
    check(past && close(yard.rally.x, 32 * TILE) && yard.rally.y > 33 * TILE && yard.rally.y < 36 * TILE, `yard: its bots are not at its rally point: ${w.entities.map((u) => `${u.x.toFixed(0)},${u.y.toFixed(0)}`)}`);
  }

  // The queue: more, fewer, the one in hand, the most, and unfinished yards.
  {
    const { w, yard, order } = set();
    const q = () => yard.queue.map((t) => t[0]).join('');
    order('trooper', 2);
    order('chatter', 2);
    order('trooper', 1);
    run(w, 50);
    check(q() === 'ttcct' && yard.progress > 0.2, `queue: ${q()}, expected ttcct`);
    order('trooper', -1);
    run(w, 1);
    check(q() === 'ttcc', `queue: ${q()} after taking the last Trooper off, expected ttcc`);
    const kept = yard.progress;
    order('chatter', -20);
    run(w, 1);
    check(q() === 'tt' && yard.progress > kept, `queue: ${q()} after taking off every Chatter, expected tt, still going`);
    order('trooper', -2);
    run(w, 1);
    check(q() === '' && yard.progress === 0 && !yard.working && w.econ[0].alloyOut === 0, `queue: ${q()} after cancelling everything, progress ${yard.progress}`);
    order('chatter', 1);
    order('trooper', 1);
    run(w, 100);
    order('chatter', -1);
    run(w, 1);
    check(q() === 't' && yard.progress <= 0.0051, `queue: the next in line took over ${yard.progress.toFixed(3)} of the cancelled one's work`);
    for (let k = 0; k < 8; k++) order('trooper', 20);
    order('anvil', 5);
    w.submit({ type: 'produce', team: 1, ids: [yard.id], unit: 'chatter', count: 1 });
    run(w, 1);
    check(yard.queue.length === 100 && !yard.queue.includes('anvil') && !yard.queue.includes('chatter'), `queue: ${yard.queue.length} long, or took an order it shouldn't`);
    const site = w.spawnBuilding('botYard', 0, 10, 10, 0.5);
    w.submit({ type: 'produce', team: 0, ids: [site.id], unit: 'trooper', count: 1 });
    run(w, 60);
    check(site.progress === 0 && !site.working, 'yard: one that is not finished is making something');
  }

  // Twenty in a row: nobody blocks the door, nobody stands on anybody. Then a rally point across the map.
  {
    const { w, yard, order } = set();
    order('trooper', 20);
    let made = 0, late = 0, last = 0, shared = 0;
    run(w, 4200, () => {
      rich(w);
      for (const p of events(w, 'produced')) {
        made++;
        if (last && w.tick - last > 201) late++;
        last = w.tick;
        const { x, y } = w.byId.get(p.id).orders[0];
        if (w.entities.some((u) => u.id !== p.id && (stopOf(u).x - x) ** 2 + (stopOf(u).y - y) ** 2 < 20 ** 2)) shared++;
      }
    });
    let overlap = 0;
    for (const a of w.entities) for (const b of w.entities) if (a.id < b.id && Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2) < 14) overlap++;
    const onStrip = w.entities.filter((u) => edgeDist(strip, u.x, u.y) === 0).length;
    check(made === 20 && late === 0 && overlap === 0 && onStrip === 0 && shared === 0, `yard: ${made} of 20 made, ${late} late, ${shared} sent to a place already taken, ${overlap} pairs overlapping, ${onStrip} left on the strip`);
    w.submit({ type: 'rally', team: 0, ids: [yard.id], x: 400, y: 1500 });
    order('chatter', 3);
    run(w, 1700, () => rich(w));
    const there = w.entities.filter((u) => u.type === 'chatter' && Math.sqrt((u.x - 400) ** 2 + (u.y - 1500) ** 2) < 60).length;
    check(there === 3, `rally: ${there} of 3 Chatters reached a far rally point`);
  }

  // A blocked door: friends are asked to move, an enemy has to be dealt with.
  {
    const { w, yard, order } = set();
    for (let k = 0; k < 8; k++) w.spawnUnit('anvil', 0, (30.5 + (k % 4)) * TILE, (31.5 + Math.floor(k / 4)) * TILE);
    order('trooper', 1);
    let at = 0;
    run(w, 400, () => { if (events(w, 'produced').length) at = w.tick; });
    check(at >= 200 && at < 320, `door: parked Anvils held up a Trooper until tick ${at}`);

    const { w: v, yard: y2, order: o2 } = set();
    const foes = [];
    for (let k = 0; k < 8; k++) foes.push(dummy(v, 'trooper', 1, (30.5 + (k % 4)) * TILE, (31.5 + Math.floor(k / 4)) * TILE));
    o2('trooper', 2);
    run(v, 500);
    check(!v.entities.some((u) => u.team === 0) && y2.progress === 1 && !y2.working && v.econ[0].alloyOut === 0, `door: enemies on it: progress ${y2.progress}, working ${y2.working}`);
    foes[5].dmgIn = 1e12;
    run(v, 2);
    check(v.entities.filter((u) => u.team === 0).length === 1 && y2.queue.length === 1, 'door: nothing came out when it was cleared');
    flatten(v, y2);
    run(v, 300);
    check(v.entities.filter((u) => u.team === 0).length === 1 && !v.byId.has(y2.id), 'yard: a dead one is still turning out bots');
  }
  console.log('yard   Troopers in 10 s and Chatters in 14, at the listed cost; queue, cancelling, rally; 20 in a row with a clear door; parked friends move, enemies block');
}

// --- Paths round buildings. ---
function pathChecks(check) {
  /** A row of Silos from tile column a up to b, at row 31. */
  const wall = (w, a, b) => {
    const out = [];
    for (let x = a; x < b; x += 2) out.push(w.spawnBuilding('silo', 1, x, 31));
    return out;
  };
  const squad = (w, y = 1500) => {
    const ids = [];
    for (let k = 0; k < 12; k++) ids.push(w.spawnUnit(k % 3 ? 'trooper' : 'anvil', 0, MID - 100 + (k % 4) * 60, y + Math.floor(k / 4) * 40, 49152).id);
    return ids;
  };
  const cold = (map = FLAT) => new World({ seed: 1, startingForces: false, map, combat: false });
  const arrived = (w, y) => w.entities.filter((u) => !u.orders.length && Math.abs(u.y - y) < 150).length;
  const watch = (w, ticks) => {
    let bad = 0;
    run(w, ticks, () => { bad += inside(w).length; });
    return bad;
  };

  // A wall goes up in front of a squad under way: round the end of it, none through it, none stuck.
  {
    const w = cold();
    const ids = squad(w);
    w.submit({ type: 'move', team: 0, ids, x: MID, y: 500 });
    let bad = watch(w, 60);
    const built = w.fields.built;
    wall(w, 20, 44);
    bad += watch(w, 900);
    check(bad === 0 && arrived(w, 500) === 12, `paths: a wall in the way: ${arrived(w, 500)} of 12 got round it, ${bad} unit-ticks inside a building`);
    check(w.fields.built - built <= 2 * CLASS_NAMES.length, `paths: one wall made ${w.fields.built - built} new flow fields for 2 in use`);
  }

  // A long wall with its only gap at the far end; then a hole is knocked in it right in front of them.
  {
    const trip = (hole) => {
      const w = cold();
      const ids = squad(w), row = wall(w, 0, 60);
      w.submit({ type: 'move', team: 0, ids, x: MID, y: 500 });
      let through = 0, bad = 0, last = 0;
      run(w, 2600, () => {
        if (hole && w.tick === 60) for (const b of row.filter((b) => b.tx === 30 || b.tx === 32)) b.dmgIn = 1e12;
        if (w.tick === 60 && hole) w.plots.clear(row.filter((b) => (b.tx === 30 || b.tx === 32) && (b.dead = true))); // no guns here to do it
        bad += inside(w).length;
        for (const u of w.entities) {
          if (Math.floor(u.y / TILE) === 31 && u.x > 29 * TILE && u.x < 35 * TILE) through++;
          if (u.orders.length) last = w.tick;
        }
      });
      return { bad, last, through, there: arrived(w, 500) };
    };
    const round = trip(false), gap = trip(true);
    check(round.there === 12 && round.bad === 0 && round.through === 0, `paths: round a long wall: ${JSON.stringify(round)}`);
    check(gap.there === 12 && gap.bad === 0 && gap.through > 20 && gap.last < round.last * 0.7, `paths: through a hole in it: ${JSON.stringify(gap)}, against ${round.last} ticks round the end`);
  }

  // Built over, and walled off: they stop somewhere sensible.
  {
    const w = cold();
    const ids = squad(w);
    w.submit({ type: 'move', team: 0, ids, x: MID, y: 800 });
    w.submit({ type: 'move', team: 0, ids, x: MID + 400, y: 500, queue: true });
    run(w, 40);
    w.spawnBuilding('botYard', 1, 30, 23); // on the first goal
    const second = [w.spawnBuilding('botYard', 1, 42, 13), w.spawnBuilding('silo', 1, 46, 13)]; // and on the second
    const bad = watch(w, 1400);
    const still = w.entities.filter((u) => u.orders.length).length;
    const far = Math.max(...w.entities.map((u) => Math.min(...second.map((b) => edgeDist(b, u.x, u.y)))));
    check(bad === 0 && still === 0 && far < 160, `paths: goals built over: ${still} still walking, the furthest ${far.toFixed(0)} from the place, ${bad} inside`);

    const v = cold();
    const some = squad(v);
    v.submit({ type: 'move', team: 0, ids: some, x: MID, y: 500 });
    run(v, 40);
    wall(v, 0, 64); // right across
    const wet = watch(v, 1200);
    const lost = v.entities.filter((u) => u.orders.length).length, side = v.entities.filter((u) => u.y > 33 * TILE && u.y < 33 * TILE + 250).length;
    check(wet === 0 && lost === 0 && side === 12, `paths: walled off: ${lost} still walking, ${side} of 12 waiting at the wall`);
  }

  // Three where walking straight at the goal won't do.
  {
    const trip = (from, to, setUp) => {
      const w = cold(), ids = [];
      for (let k = 0; k < 6; k++) ids.push(w.spawnUnit(k % 3 ? 'trooper' : 'anvil', 0, from.x + (k % 3) * 40, from.y + Math.floor(k / 3) * 40, 49152).id);
      const go = (x = to.x, y = to.y) => w.submit({ type: 'move', team: 0, ids, x, y });
      setUp(w, go);
      const bad = watch(w, 1500);
      const far = Math.max(...w.entities.map((u) => Math.sqrt((u.x - to.x) ** 2 + (u.y - to.y) ** 2)));
      return { bad, far: Math.round(far), walking: w.entities.filter((u) => u.orders.length).length };
    };
    const fine = (r, near) => r.bad === 0 && r.walking === 0 && r.far < near;
    // The new way round passes right behind the goal, no nearer to it than they had been: that isn't being stuck.
    const behind = trip({ x: 1200, y: 1180 }, { x: 1624, y: 900 }, (w, go) => { go(); run(w, 10); wall(w, 0, 60); });
    check(fine(behind, 150), `paths: a detour past the back of the goal: ${JSON.stringify(behind)}`);
    // The goal is shut in, on the far side of a wall: round the wall, and up to what shuts it in.
    const shut = trip({ x: 1000, y: 1300 }, { x: 1008, y: 784 }, (w, go) => {
      go();
      run(w, 10);
      wall(w, 0, 60);
      for (let k = 0; k < 4; k++) for (const [x, y] of [[28 + 2 * k, 21], [28 + 2 * k, 27], [28, 21 + 2 * k], [34, 21 + 2 * k]]) if (!w.plots.at(x, y)) w.spawnBuilding('silo', 1, x, y);
    });
    check(fine(shut, 290), `paths: a goal shut in behind a wall: ${JSON.stringify(shut)}`);
    // Sent somewhere they've been sent before, but there's a wall in the way now.
    const again = trip({ x: 1000, y: 1300 }, { x: 1008, y: 784 }, (w, go) => { go(); run(w, 10); go(1000, 1300); run(w, 100); wall(w, 0, 60); run(w, 10); go(); });
    check(fine(again, 150), `paths: an old path used again: ${JSON.stringify(again)}`);
  }

  // Many paths at once: they're redone one a tick, not all together.
  {
    const w = new World({ seed: 42, size: MAP_SIZES.medium, combat: false });
    const m = w.map;
    w.entities.forEach((u, k) => w.submit({ type: 'move', team: u.team, ids: [u.id], x: m.worldW * (0.2 + 0.6 * ((k * 7) % 36) / 36), y: m.worldH * (0.2 + 0.6 * ((k * 11) % 36) / 36) }));
    run(w, 30);
    const s = m.starts[0], p = placeNear(w, 'solar', s.tx + 9, s.ty + 9);
    w.spawnBuilding('solar', 0, p.tx, p.ty);
    let most = 0, total = 0, ticks = 0;
    for (let k = 0; k < 60; k++) {
      const had = w.fields.built;
      w.step();
      const n = w.fields.built - had;
      most = Math.max(most, n);
      total += n;
      if (n) ticks++;
    }
    const stale = w.entities.filter((u) => u.orders.length && u.orders[0].field.stale()).length;
    check(most <= 1 && total > 20 && stale === 0, `paths: ${total} fields redone over ${ticks} ticks, up to ${most} in one; ${stale} units left on old ones`);
  }

  // The grids after a lot of coming and going are what they'd be if worked out from scratch.
  {
    const w = new World({ seed: 42, size: MAP_SIZES.small, startingForces: false, combat: false });
    const rng = new Rng(9);
    let ups = 0, downs = 0, wrong = 0;
    for (let k = 0; k < 450; k++) {
      if (w.buildings.length > 50 || (w.buildings.length && rng.next() < 0.4)) {
        const b = rng.pick(w.buildings);
        b.dead = true;
        w.plots.clear([b]);
        downs++;
      } else {
        const type = rng.pick(BUILDING_TYPES), tx = rng.int(0, 60), ty = rng.int(0, 60);
        if (!w.canPlace(0, type, tx, ty).ok) continue;
        w.spawnBuilding(type, 0, tx, ty);
        ups++;
      }
      if (k % 20 === 0) wrong += gridTrouble(w);
    }
    wrong += gridTrouble(w);
    check(ups > 100 && downs > 60 && wrong === 0, `grids: ${wrong} differences from a fresh one after ${ups} up and ${downs} down`);
    console.log(`paths  a squad goes round a new wall and through a new hole; stops by goals built over or walled off; nobody inside anything; grids right after ${ups} up, ${downs} down`);
  }
}

/** The nearest place to a tile where a building may go, and `fits` agrees. */
export function placeNear(w, type, tx, ty, fits = () => true) {
  for (let r = 0; r < 40; r++) {
    for (let y = ty - r; y <= ty + r; y++) {
      for (let x = tx - r; x <= tx + r; x++) {
        if (Math.max(Math.abs(x - tx), Math.abs(y - ty)) === r && w.plots.canPlace(type, x, y, 0, true).ok && fits(x, y)) return { tx: x, ty: y };
      }
    }
  }
  return null;
}

/** Differences between a world's grids and ones made afresh from a map with its buildings sunk into the sea. */
export function gridTrouble(w) {
  const { map } = w;
  let wrong = 0;
  for (const cls of CLASS_NAMES) {
    const heights = map.heights.slice();
    for (const b of w.buildings) {
      if (['walker', 'crawler'].includes(cls) && b.type === 'barricade') continue; // giants step over those, and Groundswells roll
      for (let y = b.ty; y < b.ty + b.h; y++) for (let x = b.tx; x < b.tx + b.w; x++) heights[y * map.W + x] = 0;
    }
    const g = w.grids[cls], f = new ClassGrid({ ...map, heights }, cls);
    const there = new Map(), back = new Map(); // region numbers may differ, as long as they pair off
    for (let i = 0; i < f.passable.length; i++) {
      if (g.passable[i] !== f.passable[i] || g.steps[i] !== f.steps[i] || g.nearWall[i] !== f.nearWall[i]) wrong++;
      const a = g.comp[i], b = f.comp[i];
      if ((a < 0) !== (b < 0) || (there.get(a) ?? b) !== b || (back.get(b) ?? a) !== a) wrong++;
      there.set(a, b);
      back.set(b, a);
    }
  }
  return wrong;
}

// --- Fighting over buildings. ---
function fightChecks(check) {
  // Range goes by the nearest edge, for a long building seen from any side.
  const yardAt = (w, team = 1) => {
    const b = w.spawnBuilding('botYard', team, 30, 30);
    b.hp = FOREVER;
    return b;
  };
  {
    const w = arena(), b = yardAt(w), wp = WEAPONS.rifle;
    let off = 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.6, 0.8], [-0.8, 0.6]]) {
      let far = 0;
      for (let d = 60; d < 420; d += 1) {
        const u = w.spawnUnit('trooper', 0, b.x + dx * d, b.y + dy * d);
        if (w.combat.canHit(u, wp, b)) far = Math.max(far, edgeDist(b, u.x, u.y));
      }
      off = Math.max(off, Math.abs(far - wp.range));
    }
    check(off <= 1.5, `reach: a Trooper's range to a Bot Yard is ${off.toFixed(1)} out at worst`);
    // And a howitzer can't hit one that is too close, by the same measure.
    const h = w.spawnUnit('highball', 0, b.x - 64 - 180, b.y), g = w.spawnUnit('highball', 0, b.x - 64 - 200, b.y);
    check(!w.combat.canHit(h, WEAPONS.howitzer, b) && w.combat.canHit(g, WEAPONS.howitzer, b), 'reach: minimum range to a building is not from its edge');
  }

  // Units first, then buildings; and buildings by themselves are enough to shoot at.
  {
    const w = arena();
    w.spawnUnit('trooper', 0, MID - 220, 31.5 * TILE, EAST);
    const b = yardAt(w), foe = w.spawnUnit('anvil', 1, MID - 220, 31.5 * TILE - 190);
    foe.cool = FOREVER;
    foe.hp = 100;
    let early = 0, killed = 0;
    run(w, 600, () => {
      if (!killed && !w.byId.has(foe.id)) killed = w.tick;
      if (!killed) early = lost(b);
    });
    check(killed > 0 && early === 0 && lost(b) > 0, `choice: with an Anvil in range too, a Bot Yard lost ${early} first and ${lost(b)} after`);
    // Busy with a building when a unit turns up: the unit gets it.
    const late = dummy(w, 'trooper', 1, MID - 320, 31.5 * TILE);
    run(w, 60);
    check(lost(late) > 0, 'choice: a Trooper went on shooting a building with an enemy unit beside it');
  }

  // Attack-move stops for them, attack orders reach them, artillery and a Surge Shot hit them.
  {
    const w = arena();
    const u = w.spawnUnit('anvil', 0, 400, 31 * TILE, EAST), b = w.spawnBuilding('silo', 1, 30, 30);
    w.submit({ type: 'attackMove', team: 0, ids: [u.id], x: 1700, y: 31 * TILE });
    let stood = 0;
    run(w, 1600, () => { if (u.speed === 0 && u.orders.length && w.byId.has(b.id)) stood++; });
    check(!w.byId.has(b.id) && stood > 100 && Math.abs(u.x - 1700) < 20, `attack-move: stood ${stood} ticks, Silo ${w.byId.has(b.id) ? 'alive' : 'gone'}, ended at ${u.x.toFixed(0)}`);

    const v = arena();
    const gang = [];
    for (let k = 0; k < 24; k++) gang.push(v.spawnUnit(k % 4 ? 'trooper' : 'anvil', 0, 300 + (k % 6) * 30, MID - 60 + Math.floor(k / 6) * 34, EAST));
    const yard = v.spawnBuilding('botYard', 1, 40, 30), next = v.spawnBuilding('solar', 1, 40, 12);
    yard.hp = 8000;
    v.submit({ type: 'attack', team: 0, ids: gang.map((g) => g.id), target: yard.id });
    v.submit({ type: 'attack', team: 0, ids: gang.map((g) => g.id), target: next.id, queue: true });
    let nearest = Infinity, first = 0, dropped = 0;
    run(v, 3000, () => {
      if (v.byId.has(yard.id)) {
        nearest = Math.min(nearest, ...gang.map((g) => edgeDist(yard, g.x, g.y)));
        if (gang.some((g) => g.orders[0]?.target !== yard.id) && v.tick > 1) dropped++;
      } else first ||= v.tick;
    });
    check(first > 0 && !v.byId.has(next.id) && dropped === 0, `attack: yard gone at ${first}, the next ${v.byId.has(next.id) ? 'alive' : 'gone'}; ${dropped} ticks with somebody giving up`);
    check(nearest > 100, `attack: somebody walked to ${nearest.toFixed(0)} from a Bot Yard`);

    // Held in one place (as a crowd might) for longer than it takes to give up on
    // something out of reach: there's a way there, so they keep the order, and go on when let go.
    const n = arena(), far = n.spawnBuilding('silo', 1, 30, 10);
    far.hp = FOREVER;
    const held = [0, 1, 2].map((k) => n.spawnUnit('anvil', 0, 900 + k * 60, 1100, 49152));
    n.submit({ type: 'attack', team: 0, ids: held.map((u) => u.id), target: far.id });
    run(n, 400, () => held.forEach((u, k) => { u.x = 900 + k * 60; u.y = 1100; }));
    const kept = held.filter((u) => u.orders.length).length;
    run(n, 500);
    check(kept === 3 && held.every((u) => u.halt), `attack: held up, ${kept} of 3 kept their order and ${held.filter((u) => u.halt).length} got there afterwards`);

    const a = arena();
    a.spawnUnit('highball', 0, 500, 31.5 * TILE, EAST);
    const c = yardAt(a), p = a.spawnUnit('prime', 0, 700, 31.5 * TILE + 80, EAST);
    a.submit({ type: 'surge', team: 0, ids: [p.id], x: 0, y: 0, target: c.id });
    let shells = 0, surge = 0;
    run(a, 400, () => events(a, 'hit').forEach((e) => {
      if (e.id !== c.id) return;
      if (e.what !== 'building') check(false, `hit: a shot on a building says it hit ${e.what}`);
      if (e.weapon === 'howitzer') shells++;
      if (e.weapon === 'surge') surge++;
    }));
    check(shells >= 2 && surge === 1, `artillery: ${shells} shells and ${surge} Surge Shots hit a Bot Yard`);
  }

  // Shots: stopped by an enemy building in the way, not by one of ours, and over the top of a low one. No effect on sight.
  {
    const through = (team, foeZ) => {
      const w = arena();
      w.combat.operate = () => {};
      const gun = w.spawnUnit('trooper', 0, MID - 100, MID, EAST), foe = dummy(w, 'prime', 1, MID + 100, MID);
      const b = w.spawnBuilding('silo', team, 31, 31);
      b.hp = FOREVER;
      check(w.combat.canHit(gun, WEAPONS.rifle, foe), 'sight: a building got in the way of it');
      w.combat.launch(gun, WEAPONS.rifle, 0, 200, gun.z + foeZ, 0);
      run(w, 20);
      return [lost(b), lost(foe)];
    };
    const [enemy, behind] = through(1, 14), [ours, past] = through(0, 14), [roof, over] = through(1, 120);
    check(enemy === 18 && behind === 0, `shots: an enemy Silo in the way took ${enemy}, the unit behind it ${behind}`);
    check(ours === 0 && past === 18, `shots: our own Silo in the way took ${ours}, the enemy behind it ${past}`);
    check(roof === 0 && over === 0, 'shots: one well over the roof hit something');
  }

  // Blasts reach to the nearest edge, hurt both sides, and go by how finished the building was.
  {
    const w = arena();
    w.combat.operate = () => {};
    const b = yardAt(w); // x 960-1088, y 960-1056
    w.combat.buildHash(w.entities);
    const near = [];
    for (const [x, y] of [[930, 1000], [1000, 1100], [1100, 1066], [1000, 1000], [860, 1000]]) {
      b.dmgIn = 0;
      w.combat.splash(x, y, b.z, 100, 50, null, 0, null, 0);
      const d = edgeDist(b, x, y);
      if (!close(b.dmgIn, d < 50 ? 100 * (1 - 0.8 * d / 50) : 0, 1e-9)) near.push(`${b.dmgIn.toFixed(1)} at ${d.toFixed(0)}`);
    }
    check(!near.length, `splash: a Bot Yard took ${near.join(', ')}`);
    b.dmgIn = 0;
    w.combat.splash(1000, 1000, b.z, 100, 50, null, 1, null, 0);
    check(b.dmgIn === 0, 'splash: hurt a building on the side it spares');

    const bang = (type, built) => {
      const v = arena();
      v.combat.operate = () => {};
      const s = v.spawnBuilding(type, 0, 32, 32, built);
      const pals = [dummy(v, 'trooper', 0, s.x + 70, s.y), dummy(v, 'trooper', 1, s.x - 70, s.y)];
      s.dmgIn = 1e12;
      v.step();
      const holds = Math.floor(Math.floor(BUILDING_DEFS[type].cost.alloy / 4) * built), [k] = v.wrecks; // nothing in it: nothing left of it
      check(holds ? v.wrecks.length === 1 && k.kind === 'building' && k.w === s.w && k.h === s.h && k.alloy === holds && k.full === holds : !v.wrecks.length,
        `rubble: of a ${type}, ${built} built: ${JSON.stringify(v.wrecks)}`);
      const e = events(v, 'collapse');
      check(e.length === 1 && e[0].building === type && e[0].built === built && e[0].w === s.w && !v.buildings.length && !v.byId.has(s.id), `collapse: ${JSON.stringify(e)}`);
      return pals.map(lost);
    };
    for (const type of BUILDING_TYPES) {
      const { blast } = BUILDING_DEFS[type];
      const full = bang(type, 1), part = bang(type, 0.25);
      const want = blast ? blast.damage * (1 - 0.8 * (70 - 8) / blast.splash) : 0;
      check(full.every((d) => close(d, want, 1e-6)), `blast: a dying ${type} did ${full} to a friend and an enemy 62 away, expected ${want.toFixed(1)}`);
      check(part.every((d) => close(d, want / 4, 1e-6)), `blast: a quarter-built ${type} did ${part}, expected ${(want / 4).toFixed(1)}`);
    }
    const u = arena();
    u.spawnUnit('trooper', 0, 500, 500).dmgIn = 1e12;
    u.step();
    check(u.wrecks[0].kind === 'unit', "wrecks: a unit's isn't marked as one");
  }
  console.log('fight  range, hits and splash go by the nearest edge; units before buildings; attack, attack-move, shells and Surge Shots; blasts by how finished it was; rubble');
}

// --- The base a side can start with. ---
function startingBaseChecks(check) {
  let maps = 0, furthest = 0, gunsOut = 0;
  for (const size of Object.values(MAP_SIZES)) {
    for (const seed of [1, 2, 3, 42, 1234, 99999, 31337, 4000000000]) {
      const w = new World({ seed, size, bases: [1] });
      const tag = `base, ${size} seed ${seed}:`, { map } = w;
      const c = {};
      for (const b of w.buildings) c[b.type] = (c[b.type] ?? 0) + 1;
      check(JSON.stringify(Object.entries(c).sort()) === '[["battery",1],["botYard",1],["extractor",2],["pulseTower",1],["solar",2],["spinnerPost",1]]' && w.buildings.every((b) => b.team === 1 && b.built === 1 && !b.queue.length), `${tag} has ${JSON.stringify(c)}`);
      // The turrets stand between the rest and the middle of the map, and not in the Bot Yard's doorway.
      const s1 = map.starts[1], mid = { x: map.worldW / 2, y: map.worldH / 2 }, yard = w.buildings.find((b) => b.type === 'botYard');
      const toMid = (o) => Math.sqrt((o.x - mid.x) ** 2 + (o.y - mid.y) ** 2);
      for (const b of w.buildings.filter((b) => BUILDING_DEFS[b.type].weapon)) {
        const strip = { tx: yard.tx, ty: yard.ty + 3, w: 4, h: 2 };
        check(toMid(b) < toMid(s1) - 2 * TILE && toMid(b) < toMid(yard), `${tag} its ${b.type} isn't in front of it`);
        check(edgeDist(strip, b.x, b.y) > 3 * TILE, `${tag} its ${b.type} is in the Bot Yard's doorway`);
        gunsOut = Math.max(gunsOut, Math.sqrt((b.x - s1.x) ** 2 + (b.y - s1.y) ** 2) / TILE);
      }
      const crowded = w.entities.filter((u) => w.buildings.some((b) => edgeDist(b, u.x, u.y) < 7.9)).length;
      check(crowded === 0, `${tag} ${crowded} units start inside it`);
      const [a, z] = map.starts.map((s) => s.ty * map.W + s.tx);
      for (const cls of CLASS_NAMES) {
        const g = w.grids[cls], here = g.comp[z];
        check(here >= 0 && here === g.comp[a], `${tag} cuts its own start off for ${cls}`);
        check(w.entities.every((u) => UNIT_DEFS[u.type].cls !== cls || g.compAt(u.x, u.y) === here), `${tag} walls in a ${cls} at the start`);
      }
      for (const b of w.buildings) furthest = Math.max(furthest, Math.abs(b.x - map.starts[1].x) / TILE, Math.abs(b.y - map.starts[1].y) / TILE);
      maps++;
    }
  }
  check(!new World({ seed: 1, size: 128 }).buildings.length, 'base: buildings nobody asked for');
  console.log(`bases  two Extractors, two Solar Arrays, a Battery and a Bot Yard on ${maps} maps, within ${furthest.toFixed(0)} tiles of the start, ` +
    `a Pulse Tower and a Spinner Post in front, within ${gunsOut.toFixed(0)}; nobody walled in`);
}

// --- Whole games: building, making and fighting on both sides. ---

/** Enough of a player to keep a game going: builds, helps, queues units, and attacks now and then. */
function govern(w, team, rng) {
  const mine = w.entities.filter((u) => u.team === team), sites = w.buildings.filter((b) => b.team === team);
  const prime = mine.find((u) => u.type === 'prime'), s = w.map.starts[team];
  if (prime && prime.building && rng.next() < 0.06) {
    w.submit({ type: 'move', team, ids: [prime.id], x: s.x, y: s.y }); // called away: the site waits
  } else if (prime && prime.orders.length < 2) {
    const count = (t) => sites.filter((b) => b.type === t).length;
    const left = sites.find((b) => b.built < 1);
    if (left && !prime.orders.length) w.submit({ type: 'help', team, ids: [prime.id], target: left.id });
    const type = count('extractor') < 2 ? 'extractor' : count('solar') < 2 ? 'solar' : !count('botYard') ? 'botYard' : rng.pick(BUILDING_TYPES.filter((t) => BUILDING_DEFS[t].tier === 1));
    for (let k = 0; k < 30; k++) {
      const at = w.footprintAt(type, s.x + rng.int(-9, 9) * TILE, s.y + rng.int(-9, 9) * TILE);
      if (!w.canPlace(team, type, at.tx, at.ty).ok) continue;
      w.submit({ type: 'build', team, ids: [prime.id], building: type, tx: at.tx, ty: at.ty, queue: true });
      break;
    }
  }
  for (const b of sites) {
    if (b.type !== 'botYard') continue;
    if (b.queue.length < 2) w.submit({ type: 'produce', team, ids: [b.id], unit: rng.pick(['trooper', 'chatter']), count: rng.int(1, 4) });
    else if (rng.next() < 0.1) w.submit({ type: 'produce', team, ids: [b.id], unit: b.queue[0], count: -1 });
    if (rng.next() < 0.1) w.submit({ type: 'rally', team, ids: [b.id], x: s.x + rng.int(-300, 300), y: s.y + rng.int(-300, 300) });
  }
  const army = mine.filter((u) => u.type !== 'prime' && !u.orders.length).map((u) => u.id);
  if (army.length > 8 && w.tick > 2400 && rng.next() < 0.25) {
    const foes = w.buildings.filter((b) => b.team !== team), foe = foes.length ? rng.pick(foes) : null, e = w.map.starts[1 - team];
    if (foe && rng.next() < 0.6) w.submit({ type: 'attack', team, ids: army, target: foe.id });
    w.submit({ type: 'attackMove', team, ids: army, x: foe ? foe.x : e.x, y: foe ? foe.y : e.y, queue: true });
  }
}

function gameChecks(check) {
  const TICKS = 9000, EVERY = 50;
  const play = (seed, feed, look = () => {}) => {
    const w = new World({ seed, size: 128, bases: [1] }); // smaller than anybody plays on, so that they soon meet
    const sums = [];
    while (w.tick < TICKS) {
      feed(w);
      w.step();
      look(w);
      if (w.tick % EVERY === 0) sums.push(w.checksum());
    }
    return { w, sums };
  };
  const tally = [];
  for (const seed of [9, 8]) {
    const tag = `game seed ${seed}:`;
    let errors = 0;
    const bad = (w, msg) => { if (errors++ < 5) check(false, `${tag} ${msg} at tick ${w.tick}`); };
    const seen = { site: 0, built: 0, produced: 0, collapse: 0, death: 0 };
    const last = new Map(); // id -> where it last got somewhere
    const rng = new Rng(seed);
    const A = play(seed, (w) => { if (w.tick % 40 === 0) for (const t of [0, 1]) govern(w, t, rng); }, (w) => {
      for (const e of w.events) if (e.type in seen) seen[e.type]++;
      for (const e of w.econ) if (!(e.alloy >= 0 && e.power >= 0 && e.alloy <= e.alloyMax && e.power <= e.powerMax && e.alloyShare > 0 && e.alloyShare <= 1)) bad(w, `stock out of bounds: ${JSON.stringify(e)}`);
      for (const b of w.buildings) {
        const def = BUILDING_DEFS[b.type];
        if (b.dead || !(b.hp > 0 && b.hp <= def.hp) || !(b.built >= 0 && b.built <= 1) || !(b.progress >= 0 && b.progress <= 1) || w.byId.get(b.id) !== b) bad(w, `${b.type} #${b.id} has odd figures`);
      }
      for (const u of w.entities) {
        if (!w.grids[UNIT_DEFS[u.type].cls].okAt(u.x, u.y)) bad(w, `${u.type} #${u.id} is somewhere it can't be`);
        const on = u.building && w.byId.get(u.building);
        // Assisting with an empty queue is still a job; anything else has to need doing (or have just been done).
        if (u.building && (!on || on.team !== u.team || !u.task || (u.task === 'build' && on.built >= 1))) bad(w, `${u.type} #${u.id} is working on nothing`);
        if (!u.building && !u.wreck && u.task) bad(w, `${u.type} #${u.id} is busy with a ${u.task} nowhere`);
        // Under way but going nowhere for a minute, and not fighting or working?
        const l = last.get(u.id);
        if (!l || !u.orders.length || u.halt || u.building || (u.x - l.x) ** 2 + (u.y - l.y) ** 2 > 40 * 40) last.set(u.id, { x: u.x, y: u.y, tick: w.tick });
        else if (w.tick - l.tick === 1200) bad(w, `${u.type} #${u.id} has been stuck for a minute at ${u.x.toFixed(0)}, ${u.y.toFixed(0)} on a ${u.orders[0].kind} order`);
      }
      if (w.tick % 500 === 0 && gridTrouble(w)) bad(w, 'the grids disagree with the buildings');
    });
    check(seen.site > 15 && seen.built > 10 && seen.produced > 15 && seen.collapse > 3 && seen.death > 20, `${tag} not much of a game: ${JSON.stringify(seen)}`);
    const log = JSON.parse(JSON.stringify(A.w.commandLog));
    const again = (entries) => play(seed, (w) => { if (w.tick === 0) for (const e of entries) w.schedule(e.tick, e.cmd); });
    const B = again(log);
    const diff = A.sums.findIndex((s, i) => s !== B.sums[i]);
    check(diff < 0, `${tag} the replay went another way by tick ${(diff + 1) * EVERY}`);
    const kinds = [...new Set(log.map((e) => e.cmd.type))].sort();
    check(kinds.join() === 'attack,attackMove,build,help,move,produce,rally', `${tag} only covered ${kinds}`);
    // Control: leaving out any one kind of command has to show.
    for (const kind of ['build', 'produce', 'rally', 'help']) {
      const at = log.findIndex((e) => e.cmd.type === kind);
      const C = again(log.filter((_, i) => i !== at));
      // At any point, not only at the end: a rally point may be moved again before anybody comes out.
      check(C.sums.some((sum, i) => sum !== A.sums[i]), `${tag} dropping a ${kind} command changed nothing`);
    }
    tally.push(`${log.length} commands, ${seen.built} built, ${seen.produced} bots, ${seen.collapse} buildings and ${seen.death} units lost, final ${A.sums[A.sums.length - 1].toString(16)}`);
  }
  console.log(`games  ${TICKS / TICK_RATE} s each, replayed to the same ${TICKS / EVERY} checksums: ${tally.join('; ')}`);

  // Both sides doing the same things do equally well.
  {
    const map = madeMap(64, () => 60, { deposits: [spot(10, 32, { richness: 1 }), spot(50, 32, { richness: 1 })] });
    const w = new World({ seed: 1, startingForces: false, map, combat: false });
    const ids = [0, 1].map((team) => w.spawnUnit('prime', team, (12 + team * 40) * TILE, 30 * TILE, EAST).id);
    const plan = [['extractor', 9, 31], ['botYard', 13, 24], ['solar', 17, 24], ['silo', 11, 24], ['battery', 17, 26], ['solar', 13, 22]];
    for (const team of [0, 1]) for (const [building, tx, ty] of plan) w.submit({ type: 'build', team, ids: [ids[team]], building, tx: tx + team * 40, ty, queue: true });
    let apart = 0;
    run(w, 5000, () => {
      if (w.tick === 700) for (const team of [0, 1]) w.submit({ type: 'produce', team, ids: w.buildings.filter((b) => b.team === team).map((b) => b.id), unit: 'chatter', count: 6 });
      if (JSON.stringify(w.econ[0]) !== JSON.stringify(w.econ[1])) apart ||= w.tick;
    });
    const made = [0, 1].map((team) => `${w.buildings.filter((b) => b.team === team && b.built === 1).length}+${w.entities.filter((u) => u.team === team).length}`);
    check(apart === 0 && made[0] === made[1] && made[0] === '6+7', `mirror: the same orders gave different economies from tick ${apart}: ${made}`);
    console.log(`mirror both sides built the same base and army with the same stock every tick (${made[0]} buildings and units)`);
  }
}

// --- Speed. Reported, not gated. ---
function speedChecks(check) {
  const w = new World({ seed: 42, size: MAP_SIZES.medium, startingForces: false, bases: [0, 1] });
  const m = w.map, rng = new Rng(3), [s0, s1] = m.starts;
  const TYPES = ['trooper', 'anvil', 'chatter', 'riveter', 'stovepipe', 'trooper', 'gadfly', 'anvil', 'highball', 'drumroll'];
  // Thirty buildings a side, round the middle where the fighting is.
  for (const team of [0, 1]) {
    for (let k = 0; k < 4000 && w.buildings.filter((b) => b.team === team).length < 30; k++) {
      const type = rng.pick(['solar', 'battery', 'silo', 'botYard', 'solar']);
      const tx = Math.round(m.W / 2 + (team ? 1 : -1) * rng.int(6, 24)), ty = Math.round(m.H / 2 + rng.int(-22, 22));
      if (w.canPlace(team, type, tx, ty).ok) w.spawnBuilding(type, team, tx, ty);
    }
  }
  for (const b of w.buildings) b.hp = FOREVER;
  const placed = w.buildings.length;
  for (const team of [0, 1]) {
    for (let k = 0, n = 0; n < 100 && k < 4000; k++) {
      const type = TYPES[n % 10], x = m.worldW / 2 + (team ? 1 : -1) * rng.int(80, 900), y = m.worldH / 2 + rng.int(-700, 700);
      if (!w.grids[UNIT_DEFS[type].cls].roomAt(x, y, 8)) continue;
      w.spawnUnit(type, team, x, y).hp = FOREVER;
      n++;
    }
  }
  const goal = (team) => (team ? s0 : s1);
  for (const team of [0, 1]) {
    w.submit({ type: 'attackMove', team, ids: w.entities.filter((u) => u.team === team).map((u) => u.id), x: goal(team).x, y: goal(team).y });
    for (const b of w.buildings.filter((b) => b.team === team && b.type === 'botYard')) w.submit({ type: 'produce', team, ids: [b.id], unit: 'trooper', count: 1 });
  }
  run(w, 100);
  const TICKS = 1000;
  let total = 0, worst = 0, hits = 0;
  for (let k = 0; k < TICKS; k++) {
    const t = performance.now();
    w.step();
    const ms = performance.now() - t;
    total += ms;
    worst = Math.max(worst, ms);
    hits += w.events.filter((e) => e.type === 'hit' && e.what === 'building').length;
  }
  check(placed === 60 && w.entities.length >= 200 && hits > 50, `speed: ${placed} buildings, ${w.entities.length} units, ${hits} hits on buildings`);

  // The tick a building goes up, or comes down, with everybody under way.
  const change = (size) => {
    const v = new World({ seed: 42, size, combat: false });
    for (let k = 0; k < 160; k++) {
      const s = v.map.starts[k & 1];
      v.spawnUnit(TYPES[k % 10], k & 1, s.x + (k % 13) * 12 - 80, s.y + (k % 11) * 12 - 60);
    }
    for (let g = 0; g < 12; g++) {
      const ids = v.entities.filter((u, k) => k % 12 === g).map((u) => u.id);
      for (const team of [0, 1]) v.submit({ type: 'move', team, ids, x: v.map.worldW * (0.3 + 0.03 * g), y: v.map.worldH * (0.7 - 0.03 * g) });
    }
    run(v, 100);
    let most = 0, sum = 0, n = 0;
    for (let k = 0; k < 40; k++) {
      const at = placeNear(v, 'silo', Math.round(v.map.W / 2) + (k % 7) * 4 - 12, Math.round(v.map.H / 2) + (k % 5) * 4 - 8);
      const t = performance.now();
      if (k % 2 && v.buildings.length) {
        const b = v.buildings[0];
        b.dead = true;
        v.plots.clear([b]);
      } else {
        v.spawnBuilding('silo', 0, at.tx, at.ty);
      }
      v.step();
      const ms = performance.now() - t;
      most = Math.max(most, ms);
      sum += ms;
      n++;
      run(v, 30);
    }
    return `${(sum / n).toFixed(1)} ms (worst ${most.toFixed(1)})`;
  };
  console.log(`perf   ${w.entities.length} units fighting among ${placed} buildings: ${(total / TICKS).toFixed(3)} ms/tick avg, worst tick ${worst.toFixed(2)}; ` +
    `the tick a building goes up or comes down: medium ${change(MAP_SIZES.medium)}, large ${change(MAP_SIZES.large)}`);
}
