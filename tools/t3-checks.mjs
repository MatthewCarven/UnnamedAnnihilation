// Checks for the end of a long game, run by headless.mjs: the two guns that reach most of the map, the
// Groundswell that walks along with the army, the Bell Jar and the dome that keeps their shells out,
// and whole games with all of it going on.

import { World } from '../game/src/sim/world.js';
import { MAP_SIZES, TILE, TICK_RATE } from '../game/src/sim/constants.js';
import { UNIT_DEFS, BUILDING_DEFS, WEAPONS } from '../game/src/sim/defs.js';
import { Rng } from '../game/src/sim/rng.js';
import { madeMap, arena, dummy, lost, run, FOREVER } from './combat-checks.mjs';
import { gridTrouble, placeNear } from './base-checks.mjs';
import { apart, close, events, headStart, play, shotsBy, tough, until, WIDE } from './t1-checks.mjs';

const HUGE = madeMap(192); // flat, 6144 units across
const VAST = madeMap(288); // and 9216: further than any gun reaches
const JAR = BUILDING_DEFS.bellJar.shield;
const T3 = ['bellJar', 'skybreaker', 'skywheel'];

export function t3Checks(check) {
  skyChecks(check);
  crawlerChecks(check);
  domeChecks(check);
  strengthChecks(check);
  fogChecks(check);
  gameChecks(check);
  speedChecks(check);
}

/** All the Alloy, Power and Isotope anybody could want, every tick. */
const flush = (w) => {
  for (const e of w.econ) Object.assign(e, { alloy: e.alloyMax, power: e.powerMax, isotope: e.isotopeMax });
};

/** A Bell Jar with its dome up, as strong as it gets or as told. */
function jar(w, team, tx, ty, strength = JAR.strength) {
  return Object.assign(w.spawnBuilding('bellJar', team, tx, ty), { shield: strength, domed: true });
}

// --- Skybreaker and Skywheel. ---
function skyChecks(check) {
  const one = WEAPONS.skyGun, many = WEAPONS.chainSky, rain = {};
  // At one spot 4,300 away for two minutes: how wide the shells fall, how long they take, what they do, and what it costs.
  for (const [type, wp] of [['skybreaker', one], ['skywheel', many]]) {
    const w = arena(HUGE), b = w.spawnBuilding(type, 0, 20, 90), x = b.x + 4300, y = b.y + 300, falls = [], left = new Map(), flown = [], crowd = [];
    for (let k = 0; k < 81; k++) crowd.push(dummy(w, 'anvil', 1, x + ((k % 9) - 4) * 70, y + (Math.floor(k / 9) - 4) * 70));
    w.submit({ type: 'bombard', team: 0, ids: [b.id], x, y });
    let shots = 0, vents = 0, spent = 0;
    run(w, 120 * TICK_RATE, () => {
      flush(w);
      spent += w.econ[0].gunOut / TICK_RATE;
      shots += shotsBy(w, b);
      vents += events(w, 'vent').length;
      for (const e of events(w, 'shot')) left.set(e.shot, w.tick);
      for (const h of events(w, 'hit')) {
        falls.push(Math.hypot(h.x - x, h.y - y));
        flown.push((w.tick - left.get(h.shot)) / TICK_RATE);
      }
    });
    const far = Math.hypot(4300, 300), most = wp.arc.scatter * far + 14 + wp.size + 60;
    check(falls.length >= 6 && Math.max(...falls) <= most, `sky: ${type}: ${falls.length} shells, up to ${Math.max(...falls).toFixed(0)} off, ${most.toFixed(0)} allowed`);
    const mean = (l) => l.reduce((s, v) => s + v, 0) / l.length;
    rain[type] = { shots, vents, wide: mean(falls), flight: mean(flown), did: crowd.reduce((s, u) => s + lost(u), 0), hurt: crowd.filter((u) => lost(u) > 0).length, spent };
  }
  const { skybreaker: S, skywheel: W } = rain;
  check(W.shots > 6 * S.shots && W.vents >= 2 && W.wide > 3 * S.wide && W.did > 1.4 * S.did && W.hurt > 1.5 * S.hurt && W.spent > 1.8 * S.spent, `sky: Skywheel against Skybreaker ${JSON.stringify(rain)}`);
  // How near and how far.
  const w = arena(VAST), b = w.spawnBuilding('skybreaker', 0, 10, 90);
  for (const [d, ok] of [[one.minRange - 20, false], [one.minRange + 20, true], [one.range - 20, true], [one.range + 20, false]]) {
    b.fireAt = null;
    w.submit({ type: 'bombard', team: 0, ids: [b.id], x: b.x + d, y: b.y });
    run(w, 1);
    check(!!b.fireAt === ok, `sky: a spot ${d} away was ${ok ? 'refused' : 'accepted'}`);
  }
  // From base to base: always on a small map, and never right across a large one.
  for (const [size, all] of [['small', true], ['medium', null], ['large', false]]) {
    let reach = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const { starts: [p, q] } = new World({ seed, size: MAP_SIZES[size], startingForces: false }).map;
      if (apart(p, q) <= one.range) reach++;
    }
    if (all !== null) check(reach === (all ? 6 : 0), `sky: on ${reach} of 6 ${size} maps it reaches from start to start`);
  }
  // A direct hit is the end of most things, and a factory takes a few.
  const [solar, yard] = ['solar', 'motorYard'].map((t) => Math.ceil(BUILDING_DEFS[t].hp / one.damage));
  check(solar === 1 && yard <= 3, `sky: ${solar} hits for a Solar Array, ${yard} for a Motor Yard`);
  const tell = (r) => `${r.shots} shells within ${r.wide.toFixed(0)} on average for ${Math.round(r.did)} and ${Math.round(r.spent)} Power`;
  console.log(`sky    Skybreaker ${one.minRange} to ${one.range}, Skywheel to ${many.range}; two minutes at one spot 4,300 away, ${S.flight.toFixed(1)} s in the air: ${tell(S)}, against ${tell(W)} (${W.vents} vents)`);
}

