// Checks for the rest of T1, run by headless.mjs: idle units answering fire, guns
// on Power, turrets and Barricades, builders repairing and assisting, scrapping,
// wind and geothermal Power, and whole games with all of it going on. Most use a
// small hand-made map so that only the thing under test varies.

import { World } from '../game/src/sim/world.js';
import { MAP_SIZES, TILE, TICK_RATE } from '../game/src/sim/constants.js';
import { UNIT_DEFS, UNIT_TYPES, BUILDING_DEFS, BUILDING_TYPES, WEAPONS, REPAIR_SHARE, SCRAP_SHARE, START_STOCK } from '../game/src/sim/defs.js';
import { angleDiff } from '../game/src/sim/fmath.js';
import { answerFire } from '../game/src/sim/answer.js';
import { windAt } from '../game/src/sim/wind.js';
import { Rng } from '../game/src/sim/rng.js';
import { idle } from '../game/src/sim/common.js';
import { madeMap, arena, dummy, lost, run, FLAT, MID, FOREVER } from './combat-checks.mjs';
import { gridTrouble, placeNear } from './base-checks.mjs';

const EAST = 0, WEST = 32768;
export const spot = (tx, ty, more = {}) => ({ tx, ty, x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE, ...more });
export const close = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;
export const events = (w, type) => w.events.filter((e) => e.type === type);
export const shotsBy = (w, o) => w.events.filter((e) => e.type === 'shot' && e.id === o.id).length;
export const apart = (a, b) => Math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2);
export const doing = (u) => (u.orders.length ? u.orders[0].kind : 'idle');
/** Distance from a point to a building's nearest edge, worked out here rather than by the sim. */
export const edgeDist = (b, x, y) => {
  const nx = Math.min((b.tx + b.w) * TILE, Math.max(b.tx * TILE, x)), ny = Math.min((b.ty + b.h) * TILE, Math.max(b.ty * TILE, y));
  return Math.sqrt((x - nx) ** 2 + (y - ny) ** 2);
};
/** A unit that can take anything. */
export const tough = (w, type, team, x, y, angle) => Object.assign(w.spawnUnit(type, team, x, y, angle), { hp: FOREVER });
/** Run until something is so. How many ticks that took, or -1 if it never was. */
export const until = (w, limit, so, each = () => {}) => {
  for (let k = 1; k <= limit; k++) {
    w.step();
    each(w);
    if (so(w)) return k;
  }
  return -1;
};
export const WIDE = madeMap(128); // flat, 4096 units across: room for artillery
const T1 = BUILDING_TYPES.filter((t) => BUILDING_DEFS[t].tier === 1);

export function t1Checks(check) {
  answerChecks(check);
  powerChecks(check);
  turretChecks(check);
  wallChecks(check);
  repairChecks(check);
  assistChecks(check);
  scrapChecks(check);
  windChecks(check);
  siegeChecks(check);
  mirrorChecks(check);
  gameChecks(check);
  speedChecks(check);
}

// --- Idle units answering fire. ---
function answerChecks(check) {
  // Shelled from far off: they go, deal with it, and come back to where they stood.
  const w = arena(WIDE);
  const squad = [0, 1, 2].map((k) => tough(w, 'trooper', 0, 1000, 1960 + k * 40));
  const posts = squad.map(({ x, y }) => ({ x, y }));
  const gun = w.spawnUnit('highball', 1, 1700, 2000);
  gun.hold = true;
  let wrong = 0;
  const killed = until(w, 2400, () => gun.dead, () => {
    for (const [k, u] of squad.entries()) {
      const o = u.orders[0];
      if (o?.kind === 'answer' && (o.target !== gun.id || !close(o.post.x, posts[k].x, 0.01) || !close(o.post.y, posts[k].y, 0.01))) wrong++;
    }
  });
  check(killed > 0 && wrong === 0, `answer: three Troopers shelled from 700 away ${killed < 0 ? "didn't deal with the Highball" : `had ${wrong} odd orders`}`);
  run(w, 1);
  check(squad.every((u) => doing(u) === 'return'), `answer: with the Highball dead they are on: ${squad.map(doing)}`);
  const home = until(w, 1200, () => squad.every((u) => !u.orders.length));
  check(home > 0 && squad.every((u, k) => apart(u, posts[k]) < 12), `answer: back at their posts to within ${squad.map((u, k) => apart(u, posts[k]).toFixed(0))}, ${home} ticks`);

  // How far the word goes: 220 from a unit, 350 from the edge of a building.
  const calls = (hurt, near, far) => {
    const v = arena(WIDE);
    const victim = hurt(v), who = [near, far].map(([x, y]) => tough(v, 'anvil', 0, x, y));
    const g = tough(v, 'highball', 1, 1700, 2000);
    v.combat.step();
    answerFire(v.combat, [{ who: victim, by: g.id }]);
    return who.map(doing).join();
  };
  check(calls((v) => tough(v, 'prime', 0, 1000, 2000), [1000, 2215], [1000, 1775]) === 'answer,idle', 'answer: idle friends of a unit answer up to 220 away, no more');
  const silo = (v) => v.spawnBuilding('silo', 0, 31, 61); // from (992, 1952) to (1056, 2016)
  check(calls(silo, [1020, 2016 + 345], [1020, 1952 - 355]) === 'answer,idle', 'answer: idle friends of a building answer up to 350 from its edge, no more');

  // One of each, hurt on its own by something out of its reach. Those who don't go stay exactly where they are.
  for (const type of UNIT_TYPES) {
    for (const held of [false, true]) {
      const v = arena(WIDE), u = tough(v, type, 0, 1000, 2000), g = tough(v, 'highball', 1, 1000 + 880, 2000);
      g.hold = true;
      if (held) v.submit({ type: 'stop', team: 0, ids: [u.id] });
      let left = false;
      until(v, 500, () => left, () => { left ||= u.orders.length > 0 || apart(u, { x: 1000, y: 2000 }) > 1; });
      const def = UNIT_DEFS[type], goes = !held && !!def.weapon && !def.builds;
      // Artillery can shoot back from where it is, so it has no reason to leave.
      check(lost(u) > 0 && left === (goes && def.weapon.range < 880), `answer: a ${held ? 'held' : 'free'} ${def.name} hit for ${lost(u).toFixed(0)} ${left ? 'went' : 'stayed'}`);
      // Hardly anything on the flat outranges a Highball, so this for being hurt from further away.
      g.x = 1000 + 930;
      u.orders.length = 0;
      v.combat.step();
      answerFire(v.combat, [{ who: u, by: g.id }]);
      check((doing(u) === 'answer') === (goes && def.weapon.range < 930 && def.weapon.range + 750 > 930), `answer: a ${held ? 'held' : 'free'} ${def.name} hurt from 930 away is on: ${doing(u)}`);
    }
  }
  // Hold ends with the next order, and not before.
  {
    const v = arena(WIDE), u = tough(v, 'anvil', 0, 1000, 2000);
    v.submit({ type: 'stop', team: 0, ids: [u.id] });
    run(v, 40);
    const held = u.hold;
    v.submit({ type: 'move', team: 0, ids: [u.id], x: 1050, y: 2000 });
    run(v, 1);
    check(held === true && u.hold === false, 'answer: `hold` lasts from a stop to the next order');
  }

  // Which one: the nearest, then the lowest id, whatever order they come in; and one it can already shoot is no reason to leave.
  for (const [places, want] of [[[[1900, 2000], [1700, 2000]], 1], [[[1700, 1900], [1700, 2100]], 0], [[[1700, 2100], [1700, 1900], [1690, 2000]], 2]]) {
    for (const flip of [false, true]) {
      const v = arena(WIDE), u = tough(v, 'anvil', 0, 1000, 2000), foes = places.map(([x, y]) => tough(v, 'highball', 1, x, y));
      v.combat.step();
      const hurts = foes.map((f) => ({ who: u, by: f.id }));
      answerFire(v.combat, flip ? hurts.reverse() : hurts);
      check(u.orders[0]?.target === foes[want].id, `answer: of ${JSON.stringify(places)} it goes for number ${foes.findIndex((f) => f.id === u.orders[0]?.target)}`);
      // Hurt again on the way by somebody farther: carries on. By somebody nearer: goes for them, from the same post.
      const far = tough(v, 'highball', 1, 1950, 2000), near = tough(v, 'highball', 1, 1600, 2000);
      run(v, 30);
      const from = u.x;
      answerFire(v.combat, [{ who: u, by: far.id }]);
      check(u.orders[0]?.target === foes[want].id, 'answer: turned away from the nearer one');
      answerFire(v.combat, [{ who: u, by: near.id }]);
      check(from > 1005 && u.orders[0]?.target === near.id && close(u.orders[0].post.x, 1000, 1), `answer: hurt on the way out, its post is ${JSON.stringify(u.orders[0]?.post)}`);
    }
  }
  {
    const v = arena(WIDE), u = tough(v, 'anvil', 0, 1000, 2000), near = tough(v, 'trooper', 1, 1200, 2000), dead = tough(v, 'highball', 1, 1700, 2000);
    v.combat.step();
    answerFire(v.combat, [{ who: u, by: near.id }]);
    check(!u.orders.length, 'answer: left its post for somebody it could shoot from there');
    dead.dmgIn = 1e12;
    run(v, 1);
    answerFire(v.combat, [{ who: u, by: dead.id }]);
    check(!u.orders.length, 'answer: went after a dead one');
  }

  // The leash: 750 and its own range from the post, wherever it is itself by then.
  {
    const v = arena(WIDE), u = tough(v, 'anvil', 0, 1000, 2000), g = tough(v, 'highball', 1, 1700, 2000), limit = 750 + UNIT_DEFS.anvil.weapon.range;
    g.hold = true;
    until(v, 400, () => doing(u) === 'answer');
    run(v, 60);
    g.cool = FOREVER;
    g.x = 1000 + limit - 5;
    run(v, 5);
    const still = doing(u);
    g.x = 1000 + limit + 5;
    run(v, 1);
    check(still === 'answer' && doing(u) === 'return' && u.x > 1050, `answer: at the end of the leash ${still}, past it ${doing(u)}`);
    // Hurt again on the way back by one that is in reach: off it goes, from the same post.
    g.x = 1700;
    v.combat.step();
    answerFire(v.combat, [{ who: u, by: g.id }]);
    check(doing(u) === 'answer' && close(u.orders[0].post.x, 1000, 1) && close(u.orders[0].post.y, 2000, 1), 'answer: hurt on the way back it goes again, from the same post');
    // And one it can't go after isn't even begun on.
    const x = tough(v, 'trooper', 0, 1000, 2500);
    g.x = 1000 + 750 + 215 + 40;
    g.y = 2500;
    v.combat.step();
    answerFire(v.combat, [{ who: x, by: g.id }]);
    check(!x.orders.length, 'answer: set off after somebody beyond the leash');
  }

  // It stops for whatever it meets on the way, then goes on.
  {
    const v = arena(WIDE), u = tough(v, 'anvil', 0, 1000, 2000), g = v.spawnUnit('highball', 1, 1800, 2000);
    const t = Object.assign(v.spawnUnit('trooper', 1, 1420, 2060), { hold: true, cool: FOREVER, hp: 300 });
    g.hold = true;
    let stood = 0;
    until(v, 1500, () => t.dead, () => { if (doing(u) === 'answer' && u.target === t.id && u.speed === 0) stood++; });
    check(t.dead && !g.dead && stood > 40, `answer: stood ${stood} ticks to deal with a Trooper in the way`);
    check(until(v, 1500, () => g.dead) > 0, 'answer: never went on to the Highball after that');
  }

  // Orders from the player come first, queued or not, and nothing is left of what it was up to.
  for (const queue of [false, true]) {
    const v = arena(WIDE), u = tough(v, 'anvil', 0, 1000, 2000), g = tough(v, 'highball', 1, 1700, 2000);
    g.hold = true;
    until(v, 400, () => doing(u) === 'answer');
    run(v, 20);
    g.cool = FOREVER;
    v.submit({ type: 'move', team: 0, ids: [u.id], x: 1000, y: 1500, queue });
    let strayed = 0;
    run(v, 700, () => { if (u.orders.some((o) => o.kind !== 'move')) strayed++; });
    check(strayed === 0 && apart(u, { x: 1000, y: 1500 }) < 20, `answer: a ${queue ? 'queued ' : ''}move left it on its own business for ${strayed} ticks`);
  }

  // Its post has been built on meanwhile: beside it will do.
  {
    const v = arena(WIDE), u = tough(v, 'anvil', 0, 1000, 2000), g = Object.assign(v.spawnUnit('highball', 1, 1700, 2000), { hold: true });
    until(v, 400, () => u.x > 1100);
    const b = v.spawnBuilding('botYard', 0, 29, 61);
    let bad = 0;
    const back = until(v, 2400, () => g.dead && !u.orders.length, () => {
      const o = u.orders[0]; // it should be making for somewhere it can stand
      if (o?.kind === 'return' && !v.grids.vehicle.okAt(o.x, o.y)) bad++;
    });
    check(bad === 0, `answer: for ${bad} ticks it was on its way into a building`);
    const d = edgeDist(b, u.x, u.y);
    check(back > 0 && d > 0 && d < 40, `answer: its post built on, it ended up ${d.toFixed(0)} from the building after ${back} ticks`);
  }
  // To the rest of the game it stands at its post: a new bot rallying there stops beside, and a site it stands on gets built.
  {
    const v = arena(WIDE), yard = v.spawnBuilding('botYard', 0, 20, 52), u = tough(v, 'anvil', 0, 1000, 2000), g = tough(v, 'highball', 1, 1700, 2000);
    g.hold = true;
    until(v, 400, () => doing(u) === 'answer');
    const { post } = u.orders[0];
    v.submit({ type: 'rally', team: 0, ids: [yard.id], x: post.x, y: post.y });
    v.submit({ type: 'produce', team: 0, ids: [yard.id], unit: 'trooper', count: 1 });
    let bot = null;
    until(v, 400, () => bot, () => { const e = events(v, 'produced')[0]; if (e) bot = v.byId.get(e.id); });
    const end = bot?.orders[0];
    check(end && apart(end, post) > 20 && apart(end, post) < 80, `answer: a new bot stops ${end ? apart(end, post).toFixed(0) : '?'} from the post of one that is away`);
    until(v, 1200, () => u.halt && u.speed === 0);
    const p = v.spawnUnit('prime', 0, u.x - 120, u.y), at = v.footprintAt('silo', u.x, u.y);
    v.submit({ type: 'build', team: 0, ids: [p.id], building: 'silo', tx: at.tx, ty: at.ty });
    const up = until(v, 300, () => v.buildings.some((b) => b.type === 'silo'));
    check(up > 0 && u.orders.at(-1)?.kind === 'answer', `answer: one fighting on a building site ${up > 0 ? `forgot its business: ${u.orders.map((o) => o.kind)}` : "wouldn't step off it"}`);
  }

  // No way there: a moat four tiles wide. Close behind it can be shot from the bank; farther back can't.
  const moat = madeMap(128, (x) => (x >= 44 && x < 48 ? -60 : 60)); // water from 1408 to 1536
  for (const [x, goes] of [[1580, true], [1900, false]]) {
    const v = arena(moat), u = tough(v, 'anvil', 0, 1000, 2000), g = Object.assign(v.spawnUnit('highball', 1, x, 2000), { hold: true });
    let left = false;
    until(v, 1200, () => g.dead, () => { left ||= u.orders.length > 0; });
    check(left === goes && g.dead === goes, `answer: a Highball ${x - 1536} past the water: ${left ? 'went' : 'stayed'}, ${g.dead ? 'dealt with' : 'not dealt with'}`);
  }

  // A crowd that all sets off behind a wall takes turns to get its paths.
  let most = 0;
  {
    const v = arena(WIDE), g = tough(v, 'highball', 1, 1600, 2000);
    g.hold = true;
    for (let y = 40; y < 86; y++) if (y !== 44 && y !== 45) v.spawnBuilding('barricade', 0, 40, y);
    const crowd = Array.from({ length: 60 }, (_, k) => tough(v, k % 2 ? 'trooper' : 'anvil', 0, 960 + (k % 6) * 30, 1850 + Math.floor(k / 6) * 30));
    let went = 0, round = 0, before = v.fields.built;
    run(v, 2400, () => {
      most = Math.max(most, v.fields.built - before);
      before = v.fields.built;
      went = Math.max(went, crowd.filter((u) => doing(u) === 'answer').length);
      round = Math.max(round, crowd.filter((u) => u.x > 1300).length);
      if (v.tick === 1000) g.dmgIn = 1e12; // and home again, each to a place of its own
    });
    check(went > 30 && round > 10 && crowd.every((u) => !u.orders.length && u.x < 1280), `answer: ${went} of 60 behind a wall went, ${round} got round it, ${crowd.filter((u) => !u.orders.length && u.x < 1280).length} got home`);
    check(most <= 2, `answer: ${most} paths worked out in one tick`);
  }
  console.log(`answer shelled from 700 away: gone, done and home; 220 from a unit, 350 from a building; ${UNIT_TYPES.length} types free and held; leash, nearest, posts; ` +
    `at most ${most} paths a tick for a crowd`);
}

