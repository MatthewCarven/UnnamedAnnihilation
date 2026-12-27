// Checks for the fog of war, run by headless.mjs: who sees what, radar and jamming, what is
// remembered, what guns and orders make of all that, and whole games in it. The units of
// this part of tech level 2 as well: the Needle, the Volley and the Murk.

import { World } from '../game/src/sim/world.js';
import { HEIGHT_SCALE, MAP_SIZES, SEA_LEVEL, TILE, TICK_RATE } from '../game/src/sim/constants.js';
import { UNIT_DEFS, BUILDING_DEFS, BUILDING_TYPES, SITE_SIGHT } from '../game/src/sim/defs.js';
import { Rng } from '../game/src/sim/rng.js';
import { madeMap, dummy, hunt, lost, run } from './combat-checks.mjs';
import { placeNear } from './base-checks.mjs';
import { apart, close, doing, events, headStart, play, shotsBy, tough, until, WIDE } from './t1-checks.mjs';

const MID = 2048; // the middle of WIDE
const foggy = (map = WIDE, seed = 1) => new World({ seed, startingForces: false, map, fog: true });
const sees = (team, o) => (o.seenBy & (1 << team)) !== 0, hears = (team, o) => (o.blipTo & (1 << team)) !== 0;
const flush = (w) => { for (const e of w.econ) Object.assign(e, { alloy: e.alloyMax, power: e.powerMax }); };

export function fogChecks(check) {
  sightChecks(check);
  radarChecks(check);
  memoryChecks(check);
  gunChecks(check);
  orderChecks(check);
  knownChecks(check);
  gameChecks(check);
  speedChecks(check);
}

// --- What there is to see. ---
function sightChecks(check) {
  // On the flat: a circle, to the tile, and what's in it.
  for (const type of ['trooper', 'gadfly']) {
    const w = foggy(), u = w.spawnUnit(type, 0, MID + 16, MID + 16), r = UNIT_DEFS[type].sight;
    w.sight.step();
    let wrong = 0;
    for (let y = 16; y < WIDE.worldH; y += TILE) for (let x = 16; x < WIDE.worldW; x += TILE) if (w.sight.sees(0, x, y) !== Math.hypot(x - u.x, y - u.y) <= r) wrong++;
    check(wrong === 0, `sight: ${wrong} tiles seen wrongly round a ${type}`);
    const near = dummy(w, 'anvil', 1, u.x + r - 40, u.y), far = dummy(w, 'anvil', 1, u.x - r - 40, u.y);
    w.sight.step();
    check(sees(0, near) && !sees(0, far) && !hears(0, far) && sees(1, near) && sees(1, far), `sight: a ${type} sees ${sees(0, near)}, ${sees(0, far)}`);
    near.x = u.x + r + 40; // and it's only the tile that counts, not when it was last looked at
    far.x = u.x - r + 40;
    w.sight.step();
    check(!sees(0, near) && sees(0, far), 'sight: goes by where they were');
  }
  // A ridge hides what's behind it, from both sides, and not from whoever is on top of it.
  const ridge = madeMap(128, (x) => 40 + 130 * Math.max(0, 1 - Math.abs(x - 63.5) / 4));
  {
    const w = foggy(ridge), left = dummy(w, 'gadfly', 0, MID - 260, MID), right = dummy(w, 'gadfly', 1, MID + 260, MID), front = dummy(w, 'gadfly', 1, MID - 500, MID);
    w.sight.step();
    check(!sees(0, right) && sees(0, front) && sees(1, left), 'sight: through a ridge, or not on this side of it');
    const up = dummy(w, 'gadfly', 0, MID, MID);
    w.sight.step();
    check(sees(0, right) && sees(1, up), 'sight: from the top of a ridge there is nothing to see');
  }
  // Against another way of working it out: walk the line from the eye, on real ground. They can't agree on every tile, but nearly.
  {
    const w = new World({ seed: 42, size: MAP_SIZES.small, startingForces: false, fog: true }), rng = new Rng(4), { W, H, heights } = w.map, all = { tiles: 0, off: 0, hidden: 0 };
    const at = (x, y) => Math.max(0, (heights[y * W + x] - SEA_LEVEL) * HEIGHT_SCALE);
    const ground = (x, y) => {
      const x0 = Math.min(W - 2, Math.floor(x)), y0 = Math.min(H - 2, Math.floor(y)), fx = x - x0, fy = y - y0;
      return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
    };
    for (let k = 0; k < 60; k++) {
      const cx = rng.int(16, W - 17), cy = rng.int(16, H - 17), r = 420 / TILE, got = new Set(w.sight.view(cy * W + cx, 420, 18)), eye = at(cx, cy) + 18 + 8;
      for (let y = Math.ceil(cy - r); y <= cy + r; y++) {
        for (let x = Math.ceil(cx - r); x <= cx + r; x++) {
          const d = Math.hypot(x - cx, y - cy), n = Math.ceil(d * 2);
          if (d > r || !d) continue;
          let clear = true;
          for (let j = 1; j < n && clear; j++) clear = ground(cx + ((x - cx) * j) / n, cy + ((y - cy) * j) / n) <= eye + ((at(x, y) + 16 - eye) * j) / n;
          all.tiles++;
          if (!clear) all.hidden++;
          if (clear !== got.has(y * W + x)) all.off++;
        }
      }
    }
    check(all.hidden > 0.04 * all.tiles && all.off < 0.05 * all.tiles, `sight: ${all.off} of ${all.tiles} tiles differ from walking the line, ${all.hidden} hidden`);
    console.log(`sight  ${((100 * all.hidden) / all.tiles).toFixed(1)}% of what's within 420 is behind a hill, on seed 42; ${((100 * all.off) / all.tiles).toFixed(1)}% of tiles are judged otherwise by walking the line`);
  }
  // Buildings see too, less while they're going up. One that's half in sight is in sight.
  {
    const w = foggy(), b = w.spawnBuilding('pulseTower', 0, 60, 60, 0.5), at = (d) => w.sight.sees(0, b.x + d, b.y);
    w.sight.step();
    check(at(SITE_SIGHT - 40) && !at(SITE_SIGHT + 40), 'sight: from a site');
    b.built = 1;
    w.sight.step();
    check(at(BUILDING_DEFS.pulseTower.sight - 40) && !at(BUILDING_DEFS.pulseTower.sight + 40), 'sight: from a tower');
    const yard = w.spawnBuilding('motorYard', 1, 60 + 15, 59);
    w.sight.step();
    check(sees(0, yard) && !w.sight.sees(0, yard.x, yard.y), 'sight: a building with one end in sight');
  }
}

