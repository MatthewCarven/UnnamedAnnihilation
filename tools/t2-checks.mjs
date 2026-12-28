// Checks for tech level 2, run by headless.mjs: who can put up what, Deep Extractors
// taking the place of Extractors, telling turrets what to shoot, the two big guns, and whole
// games with all of it going on.

import { World } from '../game/src/sim/world.js';
import { MAP_SIZES, TILE, TICK_RATE } from '../game/src/sim/constants.js';
import { UNIT_DEFS, BUILDING_DEFS, BUILDING_TYPES, WEAPONS, SCRAP_SHARE } from '../game/src/sim/defs.js';
import { Rng } from '../game/src/sim/rng.js';
import { madeMap, arena, dummy, lost, run, FOREVER } from './combat-checks.mjs';
import { gridTrouble, placeNear } from './base-checks.mjs';
import { apart, close, edgeDist, events, headStart, play, shotsBy, spot, tough, until, WIDE } from './t1-checks.mjs';

const T2 = BUILDING_TYPES.filter((t) => BUILDING_DEFS[t].tier === 2);
const ADVANCED = ['advancedBot', 'advancedRover'];
const MID = 2048; // the middle of WIDE
const HUGE = madeMap(192); // flat, 6144 units across

export function t2Checks(check) {
  techChecks(check);
  deepChecks(check);
  orderChecks(check);
  bigGunChecks(check);
  gameChecks(check);
  speedChecks(check);
}

/** All the Alloy and Power anybody could want, every tick. */
const flush = (w) => {
  for (const e of w.econ) {
    e.alloy = e.alloyMax;
    e.power = e.powerMax;
  }
};

// --- Who can put up what, and who makes whom. ---
function techChecks(check) {
  for (const type of ['prime', 'builderBot', 'builderRover', ...ADVANCED]) {
    for (const building of BUILDING_TYPES) {
      const w = arena(madeMap(64, () => 60, { deposits: [spot(41, 41, { richness: 1 })], vents: [spot(49, 41)], rifts: [spot(56, 41)] }));
      const def = BUILDING_DEFS[building], tx = { deposit: 40, vent: 48, rift: 55 }[def.on] ?? 30, u = w.spawnUnit(type, 0, tx * TILE, 38 * TILE);
      w.rifts.list[0].holder = 0;
      w.submit({ type: 'build', team: 0, ids: [u.id], building, tx, ty: 41 });
      run(w, 1);
      const may = def.tier === 1 || ADVANCED.includes(type);
      check((u.orders.length > 0) === may, `tech: ${type} ${may ? "can't" : 'can'} put up a ${building}`);
    }
  }
  // From a T1 factory to a Slab, one thing after another, with everything paid for as it goes.
  const w = arena(WIDE), yard = w.spawnBuilding('motorYard', 0, 40, 40);
  w.submit({ type: 'produce', team: 0, ids: [yard.id], unit: 'advancedRover', count: 1 });
  const made = until(w, 4000, () => w.entities.some((u) => u.type === 'advancedRover'), flush);
  check(close(made / TICK_RATE, UNIT_DEFS.advancedRover.work, 0.2), `tech: an Advanced Builder Rover took ${made / TICK_RATE} s`);
  const rover = w.entities[0];
  w.submit({ type: 'build', team: 0, ids: [rover.id], building: 'heavyYard', tx: 50, ty: 40 });
  const up = until(w, 4000, () => events(w, 'built').length > 0, flush);
  const heavy = w.buildings.find((b) => b.type === 'heavyYard');
  check(up > 0 && heavy?.built === 1, 'tech: no Heavy Motor Yard');
  const times = [];
  for (const unit of BUILDING_DEFS.heavyYard.builds) {
    w.submit({ type: 'produce', team: 0, ids: [heavy.id], unit, count: 1 });
    const took = until(w, 4000, () => events(w, 'produced').length > 0, flush) / TICK_RATE, want = UNIT_DEFS[unit].work / BUILDING_DEFS.heavyYard.workRate;
    check(close(took, want, 0.2), `tech: a ${unit} took ${took} s, expected ${want.toFixed(1)}`);
    times.push(`${UNIT_DEFS[unit].name} ${took.toFixed(0)} s`);
  }
  check(gridTrouble(w) === null || !gridTrouble(w), 'tech: the grids disagree with the buildings');
  console.log(`tech   ${T2.length} buildings only for the two Advanced Builders; a Motor Yard's rover puts up a Heavy Motor Yard: ${times.join(', ')}`);
}

