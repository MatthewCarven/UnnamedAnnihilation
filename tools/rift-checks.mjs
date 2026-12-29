// Checks for Isotope, run by headless.mjs: Rift vents changing hands and what they pay, the
// Isotope Tap, the Synthesizer and the Vault, the Crucible, the giants it makes, and whole games
// with all of it going on.

import { World } from '../game/src/sim/world.js';
import { MAP_SIZES, TILE, TICK_RATE } from '../game/src/sim/constants.js';
import { UNIT_DEFS, BUILDING_DEFS, RIFT, START_ROOM, SYNTH_LEAVES, WIDEST } from '../game/src/sim/defs.js';
import { Rng } from '../game/src/sim/rng.js';
import { madeMap, arena, dummy, lost, run, FOREVER } from './combat-checks.mjs';
import { gridTrouble, placeNear } from './base-checks.mjs';
import { apart, close, events, headStart, play, spot, tough, until, WIDE } from './t1-checks.mjs';

const TAKES = 10 * TICK_RATE; // ticks alone at a vent to take it
const NEAR = 192;
const TAP = BUILDING_DEFS.isotopeTap, SYNTH = BUILDING_DEFS.synthesizer, GIANTS = ['steeplejack', 'carousel'];
/** One vent on whole tiles at (30, 30), and one on the corner of four at (60, 30), as the middle one is. */
const VENTS = madeMap(128, () => 60, { rifts: [spot(30, 30), spot(59.5, 29.5)] });

export function riftChecks(check) {
  holdChecks(check);
  tapChecks(check);
  makerChecks(check);
  crucibleChecks(check);
  walkChecks(check);
  armChecks(check);
  fogChecks(check);
  gameChecks(check);
  speedChecks(check);
}

// --- Taking a vent, losing it, and what it pays. ---
function holdChecks(check) {
  const fresh = () => {
    const w = arena(VENTS), r = w.rifts.list[0];
    return { w, r, at: (type, team, dx, dy = 0) => dummy(w, type, team, r.x + dx, r.y + dy) };
  };
  check(RIFT.radius === NEAR && RIFT.time * TICK_RATE === TAKES, 'hold: not the circle and time the rules give');
  // To the tick, by anybody at all, just inside the circle; and not from just outside it.
  for (const type of ['trooper', 'builderBot', 'gadfly', 'carousel']) {
    const { w, r, at } = fresh();
    at(type, 0, NEAR - 1);
    run(w, TAKES - 1);
    check(r.holder === -1 && r.by === 0 && r.progress === TAKES - 1, `hold: a ${type} has it at ${r.progress}`);
    check(w.econ[0].isotope === 0, 'hold: it paid before it was taken');
    run(w, 1);
    const [e] = events(w, 'taken');
    check(r.holder === 0 && e && e.team === 0 && e.from === -1 && e.x === r.x, `hold: a ${type} hasn't taken it: ${JSON.stringify(e)}`);
  }
  {
    const { w, r, at } = fresh();
    at('trooper', 0, NEAR + 1);
    w.spawnBuilding('silo', 0, 31, 29); // and buildings don't count
    run(w, TAKES * 2);
    check(r.holder === -1 && r.progress === 0, 'hold: taken from outside, or by a building');
  }
  // It pays from the tick after, stays when they leave, and what they had got towards one runs back.
  {
    const { w, r, at } = fresh(), e = w.econ[0], u = at('trooper', 0, 50);
    run(w, TAKES);
    const had = e.isotope;
    run(w, 40);
    check(close(e.isotope - had, 2 * RIFT.makes) && close(e.isotopeIn, RIFT.makes) && close(w.tally[0].isotope, e.isotope), `hold: ${e.isotope - had} Isotope in 2 s`);
    u.x += 2000;
    run(w, 100);
    check(r.holder === 0 && close(e.isotopeIn, RIFT.makes), 'hold: lost by leaving');
    const foe = at('chatter', 1, -100);
    run(w, 1);
    check(!r.quiet && r.by === 1 && w.rifts.pays(r) === 0, 'hold: pays with an enemy there');
    run(w, 79);
    check(r.progress === 80, `hold: ${r.progress} ticks towards taking it off somebody`);
    foe.x -= 2000;
    run(w, 30);
    check(r.progress === 50 && r.by === 1 && r.quiet && close(e.isotopeIn, RIFT.makes), `hold: runs back to ${r.progress}, paying ${e.isotopeIn}`);
    run(w, 50);
    check(r.progress === 0 && r.by === -1, 'hold: never runs out');
  }
  // Both there: nobody gets on with it, and nobody is paid. When one side goes, the other carries on.
  {
    const { w, r, at } = fresh(), a = at('trooper', 0, 50), b = at('trooper', 1, -50);
    b.x -= 2000;
    run(w, 60);
    b.x += 2000;
    run(w, 200);
    check(r.crowded && r.by === 0 && r.progress === 60, `hold: with both there it went to ${r.progress}`);
    b.dmgIn = 1e12; // and the dead don't count
    run(w, TAKES - 60 + 1);
    check(r.holder === 0, `hold: with the other one dead it's at ${r.progress}`);
    b.x = r.x;
    at('trooper', 1, 0, 80);
    run(w, 300);
    check(r.holder === 0 && !r.quiet && w.econ[0].isotopeIn === 0 && r.progress === 0, `hold: with both there: held by ${r.holder}, ${w.econ[0].isotopeIn} a second`);
    a.dmgIn = 1e12;
    let gone = 0;
    const took = until(w, 400, () => r.holder === 1, () => (gone += events(w, 'taken').length));
    check(took === TAKES + 1 || took === TAKES, `hold: taken off them in ${took} ticks`);
    check(gone === 1 && events(w, 'taken')[0].from === 0 && w.econ[0].isotopeIn === 0, 'hold: no word of who lost it');
    // One side starts over when another had begun.
    const { w: v, r: s, at: put } = fresh(), first = put('trooper', 0, 0);
    run(v, 150);
    first.x += 2000;
    put('trooper', 1, 0);
    run(v, 1);
    check(s.by === 1 && s.progress === 1, `hold: the next one there starts at ${s.progress}`);
  }
  console.log(`hold   ${TAKES} ticks alone within ${NEAR} takes a vent, for good; an enemy there stops it paying; both there and nothing moves; ${RIFT.makes} Isotope a second`);
}