// --- Radar, jamming, and giving yourself away. ---
function radarChecks(check) {
  const { radar } = BUILDING_DEFS.radarMast, { jams } = UNIT_DEFS.murk;
  {
    const ridge = madeMap(128, (x) => 40 + 200 * Math.max(0, 1 - Math.abs(x - 63.5) / 4)), w = foggy(ridge), mast = w.spawnBuilding('radarMast', 0, 40, 63);
    const near = dummy(w, 'anvil', 1, mast.x + radar - 20, mast.y), far = dummy(w, 'anvil', 1, mast.x + radar + 20, mast.y + 40), shed = w.spawnBuilding('silo', 1, 60, 90);
    const blips = () => [near, far, shed].map((o) => Number(hears(0, o))).join('');
    run(w, 1);
    check(blips() === '101' && !sees(0, near) && !hears(1, mast), `radar: shows ${blips()} of three behind a ridge`);
    const murk = dummy(w, 'murk', 1, near.x + jams - 20, near.y);
    run(w, 1);
    check(blips() === '001' && !hears(0, murk), `radar: with a Murk about it shows ${blips()}`);
    murk.x += 60;
    run(w, 1);
    check(blips() === '101', `radar: with a Murk too far off it shows ${blips()}`);
    murk.x -= 60;
    dummy(w, 'gadfly', 0, near.x, near.y + 300);
    run(w, 1);
    check(sees(0, near) && !hears(0, near), 'radar: a jammer hides nobody from plain sight');
    // Without Power it goes off, and comes back a while after there is some.
    murk.x = 100;
    run(w, 1);
    Object.assign(w.econ[0], { power: 0 });
    run(w, 1);
    const off = w.econ[0].blackout;
    run(w, 1);
    check(off > 0 && !hears(0, shed), 'radar: works without Power');
    w.econ[0].power = 1000;
    const back = until(w, 200, () => hears(0, shed));
    check(back > 20 && back < 60, `radar: back on after ${back} ticks`);
    const before = w.econ[0].power;
    run(w, 20);
    check(close(before - w.econ[0].power, BUILDING_DEFS.radarMast.upkeep, 1e-6), `radar: took ${before - w.econ[0].power} Power in a second`);
    check(close(w.econ[0].powerOut, BUILDING_DEFS.radarMast.upkeep), 'radar: its Power is not in what is spent');
  }
  // The jammer's Power too. An unfinished mast does nothing.
  {
    const w = foggy();
    const site = w.spawnBuilding('radarMast', 0, 20, 63, 0.9), foe = dummy(w, 'trooper', 1, 1600, MID);
    run(w, 1);
    check(!hears(0, foe) && w.econ[0].watchOut === 0, 'radar: from a site');
    site.built = 1;
    const jam = w.spawnBuilding('jammerTower', 1, 45, 63);
    run(w, 1);
    check(!hears(0, foe) && !hears(0, jam), 'jammer: hides nobody');
    w.econ[1].power = 0;
    run(w, 2);
    check(hears(0, foe) && hears(0, jam), 'jammer: works without Power');
  }
  // Blips move once a second, and a gun that hits something out of the fog shows for five.
  {
    const w = foggy(), mast = w.spawnBuilding('radarMast', 0, 20, 63), u = w.spawnUnit('gadfly', 1, 1900, MID);
    w.submit({ type: 'move', team: 1, ids: [u.id], x: 1900, y: MID + 1500 });
    const moves = [];
    let last = null;
    run(w, 100, () => {
      const b = w.known(0).blips[0];
      if (last && b && (b.x !== last.x || b.y !== last.y)) moves.push(w.tick);
      last = b;
    });
    check(moves.length >= 4 && moves.every((t, k) => !k || t - moves[k - 1] === TICK_RATE) && Object.keys(last).join() === 'id,x,y', `blips: moved at ${moves}, and tell ${Object.keys(last)}`);
    check(mast.seenBy === 1, 'blips: the mast itself is seen');
    const v = foggy(), gun = tough(v, 'highball', 1, 2700, MID), target = dummy(v, 'prime', 0, 1900, MID), spy = dummy(v, 'gadfly', 1, 1950, MID + 420);
    const hit = until(v, 600, () => lost(target) > 0);
    check(hit > 0 && gun.exposed > v.tick, 'exposed: a Highball with somebody to see for it hits nothing, or keeps its secret');
    run(v, 1);
    check(hears(0, gun) && !sees(0, gun), 'exposed: the gun is not on the map of those it hit');
    spy.x = 3900;
    gun.cool = 1e9;
    const until5 = until(v, 400, () => !hears(0, gun));
    check(until5 > 20 && until5 <= 5 * TICK_RATE + 60, `exposed: for ${until5} ticks`);
    gun.exposed = v.tick + 100;
    dummy(v, 'murk', 1, 2700, MID + 200);
    run(v, 1);
    check(!hears(0, gun), 'exposed: beside a jammer too');
  }
}