// --- Deep Extractors, on a free deposit or in the place of an Extractor. ---
function deepChecks(check) {
  const DIG = madeMap(64, () => 60, { deposits: [spot(30, 30, { richness: 1.4 }), spot(45, 30, { richness: 1 })] });
  const fresh = (team = 0, built = 1) => {
    const w = arena(DIG), old = w.spawnBuilding('extractor', team, 29, 29, built);
    return { w, old };
  };
  // Only over one of your own, finished, and exactly in its place.
  const cases = [
    [fresh(), 0, 29, 29, true, 'over your own Extractor'],
    [fresh(), 0, 30, 29, false, 'a tile beside where your own is'],
    [fresh(1), 0, 29, 29, false, "over the enemy's"],
    [fresh(0, 0.5), 0, 29, 29, false, 'over an unfinished one'],
    [fresh(), 0, 44, 29, true, 'on a free deposit'],
    [fresh(), 0, 10, 10, false, 'on bare ground'],
  ];
  for (const [{ w }, team, tx, ty, ok, where] of cases) check(w.canPlace(team, 'deepExtractor', tx, ty).ok === ok, `deep: ${ok ? "can't" : 'can'} go ${where}`);
  check(!fresh().w.canPlace(0, 'extractor', 29, 29).ok, 'deep: an Extractor can go over an Extractor');
  {
    const { w } = fresh(), at = w.footprintAt('deepExtractor', 31 * TILE + 20, 31 * TILE, 0), other = w.footprintAt('deepExtractor', 31 * TILE + 20, 31 * TILE, 1);
    check(at.tx === 29 && at.ty === 29, `deep: the pointer near an Extractor finds ${JSON.stringify(at)}`);
    check(!w.canPlace(1, 'deepExtractor', other.tx, other.ty).ok, 'deep: the other side may build there');
  }
  // The old one digs until the builder is there, comes down for half its Alloy, and the new one digs 2.5 times as much, with the same neighbours.
  const { w, old } = fresh();
  const silo = w.spawnBuilding('silo', 0, 31, 29), e = w.econ[0], u = w.spawnUnit('advancedBot', 0, 500, 940), helper = w.spawnUnit('builderBot', 0, 500, 1000);
  run(w, 1);
  const before = e.alloyIn;
  w.submit({ type: 'build', team: 0, ids: [u.id], building: 'deepExtractor', tx: 29, ty: 29 });
  let digging = true, had = 0;
  const site = until(w, 1200, () => {
    if (events(w, 'site').length) return true;
    digging &&= w.byId.has(old.id) && close(e.alloyIn, before);
    had = e.alloy;
    return false;
  });
  const deep = w.byId.get(w.plots.at(29, 29));
  check(site > 0 && digging && !w.byId.has(old.id) && deep?.type === 'deepExtractor' && events(w, 'scrapped').some((s) => s.id === old.id), `deep: the change-over went wrong: ${site}, ${digging}, ${deep?.type}`);
  check(e.alloy - had > SCRAP_SHARE * BUILDING_DEFS.extractor.cost.alloy - 1, `deep: ${(e.alloy - had).toFixed(1)} Alloy back for the old one`);
  check(!w.wrecks.length && !silo.links.length, 'deep: it left rubble');
  w.submit({ type: 'help', team: 0, ids: [helper.id], target: deep.id });
  const done = until(w, 2000, () => events(w, 'built').length > 0, flush);
  run(w, 1);
  const want = BUILDING_DEFS.deepExtractor.makes.alloy * 1.4 * 1.05, was = BUILDING_DEFS.extractor.makes.alloy * 1.4 * 1.05;
  check(done > 0 && close(before, was) && close(e.alloyIn, want), `deep: ${before.toFixed(2)} Alloy a second before, expected ${was.toFixed(2)}; ${e.alloyIn.toFixed(2)} after, expected ${want.toFixed(2)}`);
  check(!gridTrouble(w), 'deep: the grids disagree with the buildings');
  // Two at once on the same one: one site, and both work on it. Two sides' plans don't get in each other's way.
  {
    const { w: v, old: o } = fresh(), pair = [0, 1].map((k) => v.spawnUnit('advancedBot', 0, 850 + 60 * k, 850));
    v.submit({ type: 'build', team: 0, ids: pair.map((p) => p.id), building: 'deepExtractor', tx: 29, ty: 29 });
    until(v, 400, () => events(v, 'site').length > 0, flush);
    run(v, 60);
    check(!v.byId.has(o.id) && v.buildings.length === 1 && pair.every((p) => p.task === 'build'), `deep: two builders at one: ${pair.map((p) => p.task)}, ${v.buildings.length} buildings`);
  }
  // Shot away on the way there: the order still stands, on what is a free deposit now.
  {
    const { w: v, old: o } = fresh(), p = v.spawnUnit('advancedBot', 0, 300, 900);
    v.submit({ type: 'build', team: 0, ids: [p.id], building: 'deepExtractor', tx: 29, ty: 29 });
    run(v, 40);
    o.dmgIn = 1e9;
    check(until(v, 1600, () => events(v, 'site').length > 0, flush) > 0, 'deep: with the old Extractor shot, nobody builds there');
  }
  console.log(`deep   over your own Extractor only, or a free deposit; ${before.toFixed(2)} Alloy a second turns into ${e.alloyIn.toFixed(2)}, the Silo beside it still helping; half the old one's Alloy back`);
}