// --- Groundswell. ---
function crawlerChecks(check) {
  const def = UNIT_DEFS.groundswell, wp = def.weapon;
  // Over a wall that keeps tanks out, up a slope they can't climb, and not up one that bots can.
  {
    const w = arena(), u = w.spawnUnit('groundswell', 0, 700, 1024);
    for (let ty = 0; ty < 64; ty++) w.spawnBuilding('barricade', 1, 32, ty);
    w.submit({ type: 'move', team: 0, ids: [u.id], x: 1400, y: 1024 });
    until(w, 1200, () => !u.orders.length);
    check(apart(u, { x: 1400, y: 1024 }) < 12 && w.buildings.length === 64, `crawler: got to ${u.x.toFixed(0)}, ${u.y.toFixed(0)} over a wall`);
    check(!gridTrouble(w), 'crawler: the grids disagree with the buildings');
  }
  for (const [rise, who] of [[22, { groundswell: true, anvil: false, trooper: true }], [29, { groundswell: false, trooper: true }]]) {
    const hill = madeMap(64, (x) => 40 + Math.min(4, Math.max(0, x - 30)) * rise);
    for (const [type, may] of Object.entries(who)) {
      const w = arena(hill), u = w.spawnUnit(type, 0, 700, 1024);
      w.submit({ type: 'move', team: 0, ids: [u.id], x: 1400, y: 1024 });
      run(w, 1000);
      check((u.x > 1300) === may, `crawler: a ${type} on a slope of ${(rise / TILE).toFixed(2)} got to ${u.x.toFixed(0)}`);
    }
  }
  // It shells from 1,700 away, standing still; on the way somewhere it holds its fire. And it takes a while without Power.
  const w = arena(HUGE), u = tough(w, 'groundswell', 0, 1000, 3000), foe = w.spawnBuilding('silo', 1, 90, 93);
  foe.hp = FOREVER;
  w.submit({ type: 'attackMove', team: 0, ids: [u.id], x: foe.x, y: foe.y });
  let first = 0, moving = 0;
  run(w, 2400, () => {
    flush(w);
    if (!shotsBy(w, u)) return;
    first ||= foe.x - u.x;
    if (u.speed > 1) moving++;
  });
  check(first > wp.range * 0.85 && first < wp.range * 1.05 && !moving && lost(foe) > 0, `crawler: its first shell from ${first.toFixed(0)} away, ${moving} on the move, for ${lost(foe).toFixed(0)}`);
  const at = u.x;
  w.submit({ type: 'move', team: 0, ids: [u.id], x: 1000, y: 3000 });
  let shots = 0;
  run(w, 400, () => {
    flush(w);
    if (u.orders.length) shots += shotsBy(w, u);
  });
  check(shots === 0 && close(u.x, 1000, 15), `crawler: ${shots} shells on the way back, from ${at.toFixed(0)} to ${u.x.toFixed(0)}`); // near by, but behind it: it has to turn round first
  const dark = arena(HUGE), d = tough(dark, 'groundswell', 0, 1000, 3000);
  dummy(dark, 'anvil', 1, 2300, 3000);
  let fired = 0;
  run(dark, 1000, () => {
    dark.econ[0].power = 0;
    fired += shotsBy(dark, d);
  });
  check(fired <= 1, `crawler: without Power it fired ${fired} times`);
  // With others it goes behind them, and giants that fight at close range go in front as they did.
  const g = arena(WIDE), small = [], big = {};
  for (let k = 0; k < 9; k++) small.push(g.spawnUnit('anvil', 0, 1000 + (k % 3) * 40, 2000 + Math.floor(k / 3) * 40));
  for (const [k, type] of ['groundswell', 'steeplejack', 'groundswell'].entries()) (big[type] ??= []).push(g.spawnUnit(type, 0, 900, 1900 + k * 80));
  const all = [...small, ...Object.values(big).flat()];
  g.submit({ type: 'move', team: 0, ids: all.map((o) => o.id), x: 2400, y: 2040 });
  until(g, 3000, () => all.every((o) => !o.orders.length));
  const mean = (list) => list.reduce((s, o) => s + o.x, 0) / list.length, ahead = mean(big.steeplejack) - mean(small), behind = mean(small) - mean(big.groundswell);
  let hits = 0;
  for (const a of all) for (const b of all) if (a.id < b.id && apart(a, b) < UNIT_DEFS[a.type].radius + UNIT_DEFS[b.type].radius - 1) hits++;
  check(ahead > 40 && behind > 40 && !hits, `crawler: Steeplejack ${ahead.toFixed(0)} in front, Groundswells ${behind.toFixed(0)} behind, ${hits} on top of each other`);
  console.log(`crawl  a Groundswell shells from ${first.toFixed(0)} away and only standing still, goes over walls and up a slope of 0.69 but not 0.91, and stands ${behind.toFixed(0)} behind nine Anvils with a Steeplejack ${ahead.toFixed(0)} in front of them`);
}