// --- Isotope Taps. ---
function tapChecks(check) {
  const paid = [];
  for (const [k, tx, ty] of [[0, 29, 29], [1, 58, 28]]) {
    const w = arena(VENTS), r = w.rifts.list[k], e = w.econ[0], u = w.spawnUnit('advancedBot', 0, r.x - 120, r.y);
    check(!w.canPlace(0, 'isotopeTap', tx, ty).ok && /Take the Rift vent/.test(w.canPlace(0, 'isotopeTap', tx, ty).why), 'tap: may go on a vent nobody holds');
    run(w, TAKES);
    // Anywhere that covers the whole vent will do, and nothing else.
    let fits = 0;
    for (let y = 20; y < 40; y++) for (let x = 20; x < 70; x++) if (w.canPlace(0, 'isotopeTap', x, y).ok) fits++;
    check(fits === (k ? 4 : 9), `tap: ${fits} places for it on vent ${k}`);
    check(!w.canPlace(1, 'isotopeTap', tx, ty).ok && !w.canPlace(0, 'solar', tx, ty).ok, "tap: on a vent the other side holds, or something else on one");
    const at = w.footprintAt('isotopeTap', r.x + 70, r.y - 40, 0);
    check(w.canPlace(0, 'isotopeTap', at.tx, at.ty).ok && Math.abs(at.tx + 1.5 - r.x / TILE) <= 0.5 && Math.abs(at.ty + 1.5 - r.y / TILE) <= 0.5, `tap: the pointer near a vent finds ${JSON.stringify(at)}`);
    w.submit({ type: 'build', team: 0, ids: [u.id], building: 'isotopeTap', tx, ty });
    let early = 0;
    const up = until(w, 3000, () => events(w, 'built').length > 0, () => {
      Object.assign(e, { alloy: 1000, power: 1000 });
      if (w.buildings[0]?.built < 1 && e.isotopeIn > RIFT.makes) early++;
    });
    run(w, 1);
    const tap = w.buildings[0];
    check(up > 0 && !early && close(e.isotopeIn, RIFT.makes + TAP.makes.isotope), `tap: ${e.isotopeIn} a second with one, ${early} ticks too soon`);
    paid.push(e.isotopeIn);
    check(w.rifts.tapOn(r) === tap, "tap: the vent doesn't know of it");
    // Whoever takes the vent gets nothing out of an enemy's Tap, and can't put his own there until it's gone.
    u.dmgIn = 1e12;
    const thief = tough(w, 'prime', 1, r.x + 100, r.y);
    thief.hold = true;
    thief.cool = FOREVER;
    tap.hp = FOREVER;
    until(w, 400, () => r.holder === 1);
    run(w, 1);
    check(r.holder === 1 && e.isotopeIn === 0 && close(w.econ[1].isotopeIn, RIFT.makes), `tap: lost, it pays ${e.isotopeIn} and ${w.econ[1].isotopeIn}`);
    check(!w.canPlace(1, 'isotopeTap', tx, ty).ok, 'tap: two on one vent');
    tap.hp = 1;
    tap.dmgIn = 1e12;
    run(w, 1);
    check(w.canPlace(1, 'isotopeTap', tx, ty).ok, 'tap: with the old one gone there is no room for another');
  }
  // Lost on the way there: he doesn't begin.
  const w = arena(VENTS), r = w.rifts.list[0], u = w.spawnUnit('advancedBot', 0, r.x - 1500 + 700, r.y);
  r.holder = 0;
  w.submit({ type: 'build', team: 0, ids: [u.id], building: 'isotopeTap', tx: 29, ty: 29 });
  run(w, 5);
  check(u.orders.length === 1, 'tap: the order was refused');
  r.holder = 1;
  run(w, 900);
  check(!w.buildings.length && !u.orders.length, `tap: begun on somebody else's vent: ${w.buildings.length}, ${JSON.stringify(u.orders[0]?.kind)}`);
  console.log(`tap    on a vent you hold, covering all of it, 9 places on a small one and 4 on the big one; ${paid.join(' and ')} Isotope a second; nothing once the vent is lost`);
}