// --- Buildings are remembered as they were. ---
function memoryChecks(check) {
  const w = foggy(), shed = w.spawnBuilding('silo', 1, 80, 63), other = w.spawnBuilding('silo', 1, 100, 63), spy = dummy(w, 'gadfly', 0, shed.x - 300, shed.y);
  const known = () => w.known(0).buildings.map((b) => `${b.type}${b.stale ? ' remembered' : ''}`).join();
  run(w, 1);
  check(known() === 'silo', `memory: knows ${known()}`);
  spy.x -= 1000;
  run(w, 1);
  shed.hp = 7;
  run(w, 1);
  const kept = w.known(0).buildings[0];
  check(known() === 'silo remembered' && kept.hp === BUILDING_DEFS.silo.hp && kept !== shed && kept.id === shed.id, `memory: out of sight it is ${known()}, with ${kept?.hp} health`);
  check(w.known(0).byId.get(shed.id) === kept && !w.known(0).byId.has(other.id) && w.known(0).plots.at(80, 63) === shed.id && !w.known(0).plots.at(100, 63), 'memory: by its id or its tile');
  shed.dmgIn = 1e6;
  run(w, 5);
  check(!w.byId.has(shed.id) && known() === 'silo remembered' && w.sight.ghost(0, shed.id) !== null, 'memory: gone from it the moment it falls');
  // Sent at something that isn't there any more, they go and look. Then they know.
  const tank = w.spawnUnit('anvil', 0, shed.x - 900, shed.y);
  w.submit({ type: 'attack', team: 0, ids: [tank.id], target: shed.id });
  run(w, 2);
  check(doing(tank) === 'attackMove', `memory: an attack on one that has gone is on ${doing(tank)}`);
  check(until(w, 600, () => !w.known(0).buildings.length) > 60, 'memory: never found out');
  run(w, 40);
  check(w.known(0).wrecks.length === 1, `memory: ${w.known(0).wrecks.length} wrecks where it stood`);

  // An enemy building nobody knows of doesn't stop anybody planning on its ground, and no more than that.
  const v = foggy(), b = v.spawnBuilding('silo', 1, 80, 63), rover = v.spawnUnit('builderRover', 0, b.x - 900, b.y);
  check(v.canPlace(0, 'solar', 80, 63).ok && !v.canPlace(1, 'solar', 80, 63).ok && !v.plots.canPlace('solar', 80, 63, 0, true).ok, 'placing: says that something unseen is there');
  v.submit({ type: 'build', team: 0, ids: [rover.id], building: 'solar', tx: 80, ty: 63 });
  run(v, 2);
  check(doing(rover) === 'build', `placing: the builder is on ${doing(rover)}`);
  until(v, 900, () => doing(rover) === 'idle');
  check(doing(rover) === 'idle' && v.buildings.length === 1 && !v.canPlace(0, 'solar', 80, 63).ok, 'placing: the builder gets there and builds it all the same, or still thinks it could');
  // Even if a hill hides it to the last, it isn't put up on top of the other.
  b.knownTo = b.seenBy = 2;
  v.sight.step = () => {};
  v.submit({ type: 'build', team: 0, ids: [rover.id], building: 'solar', tx: 80, ty: 63 });
  run(v, 200);
  check(v.buildings.length === 1 && doing(rover) === 'idle', 'placing: two buildings on one tile');

  // Wrecks: yours to use once you've seen them.
  const x = foggy(), dead = x.spawnUnit('slab', 1, 1500, 2300), foe = x.spawnUnit('anvil', 1, 1540, 2300), digger = x.spawnUnit('builderBot', 0, 500, 2300);
  dead.dmgIn = 1e6;
  foe.hold = true;
  run(x, 2);
  check(x.wrecks.length === 1 && !x.known(0).wrecks.length && x.known(1).wrecks.length === 1 && !x.known(0).wrecksIn(1500, 2300, 300).length, 'wrecks: known to those who never saw them');
  x.submit({ type: 'reclaim', team: 0, ids: [digger.id], x: 1500, y: 2300, r: 300 });
  run(x, 3);
  check(doing(digger) === 'idle', `wrecks: a builder goes for one nobody has seen: ${doing(digger)}`);
  dummy(x, 'gadfly', 0, 1300, 2300);
  run(x, 1);
  x.submit({ type: 'reclaim', team: 0, ids: [digger.id], x: 1500, y: 2300, r: 300 });
  run(x, 3);
  check(doing(digger) === 'reclaim' && x.known(0).wrecks.length === 1, `wrecks: and not for one that has been: ${doing(digger)}`);
}