// --- What a dome stops, and what it doesn't. ---
/** Everybody who shoots, and how far from the target he stands: units, turrets and the big guns. */
const SHOOTERS = [
  ...['trooper', 'chatter', 'stovepipe', 'gadfly', 'anvil', 'riveter', 'slab', 'millstone', 'highball', 'drumroll', 'needle', 'volley', 'steeplejack', 'carousel', 'groundswell', 'prime'].map((t) => [t, UNIT_DEFS[t].weapon]),
  ...['pulseTower', 'spinnerPost', 'limelight', 'turnstile', 'longreach', 'downpour', 'skybreaker', 'skywheel'].map((t) => [t, BUILDING_DEFS[t].weapon]),
];

function domeChecks(check) {
  /**
   * Somebody of side 0 shoots at a Slab under a dome of `whose`, near the edge of it (or well in, for guns that scatter that far),
   * from `d` away to the west (side -1) or the east. What it lost, and what the dome did.
   */
  const scene = (type, wp, whose, d, side) => {
    const w = arena(HUGE), b = jar(w, whose, 110, 90, 1e9), inset = wp.siege ? 60 : 180, foe = dummy(w, 'slab', 1, b.x - inset * 1.2, b.y - inset);
    const x = foe.x + side * d, u = UNIT_DEFS[type] ? tough(w, type, 0, x, foe.y) : w.spawnBuilding(type, 0, Math.floor(x / TILE) - (side < 0 ? 0 : 2), Math.floor(foe.y / TILE) - 1);
    const outside = apart(u, b) > JAR.radius;
    if (UNIT_DEFS[type]) {
      u.hold = true;
      w.submit({ type: 'attack', team: 0, ids: [u.id], target: foe.id });
    } else if (!wp.siege) w.submit({ type: 'attack', team: 0, ids: [u.id], target: foe.id });
    else w.submit({ type: 'bombard', team: 0, ids: [u.id], x: foe.x, y: foe.y });
    let hits = 0, domed = 0;
    run(w, wp.siege ? 1100 : 300, () => {
      flush(w);
      for (const e of events(w, 'hit')) {
        hits++;
        if (e.what === 'dome') {
          domed++;
          const off = Math.hypot(e.x - b.x, e.y - b.y, e.z - b.z);
          check(close(off, JAR.radius, 0.5) && e.id === b.id, `dome: a shot from a ${type} was stopped ${off.toFixed(1)} from the middle`);
        }
      }
    });
    return { hits, domed, did: lost(foe), took: 1e9 - b.shield, outside, u };
  };
  let through = 0;
  for (const [type, wp] of SHOOTERS) {
    const d = Math.min(2800, Math.max(wp.minRange + 60, Math.min(wp.range * 0.85, wp.range - 40), 90)), a = scene(type, wp, 1, d, -1);
    const all = wp.arc?.scatter ? a.domed > a.hits * 0.8 : a.domed === a.hits && a.did === 0; // the widest of lobbed shots fall beside it
    check(a.outside && a.hits > 0 && all && a.took >= wp.damage * 0.99, `dome: a ${type} from ${d.toFixed(0)} away, outside: ${JSON.stringify({ ...a, u: 0 })}`);
    // The dome of whoever is shooting doesn't care.
    const own = scene(type, wp, 0, d, -1);
    check(own.hits > 0 && own.domed === 0 && own.did > 0, `dome: a ${type} was stopped by its own side's: ${JSON.stringify({ ...own, u: 0 })}`);
    // From inside, at somebody inside.
    if (wp.minRange > 400 || !UNIT_DEFS[type]) continue;
    const near = Math.max(wp.minRange + 60, Math.min(wp.range * 0.8, 200)), c = scene(type, wp, 1, near, 1);
    check(!c.outside && c.hits > 0 && c.domed === 0 && c.did > 0, `dome: a ${type} ${near.toFixed(0)} from it, inside: ${JSON.stringify({ ...c, u: 0 })}`);
    through++;
  }
  // The Prime's Surge Shot is a shot like any other.
  {
    const w = arena(HUGE), b = jar(w, 1, 110, 90, 1e9), foe = dummy(w, 'slab', 1, b.x - 250, b.y), p = tough(w, 'prime', 0, foe.x - 130, b.y);
    run(w, 1);
    const sp = UNIT_DEFS.prime.special;
    w.submit({ type: 'surge', team: 0, ids: [p.id], x: foe.x, y: foe.y, target: foe.id });
    let stopped = 0;
    run(w, 200, () => {
      flush(w);
      stopped += events(w, 'hit').filter((e) => e.weapon === sp.key && e.what === 'dome').length;
    });
    check(stopped === 1 && lost(foe) === 0, `dome: ${stopped} Surge Shots stopped, ${lost(foe)} got through`);
  }
  // Somebody inside shoots out; and two domes, one over part of the other: the first one in the way takes it.
  {
    const w = arena(HUGE), b = jar(w, 1, 110, 90, 1e9), foe = dummy(w, 'slab', 1, b.x - 450, b.y), u = tough(w, 'anvil', 0, b.x - 290, b.y);
    w.submit({ type: 'attack', team: 0, ids: [u.id], target: foe.id });
    run(w, 200, () => flush(w));
    check(lost(foe) > 0 && b.shield === 1e9, 'dome: a shot from inside to outside was stopped');
    const v = arena(HUGE), near = jar(v, 1, 100, 90, 1e9), far = jar(v, 1, 105, 90, 1e9), gun = v.spawnBuilding('longreach', 0, 50, 90);
    v.submit({ type: 'attack', team: 0, ids: [gun.id], target: far.id });
    run(v, 900, () => flush(v));
    check(near.shield < 1e9 && far.shield === 1e9, `dome: of two, ${1e9 - near.shield} and ${1e9 - far.shield} taken`);
  }
  console.log(`dome   ${SHOOTERS.length} kinds of gun and the Surge Shot stopped from outside, none by their own side's; ${through} from inside do as they please, and shoot out`);
}