// --- Guns and Power. ---
function powerChecks(check) {
  const PULSE = WEAPONS.pulse, DRAW = PULSE.power / PULSE.reload; // Power a second while one loads
  // One gun, one target that lasts, and nothing else that makes or takes Power.
  const gunner = (type, team = 0) => {
    const w = arena();
    const isTower = !!BUILDING_DEFS[type];
    const u = isTower ? w.spawnBuilding(type, team, 31, 31) : tough(w, type, team, MID, MID, EAST);
    const foe = dummy(w, 'anvil', 1 - team, u.x + 170, u.y);
    return { w, u, foe, e: w.econ[team] };
  };

  // Pulse Tower: every shot is paid for in full before it's fired, however slowly the Power comes.
  for (const [name, stock, income] of [['plenty', 1000, 0], ['8 a second', 0, 8], ['none', 0, 0]]) {
    const { w, u, e } = gunner('pulseTower');
    if (income) w.spawnBuilding('solar', 0, 10, 10);
    e.power = stock;
    let shots = 0, wrong = 0, had = stock;
    const first = u.cool;
    run(w, 600, () => {
      shots += shotsBy(w, u);
      const share = Math.min(1, (had + income / TICK_RATE) / PULSE.powerT);
      had = e.power;
      if (!close(e.gunOut, DRAW) || !close(e.powerOut, DRAW) || !close(e.gunShare, share)) wrong++;
    });
    const paid = stock + income * 30 - e.power, loaded = (first + shots * PULSE.reloadT - u.cool) * PULSE.powerT;
    check(close(paid, loaded, 1e-5), `power: ${name}: a Pulse Tower paid ${paid.toFixed(3)} for ${loaded.toFixed(3)} worth of loading`);
    const loads = Math.min(600 / PULSE.reloadT, stock ? Infinity : (income * 30) / PULSE.power); // the last is done just too late to fire
    check(shots === Math.max(0, Math.ceil(loads) - 1), `power: ${name}: a Pulse Tower fired ${shots} times in 30 s`);
    check(wrong === 0, `power: ${name}: gunOut, powerOut or gunShare were wrong for ${wrong} ticks (last ${e.gunOut}, ${e.powerOut}, ${e.gunShare})`);
  }
  // Loaded and nobody about: it draws nothing, and is ready to fire at once.
  {
    const w = arena(), u = w.spawnBuilding('pulseTower', 0, 31, 31), e = w.econ[0];
    const load = until(w, 100, () => u.cool === 0);
    check(load === PULSE.reloadT && close(START_STOCK.power - e.power, PULSE.power), `power: the first load took ${load} ticks and ${START_STOCK.power - e.power} Power`);
    run(w, 50);
    check(close(START_STOCK.power - e.power, PULSE.power) && e.gunOut === 0 && e.powerOut === 0 && e.gunShare === 1, `power: a loaded Pulse Tower still draws ${e.gunOut}`);
    dummy(w, 'trooper', 1, u.x + 150, u.y);
    const ready = until(w, 60, () => shotsBy(w, u));
    check(ready > 0 && ready < 30, `power: loaded, it took ${ready} ticks to fire`);
  }

  // Rotaries: what they draw goes with the spin, how fast they fire with the spin and the share.
  const rows = [];
  for (const type of ['chatter', 'riveter', 'drumroll', 'spinnerPost']) {
    const def = UNIT_DEFS[type] ?? BUILDING_DEFS[type], wp = def.weapon, r = wp.rotary, full = 20 / wp.reloadT;
    const rate = {};
    for (const share of [1, 0.5, 0]) {
      const { w, u, e } = gunner(type);
      const foe = w.entities.at(-1);
      foe.x = u.x + Math.max(170, wp.minRange + 60);
      let was = 0, wrong = 0, at = 0, rounds = 0, ticks = 0, first = 0;
      run(w, 40, () => { was = u.spin; }); // turning to face it
      until(w, 900, () => u.vent > 0, () => {
        const wants = u.vent > 0 || u.spin <= was ? null : wp.powerT * u.spin; // spinning up
        if (wants !== null && !close(e.gunOut, wants * TICK_RATE)) wrong++;
        if (u.vent === 0 && u.spin === 1 && was === 1) {
          if (!close(e.gunOut, wp.powerT * TICK_RATE) || !close(e.gunShare, share)) wrong++;
          if (!close(e.power, share === 1 ? at - wp.powerT : 0)) wrong++;
          const n = shotsBy(w, u);
          if (n && first === 0) first = w.tick;
          else if (n) {
            rounds += n;
            ticks = w.tick - first;
          }
        }
        was = u.spin;
        at = e.power = share === 1 ? 1000 : wp.powerT * Math.min(1, u.spin + r.upT) * share;
      });
      rate[share] = (rounds / ticks) * TICK_RATE;
      const want = full * (r.minRate + (1 - r.minRate) * share);
      check(ticks > 40 && Math.abs(rate[share] / want - 1) < 0.06, `power: a ${def.name} with ${share} of its Power fires ${rate[share].toFixed(2)} a second, not ${want.toFixed(2)}`);
      check(wrong === 0, `power: a ${def.name} with ${share} of its Power had ${wrong} ticks of wrong figures`);
      check(u.vent > 0, `power: a ${def.name} with ${share} of its Power never overheated`);
      if (share !== 1) continue;
      // Venting, and winding down with nobody to shoot at, cost nothing.
      e.power = 500;
      run(w, 10);
      const venting = e.power;
      foe.dmgIn = 1e12;
      u.vent = 0;
      run(w, 1);
      e.power = 500;
      u.spin = 1;
      run(w, 20);
      check(venting === 500 && e.power === 500 && u.spin < 1, `power: a ${def.name} drew ${500 - e.power} while it wasn't firing`);
    }
    rows.push(`${def.name} ${rate[1].toFixed(1)}/${rate[0.5].toFixed(1)}/${rate[0].toFixed(1)}`);
  }
  // The spin comes up in the same time whatever the Power: only the shots suffer. And heat goes by the shots.
  {
    const spins = [1000, 0].map((stock) => {
      const { w, u, e } = gunner('spinnerPost');
      const list = [];
      let shots = 0, heat = 0;
      run(w, 120, () => {
        e.power = stock;
        shots += shotsBy(w, u);
        if (u.vent === 0 && list.length === 80) heat = u.heat / shots;
        list.push(u.spin);
      });
      return { spin: list.join(), heat };
    });
    check(spins[0].spin === spins[1].spin, 'power: a stall changes how a Spinner Post spins up');
    check(close(spins[0].heat, WEAPONS.spinner.rotary.heatPerShot) && close(spins[1].heat, spins[0].heat), `power: heat a shot ${spins.map((s) => s.heat)}`);
  }

  // The Surge Shot: ready at the start, then 600 Power over 15 s, or as long as that takes to come in.
  const surge = {};
  for (const [name, stock] of [['full', 1500], ['short', 0]]) {
    const w = arena(), p = w.spawnUnit('prime', 0, MID, MID, EAST), e = w.econ[0];
    check(p.charge === 0, 'power: the Surge Shot is not ready at the start');
    w.submit({ type: 'surge', team: 0, ids: [p.id], x: MID + 150, y: MID });
    until(w, 60, () => shotsBy(w, p));
    const at = w.tick;
    check(p.charge === 300, `power: on firing, ${p.charge} ticks to go`);
    e.power = stock;
    const seen = { out: e.gunOut, share: e.gunShare };
    surge[name] = until(w, 3000, () => p.charge === 0, () => { if (w.tick === at + 30) Object.assign(seen, { out: e.gunOut, share: e.gunShare }); });
    const income = (10 * surge[name]) / TICK_RATE;
    check(close(stock + income - e.power, 600, 1e-5), `power: ${name}: the recharge used ${(stock + income - e.power).toFixed(3)} Power`);
    check(close(seen.out, 40) && close(seen.share, stock ? 1 : 0.25), `power: ${name}: the recharge wants ${seen.out} a second and gets ${seen.share} of it`);
  }
  check(surge.full === 300 && surge.short === 1200, `power: the recharge took ${surge.full} and ${surge.short} ticks, not 300 and 1200`);

  // Guns first: the builders and the factory share what they leave.
  {
    const w = arena(), p = w.spawnUnit('prime', 0, 20 * TILE, 20 * TILE), e = w.econ[0];
    for (const [k, tx] of [[0, 40], [1, 44]]) w.spawnBuilding('pulseTower', 0, tx, 31 + k);
    for (const tx of [4, 8, 12, 16]) w.spawnBuilding('solar', 0, tx, 50); // 32 a second, and the Prime's 10
    w.submit({ type: 'build', team: 0, ids: [p.id], building: 'battery', tx: 22, ty: 21 }); // 50 a second
    until(w, 100, () => p.building);
    for (const b of w.buildings) if (b.turret !== undefined) b.cool = 30;
    e.power = 0;
    const b = w.byId.get(p.building), before = b.built, left = (42 - 2 * DRAW) / 50; // the share the site gets
    run(w, 1);
    check(left > 0 && left < 1 && close(e.gunOut, 2 * DRAW) && e.gunShare === 1 && close(e.powerOut, 2 * DRAW + 50) && close(e.powerShare, left) && close(e.power, 0),
      `power: 42 a second for two Pulse Towers and a Battery site: guns get ${e.gunShare} of ${e.gunOut}, the site ${e.powerShare}`);
    check(close(b.built - before, left / 240, 1e-9), `power: the site got ${(b.built - before) * 240} of a tick's work`);
    // Not enough for the guns alone: they share alike, and the site gets none.
    for (const s of w.buildings.filter((o) => o.type === 'solar').slice(0, 3)) s.dmgIn = 1e12;
    run(w, 1);
    const towers = w.buildings.filter((o) => o.type === 'pulseTower'), cools = towers.map((o) => o.cool), done = b.built;
    e.power = 0;
    run(w, 1);
    check(DRAW > 9 && close(e.gunShare, 9 / DRAW) && e.powerShare === 0 && towers.every((o, k) => close(cools[k] - o.cool, 9 / DRAW)) && b.built === done,
      `power: 18 a second: the guns got ${e.gunShare}, loaded ${towers.map((o, k) => cools[k] - o.cool)}, the site ${e.powerShare}`);
    // One lost in the very tick it asked in doesn't pay, and doesn't count.
    Object.assign(e, { power: 500 });
    towers[0].dmgIn = 1e12;
    p.orders.length = 0;
    run(w, 1);
    check(close(e.gunOut, DRAW) && close(e.power, 500 + (18 - DRAW) / TICK_RATE), `power: with one of two towers lost, guns want ${e.gunOut} and used ${500 + 18 / TICK_RATE - e.power}`);
  }
  // Generators beside a tower make its shots cheaper, not quicker.
  {
    const w = arena(), alone = w.spawnBuilding('pulseTower', 0, 20, 20), fed = w.spawnBuilding('pulseTower', 1, 40, 20);
    for (const [tx, ty] of [[38, 20], [42, 20], [40, 18]]) w.spawnBuilding('solar', 1, tx, ty);
    let shares = '';
    const t = until(w, 60, () => fed.cool === 0, () => { shares ||= `${+w.econ[0].gunOut.toFixed(9)} ${w.econ[1].gunOut.toFixed(6)}`; });
    check(t === PULSE.reloadT && alone.cool === 0 && shares === `${+DRAW.toFixed(9)} ${(DRAW * 0.7).toFixed(6)}`, `power: with three Solar Arrays it loads in ${t} ticks, drawing ${shares}`);
  }
  console.log(`power  a Pulse Tower pays ${PULSE.power} a shot to the last bit, with plenty, 8 a second or none; rounds a second at full, half and no Power: ${rows.join(', ')}; ` +
    `Surge Shot back in ${surge.full / TICK_RATE} s, or ${surge.short / TICK_RATE} s on the Prime's own Power; guns before builders`);
}