// --- Guns shoot at what somebody sees; artillery at blips too, but wide. ---
function gunChecks(check) {
  // A Pulse Tower's own eyes are better than its gun; a Needle's aren't.
  {
    const { range } = UNIT_DEFS.needle.weapon, d = range - 20;
    check(range > UNIT_DEFS.needle.sight, 'needle: sees as far as it shoots');
    const w = foggy(), gun = w.spawnUnit('needle', 0, 1500, MID), foe = dummy(w, 'slab', 1, 1500 + d, MID);
    gun.hold = true;
    let shots = 0;
    run(w, 200, () => { flush(w); shots += shotsBy(w, gun); });
    check(shots === 0, `needle: ${shots} shots at somebody it can't see`);
    const eyes = dummy(w, 'trooper', 0, foe.x, foe.y + 350);
    run(w, 200, () => { flush(w); shots += shotsBy(w, gun); });
    check(shots >= 2 && lost(foe) > 0, `needle: ${shots} shots with a Trooper to see for it`);
    eyes.y += 400;
    run(w, 20);
    shots = 0;
    run(w, 200, () => { flush(w); shots += shotsBy(w, gun); });
    check(shots === 0 && !gun.target, `needle: ${shots} shots after it lost sight`);
  }
  // Radar is good enough for a Highball, not for an Anvil; and it lands wider.
  {
    const spread = (radar) => {
      const w = foggy(WIDE, 7), gun = tough(w, 'highball', 0, 1200, MID), foe = dummy(w, 'slab', 1, 1850, MID), off = [];
      if (radar) w.spawnBuilding('radarMast', 0, 20, 63);
      else dummy(w, 'gadfly', 0, 1850, MID + 500);
      gun.hold = true;
      run(w, 6000, () => {
        flush(w);
        foe.exposed = 0;
        for (const e of events(w, 'hit')) off.push(Math.hypot(e.x - foe.x, e.y - foe.y));
      });
      return { n: off.length, off: off.reduce((a, b) => a + b, 0) / off.length };
    };
    const seen = spread(false), blip = spread(true);
    check(seen.n > 50 && blip.n > 50 && blip.off > seen.off * 1.6, `blind fire: ${blip.n} shells landed ${blip.off.toFixed(0)} off, against ${seen.n} and ${seen.off.toFixed(0)} in plain sight`);
    const w = foggy(), tank = w.spawnUnit('anvil', 0, 1200, MID), foe = dummy(w, 'slab', 1, 1200 + 240, MID);
    tank.hold = true;
    w.sight.step = () => { foe.seenBy = 2; foe.blipTo = 1; };
    let shots = 0;
    run(w, 100, () => { shots += shotsBy(w, tank); });
    check(shots === 0, `blind fire: ${shots} shots by an Anvil at a blip`);
    console.log(`blind  a Highball's shells land ${seen.off.toFixed(0)} off a target 650 away in plain sight, ${blip.off.toFixed(0)} off one on radar`);
  }
  // A Longreach shells what it knows of, without anybody there, and never what it doesn't.
  {
    const w = foggy(), gun = w.spawnBuilding('longreach', 0, 20, 63), a = w.spawnBuilding('silo', 1, 70, 63), b = w.spawnBuilding('silo', 1, 60, 63);
    a.hp = b.hp = 1e9;
    a.knownTo |= 1;
    let shots = 0;
    run(w, 700, () => { flush(w); shots += shotsBy(w, gun); });
    check(shots >= 2 && gun.target === a.id && a.hp < 1e9 && b.hp === 1e9, `longreach: ${shots} shots, at ${gun.target === a.id ? 'the one it knows' : gun.target}`);
    w.submit({ type: 'attack', team: 0, ids: [gun.id], target: b.id });
    run(w, 2);
    check(!gun.fireAt, 'longreach: takes an order about something nobody knows of');
  }
  // The Volley: eight in a row, then a long wait; much worse for buildings than for anybody else.
  {
    const wp = UNIT_DEFS.volley.weapon, w = foggy(), truck = tough(w, 'volley', 0, 1200, MID), b = w.spawnBuilding('turnstile', 1, 66, 63), times = [];
    b.hp = 1e9;
    b.cool = 1e9;
    dummy(w, 'gadfly', 0, b.x, b.y + 500);
    truck.hold = true;
    run(w, 900, () => { flush(w); for (let k = shotsBy(w, truck); k > 0; k--) times.push(w.tick); });
    const gaps = times.slice(1).map((t, k) => t - times[k]), long = gaps.map((g, k) => (g > 20 ? k : -1)).filter((k) => k >= 0);
    check(times.length >= 24 && long.every((k, i) => (k + 1) % wp.burst === 0 && gaps[k] >= wp.reload * TICK_RATE - 5) && long.length === Math.ceil(times.length / wp.burst) - 1, `volley: gaps of ${gaps}`);
    const secs = 900 / TICK_RATE, dps = (1e9 - b.hp) / secs;
    const v = foggy(), other = tough(v, 'volley', 0, 1200, MID), tank = dummy(v, 'slab', 1, b.x, b.y);
    dummy(v, 'gadfly', 0, b.x, b.y + 500);
    other.hold = true;
    run(v, 900, () => flush(v));
    check(dps > 2.2 * (lost(tank) / secs) && lost(tank) > 0, `volley: ${dps.toFixed(1)} a second on a tower, ${(lost(tank) / secs).toFixed(1)} on a tank`);
    console.log(`volley ${dps.toFixed(1)} damage a second on a tower, ${(lost(tank) / secs).toFixed(1)} on a Slab, ${times.length} missiles in ${secs} s`);
  }
}