// --- How strong it is, and what it costs. ---
function strengthChecks(check) {
  const { strength, fill, power, back } = JAR, up = (strength * back) / fill;
  // A new one: a while until it's there, Power for all of it, and at half the pace with half the Power.
  const start = (share) => {
    const w = arena(HUGE), b = w.spawnBuilding('bellJar', 0, 90, 90), e = w.econ[0];
    let spent = 0;
    const took = until(w, 4000, () => events(w, 'domeUp').length > 0, () => {
      spent += (e.gunOut * e.gunShare) / TICK_RATE;
      check(close(e.domeOut, e.gunOut), 'strength: what Bell Jars want is not in the books');
      e.power = share * ((fill * power) / TICK_RATE);
    });
    return { secs: took / TICK_RATE, spent, b, w };
  };
  const full = start(1), half = start(0.5);
  check(close(full.secs, up, 0.3) && close(half.secs, up * 2, 0.6), `strength: up after ${full.secs} s, with half the Power ${half.secs}`);
  check(close(full.spent, strength * back * power, 40) && close(half.spent, strength * back * power, 40), `strength: ${full.spent.toFixed(0)} and ${half.spent.toFixed(0)} Power for it`);
  check(full.b.domed && close(full.b.shield, strength * back, fill), `strength: it starts with ${full.b.shield}`);
  run(full.w, (strength * (1 - back) / fill) * TICK_RATE + 20, () => flush(full.w));
  check(full.b.shield === strength && full.w.econ[0].domeOut === 0, `strength: full with ${full.b.shield}, and it still wants ${full.w.econ[0].domeOut}`);
  {
    const w = arena(HUGE), b = w.spawnBuilding('bellJar', 0, 90, 90), site = w.spawnBuilding('bellJar', 0, 100, 90, 0.9);
    w.econ[0].power = 0;
    run(w, 400, () => (w.econ[0].power = 0));
    check(b.shield === 0 && !b.domed && site.shield === 0, 'strength: it fills up without Power, or before it is finished');
  }
  // Broken: whatever comes in that tick is stopped, and then nothing is until it's back.
  const w = arena(HUGE), b = jar(w, 1, 110, 90, 10), foe = dummy(w, 'slab', 1, b.x - 250, b.y), us = [];
  for (let k = 0; k < 6; k++) us.push(tough(w, 'anvil', 0, foe.x - 130, b.y - 50 + k * 20));
  w.submit({ type: 'attack', team: 0, ids: us.map((u) => u.id), target: foe.id });
  w.econ[1].power = 0;
  let gone = 0;
  until(w, 200, () => gone, () => {
    w.econ[1].power = 0;
    gone = events(w, 'domeDown').length;
  });
  check(gone === 1 && !b.domed && b.shield === 0 && lost(foe) === 0, `strength: broken ${gone} times, ${lost(foe)} got through in that tick`);
  run(w, 100, () => (w.econ[1].power = 0));
  check(lost(foe) > 0 && !w.combat.shields.up.length, 'strength: it still stops shots after it broke');
  const again = until(w, 4000, () => events(w, 'domeUp').length > 0, () => flush(w));
  check(close(again / TICK_RATE, up, 0.3), `strength: back after ${again / TICK_RATE} s`);
  // Shot dead: the dome goes with it.
  b.dmgIn = 1e9;
  run(w, 2);
  check(!w.combat.shields.up.length && !w.byId.has(b.id), 'strength: a dome with nothing under it');
  // How long one holds against each of the big guns, with all the Power it can use.
  const holds = ['longreach', 'downpour', 'skybreaker', 'skywheel'].map((type) => {
    const v = arena(HUGE), j = jar(v, 1, 130, 90), gun = v.spawnBuilding(type, 0, type.startsWith('sky') ? 30 : 88, 90);
    v.submit({ type: 'attack', team: 0, ids: [gun.id], target: j.id });
    const t = until(v, 300 * TICK_RATE, () => !j.domed, () => flush(v));
    return { type, secs: t < 0 ? Infinity : t / TICK_RATE };
  });
  const held = Object.fromEntries(holds.map((h) => [h.type, h.secs]));
  check(held.longreach === Infinity && held.downpour < 300 && held.skywheel < 90 && held.skywheel < held.downpour, `strength: ${JSON.stringify(held)}`);
  // All of it is in the checksum.
  const c = arena(HUGE), k = jar(c, 0, 90, 90), sum = c.checksum();
  k.shield -= 1;
  check(c.checksum() !== sum, "checksum: doesn't notice shield");
  k.shield += 1;
  k.domed = false;
  check(c.checksum() !== sum, "checksum: doesn't notice domed");
  const words = holds.map((h) => `a ${BUILDING_DEFS[h.type].name} ${h.secs === Infinity ? 'for good' : `${h.secs.toFixed(0)} s`}`);
  console.log(`jar    up after ${full.secs.toFixed(0)} s and ${Math.round(full.spent)} Power, twice as long on half; full at ${strength}; with Power it holds against ${words.join(', ')}`);
}