// --- Synthesizers and Vaults. ---
function makerChecks(check) {
  const w = arena(WIDE), e = w.econ[0], worth = SYNTH.turns.isotope / SYNTH.turns.power, floor = SYNTH_LEAVES * START_ROOM.power;
  w.spawnBuilding('synthesizer', 0, 10, 10);
  w.spawnBuilding('synthesizer', 0, 20, 10);
  w.spawnBuilding('synthesizer', 0, 30, 10, 0.5);
  e.power = 1500;
  e.isotope = 0;
  run(w, 20);
  check(close(e.power, 1500 - 2 * SYNTH.turns.power) && close(e.isotope, 2 * SYNTH.turns.isotope), `synth: in a second two took ${1500 - e.power} Power and made ${e.isotope}`);
  check(close(e.powerOut, 180) && close(e.synthOut, 180) && close(e.isotopeIn, 1), `synth: says ${e.powerOut} out and ${e.isotopeIn} in`);
  run(w, 400);
  check(close(e.power, floor) && close(e.isotope, (1500 - floor) * worth) && e.synthOut === 0, `synth: left ${e.power} Power, having made ${e.isotope}`);
  // What there is no other use for, and no more: a job is as fast with them as without.
  const pace = (synths) => {
    const v = arena(WIDE), yard = v.spawnBuilding('heavyYard', 0, 40, 40);
    for (let k = 0; k < synths; k++) v.spawnBuilding('synthesizer', 0, 10 + 5 * k, 10);
    for (let k = 0; k < 6; k++) v.spawnBuilding('solar', 0, 10 + 3 * k, 20);
    v.submit({ type: 'produce', team: 0, ids: [yard.id], unit: 'slab', count: 9 });
    const f = v.econ[0];
    f.alloy = f.alloyMax;
    f.power = floor;
    run(v, 1200, () => (f.alloy = f.alloyMax));
    return v.tally[0].made + yard.progress;
  };
  const alone = pace(0), beside = pace(3);
  check(alone > 0.5 && close(alone, beside, 1e-9), `synth: ${alone.toFixed(3)} Slabs without them, ${beside.toFixed(3)} with`);
  // Full up, they stop, and take only what fits.
  e.power = 1500;
  e.isotope = START_ROOM.isotope - 0.1;
  run(w, 30);
  check(e.isotope === START_ROOM.isotope && close(e.power, 1500 - 0.1 / worth, 1e-6), `synth: with room for 0.1 it took ${1500 - e.power}`);
  switchChecks(check);
  // A Vault: room for all three, and the neighbour's bonus of a Silo.
  const v = arena(madeMap(64, () => 60, { deposits: [spot(20, 20, { richness: 1 })] })), f = v.econ[0], dig = v.spawnBuilding('extractor', 0, 19, 19);
  run(v, 1);
  const before = f.alloyIn, vault = v.spawnBuilding('vault', 0, 21, 19), { stores } = BUILDING_DEFS.vault;
  run(v, 1);
  check(['alloy', 'power', 'isotope'].every((k) => stores[k] > 0 && f[`${k}Max`] === START_ROOM[k] + stores[k]), `vault: room for ${f.alloyMax}, ${f.powerMax} and ${f.isotopeMax}`);
  check(f.alloyIn > before && dig.links.length === 1, 'vault: does nothing for the Extractor beside it');
  f.isotope = f.isotopeMax;
  vault.dmgIn = 1e12;
  run(v, 1);
  check(f.isotope === START_ROOM.isotope && f.isotopeMax === START_ROOM.isotope, `vault: ${f.isotope} left of it all`);
  console.log(`make   a Synthesizer: ${SYNTH.turns.power} Power into ${SYNTH.turns.isotope} Isotope a second, from what's above ${floor} of ${START_ROOM.power}, slowing nobody (${alone.toFixed(2)} Slabs, with three beside it or none); a Vault holds ${stores.alloy}, ${stores.power} and ${stores.isotope}`);
}