// --- Orders about somebody who can't be seen. ---
function orderChecks(check) {
  {
    const w = foggy(), tank = w.spawnUnit('anvil', 0, 1000, MID), foe = dummy(w, 'trooper', 1, 2600, MID);
    const order = () => {
      w.submit({ type: 'attack', team: 0, ids: [tank.id], target: foe.id });
      run(w, 1);
      return doing(tank);
    };
    check(order() === 'idle', 'orders: an attack on somebody nobody has seen');
    const mast = w.spawnBuilding('radarMast', 0, 45, 40);
    run(w, 1);
    check(order() === 'attack', 'orders: an attack on a blip is refused');
    w.submit({ type: 'stop', team: 0, ids: [tank.id] });
    run(w, 1);
    // It follows a blip, and when there isn't one any more goes to where that was; and leaves it at that.
    order();
    foe.x = 2300;
    run(w, 2);
    check(tank.orders[0].x === 2300, 'orders: loses a blip that moves');
    mast.dmgIn = 1e6;
    run(w, 1);
    foe.y = MID + 1200;
    run(w, 5);
    check(tank.orders[0]?.x === 2300 && tank.orders[0].y === MID, 'orders: knows where somebody went who has gone into the fog');
    const took = until(w, 1200, () => doing(tank) === 'idle');
    check(took > 100 && apart(tank, { x: 2300, y: MID }) < UNIT_DEFS.anvil.sight + 40, `orders: gave up after ${took} ticks, ${apart(tank, { x: 2300, y: MID }).toFixed(0)} from there`);
  }
  // Shelled out of the fog, idle units go and see about it, and come back when there's nobody.
  {
    const w = foggy(), squad = [-20, 0, 20].map((d) => w.spawnUnit('anvil', 0, 1200, MID + d)), gun = w.spawnUnit('highball', 1, 1950, MID);
    gun.hold = true;
    dummy(w, 'gadfly', 1, 1200, MID + 560);
    for (const u of squad) u.hp = 1e9;
    check(until(w, 1200, () => gun.dead) > 0, "answering: three Anvils never found the Highball in the fog");
    const v = foggy(), one = tough(v, 'anvil', 0, 1200, MID), far = dummy(v, 'highball', 1, 1950, MID);
    one.dmgIn = 1;
    v.combat.noteHurt(one, far.id);
    run(v, 1);
    v.combat.noteHurt(one, far.id);
    v.combat.settle();
    v.step();
    one.orders.length || v.giveOrder(one, { kind: 'answer', x: far.x, y: far.y, field: null, goal: -1, lost: false, target: far.id, post: { x: 1200, y: MID } }, false);
    far.exposed = 0;
    far.y += 1300;
    run(v, 100);
    const back = until(v, 1500, () => doing(one) === 'idle');
    check(back > 0 && apart(one, { x: 1200, y: MID }) < 15, `answering: with nobody there it ended ${apart(one, { x: 1200, y: MID }).toFixed(0)} from its post, on ${doing(one)}`);
  }
}