// --- In the fog. ---
function fogChecks(check) {
  const w = new World({ seed: 1, startingForces: false, map: HUGE, fog: true }), b = jar(w, 1, 110, 90), scout = dummy(w, 'gadfly', 0, b.x - 200, b.y);
  run(w, 3);
  const seen = () => w.known(0).buildings.find((o) => o.id === b.id);
  check(seen()?.domed && !seen().stale, 'fog: a dome in sight is not seen');
  scout.x = 500;
  run(w, 3);
  b.shield = 1;
  w.combat.shields.hits.set(b, 50);
  let news = 0, own = 0;
  // Broken where nobody of ours is looking: it's remembered as it was, and only its owner hears of it.
  const settle = w.combat.shields.settle.bind(w.combat.shields);
  w.combat.shields.settle = () => {
    if (b.domed) w.combat.shields.take(b, 5000);
    settle();
  };
  run(w, 1, () => {
    news += w.known(0).events.filter((e) => e.type === 'domeDown').length;
    own += w.known(1).events.filter((e) => e.type === 'domeDown').length;
  });
  check(!b.domed && news === 0 && own === 1 && seen().domed && seen().stale, `fog: ${news} heard, ${own} at home; remembered ${seen()?.domed ? 'up' : 'down'}`);
  // A Skybreaker in the dark is heard, not seen.
  const gun = w.spawnBuilding('skybreaker', 1, 170, 90);
  w.spawnBuilding('silo', 0, 30, 90);
  dummy(w, 'gadfly', 1, 1200, 2900);
  let far = 0, shown = 0;
  run(w, 500, () => {
    flush(w);
    far += w.known(0).distant.filter((e) => e.id === gun.id).length;
    shown += w.known(0).buildings.filter((o) => o.id === gun.id).length;
  });
  check(far > 0, 'fog: nobody hears a Skybreaker');
  console.log(`fog    a dome broken out of sight is remembered as it was; a Skybreaker's shot is heard from the dark${shown ? ', and gives it away' : ''}`);
}