// --- Turrets, and what gets shot at. ---
function turretChecks(check) {
  for (const type of ['pulseTower', 'spinnerPost']) {
    const def = BUILDING_DEFS[type], wp = def.weapon;
    // It looks towards the middle of the map, turns no faster than it can, shoots, and stays pointing there after.
    const w = arena(), b = w.spawnBuilding(type, 0, 20, 20), foe = dummy(w, 'trooper', 1, b.x - 160, b.y - 20);
    check(Math.abs(angleDiff(b.turret, 8192)) < 200 && b.prevTurret === b.turret, `turret: a new ${def.name} faces ${b.turret}, not the middle of the map`);
    let fast = 0, was = b.turret, hits = 0, stale = 0;
    until(w, 400, () => lost(foe) > 60, () => {
      if (Math.abs(angleDiff(was, b.turret)) > wp.turnT + 1) fast++;
      if (b.prevTurret !== was) stale++;
      was = b.turret;
      hits += w.events.filter((e) => e.type === 'hit' && e.id === foe.id && e.weapon === wp.key).length;
    });
    check(hits > 0 && lost(foe) > 60 && fast === 0 && stale === 0 && b.target === foe.id, `turret: a ${def.name} hit ${hits} times, turned too fast ${fast}, prevTurret wrong ${stale}`);
    foe.dmgIn = 1e12;
    run(w, 2);
    const left = b.turret;
    run(w, 100);
    check(b.turret === left && b.target === 0, `turret: a ${def.name} with nobody left to shoot at turned from ${left} to ${b.turret}`);

    // Unfinished: nothing at all, until it's done.
    const v = arena(), half = v.spawnBuilding(type, 0, 31, 31, 0.5), prey = dummy(v, 'trooper', 1, half.x + 120, half.y);
    const at = JSON.stringify([half.turret, half.cool, half.spin]);
    run(v, 100);
    check(lost(prey) === 0 && JSON.stringify([half.turret, half.cool, half.spin]) === at && v.econ[0].power === START_STOCK.power, `turret: an unfinished ${def.name} did something`);
    half.built = 1;
    check(until(v, 100, () => lost(prey) > 0) > 0, `turret: a ${def.name} did nothing once it was finished`);

    // Leads what drives past.
    const d = arena(), t = d.spawnBuilding(type, 0, 31, 31), car = tough(d, 'gadfly', 1, t.x - 200, t.y + 130, EAST);
    car.cool = FOREVER;
    d.submit({ type: 'move', team: 1, ids: [car.id], x: t.x + 1500, y: t.y + 130 });
    let fired = 0, met = 0;
    run(d, 90, () => {
      fired += shotsBy(d, t);
      met += d.events.filter((e) => e.type === 'hit' && e.id === car.id).length;
    });
    check(fired > 1 && met / fired > 0.6, `turret: a ${def.name} hit a Gadfly driving past with ${met} of ${fired}`);

    // High ground: a plateau 120 up adds to its range as it does for units.
    const hill = madeMap(64, (x) => (x < 32 ? 180 : 60));
    const reach = [madeMap(64), hill].map((map) => {
      const h = arena(map), g = h.spawnBuilding(type, 0, 30, 31);
      const x = g.x + wp.range + 30, low = dummy(h, 'trooper', 1, x, g.y);
      run(h, 120);
      return lost(low) > 0;
    });
    check(reach.join() === 'false,true', `turret: a ${def.name} 30 beyond its range fires from the flat and from a hill: ${reach}`);
  }
  // A Spinner Post overheats under its own name, and goes quiet for as long as it says.
  {
    const w = arena(), b = w.spawnBuilding('spinnerPost', 0, 31, 31);
    dummy(w, 'anvil', 1, b.x + 150, b.y);
    w.spawnBuilding('battery', 0, 5, 5);
    let vent = null;
    until(w, 600, () => vent, () => { vent = events(w, 'vent')[0] ?? null; w.econ[0].power = 1000; });
    let quiet = 0;
    until(w, 200, () => shotsBy(w, b), () => { quiet++; });
    check(vent?.id === b.id && quiet >= 60 && quiet < 80, `turret: a Spinner Post vented as ${vent?.id} and was quiet for ${quiet} ticks`);
  }

  // Who gets shot at first. [what, how far to the right (its middle, or its nearest edge for a building), team]
  const choice = (shooter, things, order = null) => {
    const w = arena();
    const u = BUILDING_DEFS[shooter] ? w.spawnBuilding(shooter, 0, 31, 31) : tough(w, shooter, 0, MID, MID, EAST);
    if (!BUILDING_DEFS[shooter]) u.hold = true;
    u.cool = 1;
    const made = things.map(([type, d, up = 0]) => {
      const def = BUILDING_DEFS[type];
      if (!def) return dummy(w, type, 1, u.x + d, u.y + up);
      const tx = Math.round((u.x + d) / TILE), ty = Math.round((u.y + up) / TILE - def.h / 2);
      const b = w.spawnBuilding(type, 1, tx, ty, things.find((t) => t[0] === type)[3] ?? 1);
      b.hp = FOREVER;
      b.cool = FOREVER;
      return b;
    });
    if (order) w.submit(order(w, u, made));
    run(w, 24);
    const t = made.findIndex((o) => o.id === u.target);
    return t < 0 ? 'nothing' : things[t][0];
  };
  for (const shooter of ['anvil', 'pulseTower', 'spinnerPost']) {
    for (const [things, want] of [
      [[['trooper', 200, 60], ['pulseTower', 128, -60]], 'pulseTower'],
      [[['trooper', 120, 60], ['pulseTower', 192, -60]], 'trooper'],
      [[['solar', 96, 0], ['pulseTower', 192, 0]], 'pulseTower'],
      [[['solar', 96, 0], ['trooper', 220, 60]], 'trooper'],
      [[['pulseTower', 96, 0, 0.5], ['trooper', 220, 60]], 'trooper'],
      [[['barricade', 64, 0], ['solar', 192, 60]], 'solar'],
      [[['barricade', 64, 0], ['trooper', 220, 60]], 'trooper'],
      [[['barricade', 96, 0]], 'barricade'],
    ]) {
      const got = choice(shooter, things);
      check(got === want, `target: a ${shooter} between ${things.map((t) => `${t[0]} at ${t[1]}`).join(' and ')} picks ${got}`);
    }
  }
  // An order to attack a Barricade is an order like any other.
  check(choice('anvil', [['barricade', 96, 0], ['solar', 160, 60]], (w, u, made) => ({ type: 'attack', team: 0, ids: [u.id], target: made[0].id })) === 'barricade', 'target: an ordered attack on a Barricade');

  // On its way anywhere a unit leaves Barricades alone, and never stops for one; not even one it was shooting at.
  for (const kind of ['move', 'attackMove']) {
    const w = arena(WIDE), u = tough(w, 'anvil', 0, 1000, 2000, EAST), walls = [];
    for (let tx = 34; tx < 50; tx += 3) walls.push(w.spawnBuilding('barricade', 1, tx, 58));
    run(w, 60);
    const shotAt = u.target === walls[0].id || walls.some((b) => b.id === u.target);
    const hp = () => walls.reduce((sum, b) => sum + b.hp, 0);
    w.submit({ type: kind, team: 0, ids: [u.id], x: 1700, y: 2000 });
    run(w, 1);
    const dropped = u.target === 0;
    run(w, 20); // what was in the air has landed
    const before = hp();
    let stood = 0;
    const there = until(w, 600, () => u.x > 1600, () => { if (u.speed < 1) stood++; });
    check(shotAt && dropped && there > 0 && stood === 0 && hp() === before, `target: on ${kind} past Barricades: idle shot at them ${shotAt}, let go ${dropped}, stood ${stood}, did ${before - hp()} damage`);
  }
  {
    // The same on the way to answer fire, and back.
    const w = arena(WIDE), u = tough(w, 'anvil', 0, 1000, 2000), g = Object.assign(w.spawnUnit('highball', 1, 1750, 2000), { hold: true });
    const walls = [40, 44, 48].map((tx) => w.spawnBuilding('barricade', 1, tx, 60));
    until(w, 2400, () => g.dead && !u.orders.length);
    check(g.dead && walls.every((b) => b.hp === BUILDING_DEFS.barricade.hp), 'target: shot at a Barricade on the way to answer fire');
  }
  console.log('turret both kinds: aim, lead, height, unfinished, overheating; enemy units and turrets by distance, then buildings, then Barricades, and none of those on the way anywhere');
}