/** Synthesizers switched off, some or all, and on again; and only by whoever they belong to. */
function switchChecks(check) {
  const w = arena(WIDE), e = w.econ[0], [a, b, c] = [10, 20, 30].map((x) => w.spawnBuilding('synthesizer', 0, x, 10)), yard = w.spawnBuilding('botYard', 0, 40, 40);
  const flip = (ids, on, team = 0) => w.submit({ type: 'switch', team, ids, on });
  const second = () => { // Power taken and Isotope made in one
    Object.assign(e, { power: e.powerMax, isotope: 0 });
    run(w, 20);
    return [e.powerMax - e.power, e.isotope];
  };
  const { power, isotope } = SYNTH.turns, all = [a, b, c].map((x) => x.id), took = (n) => { const [p, i] = second(); return close(p, n * power, 1e-6) && close(i, n * isotope, 1e-6) && close(e.synthMost, n * power); };
  check(took(3), 'switch: three took something else than three do');
  const before = w.checksum();
  flip(all, false, 1);
  w.step();
  check(!a.off && !b.off && !c.off, 'switch: the enemy could switch them off');
  flip([a.id, yard.id], false);
  w.step();
  check(a.off && !b.off && yard.off === undefined && took(2), 'switch: with one of three off, not two at work');
  flip(all, false);
  w.step();
  check(took(0) && e.synthOut === 0 && e.powerOut === 0 && e.isotopeIn === 0, `switch: all off, and ${JSON.stringify(second())} went through them`);
  flip(all, true);
  w.step();
  check(took(3) && w.checksum() !== before, 'switch: they won\'t go on again');
  check(!w.submit({ type: 'switch', team: 0, ids: all }) && !w.submit({ type: 'switch', team: 0, ids: all, on: 1 }), 'switch: takes an order that says neither on nor off');
  // The store fills up with them off, and stops at half with them on.
  const fill = (on) => {
    const v = arena(WIDE), f = v.econ[0], s = [10, 20, 30].map((x) => v.spawnBuilding('synthesizer', 0, x, 10).id);
    for (let k = 0; k < 4; k++) v.spawnBuilding('solar', 0, 10 + 3 * k, 20);
    v.submit({ type: 'switch', team: 0, ids: s, on });
    f.power = SYNTH_LEAVES * f.powerMax;
    run(v, 2400);
    return f.power / v.econ[0].powerMax;
  };
  const [full, half] = [fill(false), fill(true)];
  check(full === 1 && half < SYNTH_LEAVES + 0.02, `switch: the store at ${full} with them off, ${half} with them on`);
  console.log(`switch Synthesizers go off and on one by one or together; after two minutes the store is ${Math.round(full * 100)}% full with them off, ${Math.round(half * 100)}% with them on`);
}