// --- Telling turrets what to shoot. ---
function orderChecks(check) {
  /** A Pulse Tower with somebody near and somebody further off, both in range. */
  const scene = (type = 'pulseTower', team = 0) => {
    const w = arena(WIDE), b = w.spawnBuilding(type, team, 60, 60), wp = BUILDING_DEFS[type].weapon;
    const near = dummy(w, 'anvil', 1 - team, b.x + 120, b.y), far = dummy(w, 'anvil', 1 - team, b.x, b.y + wp.range - 40);
    return { w, b, near, far };
  };
  for (const type of ['pulseTower', 'spinnerPost', 'limelight', 'turnstile']) {
    const { w, b, near, far } = scene(type);
    run(w, 200, flush);
    const own = [lost(near), lost(far)];
    w.submit({ type: 'attack', team: 0, ids: [b.id], target: far.id });
    run(w, 60, flush); // to turn round, and for what's in the air
    const mark = lost(near);
    run(w, 200, flush);
    check(own[0] > 0 && own[1] === 0 && lost(near) === mark && lost(far) > 0, `orders: ${type} told to shoot the far one did ${lost(near) - mark} to the near one and ${lost(far)} to the far one`);
    // Out of its reach for a while: the near one again; and back to the far one when it returns.
    const y = far.y;
    far.y += 300;
    run(w, 200, flush);
    const [n1, f1] = [lost(near), lost(far)];
    check(n1 > mark, `orders: ${type} did nothing while its target was out of reach`);
    far.y = y;
    run(w, 200, flush);
    check(lost(far) > f1 && b.fireAt?.target === far.id, `orders: ${type} forgot its target`);
    // Dead: it goes back to choosing for itself.
    far.dmgIn = 2 * FOREVER;
    run(w, 200, flush);
    check(b.fireAt === null && lost(near) > n1 && b.target === near.id, `orders: ${type} went on about a dead target`);
  }
  // Stop ends it; nobody else's turrets, no friends, nothing that isn't there, and nothing it could never hit.
  {
    const { w, b, near, far } = scene();
    const friend = dummy(w, 'anvil', 0, b.x - 100, b.y), wall = w.spawnBuilding('silo', 1, 90, 60), close1 = w.spawnBuilding('silo', 1, 66, 60);
    const told = (cmd) => {
      b.fireAt = null;
      w.submit({ team: 0, ids: [b.id], ...cmd });
      run(w, 1);
      return b.fireAt?.target ?? null;
    };
    check(told({ type: 'attack', target: far.id }) === far.id, 'orders: a turret ignored an order');
    check(told({ type: 'attack', target: far.id, team: 1 }) === null, "orders: a turret took the enemy's orders");
    check(told({ type: 'attack', target: friend.id }) === null && told({ type: 'attack', target: 9999 }) === null, 'orders: a turret aimed at a friend, or at nobody');
    check(told({ type: 'attack', target: wall.id }) === null && told({ type: 'attack', target: close1.id }) === close1.id, 'orders: a building out of reach was accepted, or one in reach not');
    check(told({ type: 'bombard', x: b.x + 100, y: b.y }) === null, 'orders: a Pulse Tower shelled the ground');
    w.submit({ type: 'attack', team: 0, ids: [b.id], target: far.id });
    run(w, 1);
    w.submit({ type: 'stop', team: 0, ids: [b.id] });
    run(w, 1);
    check(b.fireAt === null, 'orders: stop, and it carried on');
    void near;
  }
  // A site can be told already, and does it once it's finished.
  {
    const w = arena(WIDE), b = w.spawnBuilding('pulseTower', 0, 60, 60, 0.5), near = dummy(w, 'anvil', 1, b.x + 120, b.y), far = dummy(w, 'anvil', 1, b.x, b.y + 280);
    w.submit({ type: 'attack', team: 0, ids: [b.id], target: far.id });
    w.submit({ type: 'help', team: 0, ids: [w.spawnUnit('prime', 0, b.x - 90, b.y).id], target: b.id });
    until(w, 600, () => events(w, 'built').length > 0, flush);
    const was = lost(near); // the Prime's own doing, if any
    run(w, 200, flush);
    check(lost(far) > 0 && lost(near) >= was && b.fireAt?.target === far.id, 'orders: a site forgot what it was told');
  }
  // Holding fire: nothing by its own choice, but what it's told; then quiet again.
  for (const type of ['pulseTower', 'spinnerPost', 'limelight', 'turnstile']) {
    const { w, b, near, far } = scene(type), hold = (on, team = 0) => w.submit({ type: 'holdFire', team, ids: [b.id], on });
    run(w, 200, flush);
    const began = lost(near);
    hold(true, 1);
    run(w, 1);
    check(began > 0 && !b.holdFire, `hold: ${type} did ${began} before it was told anything, or took the enemy's word for it`);
    w.submit({ type: 'attack', team: 0, ids: [b.id], target: near.id });
    run(w, 1);
    hold(true);
    run(w, 60, flush); // for what's in the air
    const quiet = lost(near), power = w.econ[0].gunOut;
    run(w, 300, flush);
    check(b.holdFire && b.fireAt === null && b.target === 0 && lost(near) === quiet && lost(far) === 0 && w.econ[0].gunOut === 0, `hold: ${type} went on: ${lost(near) - quiet}, drawing ${power}, then ${w.econ[0].gunOut}`);
    w.submit({ type: 'attack', team: 0, ids: [b.id], target: far.id });
    run(w, 260, flush);
    check(lost(far) > 0 && lost(near) === quiet, `hold: ${type} told to shoot one did ${lost(far)} to it, and ${lost(near) - quiet} to another`);
    far.dmgIn = 2 * FOREVER;
    run(w, 200, flush);
    check(b.fireAt === null && b.target === 0 && lost(near) === quiet, `hold: ${type} went on to the next once that was dead`);
    hold(false);
    run(w, 200, flush);
    check(!b.holdFire && lost(near) > quiet, `hold: ${type} wouldn't start again`);
  }
  {
    const w = arena(WIDE), b = w.spawnBuilding('longreach', 0, 20, 20), foe = dummy(w, 'slab', 1, b.x + 900, b.y);
    let shots = 0;
    const go = (n) => { shots = 0; run(w, n, () => { flush(w); shots += events(w, 'shot').length; }); return shots; };
    w.submit({ type: 'bombard', team: 0, ids: [b.id], x: b.x + 1200, y: b.y });
    const shelling = go(600);
    w.submit({ type: 'holdFire', team: 0, ids: [b.id], on: true });
    const held = go(600), power = w.econ[0].gunOut;
    w.submit({ type: 'bombard', team: 0, ids: [b.id], x: b.x + 1200, y: b.y });
    const again = go(600);
    w.submit({ type: 'stop', team: 0, ids: [b.id] });
    const stopped = go(600);
    check(shelling > 1 && held === 0 && power === 0 && again > 1 && stopped === 0 && b.holdFire, `hold: a Longreach shelling a spot fired ${shelling}, held ${held}, told again ${again}, stopped ${stopped}`);
    const sum = w.checksum();
    b.holdFire = false;
    check(w.checksum() !== sum, "checksum: doesn't notice who is holding fire");
    check(!w.submit({ type: 'holdFire', team: 0, ids: [b.id] }) && !w.submit({ type: 'holdFire', team: 0, ids: [b.id], on: 1 }), 'hold: takes an order that says neither yes nor no');
    void foe;
  }
  console.log('orders turrets shoot what they are told while they can, whatever else is about; what is out of reach is refused; stop, or its death, ends it; holding fire, they shoot that and nothing else');
}