// --- Walls. ---
function wallChecks(check) {
  // Shots stop at a Barricade in between; lobbed ones go over.
  {
    const w = arena(), foe = dummy(w, 'anvil', 1, MID + 180, MID), b = w.spawnBuilding('barricade', 1, 35, 31), c = w.spawnBuilding('barricade', 1, 35, 32);
    const u = tough(w, 'trooper', 0, MID, MID, EAST);
    w.submit({ type: 'attack', team: 0, ids: [u.id], target: foe.id });
    run(w, 200);
    check(lost(foe) === 0 && b.hp + c.hp < 1200, `wall: ${lost(foe)} damage got through a Barricade, which took ${1200 - b.hp - c.hp}`);
  }
  // Right across the map, with a crowd on the wrong side.
  const w = arena(madeMap(96)), wall = [];
  for (let y = 0; y < 96; y++) wall.push(w.spawnBuilding('barricade', 1, 48, y));
  const crowd = Array.from({ length: 60 }, (_, k) => w.spawnUnit(['trooper', 'anvil', 'chatter', 'gadfly'][k % 4], 0, 700 + (k % 8) * 34, 1300 + Math.floor(k / 8) * 34));
  const halves = [crowd.filter((_, k) => k % 2), crowd.filter((_, k) => !(k % 2))];
  for (const [k, type] of ['move', 'attackMove'].entries()) w.submit({ type, team: 0, ids: halves[k].map((u) => u.id), x: 2500, y: 1500 });
  const hp = () => wall.reduce((sum, b) => sum + (b.dead ? 0 : b.hp), 0), whole = hp(), fields = w.fields.built;
  let early = 0;
  const stopped = until(w, 900, () => crowd.every((u) => !u.orders.length), () => {
    if (crowd.every((u) => u.orders.length) && hp() < whole) early++;
  });
  check(stopped > 0 && crowd.every((u) => u.x < 48 * TILE) && crowd.filter((u) => u.x > 48 * TILE - 400).length > 50, `wall: a crowd sent through a wall stopped after ${stopped} ticks, ${crowd.filter((u) => u.x > 48 * TILE - 400).length} of 60 near it`);
  check(early === 0, 'wall: they shot at it before they got there');
  const built = w.fields.built - fields;
  check(built <= 8, `wall: ${built} paths worked out to get to a wall`);
  // Idle there, they shoot a hole in it. And then there is a way.
  const holes = () => wall.filter((b) => b.dead).length;
  const through = until(w, 1800, () => holes() >= 2);
  check(through > 0, `wall: idle beside it, they did ${(whole - hp()).toFixed(0)} damage in 90 s and made ${holes()} holes`);
  w.submit({ type: 'move', team: 0, ids: crowd.map((u) => u.id), x: 2500, y: 1500 });
  const over = until(w, 2400, () => crowd.every((u) => u.x > 49 * TILE));
  check(over > 0, `wall: ${crowd.filter((u) => u.x > 49 * TILE).length} of 60 got through the gap`);
  console.log(`wall   60 units sent through one right across the map stop at it in ${stopped / TICK_RATE} s for ${built} paths, have shot two holes in it ${through / TICK_RATE} s later, and go through`);
}