// --- The Crucible. ---
function crucibleChecks(check) {
  const times = [], { builds, workRate, exit } = BUILDING_DEFS.crucible;
  check(JSON.stringify(builds) === JSON.stringify([...GIANTS, 'groundswell']), `crucible: makes ${builds}`);
  for (const unit of builds) {
    const def = UNIT_DEFS[unit], w = arena(WIDE), e = w.econ[0], yard = w.spawnBuilding('crucible', 0, 40, 40), rally = { x: 1500, y: 2100 };
    w.submit({ type: 'rally', team: 0, ids: [yard.id], ...rally });
    w.submit({ type: 'produce', team: 0, ids: [yard.id], unit, count: 2 });
    // Without Isotope nothing happens, and nothing is spent on it.
    Object.assign(e, { alloy: 1500, power: 1500 });
    run(w, 100);
    check(yard.progress === 0 && e.alloy === 1500 && e.power === 1500 && e.isotopeShare === 0 && close(e.isotopeOut, (def.cost.isotope * workRate) / def.work), `crucible: without Isotope a ${unit} is at ${yard.progress}, and ${e.isotopeOut} wanted`);
    let spent = 0;
    e.isotope = 1000;
    const took = until(w, 5000, () => events(w, 'produced').length > 0, () => {
      Object.assign(e, { alloy: 1500, power: 1500 });
      spent = 1000 - e.isotope;
    });
    const secs = took / TICK_RATE, want = def.work / workRate, u = w.entities[0];
    check(close(secs, want, 0.2) && close(spent, def.cost.isotope, 0.6), `crucible: a ${unit} took ${secs} s and ${spent.toFixed(1)} Isotope, expected ${want.toFixed(1)} and ${def.cost.isotope}`);
    check(u.y - (yard.ty + yard.h) * TILE >= def.radius && w.plots.strips[Math.floor(u.y / TILE) * w.map.W + Math.floor(u.x / TILE)], `crucible: it came out at ${u.x}, ${u.y}`);
    // The second waits until there is room, and stops beside the first, not on it.
    const again = until(w, 6000, () => w.entities.length === 2 && w.entities.every((o) => !o.orders.length), () => Object.assign(e, { alloy: 1500, power: 1500, isotope: 1000 }));
    const [a, b] = w.entities;
    check(again > 0 && apart(a, rally) < 80 && b && apart(a, b) > def.radius * 2 - 2, `crucible: the two of them stand ${b && apart(a, b).toFixed(0)} apart, ${apart(a, rally).toFixed(0)} from where they were sent`);
    times.push(`${def.name} ${secs.toFixed(0)} s`);
  }
  // Short of Isotope alone, it goes at the pace of that, and takes Alloy and Power at that pace too.
  const w = arena(VENTS), e = w.econ[0], yard = w.spawnBuilding('crucible', 0, 40, 40);
  w.rifts.list[0].holder = 0;
  w.submit({ type: 'produce', team: 0, ids: [yard.id], unit: 'steeplejack', count: 1 });
  run(w, 400, () => Object.assign(e, { alloy: 1500, power: 1500 }));
  check(close(yard.progress, (400 * RIFT.makes) / TICK_RATE / UNIT_DEFS.steeplejack.cost.isotope, 1e-3), `crucible: on one vent it is at ${yard.progress} after 20 s`);
  // Repairs take none.
  const v = arena(WIDE), g = v.spawnUnit('steeplejack', 0, 1000, 1000), m = v.spawnUnit('builderBot', 0, 1060, 1000);
  g.hp /= 2;
  v.submit({ type: 'help', team: 0, ids: [m.id], target: g.id });
  const was = g.hp;
  v.econ[0].isotope = 100;
  run(v, 200, () => Object.assign(v.econ[0], { alloy: 1500, power: 1500 }));
  check(g.hp > was && v.econ[0].isotope === 100, 'crucible: repairing a giant takes Isotope');
  check(exit.h * TILE > WIDEST * 2, 'crucible: a giant is longer than its way out');
  console.log(`giants ${times.join(', ')} out of a Crucible; none without Isotope, and at the pace of it when that's short; two at one rally point stand side by side`);
}

// --- Where giants go that others can't. ---
function walkChecks(check) {
  // Straight over a wall right across the map that keeps everybody else out, and without shooting at it.
  const wall = (type) => {
    const w = arena(), u = w.spawnUnit(type, 0, 700, 1024);
    for (let ty = 0; ty < 64; ty++) w.spawnBuilding('barricade', 1, 32, ty);
    w.submit({ type: 'move', team: 0, ids: [u.id], x: 1400, y: 1024 });
    until(w, 700, () => !u.orders.length); // with nothing to do they would start on the wall
    return { w, u };
  };
  for (const type of GIANTS) {
    const { w, u } = wall(type);
    check(apart(u, { x: 1400, y: 1024 }) < 12 && w.buildings.length === 64, `walk: a ${type} got to ${u.x.toFixed(0)}, ${u.y.toFixed(0)} over a wall`);
    check(!gridTrouble(w), 'walk: the grids disagree with the buildings');
  }
  const { u: bot } = wall('trooper');
  check(bot.x < 32 * TILE, `walk: a Trooper got through a wall to ${bot.x.toFixed(0)}`);
  // Up a slope of 1.4 that stops bots, and not up a sheer cliff.
  for (const [rise, up] of [[45, true], [70, false]]) {
    const hill = madeMap(64, (x) => 40 + Math.min(4, Math.max(0, x - 30)) * rise);
    for (const [type, may] of [['steeplejack', up], ['trooper', false]]) {
      const w = arena(hill), u = w.spawnUnit(type, 0, 700, 1024);
      w.submit({ type: 'move', team: 0, ids: [u.id], x: 1400, y: 1024 });
      run(w, 900);
      check((u.x > 1300) === may, `walk: a ${type} on a slope of ${(rise / TILE).toFixed(1)} got to ${u.x.toFixed(0)}`);
    }
  }
  // In a group: they walk in front, and the others stand no further apart than they would without.
  const spread = (giants) => {
    const w = arena(WIDE), small = [], big = [];
    for (let k = 0; k < 9; k++) small.push(w.spawnUnit('trooper', 0, 1000 + (k % 3) * 30, 2000 + Math.floor(k / 3) * 30));
    for (let k = 0; k < giants; k++) big.push(w.spawnUnit(GIANTS[k % 2], 0, 900, 1900 + k * 70));
    w.submit({ type: 'move', team: 0, ids: [...small, ...big].map((u) => u.id), x: 2400, y: 2040 });
    until(w, 2400, () => w.entities.every((u) => !u.orders.length));
    const mean = (list, key) => list.reduce((s, u) => s + u[key], 0) / list.length;
    let wide = 0;
    for (const a of small) for (const b of small) wide = Math.max(wide, apart(a, b));
    let hits = 0;
    for (const a of w.entities) for (const b of w.entities) if (a.id < b.id && apart(a, b) < UNIT_DEFS[a.type].radius + UNIT_DEFS[b.type].radius - 1) hits++;
    return { wide, front: big.length ? mean(big, 'x') - mean(small, 'x') : 0, hits };
  };
  const mixed = spread(3), without = spread(0);
  check(mixed.wide < without.wide * 1.3 && mixed.front > 40 && !mixed.hits, `walk: with three giants nine Troopers stand ${mixed.wide.toFixed(0)} across (${without.wide.toFixed(0)} without), ${mixed.front.toFixed(0)} behind them, ${mixed.hits} on top of each other`);
  // Under fire a giant isn't stopped by a wall it has been told to cross, and shells reach all of it.
  const w = arena(WIDE), g = dummy(w, 'steeplejack', 1, 1000, 1000), gun = w.spawnUnit('stovepipe', 0, 1290, 1000);
  gun.hold = true;
  until(w, 400, () => lost(g) > 0);
  check(lost(g) > 0, 'walk: a Stovepipe never hits a giant');
  console.log(`walk   over a wall, up a slope of 1.4 and no steeper; three with nine Troopers go ${mixed.front.toFixed(0)} in front, and the nine stand ${mixed.wide.toFixed(0)} across, ${without.wide.toFixed(0)} without them`);
}