// --- Longreach and Downpour. ---
function bigGunChecks(check) {
  const [one, many] = [WEAPONS.siegeGun, WEAPONS.chainSiege];
  // How far: by the nearest edge, not under the least range, and nothing at all without Power.
  for (const [type, wp] of [['longreach', one], ['downpour', many]]) {
    for (const [d, hits] of [[wp.range - 10, true], [wp.range + 10, false], [wp.minRange + 10, true], [wp.minRange - 40, false]]) {
      const w = arena(HUGE), b = w.spawnBuilding(type, 0, 40, 90);
      const tx = Math.round((b.x + d) / TILE), foe = w.spawnBuilding('silo', 1, tx, 90), off = edgeDist(foe, b.x, b.y);
      const want = off <= wp.range && off >= wp.minRange;
      foe.hp = FOREVER;
      run(w, 700, flush);
      check((shotsOf(w, b) > 0 || lost(foe) > 0) === want, `reach: a ${type} ${want ? "didn't shoot" : 'shot'} at something ${off.toFixed(0)} away (${wp.minRange} to ${wp.range})`);
      void hits;
    }
    const w = arena(HUGE), b = w.spawnBuilding(type, 0, 40, 90), foe = w.spawnBuilding('silo', 1, 80, 90);
    foe.hp = FOREVER;
    let n = 0;
    run(w, 1200, () => {
      n += shotsBy(w, b);
      w.econ[0].power = 0;
    });
    check(type === 'longreach' ? n === 0 : n > 0 && n < (1200 / TICK_RATE / wp.reload) * wp.rotary.minRate + 2, `power: a ${type} without any fired ${n} times in a minute`);
  }
  // A Longreach: a shot every 12 s, for 1,200 Power each, and a direct hit nearly every time on something the size of a factory.
  {
    const w = arena(HUGE), b = w.spawnBuilding('longreach', 0, 40, 90), foe = w.spawnBuilding('motorYard', 1, 100, 89), e = w.econ[0];
    foe.hp = FOREVER;
    const at = [], straight = [];
    let spent = 0;
    e.powerMax = 1e9;
    run(w, 12 * 12 * TICK_RATE + 200, () => {
      if (shotsBy(w, b)) at.push(w.tick);
      for (const h of events(w, 'hit')) straight.push(h.id === foe.id);
      spent += (e.gunOut * e.gunShare) / TICK_RATE;
      e.power = 1000;
    });
    const gaps = at.slice(1).map((t, k) => (t - at[k]) / TICK_RATE);
    check(gaps.length >= 9 && gaps.every((g) => close(g, one.reload, 0.11)), `longreach: ${gaps.join(', ')} s between shots`);
    check(close(spent / (at.length - 1 + (w.tick - at.at(-1)) / (one.reload * TICK_RATE) + 1), one.power, one.power * 0.1), `longreach: ${(spent / at.length).toFixed(0)} Power a shot`);
    check(straight.filter(Boolean).length >= straight.length * 0.8, `longreach: ${straight.filter(Boolean).length} of ${straight.length} shells hit a Motor Yard ${apart(b, foe).toFixed(0)} away`);
  }
  // Side by side at one spot on the ground: how wide they fall, and how much they do. Then on until told otherwise.
  const rain = {};
  for (const [type, wp] of [['longreach', one], ['downpour', many]]) {
    const w = arena(HUGE), b = w.spawnBuilding(type, 0, 40, 90), x = b.x + 1700, y = b.y + 300, falls = [];
    const crowd = [];
    for (let k = 0; k < 49; k++) crowd.push(dummy(w, 'anvil', 1, x + ((k % 7) - 3) * 60, y + (Math.floor(k / 7) - 3) * 60));
    w.submit({ type: 'bombard', team: 0, ids: [b.id], x, y });
    let shots = 0, vents = 0;
    run(w, 120 * TICK_RATE, () => {
      flush(w);
      shots += shotsBy(w, b);
      vents += events(w, 'vent').length;
      for (const h of events(w, 'hit')) falls.push(Math.hypot(h.x - x, h.y - y));
    });
    const most = wp.arc.scatter * Math.hypot(1700, 300) + 14 + wp.size + 40; // the scatter, or somebody it met on the way down
    check(falls.length > 5 && Math.max(...falls) <= most, `bombard: ${type} shells fell up to ${Math.max(...falls).toFixed(0)} off, ${most.toFixed(0)} allowed`);
    check(b.fireAt !== null && b.target === 0, `bombard: the ${type} gave up on its own`);
    rain[type] = { shots, vents, wide: falls.reduce((s, d) => s + d, 0) / falls.length, did: crowd.reduce((s, u) => s + lost(u), 0), hurt: crowd.filter((u) => lost(u) > 0).length };
    w.submit({ type: 'stop', team: 0, ids: [b.id] });
    run(w, 1);
    check(b.fireAt === null, `bombard: the ${type} wouldn't stop`);
  }
  const { longreach: L, downpour: D } = rain;
  check(D.shots > 6 * L.shots && D.vents >= 2 && D.wide > 3 * L.wide && D.did > 1.4 * L.did && D.hurt > 1.8 * L.hurt, `big guns: Downpour against Longreach ${JSON.stringify(rain)}`);
  // Too near, or too far, to shell.
  {
    const w = arena(HUGE), b = w.spawnBuilding('longreach', 0, 40, 90);
    for (const [d, ok] of [[one.minRange - 20, false], [one.minRange + 20, true], [one.range - 20, true], [one.range + 20, false]]) {
      b.fireAt = null;
      w.submit({ type: 'bombard', team: 0, ids: [b.id], x: b.x + d, y: b.y });
      run(w, 1);
      check(!!b.fireAt === ok, `bombard: a spot ${d} away was ${ok ? 'refused' : 'accepted'}`);
    }
  }
  // Left to itself: a building rather than whoever is walking about nearer, or standing hardly nearer; but standing much nearer, the unit.
  const picks = (d, speed) => {
    const w = arena(HUGE), b = w.spawnBuilding('longreach', 0, 40, 90), foe = w.spawnBuilding('silo', 1, 90, 90), u = dummy(w, 'slab', 1, b.x + d, b.y - 200);
    let first = 0;
    for (let k = 0; k < 40 && !first; k++) {
      u.speed = speed;
      w.combat.step();
      w.tick++;
      first = b.target;
    }
    return first === foe.id ? 'building' : first === u.id ? 'unit' : 'nothing';
  };
  const chose = [picks(700, 2), picks(1000, 0), picks(560, 0)];
  check(chose.join() === 'building,building,unit', `siege: with a building 1600 away it picked ${chose}`);
  // Over a ridge that stops everything else.
  {
    const ridge = madeMap(192, (x) => 40 + 200 * Math.max(0, 1 - Math.abs(x - 70) / 5)), w = arena(ridge), b = w.spawnBuilding('longreach', 0, 40, 90), foe = w.spawnBuilding('silo', 1, 100, 90);
    foe.hp = FOREVER;
    run(w, 700, flush);
    check(lost(foe) > 0, "longreach: a ridge in between, and it hasn't hit anything");
  }
  console.log(`siege  Longreach ${one.minRange} to ${one.range}, Downpour to ${many.range}; two minutes at one spot 1,700 away: ${L.shots} shells within ${L.wide.toFixed(0)} on average for ${Math.round(L.did)}, against ` +
    `${D.shots} within ${D.wide.toFixed(0)} for ${Math.round(D.did)} (${D.vents} vents); buildings first, over hills, nothing without Power`);
}
const shotsOf = (w, b) => w.shots.filter((p) => p.owner === b.id).length;