// --- The world as one side knows it. ---
function knownChecks(check) {
  const w = foggy(), mine = w.spawnUnit('anvil', 0, 1000, MID), near = dummy(w, 'anvil', 1, 1300, MID), far = dummy(w, 'anvil', 1, 3000, MID), b = w.spawnBuilding('longreach', 1, 90, 20);
  run(w, 1);
  const k = w.known(0);
  check(k.entities.map((u) => u.id).join() === `${mine.id},${near.id}` && k.byId.get(far.id) === undefined && k.byId.get(near.id) === near && k.tick === w.tick && k.econ === w.econ, `known: ${k.entities.length} units`);
  check(w.known(0) === k, 'known: made twice in one tick');
  // What goes on out there can't be seen, but a big gun can be heard.
  w.step = Object.getPrototypeOf(w).step;
  b.fireAt = { target: 0, x: b.x - 900, y: b.y, z: 60 };
  let heard = 0, told = 0;
  run(w, 400, () => {
    flush(w);
    const at = w.known(0);
    heard += at.distant.length;
    told += at.events.filter((e) => e.id === b.id).length + at.shots.filter((p) => p.owner === b.id).length;
  });
  check(heard >= 1 && told === 0, `known: heard ${heard} shots of a far-off Longreach, and saw ${told} things of it`);
  // Its commands go to the world itself.
  w.known(0).submit({ type: 'move', team: 0, ids: [mine.id], x: 1000, y: 1000 });
  run(w, 1);
  check(doing(mine) === 'move' && w.commandLog.length === 1, 'known: a command given to it is lost');
  const v = new World({ seed: 1, startingForces: false, map: WIDE });
  check(v.known(0) === v, 'known: without fog it should be the world itself');
  // It's over: nothing is hidden.
  const e = new World({ startingForces: false, map: WIDE, victory: 'prime', fog: true }), primes = [600, 3400].map((x, t) => e.spawnUnit('prime', t, x, MID)), odd = e.spawnUnit('anvil', 1, 3400, 300);
  run(e, 1);
  check(!sees(0, odd), 'known: before the end');
  primes[1].dmgIn = 1e6;
  run(e, 2);
  check(e.over?.winner === 0 && e.known(0) === e && sees(0, odd) && e.sight.sees(0, 10, 10), 'known: the end lifts the fog');
}