// --- Builders: who they are, and what they put right. ---
function repairChecks(check) {
  // They have no gun, and every order that is about shooting passes them by.
  for (const type of ['builderBot', 'builderRover']) {
    const w = arena(WIDE), u = tough(w, type, 0, 1000, 2000), t = tough(w, 'trooper', 0, 1000, 2060), foe = dummy(w, 'trooper', 1, 1300, 2000);
    check(UNIT_DEFS[type].builds.join() === UNIT_DEFS.prime.builds.join(), `builder: a ${type} can't build what the Prime can`);
    w.submit({ type: 'attack', team: 0, ids: [u.id, t.id], target: foe.id });
    run(w, 1);
    check(!u.orders.length && doing(t) === 'attack', `builder: told to attack, a ${type} is on: ${doing(u)}`);
    w.submit({ type: 'attackMove', team: 0, ids: [u.id], x: 1700, y: 2000 });
    let shots = 0, stood = 0;
    const there = until(w, 600, () => u.x > 1650, () => {
      shots += shotsBy(w, u);
      if (w.tick > 30 && u.speed < 1) stood++;
    });
    check(there > 0 && stood === 0 && shots === 0 && u.target === 0, `builder: an attack-move past an enemy: ${there} ticks, stood ${stood}, fired ${shots}`);
  }

  // What a thing needs, if anything.
  {
    const w = arena();
    const whole = w.spawnBuilding('solar', 0, 5, 5), yard = w.spawnBuilding('botYard', 0, 10, 5), site = w.spawnBuilding('silo', 0, 20, 5, 0.5), foes = w.spawnBuilding('botYard', 1, 30, 5);
    const unit = w.spawnUnit('anvil', 0, 500, 500), theirs = w.spawnUnit('anvil', 1, 1500, 1500);
    const ask = (o) => w.needsHelp(0, o.id);
    check([whole, yard, site, foes, unit, theirs].map(ask).join() === ',assist,build,,,', `needsHelp: ${[whole, yard, site, foes, unit, theirs].map(ask)}`);
    for (const o of [whole, yard, site, foes, unit, theirs]) o.hp = 5; // a site gets finished first, however battered
    check([whole, yard, site, foes, unit, theirs].map(ask).join() === 'repair,repair,build,,repair,', `needsHelp, damaged: ${[whole, yard, site, foes, unit, theirs].map(ask)}`);
    check(w.needsHelp(0, 999999) === '', 'needsHelp: nobody');
  }

  // Everything there is, at half its health: how long, what for, and to the last bit whatever there is to pay with.
  let tried = 0;
  for (const type of [...UNIT_TYPES, ...BUILDING_TYPES]) {
    const def = UNIT_DEFS[type] ?? BUILDING_DEFS[type];
    for (const poor of [false, true]) {
      const w = arena(), e = w.econ[0];
      const o = UNIT_DEFS[type] ? w.spawnUnit(type, 0, MID + 60, MID) : w.spawnBuilding(type, 0, 34, 31);
      if (UNIT_DEFS[type]) o.hold = true;
      o.hp = def.hp / 2;
      const builder = tough(w, tried % 2 ? 'builderRover' : 'builderBot', 0, MID, MID), rate = UNIT_DEFS[builder.type].workRate;
      w.submit({ type: 'help', team: 0, ids: [builder.id], target: o.id });
      until(w, 100, () => builder.building === o.id);
      const want = (def.work * REPAIR_SHARE * 0.5) / rate; // seconds
      const need = { alloy: def.cost.alloy * REPAIR_SHARE * 0.5, power: def.cost.power * REPAIR_SHARE * 0.5 }, spent = { alloy: 0, power: 0 };
      // Before every tick the stock is made up to plenty, or to two fifths of what the tick needs.
      const had = (key) => (poor ? (need[key] / (want * TICK_RATE)) * 0.4 : 1000);
      const stock = () => {
        for (const key of ['alloy', 'power']) e[key] = had(key);
        e.isotope = e.isotopeMax; // no room for any more: a Synthesizer would take Power, too
        e.blackout = 100; // a radar or a jammer would draw Power too
      };
      o.hp = def.hp / 2;
      if (o.cool) o.cool = 0; // a gun that is loading would draw Power too
      if (def.shield) o.shield = def.shield.strength; // and so would a dome that isn't full
      if (def.loads) o.stock = def.loads.room;        // or a Parasol that isn't
      stock();
      let fixed = 0, wrong = 0;
      const ticks = until(w, 40000, () => fixed, () => {
        fixed = events(w, 'repaired').filter((ev) => ev.id === o.id).length;
        for (const key of ['alloy', 'power']) spent[key] += had(key) + e[`${key}In`] / TICK_RATE - e[key];
        if (!poor && !fixed && (!close(e.alloyOut, need.alloy / want) || !close(e.powerOut - e.watchOut, need.power / want) || builder.task !== 'repair')) wrong++;
        stock();
      });
      const secs = ticks / TICK_RATE, own = def.makes?.alloy || def.makes?.power; // what it makes itself helps to pay
      check(fixed === 1 && o.hp === def.hp, `repair: a ${def.name} was put right ${fixed} times, to ${o.hp}`);
      check((poor && own) || Math.abs(secs - want * (poor ? 2.5 : 1)) <= 0.051, `repair: ${poor ? 'short of everything, ' : ''}half of a ${def.name} took ${secs} s, not ${(want * (poor ? 2.5 : 1)).toFixed(2)}`);
      check(close(spent.alloy, need.alloy, 1e-5) && close(spent.power, need.power, 1e-5), `repair: half of a ${def.name} cost ${JSON.stringify(spent)}, not ${JSON.stringify(need)}`);
      check(wrong === 0, `repair: ${def.name}: wrong demand or task for ${wrong} ticks`);
      run(w, 2);
      const after = `${doing(builder)} ${builder.task}`;
      check(after === ((def.builds && def.role === 'factory') || def.loads ? 'help assist' : 'idle '), `repair: done with a ${def.name}, the builder is on ${after}`);
      tried++;
    }
  }

  // A patient that walks about: the builder goes along, and finishes the job. And nobody repairs itself.
  {
    const w = arena(WIDE), t = w.spawnUnit('drumroll', 0, 1000, 2000), b = tough(w, 'builderBot', 0, 930, 2000);
    t.hp = 40;
    w.submit({ type: 'help', team: 0, ids: [b.id, t.id], target: t.id });
    run(w, 60);
    const some = t.hp;
    w.submit({ type: 'move', team: 0, ids: [t.id], x: 2000, y: 2300 });
    let far = 0, fixed = 0;
    until(w, 6000, () => fixed, () => {
      w.econ[0].power = 1000;
      far = Math.max(far, apart(b, t));
      fixed += events(w, 'repaired').length;
    });
    check(some > 40 && fixed === 1 && far < 420 && t.hp === UNIT_DEFS.drumroll.hp && apart(b, t) < 130, `repair: following a Drumroll: ${far.toFixed(0)} behind at worst, done ${fixed}`);
    const v = arena(), self = v.spawnUnit('builderBot', 0, MID, MID), mate = v.spawnUnit('builderBot', 0, MID + 40, MID);
    self.hp = mate.hp = 50;
    v.submit({ type: 'help', team: 0, ids: [self.id], target: self.id });
    run(v, 1);
    check(!self.orders.length, 'repair: one set about repairing itself');
    // Each other, though, they can.
    v.submit({ type: 'help', team: 0, ids: [self.id, mate.id], target: self.id });
    v.submit({ type: 'help', team: 0, ids: [self.id, mate.id], target: mate.id });
    run(v, 1);
    check(self.orders[0]?.target === mate.id && mate.orders[0]?.target === self.id, 'repair: two were told to see to each other');
    const both = until(v, 1200, () => self.hp === 160 && mate.hp === 160);
    run(v, 2);
    check(both > 0 && !self.orders.length && !mate.orders.length, `repair: two at each other: ${self.hp} and ${mate.hp}, then ${doing(self)} and ${doing(mate)}`);
  }

  // The patient dies, or is put right by others first: on to the next order.
  for (const how of ['dies', 'mended']) {
    const w = arena(), t = w.spawnUnit('anvil', 0, MID + 60, MID), b = tough(w, 'builderBot', 0, MID, MID);
    t.hp = 100;
    w.submit({ type: 'help', team: 0, ids: [b.id], target: t.id });
    w.submit({ type: 'move', team: 0, ids: [b.id], x: MID - 300, y: MID, queue: true });
    until(w, 60, () => b.task === 'repair');
    if (how === 'dies') t.dmgIn = 1e12;
    else t.hp = UNIT_DEFS.anvil.hp;
    run(w, 2);
    check(doing(b) === 'move' && !b.building && b.task === '', `repair: its patient ${how}, and the builder is on ${doing(b)}, ${b.task}`);
  }
  console.log(`repair ${tried / 2} kinds of unit and building from half health, at the listed time and cost, and short of everything; follows, two at each other, a patient lost`);
}

// --- Speeding up a factory. ---
function assistChecks(check) {
  const bench = (helpers, count = 1) => {
    const w = arena(), yard = w.spawnBuilding('botYard', 0, 30, 30);
    const crew = helpers.map((type, k) => tough(w, type, 0, 29 * TILE - 20, (29 + k) * TILE));
    if (crew.length) w.submit({ type: 'help', team: 0, ids: crew.map((u) => u.id), target: yard.id });
    run(w, 40);
    if (count) w.submit({ type: 'produce', team: 0, ids: [yard.id], unit: 'trooper', count });
    return { w, yard, crew, e: w.econ[0] };
  };
  const rows = [];
  for (const [helpers, rate] of [[[], 1], [['builderBot'], 1.5], [['builderRover'], 1.7], [['builderBot', 'builderRover', 'builderBot'], 2.7]]) {
    const { w, crew, e, yard } = bench(helpers);
    const start = { alloy: e.alloy, power: e.power };
    check(crew.every((u) => u.task === 'assist' && u.building === yard.id), `assist: ${crew.map((u) => u.task)} with nothing to make yet`);
    let out = 0;
    const ticks = until(w, 400, () => events(w, 'produced').length, () => { out = Math.max(out, e.alloyOut); });
    check(ticks === Math.ceil(200 / rate - 1e-9), `assist: with ${helpers.length} helping, a Trooper took ${ticks} ticks, not ${Math.ceil(200 / rate)}`);
    check(close(start.alloy - e.alloy, 50) && close(start.power - e.power, 400, 1e-5) && close(out, 5 * rate), `assist: a Trooper cost ${start.alloy - e.alloy} and ${start.power - e.power}, ${out} a second`);
    rows.push(ticks / TICK_RATE);
    run(w, 30);
    check(crew.every((u) => u.task === 'assist' && doing(u) === 'help'), `assist: with the queue empty they are on: ${crew.map(doing)}`);
  }
  // More orders after it: it lasts till the queue is empty.
  {
    const { w, crew: [b], yard } = bench(['builderBot'], 2);
    w.submit({ type: 'move', team: 0, ids: [b.id], x: 400, y: MID, queue: true });
    let made = 0, left = 0;
    until(w, 600, () => doing(b) === 'move', () => { made += events(w, 'produced').length; });
    left = yard.queue.length;
    check(made === 2 && left === 0 && doing(b) === 'move', `assist: with a move queued it left after ${made} of 2`);
  }
  // Damaged while it's at it: repairs first, at the cost of its help, then back.
  {
    const { w, crew: [b], yard } = bench(['builderBot'], 20);
    run(w, 20);
    const quick = yard.progress;
    run(w, 1);
    const step = yard.progress - quick;
    yard.hp -= 50;
    const p = yard.progress;
    run(w, 1);
    check(b.task === 'repair' && close(yard.progress - p, 1 / 200, 1e-9) && close(step, 1.5 / 200, 1e-9), `assist: hit, the builder is on ${b.task}, the factory at ${(yard.progress - p) * 200}`);
    const back = until(w, 400, () => b.task === 'assist');
    check(back > 0 && yard.hp === BUILDING_DEFS.botYard.hp, `assist: back to it after ${back} ticks, at ${yard.hp} health`);
  }
  // The neighbours' bonus counts for all of it.
  {
    const { w, e, yard } = bench(['builderBot', 'builderBot'], 0);
    w.spawnBuilding('silo', 0, yard.tx - 2, yard.ty);
    w.submit({ type: 'produce', team: 0, ids: [yard.id], unit: 'trooper', count: 1 });
    run(w, 3);
    check(close(e.alloyOut, 5 * 2 * 0.95) && close(e.powerOut, 40 * 2), `assist: beside a Silo, two helping: ${e.alloyOut} Alloy and ${e.powerOut} Power a second`);
  }
  // Told to put up a factory they stop when it stands; told to help with one, they stay on.
  {
    const w = arena(), [a, b] = [0, 1].map((k) => tough(w, 'builderBot', 0, 29 * TILE - 20, (30 + k) * TILE));
    w.submit({ type: 'build', team: 0, ids: [a.id], building: 'botYard', tx: 30, ty: 30 });
    until(w, 100, () => w.buildings.length);
    const yard = w.buildings[0];
    w.submit({ type: 'help', team: 0, ids: [b.id], target: yard.id });
    run(w, 40);
    const tasks = `${a.task},${b.task}`;
    Object.assign(yard, { built: 0.999, hp: BUILDING_DEFS.botYard.hp });
    run(w, 40);
    check(tasks === 'build,build' && !a.orders.length && b.task === 'assist', `assist: after ${tasks} on a new factory: ${doing(a)} and ${b.task}`);
    // It's lost while they are at it.
    yard.dmgIn = 1e12;
    run(w, 2);
    check(!b.orders.length && !b.building && b.task === '', `assist: with the factory gone the builder is on ${doing(b)} ${b.task}`);
  }
  console.log(`assist a Trooper in ${rows.join(', ')} s with nobody, a Bot, a Rover and three helping, for the same cost; repairs first; through an empty queue unless there's more to do`);
}