// --- Whole games with it all. ---
function playOn(w, team, rng) {
  play(w, team, rng);
  const own = w.buildings.filter((b) => b.team === team), s = w.map.starts[team], submit = (cmd) => w.submit({ team, ...cmd });
  for (const u of w.entities) {
    if (u.team !== team || u.type !== 'advancedBot' || (u.orders.length && rng.next() < 0.97)) continue;
    const type = rng.pick([...T3, 'bellJar', 'fusionPlant']);
    for (let k = 0; k < 25; k++) {
      const at = w.footprintAt(type, s.x + rng.int(-16, 16) * TILE, s.y + rng.int(-16, 16) * TILE, team);
      if (!w.canPlace(team, type, at.tx, at.ty).ok) continue;
      submit({ type: 'build', ids: [u.id], building: type, tx: at.tx, ty: at.ty });
      break;
    }
  }
  for (const b of own) if (b.type === 'crucible' && b.built >= 1 && b.queue.length < 2) submit({ type: 'produce', ids: [b.id], unit: rng.next() < 0.7 ? 'groundswell' : 'steeplejack', count: 1 });
  const guns = own.filter((b) => BUILDING_DEFS[b.type].weapon?.siege), foes = w.buildings.filter((o) => o.team !== team);
  if (guns.length && foes.length && rng.next() < 0.3) submit({ type: 'attack', ids: [rng.pick(guns).id], target: rng.pick(foes).id });
}