// --- Whole games in it. ---
function gameChecks(check) {
  const TICKS = 7000, EVERY = 100, tally = [];
  for (const seed of [6, 17]) {
    const tag = `game seed ${seed}:`, rng = new Rng(seed), sums = [], seen = { shots: 0, blips: 0, remembered: 0, blind: 0, jammed: 0 };
    const start = () => {
      const w = headStart(seed, true);
      for (const [team, m] of w.map.starts.entries()) {
        for (const type of ['fusionPlant', 'heavyYard', 'advancedYard', 'radarMast', 'jammerTower', 'longreach']) {
          const { w: wide, h } = BUILDING_DEFS[type], at = placeNear(w, type, m.tx, m.ty, (x, y) => !w.plots.unitsOn(x, y, wide, h).length);
          w.spawnBuilding(type, team, at.tx, at.ty);
        }
        const { x, y } = w.entities.find((u) => u.team === team && u.type === 'prime');
        for (const [k, type] of ['needle', 'volley', 'murk', 'advancedBot'].entries()) w.spawnUnit(type, team, x + 30 + 20 * k, y + 40);
      }
      return w;
    };
    const w = start();
    let errors = 0;
    const bad = (msg) => { if (errors++ < 5) check(false, `${tag} ${msg} at tick ${w.tick}`); };
    const gift = (v) => { if (v.tick % 100 === 0) for (const e of v.econ) { e.alloy = Math.min(e.alloyMax, e.alloy + 200); e.power = Math.min(e.powerMax, e.power + 900); } };
    while (w.tick < TICKS) {
      if (w.tick % 40 === 0) for (const team of [0, 1]) play(w, team, rng);
      if (w.tick % 600 === 300) hunt(w, rng.int(0, 1));
      gift(w);
      w.step();
      if (w.tick % EVERY === 0) sums.push(w.checksum());
      for (const o of [...w.entities, ...w.buildings]) {
        const wp = (UNIT_DEFS[o.type] ?? BUILDING_DEFS[o.type]).weapon, t = o.target ? w.byId.get(o.target) : null;
        if (!(o.seenBy & (1 << o.team)) || (o.seenBy & o.blipTo)) bad(`${o.type} #${o.id} is seen by ${o.seenBy} and a blip to ${o.blipTo}`);
        if (o.blipTo) seen.blips++;
        // Whoever shot this tick could aim at it when it did.
        if (t && t.team !== o.team && shotsBy(w, o)) {
          seen.shots++;
          if (!w.combat.spots(o, wp, t)) bad(`${o.type} #${o.id} shoots at a ${t.type} it knows nothing of`);
          if (!sees(o.team, t)) {
            seen.blind++;
            if (!wp.arc) bad(`${o.type} #${o.id} sees through hills`);
          }
        }
      }
      for (const team of [0, 1]) for (const b of w.sight.memory[team].values()) {
        seen.remembered++;
        if (b.team === team || w.sight.anyTile(w.sight.counts[team], b)) bad(`side ${team} remembers a ${b.type} it can see`);
      }
      if (w.tick % 250 === 0) { // the counts, kept up as people move, against counting afresh
        const s = w.sight;
        w.tick += 0.5; // a look between two ticks, or those who died in this one would still count
        s.look();
        w.tick -= 0.5;
        const eyes = [...s.eyes.values()], fresh = s.counts.map((c) => new Uint16Array(c.length));
        const alive = new Set([...w.entities, ...w.buildings].map((o) => o.id));
        for (const e of eyes) for (const i of e.tiles) fresh[e.team][i]++;
        if (eyes.length !== alive.size || s.counts.some((c, t) => c.some((n, i) => n !== fresh[t][i]))) bad('the counts have gone wrong');
      }
    }
    const log = JSON.parse(JSON.stringify(w.commandLog)), v = start();
    for (const e of log) v.schedule(e.tick, e.cmd);
    let off = -1;
    while (v.tick < TICKS && off < 0) {
      gift(v);
      v.step();
      if (v.tick % EVERY === 0 && v.checksum() !== sums[v.tick / EVERY - 1]) off = v.tick;
    }
    check(off < 0, `${tag} the replay went another way by tick ${off}`);
    check(seen.shots > 200 && seen.blips > 2000 && seen.remembered > 500 && seen.blind > 3, `${tag} not much of a game: ${JSON.stringify(seen)}`);
    tally.push(`${seen.shots} aimed shots, ${seen.blind} of them at what couldn't be seen`);
  }
  // What's remembered, and who is exposed, are in the checksum.
  const w = foggy(), u = dummy(w, 'anvil', 1, 1000, MID), b = w.spawnBuilding('silo', 1, 50, 20), sum = w.checksum(), missing = [];
  u.exposed = 9;
  if (w.checksum() === sum) missing.push('exposed');
  u.exposed = 0;
  w.sight.memory[0].set(b.id, b);
  if (w.checksum() === sum) missing.push('memory');
  w.sight.memory[0].clear();
  w.econ[0].blackout = 3;
  if (w.checksum() === sum) missing.push('blackout');
  w.econ[0].blackout = 0;
  check(!missing.length && w.checksum() === sum, `checksum: doesn't notice ${missing}`);
  console.log(`games  ${TICKS / TICK_RATE} s each in the fog, replayed to the same checksums: ${tally.join('; ')}`);
}