// --- Whole games with tech level 2 in them. ---
/** What `play` in t1-checks.mjs does, and on top of it Advanced Builders, their buildings, and orders for turrets. */
function playOn(w, team, rng) {
  play(w, team, rng);
  const own = w.buildings.filter((b) => b.team === team), s = w.map.starts[team], submit = (cmd) => w.submit({ team, ...cmd });
  const crew = w.entities.filter((u) => u.team === team && ADVANCED.includes(u.type));
  for (const b of own) {
    const { builds } = BUILDING_DEFS[b.type], more = builds?.find((t) => ADVANCED.includes(t));
    if (more && b.built >= 1 && crew.length < 3 && !own.some((o) => o.queue.includes(more))) submit({ type: 'produce', ids: [b.id], unit: more, count: 1 });
  }
  for (const u of crew) {
    if (u.orders.length && rng.next() < 0.97) continue;
    const type = rng.pick(T2);
    for (let k = 0; k < 25; k++) {
      const dig = type === 'deepExtractor' && own.filter((b) => b.type === 'extractor');
      const from = dig?.length ? rng.pick(dig) : { x: s.x + rng.int(-14, 14) * TILE, y: s.y + rng.int(-14, 14) * TILE };
      const at = w.footprintAt(type, from.x, from.y, team);
      if (!w.canPlace(team, type, at.tx, at.ty).ok) continue;
      submit({ type: 'build', ids: [u.id], building: type, tx: at.tx, ty: at.ty });
      break;
    }
  }
  const guns = own.filter((b) => BUILDING_DEFS[b.type].weapon), foes = [...w.entities, ...w.buildings].filter((o) => o.team !== team);
  if (!guns.length || !foes.length) return;
  const b = rng.pick(guns), foe = rng.pick(foes), roll = rng.next();
  if (roll < 0.3) submit({ type: 'attack', ids: [b.id], target: foe.id });
  else if (roll < 0.6) submit({ type: 'bombard', ids: [b.id], x: foe.x, y: foe.y });
  else if (roll < 0.7) submit({ type: 'stop', ids: [b.id] });
  else if (roll < 0.76) submit({ type: 'holdFire', ids: [b.id], on: roll < 0.73 });
}