function gameChecks(check) {
  const TICKS = 7000, EVERY = 100, tally = [];
  let walked = 0;
  for (const [seed, fog] of [[7, false], [19, true]]) {
    const tag = `game seed ${seed}:`, rng = new Rng(seed), sums = [], seen = {};
    const start = () => {
      const w = headStart(seed, fog);
      for (const [team, m] of w.map.starts.entries()) {
        for (const type of ['fusionPlant', 'fusionPlant', 'crucible', 'bellJar', 'skywheel']) {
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
    const gift = (v) => { if (v.tick % 100 === 0) for (const e of v.econ) Object.assign(e, { alloy: Math.min(e.alloyMax, e.alloy + 500), power: Math.min(e.powerMax, e.power + 5000), isotope: Math.min(e.isotopeMax, e.isotope + 120) }); };
    while (w.tick < TICKS) {
      if (w.tick % 40 === 0) for (const team of [0, 1]) playOn(w, team, rng);
      gift(w);
      w.step();
      if (w.tick % EVERY === 0) sums.push(w.checksum());
      for (const e of w.events) {
        const what = e.type === 'built' ? `built ${e.building}` : e.type === 'produced' ? `made ${e.unit}` : e.type === 'hit' && e.what === 'dome' ? 'stopped' : e.type;
        seen[what] = (seen[what] ?? 0) + 1;
      }
      for (const b of w.buildings) {
        if (b.type !== 'bellJar') continue;
        if (!(b.shield >= 0 && b.shield <= JAR.strength) || (b.domed && !b.shield) || (b.built < 1 && b.shield)) bad(`a dome is odd: ${b.shield}, ${b.domed}`);
      }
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
    check(seen.stopped > 20 && seen.domeUp >= 2, `${tag} not much of it: ${JSON.stringify(seen)}`);
    walked += seen['made groundswell'] ?? 0;
    tally.push(`${seen.stopped} shots stopped, domes up ${seen.domeUp} times and down ${seen.domeDown ?? 0}, ${seen['made groundswell'] ?? 0} Groundswells, final ${sums.at(-1).toString(16)}`);
  }
  check(walked > 0, 'game: no Groundswells in any of them');
  console.log(`game   ${tally.join('; ')}; replays agree`);
}

// --- How long it takes. ---
function speedChecks(check) {
  const w = new World({ seed: 42, size: MAP_SIZES.medium, startingForces: false }), m = w.map, rng = new Rng(5);
  const TYPES = ['trooper', 'anvil', 'chatter', 'slab', 'stovepipe', 'millstone', 'riveter', 'anvil', 'highball', 'groundswell'];
  for (const team of [0, 1]) {
    const side = team ? 1 : -1;
    for (const type of ['skybreaker', 'skybreaker', 'skywheel', 'skywheel', 'bellJar', 'bellJar', 'bellJar', 'bellJar', ...Array(24).fill('solar')]) {
      const at = placeNear(w, type, Math.round(m.W / 2 + side * rng.int(6, 40)), Math.round(m.H / 2 + rng.int(-22, 22)));
      if (at) w.spawnBuilding(type, team, at.tx, at.ty).hp = FOREVER;
    }
    for (let k = 0, n = 0; k < 4000 && n < 100; k++) {
      const type = TYPES[k % 10], x = m.worldW / 2 + side * rng.int(80, 900), y = m.worldH / 2 + rng.int(-700, 700);
      if (!w.grids[UNIT_DEFS[type].cls].roomAt(x, y, 8)) continue;
      tough(w, type, team, x, y);
      n++;
    }
  }
  run(w, 100);
  let total = 0, worst = 0;
  for (let k = 0; k < 600; k++) {
    flush(w);
    for (const b of w.buildings) if (b.type === 'bellJar') Object.assign(b, { shield: JAR.strength, domed: true });
    const t = performance.now();
    w.step();
    const ms = performance.now() - t;
    total += ms;
    worst = Math.max(worst, ms);
  }
  const jars = w.buildings.filter((b) => b.type === 'bellJar').length;
  check(jars >= 6, `speed: only ${jars} Bell Jars`);
  console.log(`perf   200 units, ${w.buildings.length} buildings, ${jars} domes and 8 guns that reach across the map: ${(total / 600).toFixed(3)} ms/tick avg, worst tick ${worst.toFixed(1)}`);
}