// --- Taking buildings down. ---
function scrapChecks(check) {
  for (const type of BUILDING_TYPES) {
    const def = BUILDING_DEFS[type];
    for (const [built, health] of [[1, 1], [1, 0.4], [0.3, 1], [0.6, 0.5]]) {
      const w = arena(), e = w.econ[0];
      const b = w.spawnBuilding(type, 0, 30, 30, built), beside = tough(w, 'anvil', 0, 30 * TILE - 20, 30 * TILE);
      const near = w.spawnBuilding('silo', 0, 30 + def.w, 30);
      b.hp *= health;
      e.alloy = 500;
      const before = { power: e.power, wrecks: w.wrecks.length };
      for (let k = 0; k < 2; k++) w.submit({ type: 'scrap', team: 0, ids: [b.id] }); // told twice, paid once
      run(w, 1);
      const want = SCRAP_SHARE * def.cost.alloy * built * health, ev = events(w, 'scrapped');
      check(close(e.alloy - 500, want), `scrap: ${def.name} ${built} built at ${health} health gave ${e.alloy - 500}, not ${want}`);
      check(ev.length === 1 && ev[0].id === b.id && ev[0].building === type && ev[0].team === 0 && ev[0].built === built && ev[0].w === def.w && ev[0].h === def.h && ev[0].x === b.x, `scrap: ${JSON.stringify(ev)}`);
      check(e.power <= before.power + 3, `scrap: ${def.name} gave back Power`);
      run(w, 5);
      check(near.hp === BUILDING_DEFS.silo.hp && lost(beside) === 0 && w.wrecks.length === before.wrecks && !events(w, 'collapse').length, `scrap: ${def.name} went off, or left rubble`);
      check(!w.byId.has(b.id) && w.canPlace(0, 'barricade', 30, 30).ok && !near.links.length, `scrap: ${def.name} is still in the way`);
    }
  }
  // Only your own, and only buildings. What was shot to pieces in the same tick gives nothing.
  {
    const w = arena(), theirs = w.spawnBuilding('silo', 1, 10, 10), u = w.spawnUnit('anvil', 0, 300, 900), mine = w.spawnBuilding('silo', 0, 20, 20);
    w.submit({ type: 'scrap', team: 0, ids: [theirs.id, u.id, mine.id, 424242] });
    mine.dmgIn = 1e12;
    run(w, 1);
    check(w.buildings.includes(theirs) && w.entities.includes(u) && !w.buildings.includes(mine) && w.econ[0].alloy === START_STOCK.alloy && events(w, 'collapse').length === 1 && !events(w, 'scrapped').length,
      `scrap: theirs, a unit, or one that was just lost: ${w.econ[0].alloy - START_STOCK.alloy} back`);
  }
  // In the middle of being built, repaired, assisted or busy.
  for (const what of ['build', 'repair', 'assist']) {
    const w = arena(), b = tough(w, 'builderBot', 0, 29 * TILE - 20, 31 * TILE);
    const yard = w.spawnBuilding('botYard', 0, 30, 30, what === 'build' ? 0.5 : 1);
    if (what === 'repair') yard.hp = 700;
    if (what === 'assist') w.submit({ type: 'produce', team: 0, ids: [yard.id], unit: 'trooper', count: 5 });
    w.submit({ type: 'help', team: 0, ids: [b.id], target: yard.id });
    w.submit({ type: 'move', team: 0, ids: [b.id], x: 500, y: 900, queue: true });
    until(w, 100, () => b.task === what);
    run(w, 10);
    const task = b.task;
    w.submit({ type: 'scrap', team: 0, ids: [yard.id] });
    let made = 0;
    run(w, 2);
    const next = doing(b);
    run(w, 400, () => { made += events(w, 'produced').length; });
    check(task === what && next === 'move' && !b.building && !b.task && made === 0 && !w.buildings.length, `scrap: during ${what} (${task}) the builder went on to ${next}, ${made} made after`);
  }
  console.log(`scrap  ${BUILDING_TYPES.length} buildings, whole, hurt and half built: Alloy back to the last bit, no blast, no rubble; in the middle of building, repairing and assisting`);
}

// --- Wind, and geothermal vents. ---
function windChecks(check) {
  const RANGE = { min: 6, max: 22 }, span = RANGE.max - RANGE.min;
  const shortest = [], ends = [0, 0];
  let jump = 0, out = 0, seen = 0;
  for (let seed = 1; seed <= 12; seed++) {
    let was = windAt(RANGE, seed, 0), way = 0, turned = 0;
    for (let t = 1; t <= 24000; t++) {
      const v = windAt(RANGE, seed, t), d = v - was;
      if (v < RANGE.min || v > RANGE.max) out++;
      jump = Math.max(jump, Math.abs(d));
      if (v < RANGE.min + span * 0.15) ends[0]++;
      if (v > RANGE.max - span * 0.15) ends[1]++;
      if (Math.abs(d) > 1e-9 && Math.sign(d) !== way) {
        if (turned) shortest.push(t - turned);
        if (way) turned = t; // the first stretch began before the game did
        way = Math.sign(d);
      }
      was = v;
      seen++;
    }
  }
  const least = Math.min(...shortest) / TICK_RATE;
  check(out === 0 && jump < (span * 1.5) / (20 * TICK_RATE) + 1e-9, `wind: ${out} ticks out of bounds, the biggest step ${jump.toFixed(3)}`);
  check(shortest.length > 100 && least >= 19.5, `wind: it turned round ${shortest.length} times, after ${least} s at the soonest`);
  check(ends[0] / seen > 0.2 && ends[1] / seen > 0.2, `wind: near its lowest ${(100 * ends[0]) / seen}% of the time, near its highest ${(100 * ends[1]) / seen}%`);

  // The world goes by it: the same for the same seed, another for another; whatever anybody does.
  const map = madeMap(64, () => 60, { wind: RANGE, vents: [spot(41, 41)], deposits: [spot(20, 41, { richness: 1 })] });
  {
    const [a, b, c] = [5, 5, 6].map((seed) => arena(map, seed));
    b.spawnUnit('prime', 0, MID, MID);
    b.submit({ type: 'move', team: 0, ids: [b.entities[0].id], x: 300, y: 300 });
    let same = 0, other = 0;
    for (let t = 0; t < 1500; t++) {
      for (const w of [a, b, c]) w.step();
      if (a.wind === b.wind && a.wind === windAt(RANGE, 5, a.tick)) same++;
      if (a.wind !== c.wind) other++;
    }
    check(same === 1500 && other > 1400, `wind: ${same} of 1500 ticks the same in two worlds of a seed, ${other} different in another's`);
  }
  // What a turbine and a Tap make, and that they count as generators.
  {
    const w = arena(map), t = w.spawnBuilding('wind', 0, 10, 10), far = w.spawnBuilding('wind', 1, 50, 10), tap = w.spawnBuilding('geo', 0, 40, 40), half = w.spawnBuilding('wind', 1, 50, 20, 0.5);
    w.spawnBuilding('battery', 0, 12, 10);
    w.spawnBuilding('battery', 0, 43, 40);
    let wrong = 0;
    run(w, 1200, () => {
      const [mine, theirs] = [0.6 * w.wind * 1.05 + 40 * 1.05, 0.6 * w.wind];
      if (!close(w.econ[0].powerIn, mine) || !close(w.econ[1].powerIn, theirs) || !close(w.powerOf(t) + w.powerOf(tap), mine) || !close(w.powerOf(far), theirs) || w.powerOf(half) !== 0) wrong++;
    });
    check(wrong === 0, `wind: what they make was wrong for ${wrong} ticks (${w.econ[0].powerIn} and ${w.econ[1].powerIn} in a wind of ${w.wind})`);
    const yard = w.spawnBuilding('motorYard', 0, 40, 43), gen = w.spawnBuilding('wind', 0, 44, 43), gun = w.spawnBuilding('pulseTower', 0, 46, 43);
    check(close(yard.bonus.factoryPower, 0.2) && close(gun.bonus.gunPower, 0.1) && yard.links.length === 2 && gun.links[0].id === gen.id, `wind: beside a Tap and a turbine: ${JSON.stringify(yard.bonus)} ${JSON.stringify(gun.bonus)}`);
  }
  // A Tap goes on a vent and nothing else does; the cursor jumps to one.
  {
    const w = arena(map), over = (type, tx, ty) => w.canPlace(0, type, tx, ty);
    let good = 0, bad = 0;
    for (let ty = 36; ty < 46; ty++) {
      for (let tx = 36; tx < 46; tx++) {
        const covers = tx <= 41 && tx + 3 > 41 && ty <= 41 && ty + 3 > 41;
        if (over('geo', tx, ty).ok !== covers) bad++;
        good += covers;
      }
    }
    check(good === 9 && bad === 0, `vent: ${bad} places for a Tap judged wrong`);
    check(!over('silo', 41, 41).ok && !over('extractor', 41, 41).ok && !over('geo', 19, 40).ok && /vent/.test(over('geo', 5, 5).why) && over('silo', 42, 41).ok, 'vent: who may go on it');
    const at = w.footprintAt('geo', 41.5 * TILE + 70, 41.5 * TILE - 40), free = w.footprintAt('geo', 1000, 400);
    check(over('geo', at.tx, at.ty).ok && !over('geo', free.tx, free.ty).ok, 'vent: the cursor jumps to one close by');
  }
  // Every vent of every map has room for one.
  let vents = 0, maps = 0;
  for (const [size, seeds] of [['small', 30], ['medium', 20], ['large', 8]]) {
    for (let seed = 1; seed <= seeds; seed++) {
      const w = new World({ seed: seed * 7919, size: MAP_SIZES[size], startingForces: false });
      for (const v of w.map.vents) {
        const at = w.footprintAt('geo', v.x, v.y);
        check(w.canPlace(0, 'geo', at.tx, at.ty).ok, `vent: no room on ${size} seed ${seed * 7919} at ${v.tx}, ${v.ty}: ${w.canPlace(0, 'geo', at.tx, at.ty).why}`);
        vents++;
      }
      maps++;
    }
  }
  check(vents > maps, `vent: only ${vents} on ${maps} maps`);
  console.log(`wind   within bounds, no jumps, ${shortest.length} turns at least ${least.toFixed(0)} s apart, ${((100 * ends[0]) / seen).toFixed(0)}% of the time near its lowest and ${((100 * ends[1]) / seen).toFixed(0)}% near its highest; ` +
    `room for a Tap on all ${vents} vents of ${maps} maps`);
}

// --- The battle that lost a base: 25 idle defenders shelled from out of their reach, then attacked, by 18. ---
function siegeChecks(check) {
  const ATTACK = [['prime', 0, 0], ['highball', -56, -36], ['drumroll', -56, 36], ['gadfly', 8, -110], ['gadfly', 8, 110], ['stovepipe', 32, -48], ['stovepipe', 32, 48],
    ['trooper', 72, -100], ['chatter', 72, -60], ['trooper', 72, -20], ['trooper', 72, 20], ['chatter', 72, 60], ['trooper', 72, 100],
    ['anvil', 118, -92], ['riveter', 118, -46], ['anvil', 118, 0], ['riveter', 118, 46], ['anvil', 118, 92]];
  const DEFEND = ['trooper', 'chatter', 'anvil', 'trooper', 'stovepipe', 'riveter', 'trooper', 'gadfly', 'chatter', 'anvil', 'trooper', 'chatter', 'riveter',
    'trooper', 'stovepipe', 'anvil', 'trooper', 'chatter', 'gadfly', 'trooper', 'riveter', 'stovepipe', 'anvil', 'trooper', 'chatter'];
  const siege = (seed, held) => {
    const w = new World({ seed, size: MAP_SIZES.medium, startingForces: false, bases: [1] });
    const s = w.map.starts[1], dx = w.map.worldW / 2 - s.x, dy = w.map.worldH / 2 - s.y, len = Math.sqrt(dx * dx + dy * dy), fx = dx / len, fy = dy / len;
    const at = (fwd, right) => [s.x + fx * fwd - fy * right, s.y + fy * fwd + fx * right];
    const put = (type, team, fwd, right) => {
      const g = w.grids[UNIT_DEFS[type].cls], home = g.compAt(s.x, s.y);
      for (let r = 0; r < 12; r++) {
        for (let a = 0; a < 8; a++) {
          const [x, y] = at(fwd + r * 24 * Math.cos(a * 0.785), right + r * 24 * Math.sin(a * 0.785));
          if (g.okAt(x, y) && g.compAt(x, y) === home) return w.spawnUnit(type, team, x, y, 0).id;
        }
      }
      return 0;
    };
    const squad = DEFEND.map((type, k) => put(type, 1, 40 + Math.floor(k / 7) * 45, ((k % 7) - 3) * 45));
    const gang = ATTACK.map(([type, f, r]) => put(type, 0, 1350 - f, -r));
    if (held) w.submit({ type: 'stop', team: 1, ids: squad }); // which is how everybody used to be
    const [x, y] = at(780, 0);
    w.submit({ type: 'attackMove', team: 0, ids: gang, x, y });
    const left = (team) => w.entities.filter((u) => u.team === team).length;
    until(w, 180 * TICK_RATE, () => !left(0) || !left(1));
    return [left(0), left(1)];
  };
  const seeds = [1, 2, 3], free = seeds.map((s) => siege(s, false)), held = seeds.map((s) => siege(s, true));
  const sum = (list, k) => list.reduce((a, r) => a + r[k], 0);
  check(sum(free, 0) <= 8 * seeds.length && sum(held, 0) >= 13 * seeds.length, `siege: attackers left of 18: ${free.map((r) => r[0])} against units that answer, ${held.map((r) => r[0])} against units that hold`);
  console.log(`siege  18 with artillery stop 780 away from 25 idle defenders and a base for 3 minutes: ${free.map((r) => r.join(' v ')).join(', ')} left; ${held.map((r) => r.join(' v ')).join(', ')} if the defenders hold`);
}