// --- Speed. Reported, not gated. ---
function speedChecks(check) {
  const w = new World({ seed: 42, size: MAP_SIZES.large, startingForces: false, bases: [0, 1], fog: true }), rng = new Rng(5), ids = [[], []];
  for (let k = 0; k < 300; k++) {
    const team = k % 2, s = w.map.starts[team], type = rng.pick(['trooper', 'anvil', 'gadfly', 'slab', 'highball']);
    ids[team].push(tough(w, type, team, s.x + rng.int(-300, 300), s.y + rng.int(-300, 300)).id);
  }
  for (const team of [0, 1]) w.submit({ type: 'attackMove', team, ids: ids[team], x: w.map.worldW / 2, y: w.map.worldH / 2 });
  w.step();
  const step = w.sight.step.bind(w.sight);
  let total = 0, worst = 0;
  w.sight.step = () => {
    const t = performance.now();
    step();
    const ms = performance.now() - t;
    total += ms;
    worst = Math.max(worst, ms);
  };
  run(w, 1200);
  check(BUILDING_TYPES.every((t) => BUILDING_DEFS[t].sight > 0), 'sight: a building that is blind');
  console.log(`perf   300 units on the move on a large map: who sees what takes ${(total / 1200).toFixed(3)} ms/tick avg, worst tick ${worst.toFixed(1)}`);
}