function gameChecks(check) {
  const TICKS = 9000, EVERY = 100, tally = [];
  for (const seed of [4, 21]) {
    const tag = `game seed ${seed}:`, rng = new Rng(seed), sums = [], seen = {}, guns = new Set();
    const start = () => {
      const w = headStart(seed);
      for (const [team, m] of w.map.starts.entries()) {
        for (const type of ['fusionPlant', 'heavyYard']) {
          const { w: wide, h } = BUILDING_DEFS[type], at = placeNear(w, type, m.tx, m.ty, (x, y) => !w.plots.unitsOn(x, y, wide, h).length);
          w.spawnBuilding(type, team, at.tx, at.ty);
        }
        const { x, y } = w.entities.find((u) => u.team === team && u.type === 'prime');
        w.spawnUnit('advancedBot', team, x + 30, y + 30);
      }
      return w;
    };
    const w = start();
    let errors = 0;
    const bad = (msg) => { if (errors++ < 5) check(false, `${tag} ${msg} at tick ${w.tick}`); };
    // A richer game than most, and by the same rule in the replay: Alloy and Power for both at set times.
    const gift = (v) => { if (v.tick % 100 === 0) for (const e of v.econ) { e.alloy = Math.min(e.alloyMax, e.alloy + 250); e.power = Math.min(e.powerMax, e.power + 1500); } };
    while (w.tick < TICKS) {
      if (w.tick % 40 === 0) for (const team of [0, 1]) playOn(w, team, rng);
      gift(w);
      w.step();
      if (w.tick % EVERY === 0) sums.push(w.checksum());
      for (const e of w.events) {
        const what = e.type === 'built' || e.type === 'site' ? `${e.type} ${e.building}` : e.type === 'produced' ? `made ${e.unit}` : e.type;
        seen[what] = (seen[what] ?? 0) + 1;
        if (e.type === 'shot' && w.byId.get(e.id)?.kind === 'building') guns.add(w.byId.get(e.id).type);
      }
      for (const b of w.buildings) {
        const def = BUILDING_DEFS[b.type];
        if (b.dead || !(b.hp > 0 && b.hp <= def.hp) || w.byId.get(b.id) !== b) bad(`${b.type} #${b.id} has odd figures`);
        if (def.weapon && (![b.cool, b.spin, b.heat].every(Number.isFinite) || !Number.isInteger(b.turret))) bad(`${b.type} #${b.id} has an odd gun`);
        if (b.fireAt?.target && w.byId.get(b.fireAt.target)?.team === b.team) bad(`${b.type} #${b.id} is after a friend`);
      }
      for (const u of w.entities) if (!w.grids[UNIT_DEFS[u.type].cls].okAt(u.x, u.y)) bad(`${u.type} #${u.id} is somewhere it can't be`);
      if (w.tick % 500 === 0 && gridTrouble(w)) bad('the grids disagree with the buildings');
    }
    const log = JSON.parse(JSON.stringify(w.commandLog)), kinds = new Set(log.map((e) => e.cmd.type));
    const again = (entries, from = 0) => {
      const v = start();
      for (const e of entries) v.schedule(e.tick, e.cmd);
      while (v.tick < TICKS) {
        gift(v);
        v.step();
        if (v.tick % EVERY === 0 && v.tick > from && v.checksum() !== sums[v.tick / EVERY - 1]) return v.tick;
      }
      return -1;
    };
    const off = again(log), k = log.findIndex((e) => e.cmd.type === 'bombard' && [...guns].length);
    check(off < 0, `${tag} the replay went another way by tick ${off}`);
    check(kinds.has('bombard') && kinds.has('attack') && k >= 0, `${tag} only covered ${[...kinds]}`);
    const advanced = Object.keys(seen).filter((n) => n.startsWith('built') && T2.includes(n.slice(6))), heavy = ['slab', 'millstone', 'highball', 'drumroll'].reduce((n, t) => n + (seen[`made ${t}`] ?? 0), 0);
    check(advanced.length >= 5 && heavy >= 2, `${tag} not much tech level 2 in it: ${JSON.stringify(seen)}`);
    tally.push(`${advanced.length} kinds of T2 building up, ${heavy} heavy vehicles, shots by ${[...guns].join(', ')}, final ${sums.at(-1).toString(16)}`);
  }
  // Whatever a turret has been told is in the checksum.
  {
    const w = arena(WIDE), b = w.spawnBuilding('longreach', 0, 20, 20);
    w.submit({ type: 'bombard', team: 0, ids: [b.id], x: b.x + 900, y: b.y });
    run(w, 1);
    const sum = w.checksum(), missing = [];
    for (const key of ['x', 'y', 'target']) {
      b.fireAt[key]++;
      if (w.checksum() === sum) missing.push(key);
      b.fireAt[key]--;
    }
    b.fireAt = null;
    if (w.checksum() === sum) missing.push('fireAt');
    check(!missing.length, `checksum: doesn't notice ${missing}`);
  }
  console.log(`games  ${TICKS / TICK_RATE} s each, replayed to the same checksums: ${tally.join('; ')}`);
}