// --- Two arms. ---
function armChecks(check) {
  const told = [];
  for (const type of GIANTS) {
    const def = UNIT_DEFS[type], wp = def.weapon;
    const w = arena(WIDE), u = w.spawnUnit(type, 0, 1000, 2000, 0), foe = dummy(w, 'slab', 1, 1000 + wp.range - 60, 2000);
    const sides = [];
    w.econ[0].power = FOREVER;
    until(w, 1500, () => sides.length >= 40, () => {
      w.econ[0].power = w.econ[0].powerMax;
      for (const e of events(w, 'shot')) {
        if (e.id !== u.id) continue;
        sides.push(Math.sign(e.y - u.y));
        const out = Math.abs(e.y - u.y); // a little in from the arm: it points inwards
        check(out > wp.arms - 8 && out < wp.arms + 1 && e.x > u.x + 20, `arms: a ${type} fired from ${(e.x - u.x).toFixed(0)}, ${(e.y - u.y).toFixed(0)}`);
      }
    });
    check(sides.length >= 40 && sides.every((s, k) => !k || s === -sides[k - 1]), `arms: a ${type} fired ${sides.slice(0, 12)}`);
    // And they come together on what it aims at: near all of it hits, as far off as this.
    const before = lost(foe);
    run(w, 200, () => (w.econ[0].power = w.econ[0].powerMax));
    const rate = (lost(foe) - before) / 10;
    check(rate > 0.55 * wp.perSecond && rate <= 1.25 * wp.perSecond, `arms: a ${type} did ${rate.toFixed(0)} a second to a Slab, ${wp.perSecond.toFixed(0)} on paper`);
    // Close up, too, where the shots cross over sharply.
    const v = arena(WIDE), near = dummy(v, 'slab', 1, 1055, 2000);
    v.spawnUnit(type, 0, 1000, 2000, 0);
    run(v, 200, () => (v.econ[0].power = v.econ[0].powerMax));
    check(lost(near) > wp.perSecond * 3, `arms: a ${type} did ${lost(near).toFixed(0)} to something right in front of it`);
    told.push(`${def.name} ${rate.toFixed(0)} of ${wp.perSecond.toFixed(0)} a second`);
  }
  console.log(`arms   left and right in turn, and both hit what they aim at: ${told.join(', ')}`);
}