// --- Neither side has an edge. ---
function mirrorChecks(check) {
  // Two bases doing the same things out of each other's reach: the same figures every tick, to the last bit.
  const map = madeMap(96, () => 60, { wind: { min: 6, max: 22 }, vents: [spot(12, 60), spot(84, 60)], deposits: [spot(10, 40, { richness: 1 }), spot(82, 40, { richness: 1 })] });
  const w = new World({ seed: 1, startingForces: false, map });
  const at = (team, x) => x * TILE + team * 72 * TILE;
  const ids = [0, 1].map((team) => ['prime', 'builderBot', 'builderRover', 'anvil'].map((type, k) => w.spawnUnit(type, team, at(team, 12 + k), 44 * TILE, EAST).id));
  for (const team of [0, 1]) {
    const [prime, bot, rover, anvil] = ids[team], put = (type, tx, ty) => w.spawnBuilding(type, team, tx + team * 72, ty);
    const yard = put('botYard', 12, 34), motors = put('motorYard', 5, 48), old = put('silo', 18, 34);
    for (const [type, tx, ty] of [['pulseTower', 16, 34], ['pulseTower', 20, 44], ['battery', 16, 36], ['wind', 14, 31]]) put(type, tx, ty);
    w.byId.get(anvil).hp = 60;
    for (const [building, tx, ty] of [['extractor', 10, 40], ['wind', 16, 31], ['geo', 11, 59]]) {
      w.submit({ type: 'build', team, ids: [prime], building, tx: tx + team * 72, ty, queue: true });
    }
    w.submit({ type: 'help', team, ids: [bot], target: anvil });
    w.submit({ type: 'help', team, ids: [bot], target: yard.id, queue: true });
    w.submit({ type: 'help', team, ids: [rover], target: motors.id });
    w.submit({ type: 'produce', team, ids: [yard.id], unit: 'builderBot', count: 3 });
    w.submit({ type: 'produce', team, ids: [motors.id], unit: 'gadfly', count: 2 });
    w.schedule(900, { type: 'scrap', team, ids: [old.id] });
  }
  let off = 0, short = 0;
  run(w, 8000, () => {
    if (JSON.stringify(w.econ[0]) !== JSON.stringify(w.econ[1])) off ||= w.tick;
    if (w.econ[0].powerShare < 1) short++;
    if (w.tick % 300 === 0) for (const b of w.buildings) if (b.type === 'pulseTower') b.cool = 30; // keeps them loading now and then
  });
  const made = [0, 1].map((team) => `${w.buildings.filter((b) => b.team === team && b.built === 1).length}+${w.entities.filter((u) => u.team === team).length}`);
  check(off === 0 && made[0] === made[1] && made[0] === '9+9' && short > 100, `mirror: two bases doing the same drifted apart at tick ${off}: ${made}, short of Power for ${short} ticks`);

  // Idle squads and turrets that start with each other's artillery in range: everything from there on is their own idea.
  const N = 120, wins = { team0: 0, west: 0, listedFirst: 0 };
  const FORCE = [['highball', -120, 0], ['trooper', 0, -80], ['trooper', 0, 80], ['chatter', 0, -40], ['chatter', 0, 40], ['anvil', 30, 0], ['stovepipe', -30, 40], ['gadfly', 30, -80], ['riveter', 30, 80]];
  let draws = 0, ticks = 0, answers = 0;
  for (let k = 0; k < N; k++) {
    const west = k & 1, first = (k >> 1) & 1, v = arena(FLAT, 5000 + k);
    let answered = false;
    for (const team of [first, 1 - first]) {
      const dir = team === west ? 1 : -1;
      v.spawnBuilding('spinnerPost', team, dir > 0 ? 19 : 43, dir > 0 ? 26 : 36);
      v.spawnBuilding('pulseTower', team, dir > 0 ? 19 : 43, dir > 0 ? 36 : 26);
      for (const [type, fwd, right] of FORCE) v.spawnUnit(type, team, MID + dir * (fwd - 340), MID + dir * right, dir > 0 ? EAST : WEST);
    }
    // Until one side has nothing left but its Highball: who has more left, and how whole is it?
    const left = (team) => v.entities.reduce((sum, u) => sum + (u.team === team && u.type !== 'highball' ? u.hp / UNIT_DEFS[u.type].hp : 0), 0);
    until(v, 1800, () => !left(0) || !left(1), () => { answered ||= v.entities.some((u) => doing(u) === 'answer'); });
    answers += answered;
    ticks += v.tick;
    const [a, b] = [left(0), left(1)];
    if (a === b) {
      draws++;
      continue;
    }
    const winner = a > b ? 0 : 1;
    wins.team0 += winner === 0;
    wins.west += winner === west;
    wins.listedFirst += winner === first;
  }
  const n = N - draws, slack = (3 * Math.sqrt(n)) / 2;
  for (const [what, won] of Object.entries(wins)) check(Math.abs(won - n / 2) <= slack, `mirror: ${what} won ${won} of ${n}, outside ${(n / 2 - slack).toFixed(0)}-${(n / 2 + slack).toFixed(0)}`);
  check(answers === N && draws < N / 10, `mirror: in ${answers} of ${N} somebody answered fire, ${draws} drawn`);
  console.log(`mirror two bases with builders helping, wind, a Tap and turrets loading had the same figures for 8000 ticks; ${N} mirrored squads left idle (${(ticks / N / TICK_RATE).toFixed(0)} s each): ` +
    `team 0 did better in ${wins.team0}, the west side in ${wins.west}, the side listed first in ${wins.listedFirst} (${(n / 2 - slack).toFixed(0)}-${(n / 2 + slack).toFixed(0)} is chance)`);
}

// --- Whole games with everything in them. ---

const KINDS = ['attack', 'attackMove', 'build', 'help', 'move', 'produce', 'rally', 'scrap', 'stop', 'surge'];

/** A player of sorts, who gets round to everything: builds, helps, repairs, assists, walls, scraps, holds, shoots off the Surge Shot. */
export function play(w, team, rng) {
  const mine = w.entities.filter((u) => u.team === team), own = w.buildings.filter((b) => b.team === team), s = w.map.starts[team];
  const foes = w.entities.filter((u) => u.team !== team), theirs = w.buildings.filter((b) => b.team !== team);
  const submit = (cmd) => w.submit({ team, ...cmd });
  const count = (t) => own.filter((b) => b.type === t).length;
  const builders = mine.filter((u) => UNIT_DEFS[u.type].builds), army = mine.filter((u) => !UNIT_DEFS[u.type].builds);
  for (const u of builders) {
    if (u.orders.length > 1 || (u.orders.length && rng.next() < 0.95)) continue;
    const roll = rng.next(), needs = (what) => [...own, ...mine].filter((o) => o !== u && o.id !== u.orders[0]?.target && w.needsHelp(team, o.id) === what);
    const list = needs(roll < 0.35 ? 'repair' : roll < 0.5 ? 'assist' : roll < 0.8 ? 'build' : '-');
    if (list.length) {
      submit({ type: 'help', ids: [u.id], target: rng.pick(list).id });
      continue;
    }
    const plan = ['extractor', 'solar', 'botYard', 'extractor', 'pulseTower', 'wind', 'motorYard', 'spinnerPost', 'geo'];
    const type = plan.find((t, k) => count(t) <= plan.slice(0, k).filter((o) => o === t).length) ?? rng.pick(T1);
    for (let k = 0; k < 25; k++) {
      const from = BUILDING_DEFS[type].on === 'vent' && w.map.vents.length ? rng.pick(w.map.vents) : { x: s.x + rng.int(-12, 12) * TILE, y: s.y + rng.int(-12, 12) * TILE };
      const at = w.footprintAt(type, from.x, from.y);
      if (!w.canPlace(team, type, at.tx, at.ty).ok) continue;
      submit({ type: 'build', ids: [u.id], building: type, tx: at.tx, ty: at.ty, queue: true });
      if (type === 'barricade') for (let n = 1; n < 6; n++) submit({ type: 'build', ids: [u.id], building: type, tx: at.tx + n, ty: at.ty, queue: true });
      break;
    }
  }
  for (const b of own) {
    const builds = BUILDING_DEFS[b.type].builds?.filter((t) => !t.startsWith('advanced')); // tech level 2 has games of its own
    if (!builds || b.built < 1) continue;
    if (b.queue.length < 2) submit({ type: 'produce', ids: [b.id], unit: builders.length < 5 && rng.next() < 0.4 ? builds.at(-1) : rng.pick(builds), count: rng.int(1, 3) });
    if (rng.next() < 0.1) submit({ type: 'rally', ids: [b.id], x: s.x + rng.int(-300, 300), y: s.y + rng.int(-300, 300) });
  }
  if (own.length > 10 && rng.next() < 0.04) submit({ type: 'scrap', ids: [rng.pick(own).id] });
  const prime = mine.find((u) => u.type === 'prime'), near = prime && foes.find((u) => apart(u, prime) < 280);
  if (near && prime.charge === 0) submit({ type: 'surge', ids: [prime.id], x: near.x, y: near.y, target: near.id });
  const ready = army.filter((u) => idle(u)).map((u) => u.id);
  if (ready.length > 10 && w.tick > 2400 && rng.next() < 0.2) {
    const foe = theirs.length ? rng.pick(theirs) : null, e = w.map.starts[1 - team];
    if (foe && rng.next() < 0.5) submit({ type: 'attack', ids: ready, target: foe.id });
    submit({ type: rng.next() < 0.6 ? 'attackMove' : 'move', ids: ready, x: foe ? foe.x : e.x, y: foe ? foe.y : e.y, queue: true });
  } else if (army.length && rng.next() < 0.08) {
    const one = [rng.pick(army).id];
    submit(rng.next() < 0.5 ? { type: 'stop', ids: one } : { type: 'move', ids: one, x: s.x, y: s.y });
  }
}