// --- Speed, with big guns that look at half the map. Reported, not gated. ---
function speedChecks(check) {
  const w = new World({ seed: 42, size: MAP_SIZES.medium, startingForces: false }), m = w.map, rng = new Rng(5);
  const TYPES = ['trooper', 'anvil', 'chatter', 'slab', 'stovepipe', 'millstone', 'gadfly', 'anvil', 'highball', 'drumroll'];
  for (const team of [0, 1]) {
    const side = team ? 1 : -1, count = (list) => list.filter((o) => o.team === team).length;
    for (const type of ['longreach', 'longreach', 'longreach', 'longreach', 'downpour', 'downpour', 'limelight', 'turnstile', ...Array(32).fill('solar')]) {
      const at = placeNear(w, type, Math.round(m.W / 2 + side * rng.int(6, 40)), Math.round(m.H / 2 + rng.int(-22, 22)));
      if (at) w.spawnBuilding(type, team, at.tx, at.ty).hp = FOREVER;
    }
    for (let k = 0; k < 4000 && count(w.entities) < 100; k++) {
      const type = TYPES[k % 10], x = m.worldW / 2 + side * rng.int(80, 900), y = m.worldH / 2 + rng.int(-700, 700);
      if (w.grids[UNIT_DEFS[type].cls].roomAt(x, y, 8)) tough(w, type, team, x, y);
    }
  }
  run(w, 100);
  let total = 0, worst = 0;
  for (let k = 0; k < 600; k++) {
    flush(w);
    const t = performance.now();
    w.step();
    const ms = performance.now() - t;
    total += ms;
    worst = Math.max(worst, ms);
  }
  check(w.buildings.length >= 70, `speed: only ${w.buildings.length} buildings`);
  console.log(`perf   200 units, ${w.buildings.length} buildings, 8 Longreaches and 4 Downpours at it: ${(total / 600).toFixed(3)} ms/tick avg, worst tick ${worst.toFixed(1)}`);
}