// --- Who knows what. ---
function fogChecks(check) {
  const w = new World({ seed: 1, startingForces: false, map: VENTS, fog: true }), r = w.rifts.list[0];
  const thief = dummy(w, 'trooper', 1, r.x, r.y);
  dummy(w, 'trooper', 0, 3500, 3500);
  run(w, 100);
  const seen = (team) => w.known(team).rifts.list[0];
  check(seen(1).progress === 100 && seen(0).progress === 0 && seen(0).by === -1 && seen(0).quiet && r.by === 1, `fog: they know of ${seen(0).progress} and ${seen(1).progress}`);
  let news = 0;
  until(w, 200, () => r.holder === 1, () => (news += w.known(0).events.filter((e) => e.type === 'taken').length));
  check(news === 1 && seen(0).holder === 1 && w.known(0).rifts.pays(seen(0)) === RIFT.makes, `fog: heard of it ${news} times, held by ${seen(0).holder}`);
  // Its holder knows at once that something is wrong there, however far off he is.
  thief.x = 3000;
  run(w, 2);
  const mine = dummy(w, 'trooper', 0, r.x, r.y);
  run(w, 50);
  check(seen(1).progress > 40 && !seen(1).quiet && seen(1).by === 0, 'fog: the holder is told nothing');
  mine.x = 3500;
  // An enemy Tap out of sight isn't given away, and doesn't get in the way of the check for placing one.
  check(w.known(0).rifts.at(VENTS.rifts[1]).id === 1, "fog: a vent isn't found by its place");
  console.log("fog    everybody knows who holds a vent; how far somebody has got with one, only whoever sees it or holds it");
}

// --- Whole games with it all. ---
/** What \`play\` in t1-checks.mjs does, and on top of it squads for the vents, and somebody for the buildings. */
function playOn(w, team, rng) {
  play(w, team, rng);
  const own = w.buildings.filter((b) => b.team === team), s = w.map.starts[team], submit = (cmd) => w.submit({ team, ...cmd });
  const squad = w.entities.filter((u) => u.team === team && !UNIT_DEFS[u.type].builds && !u.orders.length).slice(0, 4);
  if (squad.length && rng.next() < 0.3) submit({ type: 'attackMove', ids: squad.map((u) => u.id), ...rng.pick(w.map.rifts.map(({ x, y }) => ({ x, y }))) });
  for (const u of w.entities) {
    if (u.team !== team || u.type !== 'advancedBot' || (u.orders.length && rng.next() < 0.97)) continue;
    const type = w.rifts.list.some((r) => r.holder === team && !w.rifts.tapOn(r)) && rng.next() < 0.7 ? 'isotopeTap' : rng.pick(['synthesizer', 'vault', 'crucible']);
    for (let k = 0; k < 25; k++) {
      const from = type === 'isotopeTap' ? rng.pick(w.map.rifts) : { x: s.x + rng.int(-14, 14) * TILE, y: s.y + rng.int(-14, 14) * TILE };
      const at = w.footprintAt(type, from.x, from.y, team);
      if (!w.canPlace(team, type, at.tx, at.ty).ok) continue;
      submit({ type: 'build', ids: [u.id], building: type, tx: at.tx, ty: at.ty });
      break;
    }
  }
  if (w.tick % 400 === 0) submit({ type: 'switch', ids: own.filter((b) => b.type === 'synthesizer').map((b) => b.id), on: (w.tick / 400) % 3 !== team });
  for (const b of own) if (b.type === 'crucible' && b.built >= 1 && b.queue.length < 2) submit({ type: 'produce', ids: [b.id], unit: rng.pick(GIANTS), count: 1 });
}