/** A game in which each side has a little more than a starting base, to get on with things sooner. */
export function headStart(seed, fog = false) {
  const v = new World({ seed, size: 128, bases: [0, 1], fog }); // smaller than anybody plays on, so that they soon meet
  for (const [team, s] of v.map.starts.entries()) {
    for (const type of ['silo', 'motorYard', 'solar', 'solar', 'solar', 'solar', 'battery']) {
      const { w: tw, h: th } = BUILDING_DEFS[type], at = placeNear(v, type, s.tx, s.ty, (x, y) => !v.plots.unitsOn(x, y, tw, th).length);
      v.spawnBuilding(type, team, at.tx, at.ty);
    }
    Object.assign(v.econ[team], { alloy: v.econ[team].alloyMax, power: v.econ[team].powerMax });
  }
  return v;
}

function gameChecks(check) {
  const TICKS = 9000, EVERY = 50, tally = [], guns = new Set(); // the kinds of turret that got to shoot, in either game
  for (const seed of [6, 16]) {
    const tag = `game seed ${seed}:`, rng = new Rng(seed);
    const start = () => headStart(seed);
    let errors = 0, answers = 0;
    const seen = { built: 0, produced: 0, collapse: 0, scrapped: 0, repaired: 0, death: 0 }, tasks = { build: 0, repair: 0, assist: 0 };
    const last = new Map(); // id -> where it last got somewhere
    const w = start(), sums = [];
    const bad = (msg) => { if (errors++ < 5) check(false, `${tag} ${msg} at tick ${w.tick}`); };
    while (w.tick < TICKS) {
      if (w.tick % 40 === 0) for (const team of [0, 1]) play(w, team, rng);
      w.step();
      if (w.tick % EVERY === 0) sums.push(w.checksum());
      for (const e of w.events) {
        if (e.type in seen) seen[e.type]++;
        if (e.type === 'shot' && w.byId.get(e.id)?.kind === 'building') guns.add(w.byId.get(e.id).type);
      }
      for (const e of w.econ) {
        const shares = [e.alloyShare, e.powerShare, e.gunShare];
        if (!(e.alloy >= 0 && e.power >= 0 && e.alloy <= e.alloyMax && e.power <= e.powerMax && shares.every((v) => v >= 0 && v <= 1) && e.powerOut >= e.gunOut && e.gunOut >= 0)) bad(`odd figures: ${JSON.stringify(e)}`);
      }
      for (const b of w.buildings) {
        const def = BUILDING_DEFS[b.type];
        if (b.dead || !(b.hp > 0 && b.hp <= def.hp) || !(b.built >= 0 && b.built <= 1) || w.byId.get(b.id) !== b) bad(`${b.type} #${b.id} has odd figures`);
        if (def.weapon && (![b.cool, b.spin, b.heat].every(Number.isFinite) || !Number.isInteger(b.turret) || b.spin < 0 || b.spin > 1 || b.heat > 1)) bad(`${b.type} #${b.id} has an odd gun`);
      }
      for (const u of w.entities) {
        const def = UNIT_DEFS[u.type], o = u.orders[0], on = u.building && w.byId.get(u.building);
        if (!w.grids[def.cls].okAt(u.x, u.y)) bad(`${u.type} #${u.id} is somewhere it can't be`);
        if (!(u.hp > 0 && u.hp <= def.hp) || !(u.charge >= 0)) bad(`${u.type} #${u.id} has odd figures`);
        if ((!!u.building || !!u.wreck) !== !!u.task || (u.building && (!on || on.team !== u.team || on === u))) bad(`${u.type} #${u.id} is busy with ${u.task} on ${u.building}`);
        if (u.building) tasks[u.task]++;
        if (o?.kind === 'answer') answers++;
        if ((o?.kind === 'answer' || o?.kind === 'return') && (u.hold || u.orders.length > 1 || def.builds)) bad(`${u.type} #${u.id} shouldn't be answering`);
        // Under way but going nowhere for a minute, and not fighting or working?
        const l = last.get(u.id);
        if (!l || !o || u.halt || u.building || (u.x - l.x) ** 2 + (u.y - l.y) ** 2 > 40 * 40) last.set(u.id, { x: u.x, y: u.y, tick: w.tick });
        else if (w.tick - l.tick === 1200) bad(`${u.type} #${u.id} has been stuck for a minute at ${u.x.toFixed(0)}, ${u.y.toFixed(0)} on a ${o.kind} order`);
      }
      if (w.tick % 500 === 0 && gridTrouble(w)) bad('the grids disagree with the buildings');
    }
    const log = JSON.parse(JSON.stringify(w.commandLog));
    check(seen.built > 15 && seen.produced > 12 && seen.collapse > 3 && seen.scrapped > 0 && seen.repaired > 3 && seen.death > 15 && Object.values(tasks).every((n) => n > 50) && answers > 100,
      `${tag} not much of a game: ${JSON.stringify({ ...seen, ...tasks, answers })}`);
    const kinds = [...new Set(log.map((e) => e.cmd.type))].sort();
    check(kinds.join() === KINDS.join(), `${tag} only covered ${kinds}`);

    /** Play a log again. The first checksum that differs, or -1. */
    const again = (entries, from = 0) => {
      const v = start();
      for (const e of entries) v.schedule(e.tick, e.cmd);
      while (v.tick < TICKS) {
        v.step();
        if (v.tick % EVERY === 0 && v.tick > from && v.checksum() !== sums[v.tick / EVERY - 1]) return v.tick;
      }
      return -1;
    };
    const off = again(log);
    check(off < 0, `${tag} the replay went another way by tick ${off}`);
    // Leaving out the first command of any kind has to show, and at once.
    for (const kind of KINDS) {
      const k = log.findIndex((e) => e.cmd.type === kind);
      if (k < 0) continue;
      const at = again(log.filter((_, i) => i !== k));
      check(at > 0 && at - log[k].tick <= 400, `${tag} leaving out a ${kind} at tick ${log[k].tick} showed at ${at}`);
    }
    tally.push(`${log.length} commands, ${seen.built} built, ${seen.produced} made, ${seen.repaired} repaired, ${seen.scrapped} scrapped, ${seen.collapse} buildings and ${seen.death} units lost, final ${sums.at(-1).toString(16)}`);
  }
  check(guns.size === 2, `games: the only turrets to shoot were ${[...guns]}`);

  // Everything the future depends on is in the checksum: change any one thing and it shows.
  {
    const w = arena(WIDE), b = w.spawnBuilding('spinnerPost', 0, 20, 20), u = tough(w, 'anvil', 0, 1000, 2000);
    tough(w, 'highball', 1, 1700, 2000).hold = true;
    const bot = tough(w, 'builderBot', 0, 900, 700), p = w.spawnUnit('prime', 0, 1000, 1400);
    until(w, 400, () => doing(u) === 'answer');
    w.submit({ type: 'build', team: 0, ids: [bot.id], building: 'wind', tx: 60, ty: 20 });
    run(w, 2);
    const [o, plan] = [u.orders[0], bot.orders[0]], missing = [];
    for (const [name, obj, keys] of [
      ['turret', b, ['turret', 'target', 'scanAt', 'cool', 'spin', 'heat', 'vent', 'hp', 'built']],
      ['unit', u, ['x', 'y', 'hp', 'angle', 'turret', 'speed', 'cool', 'target', 'scanAt', 'hold', 'halt', 'wasHalted', 'face', 'building', 'direct', 'retargetAt', 'tgtX', 'tgtY', 'progBest', 'progTick', 'unstickUntil']],
      ['Prime', p, ['charge', 'spin', 'heat', 'vent']],
      ['answer', o, ['x', 'y', 'target', 'goal', 'lost', 'seen', 'kind']],
      ['post', o.post, ['x', 'y']],
      ['build order', plan, ['tx', 'ty', 'building', 'target']],
      ['stock', w.econ[0], ['alloy', 'power']],
    ]) {
      for (const key of keys) {
        const was = obj[key], sum = w.checksum();
        obj[key] = typeof was === 'boolean' ? !was : typeof was === 'number' ? (Number.isFinite(was) ? was + 1 : 5) : key === 'kind' ? 'return' : 'silo';
        if (w.checksum() === sum) missing.push(`${name}.${key}`);
        obj[key] = was;
      }
    }
    check(!missing.length, `checksum: doesn't notice ${missing}`);
  }
  console.log(`games  ${TICKS / TICK_RATE} s each, replayed to the same ${TICKS / EVERY} checksums; without the first of any of ${KINDS.length} commands they differ: ${tally.join('; ')}`);
}

// --- Speed. Reported, not gated. ---
function speedChecks(check) {
  const rows = [];
  for (const marching of [true, false]) {
    const w = new World({ seed: 42, size: MAP_SIZES.medium, startingForces: false }), m = w.map, rng = new Rng(3);
    const TYPES = ['trooper', 'anvil', 'chatter', 'riveter', 'stovepipe', 'trooper', 'gadfly', 'anvil', 'highball', 'drumroll'];
    for (const team of [0, 1]) {
      const side = team ? 1 : -1, count = (list) => list.filter((o) => o.team === team).length;
      for (let k = 0; k < 6000 && count(w.buildings) < 40; k++) {
        const n = count(w.buildings), type = n < 15 ? (n % 2 ? 'pulseTower' : 'spinnerPost') : rng.pick(['solar', 'battery', 'silo', 'botYard', 'barricade']);
        // The guns up front, where the fighting is.
        const tx = Math.round(m.W / 2 + side * (n < 15 ? rng.int(3, 10) : rng.int(6, 24))), ty = Math.round(m.H / 2 + rng.int(-22, 22));
        if (w.canPlace(team, type, tx, ty).ok) w.spawnBuilding(type, team, tx, ty).hp = FOREVER;
      }
      for (let k = 0; k < 4000 && count(w.entities) < 100; k++) {
        const type = TYPES[k % 10], x = m.worldW / 2 + side * rng.int(80, 900), y = m.worldH / 2 + rng.int(-700, 700);
        if (w.grids[UNIT_DEFS[type].cls].roomAt(x, y, 8)) tough(w, type, team, x, y);
      }
    }
    if (marching) for (const team of [0, 1]) w.submit({ type: 'attackMove', team, ids: w.entities.filter((u) => u.team === team).map((u) => u.id), ...(({ x, y }) => ({ x, y }))(m.starts[1 - team]) });
    run(w, 100);
    let total = 0, worst = 0, shots = 0;
    for (let k = 0; k < 1000; k++) {
      for (const e of w.econ) e.power = e.powerMax; // or most of the guns would be waiting for it
      const t = performance.now();
      w.step();
      const ms = performance.now() - t;
      total += ms;
      worst = Math.max(worst, ms);
      shots += events(w, 'shot').filter((e) => w.byId.get(e.id)?.kind === 'building').length;
    }
    const guns = w.buildings.filter((b) => b.turret !== undefined).length;
    check(w.entities.length === 200 && w.buildings.length === 80 && guns === 30 && shots > 1000, `speed: ${w.entities.length} units, ${w.buildings.length} buildings, ${guns} guns, ${shots} shots by them`);
    rows.push(`${marching ? 'attacking' : 'left idle'} ${(total / 1000).toFixed(3)} ms/tick avg, worst tick ${worst.toFixed(1)}`);
  }
  console.log(`perf   200 units and 80 buildings, 30 of them guns: ${rows.join('; ')}`);
}