function gameChecks(check) {
  const TICKS = 8000, EVERY = 100, tally = [];
  let taps = 0;
  for (const [seed, fog] of [[6, false], [26, true]]) {
    const tag = `game seed ${seed}:`, rng = new Rng(seed), sums = [], seen = {};
    const start = () => {
      const w = headStart(seed, fog);
      for (const [team, m] of w.map.starts.entries()) {
        for (const type of ['fusionPlant', 'crucible', 'vault']) {
          const { w: wide, h } = BUILDING_DEFS[type], at = placeNear(w, type, m.tx, m.ty, (x, y) => !w.plots.unitsOn(x, y, wide, h).length);
          w.spawnBuilding(type, team, at.tx, at.ty);
        }
        const { x, y } = w.entities.find((u) => u.team === team && u.type === 'prime');
        for (const d of [30, -30]) w.spawnUnit('advancedBot', team, x + d, y + 30);
      }
      return w;
    };
    const w = start();
    let errors = 0;
    const bad = (msg) => { if (errors++ < 5) check(false, `${tag} ${msg} at tick ${w.tick}`); };
    const gift = (v) => { if (v.tick % 100 === 0) for (const e of v.econ) Object.assign(e, { alloy: Math.min(e.alloyMax, e.alloy + 400), power: Math.min(e.powerMax, e.power + 3000), isotope: Math.min(e.isotopeMax, e.isotope + 25) }); };
    while (w.tick < TICKS) {
      if (w.tick % 40 === 0) for (const team of [0, 1]) playOn(w, team, rng);
      gift(w);
      w.step();
      if (w.tick % EVERY === 0) sums.push(w.checksum());
      for (const e of w.events) {
        const what = e.type === 'built' ? `built ${e.building}` : e.type === 'produced' ? `made ${e.unit}` : e.type;
        seen[what] = (seen[what] ?? 0) + 1;
      }
      for (const e of w.econ) if (!(e.isotope >= 0 && e.isotope <= e.isotopeMax && e.isotopeShare >= 0 && e.isotopeShare <= 1 && e.isotopeIn >= 0 && e.synthOut <= e.synthMost + 1e-9)) bad(`odd figures: ${JSON.stringify(e)}`);
      if (w.buildings.some((b) => b.off)) seen.off = (seen.off ?? 0) + 1;
      for (const r of w.rifts.list) if (r.progress < 0 || r.progress >= TAKES || (r.by < 0) !== (r.progress === 0) || (r.by >= 0 && r.by === r.holder)) bad(`a vent is odd: ${JSON.stringify(r)}`);
      for (const u of w.entities) if (!w.grids[UNIT_DEFS[u.type].cls].okAt(u.x, u.y)) bad(`${u.type} #${u.id} is somewhere it can't be`);
      if (w.tick % 500 === 0 && gridTrouble(w)) bad('the grids disagree with the buildings');
    }
    const v = start();
    for (const e of JSON.parse(JSON.stringify(w.commandLog))) v.schedule(e.tick, e.cmd);
    let off = -1;
    while (v.tick < TICKS && off < 0) {
      gift(v);
      v.step();
      if (v.tick % EVERY === 0 && v.checksum() !== sums[v.tick / EVERY - 1]) off = v.tick;
    }
    check(off < 0, `${tag} the replay went another way by tick ${off}`);
    const made = [...GIANTS, 'groundswell'].reduce((n, t) => n + (seen[`made ${t}`] ?? 0), 0);
    taps += seen['built isotopeTap'] ?? 0;
    check(seen.taken >= 3 && made >= 2 && seen.off > 0, `${tag} not much Isotope in it: ${JSON.stringify(seen)}`);
    tally.push(`${seen.taken} vents taken, ${seen['built isotopeTap'] ?? 0} Taps, ${made} giants, final ${sums.at(-1).toString(16)}`);
  }
  // Who holds a vent, and how far somebody has got with it, are in the checksum. So is the Isotope.
  for (const change of [(w) => (w.rifts.list[0].holder = 1), (w) => (w.rifts.list[1].progress = 5), (w) => (w.rifts.list[1].by = 0), (w) => (w.econ[1].isotope = 3), (w) => (w.rifts.list[0].quiet = false)]) {
    const w = arena(VENTS), was = w.checksum();
    change(w);
    check(w.checksum() !== was, `game: not in the checksum: ${change}`);
  }
  check(taps > 0, 'game: no Isotope Taps in any of them');
  console.log(`game   ${tally.join('; ')}; replays agree`);
}

// --- How long it takes. ---
function speedChecks(check) {
  const w = new World({ seed: 42, size: MAP_SIZES.medium, startingForces: false }), m = w.map, rng = new Rng(5);
  const TYPES = ['trooper', 'anvil', 'chatter', 'slab', 'stovepipe', 'millstone', 'gadfly', 'anvil', 'highball', 'steeplejack', 'carousel'];
  for (const team of [0, 1]) {
    const side = team ? 1 : -1;
    for (let k = 0, n = 0; k < 4000 && n < 100; k++) {
      const type = TYPES[k % TYPES.length], x = m.worldW / 2 + side * rng.int(80, 900), y = m.worldH / 2 + rng.int(-700, 700);
      if (!w.grids[UNIT_DEFS[type].cls].roomAt(x, y, 8)) continue;
      tough(w, type, team, x, y);
      n++;
    }
  }
  let total = 0, worst = 0;
  const TICKS = 600;
  for (let k = 0; k < TICKS; k++) {
    if (k % 150 === 0) for (const team of [0, 1]) w.submit({ type: 'attackMove', team, ids: w.entities.filter((u) => u.team === team).map((u) => u.id), x: m.worldW / 2, y: m.worldH / 2 });
    for (const e of w.econ) Object.assign(e, { alloy: e.alloyMax, power: e.powerMax });
    const t = performance.now();
    w.step();
    const ms = performance.now() - t;
    if (k < 20) continue; // getting going
    total += ms;
    worst = Math.max(worst, ms);
  }
  const giants = w.entities.filter((u) => GIANTS.includes(u.type)).length;
  check(giants >= 30, `speed: only ${giants} giants`);
  console.log(`perf   200 units, ${giants} of them giants, fighting over the middle: ${(total / (TICKS - 20)).toFixed(3)} ms/tick avg, worst tick ${worst.toFixed(1)}`);
}
