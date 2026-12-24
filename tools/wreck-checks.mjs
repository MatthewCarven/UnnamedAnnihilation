// Checks for wrecks, run by headless.mjs: reclaiming their Alloy, stripping them
// for a better gun, circles of them, clearing them off building sites, and whole
// games with all of it going on. What follows from the numbers in defs.js is
// worked out from them here, so they can be tuned without touching this file.

import { World } from '../game/src/sim/world.js';
import { MAP_SIZES, TILE, TICK_RATE } from '../game/src/sim/constants.js';
import { UNIT_DEFS, UNIT_TYPES, BUILDING_DEFS, BUILDING_TYPES, WEAPONS, RECLAIM_RATE, SALVAGE, AREA_MAX } from '../game/src/sim/defs.js';
import { angleDiff } from '../game/src/sim/fmath.js';
import { Rng } from '../game/src/sim/rng.js';
import { madeMap, arena, dummy, hunt, lost, run, FLAT, MID, FOREVER } from './combat-checks.mjs';
import { gridTrouble } from './base-checks.mjs';
import { apart, close, doing, edgeDist, events, headStart, play, shotsBy, spot, tough, until, WIDE } from './t1-checks.mjs';

const EAST = 0, WEST = 32768;
const BUILDERS = UNIT_TYPES.filter((t) => UNIT_DEFS[t].builds), ARMED = UNIT_TYPES.filter((t) => UNIT_DEFS[t].weapon);
const STRIP = Math.ceil(SALVAGE.time * TICK_RATE - 1e-6); // ticks of work to strip a wreck
const MOST = SALVAGE.marks;
/** Most waits below are only there to end a check that has gone wrong. They get longer with slower numbers than these. */
const SLOW = Math.max(1, ((10 / RECLAIM_RATE) * UNIT_DEFS.anvil.wreck) / 36, SALVAGE.time / 3);
const defOf = (type) => UNIT_DEFS[type] ?? BUILDING_DEFS[type];
const pull = (type) => (RECLAIM_RATE * UNIT_DEFS[type].workRate) / TICK_RATE; // Alloy a tick
const sum = (list, of) => list.reduce((a, o) => a + of(o), 0);
const lying = (w) => sum(w.wrecks, (k) => k.alloy);

/** A wreck without the death. `alloy`: what is left in it, if not everything. */
function lay(w, type, x, y, alloy, team = 1) {
  const def = defOf(type), size = UNIT_DEFS[type] ? { kind: 'unit' } : { kind: 'building', w: def.w, h: def.h, built: 1 };
  w.wreckage.add({ ...size, type, team, x, y, angle: 0, turret: 0, alloy: def.wreck, tick: w.tick });
  const k = w.wrecks.at(-1);
  if (alloy !== undefined) k.alloy = alloy;
  return k;
}
/** Distance from a unit's middle to a wreck's edge, worked out here rather than by the sim. */
const gap = (k, u) => (k.w ? edgeDist({ tx: k.x / TILE - k.w / 2, ty: k.y / TILE - k.h / 2, w: k.w, h: k.h }, u.x, u.y) : Math.max(0, apart(k, u) - UNIT_DEFS[k.type].radius));
const facing = (u, o) => Math.abs(angleDiff(u.angle, Math.round((Math.atan2(o.y - u.y, o.x - u.x) * 32768) / Math.PI)));
const give = (w, type, units, where, more = {}) => w.submit({ type, team: units[0].team, ids: units.map((u) => u.id), ...(typeof where === 'number' ? { target: where } : where), ...more });
const stock = (w, alloy, team = 0) => { w.econ[team].alloy = alloy; };
const used = (w) => w.events.filter((e) => e.type === 'reclaimed' || e.type === 'salvaged');

export function wreckChecks(check) {
  reclaimChecks(check);
  salvageChecks(check);
  gunChecks(check);
  circleChecks(check);
  reachChecks(check);
  siteChecks(check);
  sameTickChecks(check);
  commandChecks(check);
  fairChecks(check);
  gameChecks(check);
  fieldReport(check);
  speedChecks(check);
}

// --- Reclaiming one wreck. ---
function reclaimChecks(check) {
  // Every builder, at a unit's wreck and at rubble, either side's.
  for (const type of BUILDERS) {
    for (const [what, team] of [['anvil', 1], ['botYard', 0]]) {
      const tag = `reclaim: a ${type} at a ${what}`, def = UNIT_DEFS[type];
      const w = arena(), u = tough(w, type, 0, MID - 400, MID), k = lay(w, what, MID, MID, 1000, team), e = w.econ[0];
      const foe = dummy(w, 'highball', 1, MID, MID + 100);
      stock(w, 100);
      give(w, 'reclaim', [u], k.id);
      let onTheWay = 0;
      const there = until(w, 400 * SLOW, () => u.wreck, () => { onTheWay += shotsBy(w, u); });
      const d = gap(k, u);
      check(there > 0 && u.wreck === k.id && u.task === 'reclaim' && u.building === 0 && doing(u) === 'reclaim', `${tag}: at work on ${u.wreck} (${u.task})`);
      check(d <= def.buildRange && d > def.buildRange - 30 && u.speed === 0, `${tag}: at work ${d.toFixed(0)} from its edge, range ${def.buildRange}, at speed ${u.speed}`);
      run(w, 60);
      const from = { x: u.x, y: u.y, alloy: k.alloy, stock: e.alloy, power: e.power };
      let shots = 0, off = 0;
      run(w, 100, () => {
        shots += shotsBy(w, u);
        if (!close(e.reclaimIn, pull(type) * TICK_RATE) || !close(e.alloyIn - e.reclaimIn, def.makes?.alloy ?? 0) || e.alloyOut || e.powerOut) off++;
      });
      const came = e.alloy - from.stock - 100 * ((def.makes?.alloy ?? 0) / TICK_RATE), went = from.alloy - k.alloy;
      check(close(went, 100 * pull(type)) && close(came, went), `${tag}: ${went} out of it and ${came} into store in 5 s`);
      check(off === 0 && e.power >= from.power, `${tag}: odd rates in ${off} ticks: ${JSON.stringify(e)}`);
      check(shots === 0 && (!def.weapon || onTheWay > 0) && u.x === from.x && u.y === from.y && facing(u, k) < 300, `${tag}: ${shots} shots at work, ${onTheWay} on the way, facing ${facing(u, k)} off`);
      check(lost(foe) > 0 === !!def.weapon && k.full === defOf(what).wreck, `${tag}: full is ${k.full}`);
    }
  }

  // Right by it but looking the other way: they turn to it. Told to reclaim, a unit that can't goes on with what it was doing.
  for (const [kind, type] of [['reclaim', 'builderRover'], ['salvage', 'anvil']]) {
    const w = arena(), u = tough(w, type, 0, MID - 24, MID + 4, WEST), k = lay(w, 'anvil', MID, MID), idler = tough(w, kind === 'reclaim' ? 'anvil' : 'builderBot', 0, 500, 500);
    w.submit({ type: 'move', team: 0, ids: [idler.id], x: 500, y: 1500 });
    give(w, kind, [u, idler], k.id);
    give(w, kind, [idler], { x: MID, y: MID, r: 100 });
    const turned = until(w, 45, () => u.wreck === k.id && facing(u, k) < 300, () => { u.strip = 0; });
    check(turned > 0 && u.halt, `${kind}: a ${type} that had its back to the wreck is still ${facing(u, k)} off`);
    check(doing(idler) === 'move', `${kind}: a unit that can't was told to, and is on: ${doing(idler)}`);
  }

  // Several add up; stopped halfway, what's taken is kept and the rest is still there.
  {
    const w = arena(), team = BUILDERS.map((type, k) => tough(w, type, 0, MID - 90, MID - 60 + k * 60)), k = lay(w, 'drumroll', MID, MID, 1000);
    stock(w, 0);
    give(w, 'reclaim', team, k.id);
    until(w, 200 * SLOW, () => team.every((u) => u.wreck));
    const before = k.alloy, all = sum(BUILDERS, pull);
    run(w, 40);
    check(close(before - k.alloy, 40 * all), `reclaim: ${BUILDERS.length} together took ${before - k.alloy} in 2 s`);
    w.submit({ type: 'stop', team: 0, ids: team.map((u) => u.id) });
    run(w, 1);
    const left = k.alloy, made = w.tick * sum(BUILDERS, (t) => UNIT_DEFS[t].makes?.alloy ?? 0) / TICK_RATE;
    run(w, 40);
    check(k.alloy === left && w.wreck(k.id) === k && close(1000 - left, w.econ[0].alloy - made - 40 * sum(BUILDERS, (t) => UNIT_DEFS[t].makes?.alloy ?? 0) / TICK_RATE),
      `reclaim: stopped with ${left} left, ${w.econ[0].alloy} in store`);
    check(team.every((u) => !u.wreck && !u.task) && w.econ[0].reclaimIn === 0, 'reclaim: still at it after a stop');
  }

  // Emptied: gone, said once, and on to the next order.
  {
    const w = arena(), u = tough(w, 'builderRover', 0, MID - 90, MID), k = lay(w, 'trooper', MID, MID), log = [];
    stock(w, 0);
    give(w, 'reclaim', [u], k.id);
    w.submit({ type: 'move', team: 0, ids: [u.id], x: MID - 300, y: MID, queue: true });
    until(w, 400 * SLOW, () => doing(u) === 'move', () => log.push(...used(w)));
    check(log.length === 1 && log[0].type === 'reclaimed' && log[0].id === k.id && log[0].by === u.id && log[0].team === 0 && log[0].x === MID && w.wreck(k.id) === null && !w.wrecks.length,
      `reclaim: emptied: ${JSON.stringify(log)}, ${w.wrecks.length} wrecks left`);
    check(doing(u) === 'move' && !u.wreck && !u.task && close(w.econ[0].alloy, k.full), `reclaim: ${w.econ[0].alloy} from a wreck of ${k.full}, then on: ${doing(u)}`);
  }

  // Less in it than they all want: by work rate, whichever side, whoever is first.
  for (const [first, second] of [['builderBot', 'builderRover'], ['builderRover', 'builderBot']]) {
    for (const teams of [[0, 1], [1, 0], [0, 0]]) {
      const w = arena(), pair = [first, second].map((type, k) => tough(w, type, teams[k], MID - 80 + k * 160, MID)), k = lay(w, 'anvil', MID, MID, 1000);
      stock(w, 0);
      stock(w, 0, 1);
      for (const u of pair) give(w, 'reclaim', [u], k.id);
      until(w, 200 * SLOW, () => pair.every((u) => u.wreck));
      const had = w.econ.map((e) => e.alloy), little = 0.4 * (pull(first) + pull(second));
      k.alloy = little;
      run(w, 1);
      const got = w.econ.map((e, t) => e.alloy - had[t]), whole = pull(first) + pull(second);
      const due = [0, 1].map((t) => sum([first, second].filter((_, i) => teams[i] === t), (type) => (little * pull(type)) / whole));
      check(got.every((g, t) => close(g, due[t])) && events(w, 'reclaimed').length === 1 && !w.wreck(k.id), `reclaim: the last ${little.toFixed(2)} went ${got}, not ${due}`);
    }
  }

  // A full store: only what fits comes out, by work rate, and they wait there for more room.
  {
    const w = arena(), pair = ['builderBot', 'builderRover'].map((type, k) => tough(w, type, 0, MID - 80, MID - 200 + k * 400)), e = w.econ[0];
    const at = pair.map((u) => lay(w, 'anvil', MID, u.y, 1000)), both = pull('builderBot') + pull('builderRover');
    pair.forEach((u, k) => give(w, 'reclaim', [u], at[k].id));
    until(w, 200 * SLOW, () => pair.every((u) => u.wreck));
    const had = at.map((k) => k.alloy);
    stock(w, e.alloyMax - 0.3 * both);
    run(w, 1);
    const took = at.map((k, i) => had[i] - k.alloy);
    check(close(e.alloy, e.alloyMax) && pair.every((u, i) => close(took[i], 0.3 * pull(u.type))), `reclaim: with room for ${0.3 * both} they took ${took}`);
    run(w, 60);
    check(at.every((k, i) => close(k.alloy, had[i] - took[i])) && pair.every((u, i) => u.wreck === at[i].id && doing(u) === 'reclaim') && e.reclaimIn < 1e-6 && e.alloy <= e.alloyMax, `reclaim: with a full store: ${at.map((k) => k.alloy)}, ${pair.map(doing)}`);
    stock(w, 0);
    run(w, 20);
    check(close(e.alloy, 20 * both), `reclaim: with room again they took ${e.alloy} in a second`);
  }
  // What one side has no room for stays in the wreck, for the other.
  {
    const w = arena(), pair = [0, 1].map((team) => tough(w, 'builderBot', team, MID - 80 + team * 160, MID)), k = lay(w, 'anvil', MID, MID, 1000), one = pull('builderBot');
    pair.forEach((u) => give(w, 'reclaim', [u], k.id));
    until(w, 200 * SLOW, () => pair.every((u) => u.wreck));
    for (const [room, left] of [[0, 0.9], [0.25, 1.1], [0.1, 5]]) {
      stock(w, w.econ[0].alloyMax - room * one);
      stock(w, 0, 1);
      k.alloy = left * one;
      run(w, 1);
      const got = [w.econ[0].alloy - w.econ[0].alloyMax + room * one, w.econ[1].alloy], due = [room * one, Math.min(one, left * one - room * one)];
      check(got.every((g, t) => close(g, due[t])) && close(k.alloy, left * one - due[0] - due[1]), `reclaim: ${left} of a tick's work left, one side with room for ${room}: got ${got}, not ${due}`);
      if (!w.wreck(k.id)) break;
    }
  }
  // It goes in after the tick's income and spending: what a full store spends makes room, and there's none to spend before it's in.
  {
    const w = arena(), [digger, mason] = [0, 300].map((dy) => tough(w, 'builderRover', 0, MID - 80, MID - 150 + dy)), k = lay(w, 'botYard', MID, MID - 150, 1000), e = w.econ[0];
    const at = w.footprintAt('silo', MID, MID + 150);
    give(w, 'reclaim', [digger], k.id);
    w.submit({ type: 'build', team: 0, ids: [mason.id], building: 'silo', tx: at.tx, ty: at.ty });
    until(w, 300 * SLOW, () => digger.wreck && mason.building, () => { e.power = e.powerMax; stock(w, e.alloyMax); });
    const b = w.byId.get(mason.building);
    let odd = 0, spent = 0;
    run(w, 40, () => {
      const was = { alloy: k.alloy, built: b.built };
      e.power = e.powerMax;
      stock(w, e.alloyMax);
      w.step();
      const out = (b.built - was.built) * BUILDING_DEFS.silo.cost.alloy;
      spent += out;
      const back = Math.min(out, pull('builderRover'));
      if (!close(e.alloy, e.alloyMax - out + back) || !close(was.alloy - k.alloy, back)) odd++;
    });
    check(spent > 0 && odd === 0, `reclaim: a full store took something else than what was spent in ${odd} of 40 ticks`);
    stock(w, 0);
    const built = b.built;
    run(w, 1);
    check(b.built === built && close(e.alloy, pull('builderRover')), `reclaim: Alloy was spent in the tick it came out: ${e.alloy} in store`);
  }
  console.log(`reclaim every builder at units' wrecks and rubble: range, rate, no Power, no shots; together, stopped halfway, down to the last bit between sides, and with a full store`);
}

// --- Stripping one wreck. ---
function salvageChecks(check) {
  // Who can use what, against the rule spelled out here.
  {
    const w = arena(), wrong = [];
    for (const type of UNIT_TYPES) {
      const u = tough(w, type, 0, MID, MID), own = UNIT_DEFS[type].wreck;
      for (const what of [...UNIT_TYPES, ...BUILDING_TYPES]) {
        for (const share of [1, SALVAGE.share + 0.01, SALVAGE.share, SALVAGE.share - 0.01]) {
          const k = lay(w, what, MID, MID, share === 1 ? undefined : share * own);
          const why = !UNIT_DEFS[type].weapon ? 'noGun' : !defOf(what).weapon ? 'unarmed' : k.alloy < SALVAGE.share * own ? 'small' : '';
          u.marks = 0;
          if (w.whyNotSalvage(u, k) !== why) wrong.push(`${type} at a ${what} with ${k.alloy}: '${w.whyNotSalvage(u, k)}', not '${why}'`);
          give(w, 'salvage', [u], k.id);
          w.applyCommand(w.pending.pop().cmd);
          if ((doing(u) === 'salvage') !== !why) wrong.push(`${type} at a ${what} (${why}) got ${doing(u)}`);
          u.orders.length = 0;
          u.marks = MOST;
          if (!why && w.whyNotSalvage(u, k) !== 'marks') wrong.push(`${type} with all its marks: '${w.whyNotSalvage(u, k)}'`);
          give(w, 'salvage', [u], k.id);
          w.applyCommand(w.pending.pop().cmd);
          if (doing(u) !== 'idle') wrong.push(`${type} with all its marks got the order`);
          u.orders.length = 0;
          w.wreckage.remove(k);
        }
      }
    }
    check(!wrong.length, `salvage: ${wrong.length} wrong about who can use what: ${wrong.slice(0, 3).join('; ')}`);
  }

  // Everybody with a gun, on a wreck like themselves and on a turret's rubble.
  const times = new Set();
  for (const type of ARMED) {
    for (const what of [type, 'spinnerPost']) {
      const tag = `salvage: a ${type} on a ${what}`, def = UNIT_DEFS[type];
      const w = arena(WIDE), u = tough(w, type, 0, 1700, 2000), k = lay(w, what, 2000, 2000, Math.max(def.wreck, defOf(what).wreck));
      const foe = dummy(w, 'anvil', 1, Math.min(2000, 1700 + def.weapon.range), 2070 + def.weapon.minRange); // beside the way there, not in it
      w.econ[0].power = w.econ[0].powerMax;
      give(w, 'salvage', [u], k.id);
      let onTheWay = 0;
      const there = until(w, 900 * SLOW, () => u.wreck, () => { onTheWay += shotsBy(w, u); });
      check(there > 0 && u.wreck === k.id && u.task === 'salvage' && u.building === 0 && u.strip === 0 && gap(k, u) <= def.radius + 3, `${tag}: at work on ${u.wreck} (${u.task}), ${gap(k, u).toFixed(1)} from its edge`);
      if (!def.weapon.steady) check(onTheWay > 0, `${tag}: no shots on the way there`);
      const from = { x: u.x, y: u.y, alloy: w.econ[0].alloy - (def.makes?.alloy ?? 0) * w.tick / TICK_RATE };
      let shots = 0, uneven = 0, log = [];
      const took = until(w, STRIP + 20, () => u.marks, () => {
        shots += shotsBy(w, u);
        log.push(...used(w));
        if (!u.marks && !close(u.strip, log.ticks = ((log.ticks ?? 0) + 1 / STRIP), 1.5 / STRIP)) uneven++;
      });
      times.add(took);
      check(took === STRIP && !uneven && u.marks === 1 && u.x === from.x && u.y === from.y, `${tag}: took ${took} ticks, not ${STRIP}, ${uneven} of them uneven, and has ${u.marks} marks`);
      check(shots === 0 && lost(foe) > 0 === onTheWay > 0, `${tag}: ${shots} shots while stripping`);
      check(!u.wreck && !u.task && u.strip === 0 && !u.orders.length && !w.wrecks.length && log.length === 1 && log[0].type === 'salvaged' && log[0].marks === 1 && log[0].by === u.id && log[0].id === k.id && log[0].team === 0, `${tag}: afterwards: ${JSON.stringify(log)}`);
      check(close(w.econ[0].alloy - (def.makes?.alloy ?? 0) * w.tick / TICK_RATE, from.alloy), `${tag}: Alloy came of it`);
      const again = until(w, 200 * SLOW, () => shotsBy(w, u));
      check(again > 0, `${tag}: doesn't shoot again afterwards`);
    }
  }

  // Broken off: the time is lost, the wreck isn't.
  const half = Math.floor(STRIP / 2);
  const start = (type = 'anvil') => {
    const w = arena(), u = tough(w, type, 0, MID - 100, MID), k = lay(w, type, MID, MID);
    give(w, 'salvage', [u], k.id);
    until(w, 400 * SLOW, () => u.wreck);
    run(w, half);
    check(u.strip > 0.3 && u.strip < 0.7, `salvage: ${u.strip} done halfway`);
    return { w, u, k };
  };
  for (const cmd of [{ type: 'move', x: MID, y: MID + 200 }, { type: 'stop' }]) {
    const { w, u, k } = start();
    w.submit({ team: 0, ids: [u.id], ...cmd });
    run(w, 1);
    check(u.strip === 0 && !u.wreck && !u.task && !u.marks && w.wreck(k.id) === k && k.alloy === k.full, `salvage: after a ${cmd.type} at half time: ${u.strip} done, on ${u.wreck}`);
    give(w, 'salvage', [u], k.id);
    until(w, 400 * SLOW, () => u.wreck);
    check(until(w, STRIP + 20, () => u.marks) === STRIP, `salvage: after a ${cmd.type} it carried on where it was`);
  }
  {
    // Pushed off it: it goes back, and begins again.
    const { w, u } = start();
    u.x -= 60;
    run(w, 1);
    check(u.strip === 0 && !u.wreck && doing(u) === 'salvage', `salvage: pushed off its wreck: ${u.strip} done, on ${u.wreck}`);
    until(w, 200 * SLOW, () => u.wreck);
    check(until(w, STRIP + 20, () => u.marks) === STRIP, 'salvage: pushed off its wreck, it never finished');
  }
  {
    // A Surge Shot cuts in. The order carries on after it, from the beginning.
    const { w, u } = start('prime');
    w.submit({ type: 'surge', team: 0, ids: [u.id], x: MID - 100, y: MID + 250 });
    run(w, 1);
    check(u.strip === 0 && !u.wreck && u.orders.map((o) => o.kind).join() === 'surge,salvage', `salvage: with a Surge Shot cutting in: ${u.strip} done, ${u.orders.map((o) => o.kind)}`);
    const fired = until(w, 200 * SLOW, () => events(w, 'shot').some((e) => e.weapon === 'surge'));
    const took = until(w, STRIP + 20, () => u.marks);
    check(fired > 0 && took === STRIP, `salvage: the Prime was done ${took} ticks after its Surge Shot`); // it never left the wreck
  }
  {
    // Run too low by somebody else's builder: over, with nothing to show for it.
    const { w, u, k } = start(), bot = tough(w, 'builderBot', 1, MID + 80, MID);
    stock(w, 0, 1);
    k.alloy = SALVAGE.share * UNIT_DEFS.anvil.wreck + 0.5 * pull('builderBot');
    give(w, 'reclaim', [bot], k.id);
    until(w, 30, () => bot.wreck);
    run(w, 2);
    check(!u.wreck && u.strip === 0 && !u.marks && !u.orders.length && w.wreck(k.id) === k, `salvage: on a wreck run low: ${u.strip} done, ${doing(u)}`);
  }
  {
    // It's gone while it is on its way there.
    const w = arena(), u = tough(w, 'anvil', 0, MID - 300, MID), k = lay(w, 'anvil', MID, MID);
    give(w, 'salvage', [u], k.id);
    w.submit({ type: 'move', team: 0, ids: [u.id], x: MID - 300, y: MID + 200, queue: true });
    run(w, 40);
    w.wreckage.remove(k);
    run(w, 1);
    check(doing(u) === 'move', `salvage: with its wreck gone it's on: ${doing(u)}`);
  }

  // Finishing in the same tick: lots decide, nothing else. Different types, both orders in the list, both sides.
  const N = 160, wins = { listedFirst: 0, team0: 0, west: 0 };
  let odd = 0;
  for (let n = 0; n < N; n++) {
    const w = arena(FLAT, 700 + n), west = n & 1, team = (n >> 1) & 1, friends = (n >> 2) & 1;
    const k = lay(w, 'anvil', MID, MID), r = UNIT_DEFS.anvil.radius * 2 + 1;
    const pair = [0, 1].map((i) => dummy(w, 'anvil', friends ? team : i ? 1 - team : team, MID + (i === west ? r : -r), MID, i === west ? WEST : EAST));
    for (const u of pair) give(w, 'salvage', [u], k.id);
    until(w, STRIP + 100, () => !w.wrecks.length);
    const winner = pair.findIndex((u) => u.marks);
    if (pair[0].marks + pair[1].marks !== 1 || events(w, 'salvaged').length !== 1 || pair.some((u) => u.wreck || u.strip || u.task || u.orders.length)) odd++;
    wins.listedFirst += winner === 0;
    wins.west += (winner === 0) === (west === 1);
    wins.team0 += friends ? n >> 3 & 1 : pair[winner].team === 0; // friends say nothing about sides
  }
  const slack = 1.5 * Math.sqrt(N);
  check(odd === 0, `salvage: ${odd} of ${N} ties ended with something else than one mark`);
  for (const [what, won] of Object.entries(wins)) check(Math.abs(won - N / 2) <= slack, `salvage: of ${N} ties ${what} won ${won}`);
  console.log(`salvage ${ARMED.length} units with guns, ${[...times]} ticks each; who can use what; broken off, pushed off, run low; ${N} ties: listed first won ${wins.listedFirst}, west ${wins.west}`);
}

// --- What marks do. ---
function gunChecks(check) {
  // The same fight with and without: the target, and somebody beside it in the splash, lose that much more. The marks add up, they don't multiply.
  const more = (m) => 1 + SALVAGE.damage * m;
  for (const type of ARMED) {
    const at = (marks, special) => {
      const w = arena(WIDE), wp = special ? WEAPONS.surge : UNIT_DEFS[type].weapon, d = Math.max(wp.minRange + 60, wp.range * 0.7);
      const u = tough(w, type, 0, 1000, 2000, EAST), foes = [dummy(w, 'anvil', 1, 1000 + d, 2000), dummy(w, 'trooper', 1, 1000 + d, 2022)];
      u.marks = marks;
      if (special) {
        u.cool = FOREVER;
        w.submit({ type: 'surge', team: 0, ids: [u.id], x: foes[0].x, y: foes[0].y });
      }
      run(w, 300, () => { w.econ[0].power = w.econ[0].powerMax; });
      return foes.map(lost);
    };
    for (const special of type === 'prime' ? [false, true] : [false]) {
      const plain = at(0, special), wide = (special ? WEAPONS.surge : UNIT_DEFS[type].weapon).splash > 22;
      check(plain[0] > 0 && (!wide || plain[1] > 0), `marks: a ${type} without any did ${plain}`);
      for (let m = 1; m <= MOST; m++) {
        const got = at(m, special);
        check(got.every((v, i) => close(v, plain[i] * more(m), plain[i] * 1e-6)), `marks: a ${type}'s ${special ? 'Surge Shot' : 'gun'} with ${m} did ${got}, not ${plain.map((v) => v * more(m))}`);
      }
    }
  }
  // A shot in the air keeps the damage it was fired with, whatever becomes of who fired it.
  const flight = (before, then) => {
    const w = arena(WIDE), u = tough(w, 'highball', 0, 1000, 2000, EAST), foe = dummy(w, 'botYard' in UNIT_DEFS ? 'anvil' : 'drumroll', 1, 1600, 2000);
    u.marks = before;
    until(w, 300 * SLOW, () => w.shots.length);
    u.cool = FOREVER;
    then(u, w);
    until(w, 300 * SLOW, () => !w.shots.length);
    return lost(foe);
  };
  const plain = flight(0, () => {});
  check(plain > 0, 'marks: the Highball missed');
  check(close(flight(0, (u) => { u.marks = MOST; }), plain, 1e-4), 'marks: one gained while the shell was in the air counted for it');
  check(close(flight(MOST, (u) => { u.dmgIn = 2 * FOREVER; }), plain * more(MOST), 1e-3), 'marks: the shell of a gun that died lost its marks');
  // They die with it: an ordinary blast, and an ordinary wreck.
  const end = (marks) => {
    const w = arena(), u = tough(w, 'prime', 0, MID, MID), by = dummy(w, 'anvil', 1, MID + 100, MID);
    u.marks = marks;
    u.dmgIn = 2 * FOREVER;
    run(w, 2);
    return [lost(by), w.wrecks[0].alloy, w.wrecks[0].full, w.wrecks[0].type];
  };
  check(end(0).join() === end(MOST).join() && end(0)[0] > 0 && end(0)[1] === UNIT_DEFS.prime.wreck, `marks: a Prime's end with and without: ${end(0)} and ${end(MOST)}`);
  // A turret has none, and shoots as it always did.
  {
    const w = arena(), b = w.spawnBuilding('pulseTower', 0, 30, 30), foe = dummy(w, 'anvil', 1, b.x + 100, b.y);
    until(w, 200 * SLOW, () => w.shots.length);
    const { damage } = w.shots[0];
    check(damage === WEAPONS.pulse.damage && b.marks === undefined && until(w, 60, () => lost(foe)) > 0, `marks: a Pulse Tower's shot does ${damage}`);
  }
  console.log(`marks  +${Math.round(SALVAGE.damage * 100)}% each, up to ${MOST}: ${ARMED.length} guns and the Surge Shot, hits and splash; shots in the air, deaths and turrets are as they were`);
}

// --- Circles. ---
function circleChecks(check) {
  // One by itself: always the nearest that's any use, and only those in the circle.
  let picks = 0;
  for (const [kind, type] of [['reclaim', 'builderRover'], ['salvage', 'anvil']]) {
    for (const seed of [1, 2, 3]) {
      const w = arena(FLAT, seed), rng = new Rng(seed), u = tough(w, type, 0, 700, 900), area = { x: 1000, y: 1000, r: 260 };
      for (let n = 0; n < 50; n++) lay(w, rng.pick(['anvil', 'trooper', 'highball', 'solar', 'pulseTower', 'builderBot']), 1000 + rng.int(-330, 330), 1000 + rng.int(-330, 330));
      const inside = (k) => apart(k, area) <= area.r, fit = (k) => inside(k) && (kind === 'reclaim' || !w.whyNotSalvage(u, k));
      const outside = w.wrecks.filter((k) => !inside(k)).map((k) => k.id);
      const best = () => w.wrecks.filter(fit).sort((a, b) => apart(a, u) - apart(b, u))[0];
      const goals = w.wrecks.filter(fit).length;
      check(w.wrecksIn(area.x, area.y, area.r).map((k) => k.id).join() === w.wrecks.filter(inside).map((k) => k.id).join(), 'circle: wrecksIn is wrong');
      check(goals > MOST && outside.length > 3, `circle: only ${goals} to go for`);
      give(w, kind, [u], area);
      const first = best();
      let target = -1, wrong = 0;
      const done = until(w, 20000 * SLOW, () => !u.orders.length, () => {
        stock(w, 0);
        const o = u.orders[0];
        if (o && o.target !== target) {
          // It chose where it stands now, with the last one gone; and the first before it had moved at all.
          const want = target < 0 ? first : best();
          target = o.target;
          picks++;
          if (want?.id !== target || o.x !== want.x || o.y !== want.y || o.area.r !== area.r) wrong++;
        }
      });
      check(done > 0 && wrong === 0, `circle: a ${type} alone, seed ${seed}: ${done} ticks, ${wrong} times not to the nearest`);
      const left = w.wrecks.filter(fit).length;
      check(kind === 'reclaim' ? left === 0 : u.marks === MOST, `circle: a ${type} left ${left} of ${goals} and has ${u.marks} marks`);
      check(outside.every((id) => w.wreck(id)?.alloy === w.wreck(id)?.full && w.wreck(id)), 'circle: something outside it was touched');
    }
  }

  // Several share it out: no two on one while there are others. Builders then join each other, fighters don't.
  for (const kind of ['reclaim', 'salvage']) {
    const w = arena(FLAT, 5), rng = new Rng(9), type = kind === 'reclaim' ? 'builderBot' : 'anvil', area = { x: MID, y: MID, r: 300 };
    const team = [0, 1, 2, 3, 4].map((k) => tough(w, type, 0, 600, MID - 80 + 40 * k));
    const N = kind === 'reclaim' ? 9 : Math.min(9, 5 * MOST);
    for (let n = 0; n < N; n++) lay(w, 'anvil', MID + rng.int(-200, 200), MID + rng.int(-200, 200));
    give(w, kind, team, area);
    let doubled = 0, joined = 0, stood = 0;
    const done = until(w, 6000 * SLOW, () => team.every((u) => !u.orders.length), () => {
      stock(w, 0);
      const on = team.filter((u) => u.orders.length).map((u) => u.orders[0].target);
      const shared = on.length > new Set(on).size, free = w.wrecks.some((k) => !on.includes(k.id));
      if (shared && (kind === 'salvage' || (free && !joined))) doubled++; // once somebody has joined a friend, he may stay
      if (shared && !free) joined++;
      if (on.some((id) => !id)) stood++;
    });
    check(done > 0 && !w.wrecks.length && doubled === 0 && stood === 0, `circle: five to ${kind}: ${done} ticks, ${w.wrecks.length} left, two on one in ${doubled}, on none in ${stood}`);
    check(kind === 'reclaim' ? joined > 0 : sum(team, (u) => u.marks) === N, `circle: five to ${kind}: together for ${joined} ticks, ${team.map((u) => u.marks)} marks`);
  }
  // The other side's units are no reason to leave one alone.
  {
    const w = arena(), pair = [0, 1].map((team) => tough(w, 'builderBot', team, MID - 300 + team * 600, MID)), k = lay(w, 'anvil', MID, MID), far = lay(w, 'anvil', MID, MID + 250);
    pair.forEach((u) => give(w, 'reclaim', [u], { x: MID, y: MID, r: 300 }));
    run(w, 1);
    check(pair.every((u) => u.orders[0].target === k.id) && far, `circle: two sides, both nearest number ${k.id}, went for ${pair.map((u) => u.orders[0].target)}`);
  }
  // Nor to wait for them: a tank gets to work on one that an enemy is stripping, or a friend reclaiming.
  for (const [type, team, kind] of [['anvil', 1, 'salvage'], ['builderBot', 0, 'reclaim']]) {
    const w = arena(), tank = tough(w, 'anvil', 0, MID - 300, MID), other = tough(w, type, team, MID + 26, MID), k = lay(w, 'anvil', MID, MID, 5000);
    tank.cool = other.cool = FOREVER;
    stock(w, 0);
    give(w, kind, [other], k.id);
    give(w, 'salvage', [tank], k.id);
    until(w, 400, () => tank.wreck, () => { other.strip = 0; });
    check(tank.wreck === k.id && other.wreck === k.id, `circle: with somebody else at work there to ${kind}, a tank is at ${tank.wreck}`);
  }
  // Never one that a friend is stripping, or on the way to strip. Without anything else that's it.
  for (const wait of [1, 200]) {
    const w = arena(), tank = tough(w, 'anvil', 0, MID - 60, MID), bot = tough(w, 'builderBot', 0, MID - 60, MID + 60), k = lay(w, 'anvil', MID, MID), far = lay(w, 'anvil', MID, MID + 250);
    give(w, 'salvage', [tank], k.id);
    until(w, wait, () => tank.wreck);
    give(w, 'reclaim', [bot], { x: MID, y: MID, r: 300 });
    w.submit({ type: 'move', team: 0, ids: [bot.id], x: 700, y: 700, queue: true });
    run(w, 1);
    check(bot.orders[0].target === far.id, `circle: a builder went for ${bot.orders[0].target}, with a friend ${tank.wreck ? 'stripping' : 'after'} number ${k.id}`);
    tank.strip = 0;
    w.wreckage.remove(far);
    run(w, 1);
    check(doing(bot) === 'move' && k.alloy === k.full, `circle: with only a friend's wreck left a builder is on: ${doing(bot)}`);
  }
  {
    // Not even if another friend was told to reclaim that very one.
    const w = arena(), tank = tough(w, 'anvil', 0, MID - 26, MID), [told, bot] = [40, 80].map((d) => tough(w, 'builderBot', 0, MID - 60, MID + d)), k = lay(w, 'anvil', MID, MID, 1000);
    stock(w, 0);
    give(w, 'salvage', [tank], k.id);
    give(w, 'reclaim', [told], k.id);
    run(w, 10);
    give(w, 'reclaim', [bot], { x: MID, y: MID, r: 300 });
    run(w, 1);
    check(told.wreck === k.id && doing(bot) === 'idle', `circle: with a friend stripping the last one, a builder is on: ${doing(bot)}`);
  }
  {
    // Behind a Surge Shot, or clearing a site, they are still on theirs.
    const w = arena(), p = tough(w, 'prime', 0, MID - 100, MID), mason = tough(w, 'builderBot', 0, 700, 1500), k = lay(w, 'prime', MID, MID), under = lay(w, 'prime', 700, 1450), tank = tough(w, 'prime', 0, MID - 100, MID + 150);
    give(w, 'salvage', [p], { x: MID, y: MID, r: 100 });
    until(w, 200 * SLOW, () => p.wreck);
    const at = w.footprintAt('solar', 700, 1450);
    w.submit({ type: 'build', team: 0, ids: [mason.id], building: 'solar', tx: at.tx, ty: at.ty });
    until(w, 100 * SLOW, () => mason.wreck);
    w.submit({ type: 'surge', team: 0, ids: [p.id], x: MID - 100, y: MID - 280 });
    give(w, 'salvage', [tank], { x: MID, y: MID, r: 100 });
    const far = lay(w, 'trooper', 900, 1700), bot = tough(w, 'builderBot', 0, 700, 1400);
    give(w, 'reclaim', [bot], { x: 700, y: 1450, r: 500 });
    run(w, 1);
    check(p.orders.map((o) => o.kind).join() === 'surge,salvage' && doing(tank) === 'idle' && w.wreck(k.id), `circle: a friend's wreck was taken while he fired his Surge Shot: ${doing(tank)}`);
    check(mason.wreck === under.id && bot.orders[0].target === far.id, `circle: with a friend clearing number ${under.id} off his site a builder went for ${bot.orders[0]?.target}`);
  }
  // What falls in it meanwhile counts too, even for one at its last.
  for (const [kind, type] of [['reclaim', 'builderBot'], ['salvage', 'anvil']]) {
    if (kind === 'salvage' && MOST < 2) continue; // one will do for him
    const w = arena(), u = tough(w, type, 0, MID - 100, MID);
    lay(w, 'anvil', MID, MID);
    give(w, kind, [u], { x: MID, y: MID, r: 300 });
    until(w, 300 * SLOW, () => u.wreck);
    const fallen = dummy(w, 'anvil', 1, MID + 200, MID);
    fallen.dmgIn = 2 * FOREVER;
    const next = until(w, 400 * SLOW, () => u.orders[0]?.target === 2);
    check(next > 0 && until(w, 600 * SLOW, () => !u.orders.length) > 0 && !w.wrecks.length, `circle: one that fell while they were at it: ${w.wrecks.length} left`);
  }
  {
    // And when one of them had already found nothing left for himself.
    const w = arena(), pair = [0, 1].map((k) => tough(w, 'builderBot', 0, MID - 60, MID - 20 + 40 * k));
    lay(w, 'anvil', MID, MID);
    give(w, 'reclaim', pair, { x: MID, y: MID, r: 300 });
    until(w, 100 * SLOW, () => pair.every((u) => u.wreck));
    lay(w, 'anvil', MID, MID + 200);
    until(w, 300 * SLOW, () => !w.wreck(1));
    check(pair.every((u) => u.orders[0]?.target === 2), `circle: two at one when another fell went on to ${pair.map((u) => u.orders[0]?.target)}`);
  }
  {
    // Too low for a tank now, but not for the Trooper who has lost his in the same tick.
    // Another, seen to before the tank had let go of it, has just found nothing.
    const w = arena(), other = tough(w, 'trooper', 0, MID - 200, MID + 200), tank = tough(w, 'anvil', 0, MID - 200, MID), man = tough(w, 'trooper', 0, MID - 200, MID + 80);
    const k = lay(w, 'anvil', MID, MID), own = lay(w, 'trooper', MID, MID + 100), his = lay(w, 'trooper', MID, MID + 160);
    give(w, 'salvage', [tank, man, other], { x: MID, y: MID, r: 200 });
    run(w, 10);
    w.wreckage.remove(his);
    check(tank.orders[0]?.target === k.id && man.orders[0]?.target === own.id, 'circle: a tank and a Trooper went for the wrong ones');
    k.alloy = (SALVAGE.share * (UNIT_DEFS.anvil.wreck + UNIT_DEFS.trooper.wreck)) / 2;
    w.wreckage.remove(own);
    run(w, 1);
    check(doing(tank) === 'idle' && man.orders[0]?.target === k.id, `circle: with one run low and one gone, a tank is ${doing(tank)} and a Trooper after ${man.orders[0]?.target}`);
  }
  // Marks: no more than the most, then done, and on with the next order. One without a use for any is done at once.
  {
    const w = arena(), u = tough(w, 'trooper', 0, MID - 100, MID), bot = tough(w, 'builderBot', 0, MID, MID - 300);
    for (let n = 0; n < MOST + 2; n++) lay(w, 'trooper', MID + n * 40, MID);
    give(w, 'salvage', [u, bot], { x: MID, y: MID, r: 400 });
    w.submit({ type: 'move', team: 0, ids: [u.id], x: MID, y: MID + 300, queue: true });
    run(w, 1);
    check(doing(bot) === 'idle' && doing(u) === 'salvage', `circle: a Builder Bot told to salvage is on: ${doing(bot)}`);
    until(w, 4000 * SLOW, () => doing(u) === 'move');
    check(u.marks === MOST && w.wrecks.length === 2 && doing(u) === 'move', `circle: ${u.marks} marks, ${w.wrecks.length} wrecks left, on: ${doing(u)}`);
    w.submit({ type: 'salvage', team: 0, ids: [u.id], x: MID, y: MID, r: 400 });
    run(w, 1);
    check(doing(u) === 'move', `circle: with all its marks, and told to salvage again, it's on: ${doing(u)}`);
    const small = tough(w, 'anvil', 0, MID, MID + 100);
    lay(w, 'solar', MID, MID + 150);
    give(w, 'salvage', [small], { x: MID, y: MID, r: 400 });
    run(w, 1);
    check(doing(small) === (UNIT_DEFS.trooper.wreck < SALVAGE.share * UNIT_DEFS.anvil.wreck ? 'idle' : 'salvage'), `circle: a tank among wrecks too small for it is on: ${doing(small)}`);
  }
  // The Prime can do either: whichever it's told.
  {
    const w = arena(), u = tough(w, 'prime', 0, MID - 200, MID);
    lay(w, 'prime', MID, MID);
    lay(w, 'trooper', MID, MID + 60);
    stock(w, 0);
    give(w, 'salvage', [u], { x: MID, y: MID, r: 200 });
    give(w, 'reclaim', [u], { x: MID, y: MID, r: 200 }, { queue: true });
    const log = [];
    until(w, 3000 * SLOW, () => !u.orders.length, () => log.push(...used(w).map((e) => `${e.type} ${e.id}`)));
    check(log.join() === 'salvaged 1,reclaimed 2' && u.marks === 1, `circle: a Prime told to salvage, then reclaim: ${log}`);
  }
  console.log(`circle ${picks} picks by one alone, each the nearest of use; five sharing nine; friends, foes, late arrivals; done at ${MOST} marks or when nothing is left`);
}

// --- Wrecks that can't be got at, and crowds. ---
function reachChecks(check) {
  // A block too steep to climb, 12 tiles across, with a wreck in the middle of it and one at its foot; and one just over its edge.
  const block = madeMap(64, (x, y) => (Math.abs(x - 31.5) < 6 && Math.abs(y - 31.5) < 6 ? 400 : 60)), edge = 26 * TILE;
  for (const [kind, type] of [['reclaim', 'builderBot'], ['salvage', 'anvil']]) {
    const w = arena(block), u = tough(w, type, 0, 500, MID), up = lay(w, 'anvil', MID, MID), foot = lay(w, 'anvil', edge - 100, MID + 200);
    const over = lay(w, 'anvil', edge + 48, MID), far = lay(w, 'botYard', edge + UNIT_DEFS.builderBot.buildRange - 20 + (BUILDING_DEFS.botYard.w * TILE) / 2, MID - 90);
    stock(w, 0);
    w.submit({ type: 'move', team: 0, ids: [u.id], x: 500, y: 1500 });
    give(w, kind, [u], up.id);
    run(w, 1);
    check(doing(u) === 'move', `reach: told to ${kind} what it can't get to a ${type} is on: ${doing(u)}`);
    w.submit({ type: 'stop', team: 0, ids: [u.id] });
    give(w, kind, [u], over.id);
    run(w, 1);
    check((doing(u) === kind) === (kind === 'reclaim'), `reach: a ${type} told to ${kind} something just up a cliff: ${doing(u)}`); // builders reach that far
    w.submit({ type: 'stop', team: 0, ids: [u.id] });
    give(w, kind, [u], far.id);
    run(w, 1);
    check(kind === 'salvage' || (u.orders[0]?.target === far.id && until(w, 900 * SLOW, () => u.wreck) > 0), `reach: rubble up a cliff, its edge in reach and its middle not: ${doing(u)}`);
    w.wreckage.remove(far);
    give(w, kind, [u], { x: MID, y: MID, r: 400 });
    w.submit({ type: 'move', team: 0, ids: [u.id], x: 500, y: MID, queue: true });
    let tried = 0;
    const done = until(w, 2400 * SLOW, () => doing(u) === 'move', () => { if (u.orders[0]?.target === up.id) tried++; });
    check(tried === 0, `reach: it went for one up a cliff for ${tried} ticks`);
    check(done > 0 && until(w, 900 * SLOW, () => !u.orders.length) > 0 && apart(u, { x: 500, y: MID }) < 20, `reach: what was queued behind that circle ended at ${u.x.toFixed(0)}, ${u.y.toFixed(0)}`);
    check(w.wreck(up.id) && !w.wreck(foot.id) && !w.wreck(over.id) === (kind === 'reclaim'), `reach: a circle with some up a cliff: ${done} ticks, left ${w.wrecks.map((k) => k.id)}`);
  }
  // Under a finished building: a builder reaches it from outside, a tank doesn't.
  for (const [kind, type] of [['reclaim', 'builderBot'], ['salvage', 'anvil']]) {
    const w = arena(), u = tough(w, type, 0, MID - 300, MID), b = w.spawnBuilding('motorYard', 1, 30, 30), k = lay(w, 'anvil', b.x, b.y);
    b.hp = FOREVER;
    stock(w, 0);
    give(w, kind, [u], k.id);
    until(w, 900 * SLOW, () => !u.orders.length);
    check(!u.orders.length && !w.wreck(k.id) === (kind === 'reclaim'), `reach: a ${type} at a wreck under a building: ${doing(u)}, ${w.wrecks.length} left`);
  }
  // Hard up against a building, and just near enough to one under it: it counts where it stands.
  {
    const w = arena(), b = w.spawnBuilding('silo', 1, 30, 30), x = (b.tx + b.w) * TILE + 1, u = tough(w, 'anvil', 0, x, b.y), k = lay(w, 'anvil', x - 2 * UNIT_DEFS.anvil.radius - 1.5, b.y);
    give(w, 'salvage', [u], k.id);
    until(w, STRIP + 10, () => u.marks);
    check(u.marks === 1, `reach: touching one across the edge of a building it's on: ${doing(u)}`);
  }
  // Walled in while it's on its way: dropped, or passed over for the next.
  for (const circle of [false, true]) {
    const w = arena(), u = tough(w, 'anvil', 0, 400, MID), k = lay(w, 'anvil', MID + 16, MID + 16), other = lay(w, 'anvil', MID, MID + 400);
    give(w, 'salvage', [u], circle ? { x: MID, y: MID, r: 500 } : k.id);
    run(w, 60);
    check(u.orders[0]?.target === k.id && u.x > 420, `reach: before the wall it went for ${u.orders[0]?.target}`);
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (Math.max(Math.abs(i), Math.abs(j)) === 2) w.spawnBuilding('barricade', 1, 32 + i, 32 + j).hp = FOREVER;
    run(w, 2);
    check(circle ? u.orders[0]?.target === other.id : !u.orders.length, `reach: with its wreck walled in it's on ${doing(u)} ${u.orders[0]?.target}`);
    if (circle) check(until(w, 1200 * SLOW, () => !u.orders.length) > 0 && u.marks === 1, `reach: ${u.marks} marks after one was walled in`);
  }
  // Two ways through a ridge. The nearer is closed while they're on their way to it: they go round by the other.
  for (const [kind, type] of [['reclaim', 'builderBot'], ['salvage', 'gadfly']]) {
    const ridge = madeMap(64, (x, y) => (Math.abs(x - 31.5) < 3 && Math.abs(y - 24.5) > 3 && Math.abs(y - 48.5) > 3 ? 400 : 60));
    const w = arena(ridge), u = tough(w, type, 0, MID - 300, MID + 100), k = lay(w, 'gadfly', MID + 300, MID + 100);
    give(w, kind, [u], k.id);
    run(w, 30);
    check(!!u.orders[0]?.field && u.y < MID + 90, `reach: a ${type} on its way through the nearer gap is at ${u.y.toFixed(0)}`);
    for (let ty = 20; ty <= 29; ty++) for (let tx = 31; tx <= 32; tx++) if (w.canPlace(1, 'barricade', tx, ty).ok) w.spawnBuilding('barricade', 1, tx, ty).hp = FOREVER;
    const there = until(w, (2 * 1200 * TICK_RATE) / UNIT_DEFS[type].speed, () => u.wreck);
    check(there > 0, `reach: with that gap closed a ${type} is at ${u.x.toFixed(0)}, ${u.y.toFixed(0)}, on: ${doing(u)}`);
  }
  // Round a corner: they all need paths, and get them a few at a time. Forty units, two sides, and every wreck behind walls.
  {
    const w = new World({ seed: 2, size: MAP_SIZES.small, startingForces: false }), m = w.map, rng = new Rng(4), g = w.grids.vehicle, goal = Math.min(60, 40 * MOST);
    const s = m.starts[0], home = g.compAt(s.x, s.y), team = [], wrecks = [];
    for (let n = 0; n < 4000 && team.length < 40; n++) {
      const x = s.x + rng.int(-200, 200), y = s.y + rng.int(-200, 200);
      if (g.roomAt(x, y, 14) && g.compAt(x, y) === home && !team.some((u) => apart(u, { x, y }) < 28)) team.push(tough(w, team.length % 2 ? 'anvil' : 'gadfly', 0, x, y));
    }
    for (let n = 0; n < 9000 && wrecks.length < goal; n++) {
      const x = s.x + rng.int(-1100, 1100), y = s.y + rng.int(-1100, 1100), t = w.grids.vehicle;
      if (t.compAt(x, y) === home && apart(s, { x, y }) < 1100 && !t.rayClear(s.x, s.y, x, y)) wrecks.push(lay(w, 'anvil', x, y));
    }
    give(w, 'salvage', team, { x: s.x, y: s.y, r: 1200 });
    let most = 0, built = w.fields.built, all = 0;
    const from = built, took = until(w, 5000 * SLOW, () => team.every((u) => !u.orders.length), () => {
      most = Math.max(most, w.fields.built - built);
      built = w.fields.built;
    });
    all = built - from;
    check(team.length === 40 && wrecks.length === goal && all > 10, `reach: ${team.length} units, ${wrecks.length} wrecks, ${all} paths`);
    check(most <= 1, `reach: ${most} flow fields in one tick`);
    check(took > 0 && !w.wrecks.length && sum(team, (u) => u.marks) === goal, `reach: 40 units on a circle round corners: ${took} ticks, ${w.wrecks.length} left, ${sum(team, (u) => u.marks)} marks`);
    console.log(`reach  up a cliff, under a building, walled in on the way; 40 units round corners to ${goal} wrecks in ${(took / TICK_RATE).toFixed(0)} s, ${all} flow fields, ${most} a tick at most`);
  }
  // Crowds: one wreck for forty, and one that a unit is always shoved away from. Nobody stands or walks about for ever.
  {
    const w = arena(), team = Array.from({ length: 40 }, (_, k) => tough(w, 'trooper', 0, 400 + (k % 8) * 26, 960 + Math.floor(k / 8) * 26));
    lay(w, 'trooper', MID, MID);
    give(w, 'salvage', team, 1);
    // The others keep out of the way of the one who's at it. When he's lost, the next goes in.
    until(w, 1200, () => team.some((u) => u.wreck));
    run(w, 5);
    const at = team.filter((u) => u.wreck);
    for (const u of at) u.dmgIn = 2 * FOREVER;
    let off = 0, on = [];
    const next = until(w, 200, () => team.some((u) => u.wreck && !u.dead)), took = until(w, 1200 * SLOW, () => !w.wreck(1), () => {
      if (w.wreck(1)) off += on.filter((u) => !u.wreck).length;
      on = team.filter((u) => u.wreck);
    });
    check(off === 0, `reach: of forty at one wreck, those who had begun were pushed off it ${off} times`);
    check(at.length > 0 && next > 0 && next < 60, `reach: with the ${at.length} at it lost, the next of forty was there after ${next} ticks`);
    check(took > 0 && took <= STRIP + 40 && sum(team, (u) => u.marks) === 1 && team.every((u) => u.dead || !u.orders.length), `reach: forty told to strip one wreck: ${took} ticks once the first was there, ${sum(team, (u) => u.marks)} marks`);
  }
  {
    const w = arena(), u = tough(w, 'trooper', 0, MID - 300, MID), next = lay(w, 'trooper', MID, MID + 350);
    lay(w, 'trooper', MID, MID);
    const shove = () => {
      const d = apart(u, { x: MID, y: MID });
      if (d < 90) Object.assign(u, { x: MID + ((u.x - MID) * 90) / d, y: MID + ((u.y - MID) * 90) / d });
    };
    give(w, 'salvage', [u], { x: MID, y: MID, r: 400 });
    const took = until(w, 1800 * SLOW, () => !u.orders.length, shove);
    check(took > 0 && u.marks === 1 && !w.wreck(next.id), `reach: kept off the nearest it took ${took} ticks and has ${u.marks} marks`);
    give(w, 'salvage', [u], 2);
    check(until(w, 1800 * SLOW, () => !u.orders.length, shove) > 0 && u.marks === 1, 'reach: told to go for one it is kept off it never gives up');
  }
}

// --- Building where wrecks lie. ---
function siteChecks(check) {
  const TYPE = 'motorYard', { w: W, h: H } = BUILDING_DEFS[TYPE], tx = 30, ty = 30, x0 = tx * TILE, y0 = ty * TILE;
  const build = (w, units) => w.submit({ type: 'build', team: units[0].team, ids: units.map((u) => u.id), building: TYPE, tx, ty });
  {
    const w = arena(FLAT, 2), rng = new Rng(6), wrong = [];
    for (let n = 0; n < 250; n++) lay(w, rng.pick(['anvil', 'botYard', 'motorYard', 'barricade', 'solar']), rng.int(200, 1800), rng.int(200, 1800));
    for (let n = 0; n < 300; n++) {
      const type = rng.pick(BUILDING_TYPES), at = { tx: rng.int(5, 55), ty: rng.int(5, 55) }, { w: bw, h: bh } = BUILDING_DEFS[type];
      const over = (k) => Math.abs(k.x - (at.tx + bw / 2) * TILE) < ((bw + (k.w ?? 0)) * TILE) / 2 && Math.abs(k.y - (at.ty + bh / 2) * TILE) < ((bh + (k.h ?? 0)) * TILE) / 2;
      const want = w.wrecks.filter((k) => (k.w ? over(k) : Math.floor(k.x / TILE) >= at.tx && Math.floor(k.x / TILE) < at.tx + bw && Math.floor(k.y / TILE) >= at.ty && Math.floor(k.y / TILE) < at.ty + bh));
      if (w.wrecksUnder(type, at.tx, at.ty).map((k) => k.id).join() !== want.map((k) => k.id).join()) wrong.push(`${type} at ${at.tx}, ${at.ty}`);
    }
    check(!wrong.length, `site: wrong about what lies under ${wrong.length} of 300, such as a ${wrong[0]}`);
  }
  const site = (w) => w.buildings.find((b) => b.type === TYPE), paid = (w) => site(w).built * BUILDING_DEFS[TYPE].cost.alloy; // work starts at once

  // Which ones: middles on its tiles, and any bit of rubble.
  {
    const w = arena(), yes = [], no = [];
    yes.push(lay(w, 'prime', x0 + 1, y0 + 1), lay(w, 'trooper', x0 + W * TILE - 1, y0 + H * TILE - 1), lay(w, 'solar', x0 - TILE + 1, y0 + 20));
    no.push(lay(w, 'prime', x0 - 1, y0 + 20), lay(w, 'trooper', x0 + 20, y0 + H * TILE + 1), lay(w, 'solar', x0 - TILE, y0 + 20), lay(w, 'botYard', x0 + (W + 2) * TILE, y0 + 20));
    const got = w.wrecksUnder(TYPE, tx, ty).map((k) => k.id);
    check(got.join() === yes.map((k) => k.id).join(), `site: under it are ${got}, not ${yes.map((k) => k.id)}`);
    check(w.canPlace(0, TYPE, tx, ty).ok, "site: wrecks don't stop anybody building");
    const u = tough(w, 'builderRover', 0, x0 - 150, y0 + 40);
    stock(w, 0);
    build(w, [u]);
    let early = 0;
    const total = sum(yes, (k) => k.alloy), went = [];
    const up = until(w, 4000 * SLOW, () => site(w), () => {
      went.push(...used(w).map((e) => e.id));
      if (u.wreck && (u.task !== 'reclaim' || doing(u) !== 'build' || u.building || !w.wreck(u.wreck))) early++;
    });
    check(up > 0 && early === 0 && went.sort((a, b) => a - b).join() === yes.map((k) => k.id).join() && no.every((k) => k.alloy === k.full && w.wreck(k.id)), `site: up after ${up} ticks, cleared ${went}, ${early} odd ticks`);
    check(close(w.econ[0].alloy + paid(w), total), `site: ${w.econ[0].alloy} came of the ${total} on it`);
    run(w, 20);
    check(u.task === 'build' && u.building === site(w).id && !u.wreck, `site: and then it's on: ${u.task}`);
  }
  // Two of them, together at one after the other. A full store holds nothing up; what doesn't fit is lost.
  for (const full of [false, true]) {
    const w = arena(), pair = ['builderBot', 'builderRover'].map((type, k) => tough(w, type, 0, x0 - 40, y0 + 30 + 60 * k)), e = w.econ[0];
    for (let n = 0; n < 4; n++) lay(w, 'highball', x0 + 20 + n * 30, y0 + 50);
    const total = lying(w), both = pull('builderBot') + pull('builderRover');
    stock(w, 0);
    build(w, pair);
    until(w, 100 * SLOW, () => pair.every((u) => u.wreck));
    if (full) stock(w, e.alloyMax);
    const from = lying(w), had = e.alloy;
    let apartFor = 0, shown = 0;
    const took = until(w, 4000 * SLOW, () => !w.wrecks.length, () => {
      if (pair[0].wreck !== pair[1].wreck) apartFor++;
      if (w.wrecks.length === 4 && !close(e.reclaimIn, both * TICK_RATE)) shown++;
    });
    check(Math.abs(took - from / both) <= 5 && apartFor === 0 && shown === 0, `site: ${full ? 'with a full store ' : ''}two cleared ${total} in ${took} ticks, not ${(from / both).toFixed(0)}, ${apartFor} of them at different wrecks`);
    check(full ? close(e.alloy, e.alloyMax) : close(e.alloy - had, from), `site: ${full ? 'with a full store ' : ''}${e.alloy - had} came of ${from}`);
    check(until(w, 5, () => site(w)) > 0, 'site: clear, and not started');
  }
  // Clearing and reclaiming with a little room: the room goes to what comes out in any case.
  {
    const w = arena(), clear = tough(w, 'builderRover', 0, x0 - 40, y0 + 50), dig = tough(w, 'builderRover', 0, x0 - 40, y0 + 400), a = lay(w, 'highball', x0 + 20, y0 + 50, 1000), b = lay(w, 'highball', x0 + 20, y0 + 400, 1000), one = pull('builderRover'), e = w.econ[0];
    build(w, [clear]);
    give(w, 'reclaim', [dig], b.id);
    until(w, 100 * SLOW, () => clear.wreck && dig.wreck);
    const had = [a.alloy, b.alloy];
    stock(w, e.alloyMax - 1.25 * one);
    run(w, 1);
    check(close(had[0] - a.alloy, one) && close(had[1] - b.alloy, 0.25 * one) && close(e.alloy, e.alloyMax), `site: with room for 1.25 of a tick's work, clearing took ${(had[0] - a.alloy) / one} and reclaiming ${(had[1] - b.alloy) / one}`);
    run(w, 1);
    check(close(had[0] - a.alloy, 2 * one) && close(had[1] - b.alloy, 0.25 * one), 'site: with no room at all, clearing stopped or reclaiming went on');
  }
  // With others at it. A friend reclaiming one: they add up. A friend stripping one: that's left to him, and the rest comes first.
  {
    const w = arena(), u = tough(w, 'builderRover', 0, x0 - 40, y0 + 50), friend = tough(w, 'builderBot', 0, x0 + 20, y0 + H * TILE + 60), foe = tough(w, 'builderBot', 1, x0 + 80, y0 + H * TILE + 60), k = lay(w, 'highball', x0 + 20, y0 + 100, 1000);
    stock(w, 0);
    stock(w, 0, 1);
    build(w, [u]);
    give(w, 'reclaim', [friend], k.id);
    give(w, 'reclaim', [foe], { x: MID, y: MID, r: 200 });
    until(w, 100 * SLOW, () => u.wreck && friend.wreck && foe.wreck);
    const from = k.alloy;
    run(w, 20);
    check(close(from - k.alloy, 20 * (pull('builderRover') + 2 * pull('builderBot'))), `site: three at one wreck took ${from - k.alloy} in a second`);
    k.alloy = 3;
    const had = w.econ[0].alloy + w.econ[1].alloy;
    check(until(w, 60, () => site(w)) > 0 && close(w.econ[0].alloy + w.econ[1].alloy + paid(w), had + 3) && !friend.orders.length && !foe.orders.length, 'site: not started once three had cleared it');
  }
  {
    const w = arena(), u = tough(w, 'builderRover', 0, x0 - 40, y0 + 50), tank = tough(w, 'anvil', 0, x0 + 50, y0 + H * TILE + 40), k = lay(w, 'anvil', x0 + 50, y0 + H * TILE - 10), other = lay(w, 'trooper', x0 + 20, y0 + 40);
    give(w, 'salvage', [tank], k.id);
    until(w, 200 * SLOW, () => tank.wreck);
    tank.strip = 0;
    build(w, [u]);
    let took = 0;
    until(w, STRIP * 3 + 400, () => site(w), () => { if (u.wreck === k.id) took++; });
    check(tank.marks === 1 && took === 0 && !w.wreck(other.id) && site(w), `site: with a friend stripping one of two: ${tank.marks} marks for him, ${took} ticks at his`);
  }
  {
    const w = arena(), u = tough(w, 'builderRover', 0, x0 - 40, y0 + 50), tank = tough(w, 'anvil', 1, x0 + 20, y0 + 24), k = lay(w, 'anvil', x0 + 20, y0 + 50, 1000);
    tank.cool = FOREVER;
    give(w, 'salvage', [tank], k.id);
    until(w, 100 * SLOW, () => tank.wreck);
    build(w, [u]);
    run(w, 10);
    check(u.wreck === k.id && tank.wreck === k.id, `site: with an enemy stripping the wreck on it a builder is at ${u.wreck}`);
  }
  // Somebody else empties it, or strips it: the site goes up all the same.
  for (const how of ['reclaim', 'salvage']) {
    const w = arena(), u = tough(w, 'builderBot', 0, 500, y0 + 50), k = lay(w, 'anvil', x0 + 20, y0 + 50), foe = tough(w, how === 'reclaim' ? 'prime' : 'anvil', 1, x0 + 20, y0 - 50);
    foe.cool = FOREVER;
    build(w, [u]);
    give(w, how, [foe], k.id);
    foe.orders.length || run(w, 1);
    until(w, 400 * SLOW, () => !w.wrecks.length);
    w.submit({ type: 'move', team: 1, ids: [foe.id], x: x0, y: y0 - 300 });
    check(until(w, 900 * SLOW, () => site(w)) > 0 && !u.wreck, `site: not up after the other side had ${how === 'reclaim' ? 'emptied' : 'stripped'} the wreck on it`);
  }
  // The builder dies halfway: the rest is still there, for the next.
  {
    const w = arena(), u = tough(w, 'builderRover', 0, x0 - 40, y0 + 50), k = lay(w, 'highball', x0 + 20, y0 + 50);
    stock(w, 0);
    build(w, [u]);
    until(w, 100 * SLOW, () => u.wreck);
    run(w, 20);
    u.dmgIn = 2 * FOREVER;
    run(w, 1);
    const left = k.alloy, kept = w.econ[0].alloy;
    run(w, 40);
    check(u.dead && left < k.full && k.alloy === left && close(k.full - left, kept) && !site(w), `site: its builder dead, ${left} of ${k.full} left and ${kept} in store`);
    const next = tough(w, 'builderBot', 0, x0 - 40, y0 + 50);
    build(w, [next]);
    check(until(w, 900 * SLOW, () => site(w)) > 0 && close(w.econ[0].alloy + paid(w), k.full), `site: the next one: ${w.econ[0].alloy} of ${k.full}`);
  }
  // Told to do something else while clearing, and a site that's queued behind another.
  {
    const w = arena(), u = tough(w, 'builderRover', 0, x0 - 40, y0 + 50), k = lay(w, 'highball', x0 + 20, y0 + 50);
    build(w, [u]);
    until(w, 100 * SLOW, () => u.wreck);
    w.submit({ type: 'move', team: 0, ids: [u.id], x: 600, y: 600 });
    run(w, 1);
    const left = k.alloy;
    run(w, 60);
    check(!u.wreck && !u.task && k.alloy === left && !site(w), `site: told to go elsewhere it's still ${u.task}`);
  }
  // Somebody reclaiming with a full store, right on the site: he waits for room, the site for him to step aside. He does, and comes back to it.
  {
    const w = arena(), dig = tough(w, 'builderBot', 0, x0 + 60, y0 + 60), u = tough(w, 'builderRover', 0, x0 - 40, y0 + 50), k = lay(w, 'highball', x0 + 60, y0 + H * TILE + 40);
    give(w, 'reclaim', [dig], k.id);
    stock(w, w.econ[0].alloyMax);
    until(w, 100 * SLOW, () => dig.wreck, () => stock(w, w.econ[0].alloyMax));
    build(w, [u]);
    const up = until(w, 600 * SLOW, () => site(w), () => stock(w, w.econ[0].alloyMax));
    check(up > 0 && doing(dig) !== 'idle' && dig.orders.at(-1).kind === 'reclaim', `site: with a friend waiting on it to reclaim: up after ${up}, he's on ${dig.orders.map((o) => o.kind)}`);
    until(w, 400 * SLOW, () => dig.wreck, () => stock(w, w.econ[0].alloyMax));
    check(dig.wreck === k.id, 'site: he never got back to his wreck');
  }
  // Two sides clearing the same ground: it's clear for both in the same tick, and lots decide who builds.
  const N = 80, wins = { team0: 0, listedFirst: 0 };
  let up = 0;
  for (let n = 0; n < N; n++) {
    const w = arena(FLAT, 300 + n), first = n & 1, west = (n >> 1) & 1, mid = { x: (32 + 0.5) * TILE, y: (32 + 0.5) * TILE };
    lay(w, 'anvil', mid.x, mid.y);
    const pair = [first, 1 - first].map((team) => dummy(w, 'builderBot', team, mid.x + (team === west ? -70 : 70), mid.y, team === west ? EAST : WEST));
    for (const u of pair) w.submit({ type: 'build', team: u.team, ids: [u.id], building: 'barricade', tx: 32, ty: 32 });
    until(w, 300 * SLOW, () => w.buildings.length);
    up += w.buildings.length === 1;
    wins.team0 += w.buildings[0]?.team === 0;
    wins.listedFirst += w.buildings[0]?.team === first;
  }
  const slack = 1.5 * Math.sqrt(N);
  check(up === N && Object.values(wins).every((won) => Math.abs(won - N / 2) <= slack), `site: of ${N} sites wanted by both, ${JSON.stringify(wins)}`);
  console.log(`site   what lies on it, two at it, a full store, friends and foes at the same wrecks, a builder lost; ${N} sites wanted by both sides: team 0 got ${wins.team0}, the one listed first ${wins.listedFirst}`);
}

// --- Things that happen in the same tick. ---
function sameTickChecks(check) {
  // A builder of the other side on the wreck a tank is stripping: whatever tick it runs low in, one of them gets it, never both.
  const ends = { salvaged: 0, reclaimed: 0 };
  for (let spare = -3; spare <= 3; spare++) {
    const w = arena(), tank = tough(w, 'anvil', 0, MID - 26, MID), bot = tough(w, 'builderBot', 1, MID + 80, MID), k = lay(w, 'anvil', MID, MID, 1000);
    tank.cool = FOREVER;
    stock(w, 0, 1);
    give(w, 'salvage', [tank], k.id);
    until(w, 100 * SLOW, () => tank.wreck);
    give(w, 'reclaim', [bot], k.id);
    until(w, 40, () => bot.wreck);
    const ticks = Math.round((1 - tank.strip) * STRIP) + spare; // when it gets too low for the tank
    if (ticks < 1) continue;
    k.alloy = SALVAGE.share * UNIT_DEFS.anvil.wreck + (ticks - 0.5) * pull('builderBot');
    const log = [], had = w.econ[1].alloy, was = k.alloy;
    let before = had;
    until(w, 2000 * SLOW, () => !w.wrecks.length, () => {
      log.push(...used(w));
      check(!events(w, 'salvaged').length || w.econ[1].alloy === before, `same tick: ${w.econ[1].alloy - before} came out of a wreck that had just been stripped`);
      before = w.econ[1].alloy;
      check(close(w.econ[1].alloy - had, was - k.alloy) && [tank, bot].every((u) => !u.wreck || w.wreck(u.wreck)), `same tick: ${w.econ[1].alloy - had} came of ${was - k.alloy}, at work on ${tank.wreck} and ${bot.wreck}`);
    });
    check(log.length === 1 && (log[0].type === 'salvaged') === tank.marks > 0 && tank.marks === +(spare > 0 || (spare === 0 && tank.marks > 0)), `same tick: run low ${spare} ticks after it would be done: ${JSON.stringify(log)}, ${tank.marks} marks`);
    if (!tank.marks) check(close(w.econ[1].alloy - had, was), `same tick: ${w.econ[1].alloy - had} came of ${was}`);
    ends[log[0]?.type]++;
    check(!tank.wreck && !bot.wreck && !tank.orders.length && !bot.orders.length && !bot.task && !tank.strip, 'same tick: somebody is still at a wreck that is gone');
  }
  check(ends.salvaged > 0 && ends.reclaimed > 0, `same tick: only ${JSON.stringify(ends)}`);
  // Killed in the tick it would have finished, or told to go: no mark, and the wreck is there.
  for (const how of ['killed', 'told']) {
    const w = arena(), u = tough(w, 'anvil', 0, MID - 60, MID), k = lay(w, 'anvil', MID, MID);
    give(w, 'salvage', [u], k.id);
    until(w, 100 * SLOW, () => u.wreck);
    run(w, STRIP - 1);
    if (how === 'killed') u.dmgIn = 2 * FOREVER;
    else w.submit({ type: 'move', team: 0, ids: [u.id], x: 500, y: 500 });
    run(w, 1);
    check(!u.marks && w.wreck(k.id) === k && !events(w, 'salvaged').length && w.wrecks.length === (how === 'killed' ? 2 : 1), `same tick: ${how} at the last moment: ${u.marks} marks, ${w.wrecks.length} wrecks`);
  }
  // Emptied in the tick somebody else gets there, or is told to: nobody is left with an order for nothing.
  for (let late = 0; late < 6; late++) {
    const w = arena(), [a, b] = [0, 1].map((k) => tough(w, 'builderBot', 0, MID - 60, MID - 20 + 40 * k)), k = lay(w, 'anvil', MID, MID);
    stock(w, 0);
    give(w, 'reclaim', [a], k.id);
    until(w, 100 * SLOW, () => a.wreck);
    k.alloy = 3.5 * pull('builderBot');
    run(w, late);
    give(w, 'reclaim', [b], k.id);
    run(w, 6);
    check(!w.wrecks.length && [a, b].every((u) => !u.orders.length && !u.wreck && !u.task), `same tick: told ${late} ticks before the end: ${[a, b].map(doing)}`);
  }
  console.log(`same tick a wreck run low, emptied, or its unit killed or sent away just as it finishes: ${ends.salvaged} salvaged, ${ends.reclaimed} reclaimed, never both`);
}

// --- Commands, and what the checksum covers. ---
function commandChecks(check) {
  const w = arena(), ok = (cmd) => w.submit({ type: 'reclaim', team: 0, ids: [1], ...cmd }) && w.submit({ type: 'salvage', team: 0, ids: [1], ...cmd });
  const none = (cmd) => !w.submit({ type: 'reclaim', team: 0, ids: [1], ...cmd }) && !w.submit({ type: 'salvage', team: 0, ids: [1], ...cmd });
  check(ok({ target: 3 }) && ok({ target: 3, queue: true }) && ok({ x: 1, y: 2, r: 3 }) && ok({ x: 1, y: 2, r: AREA_MAX }), 'commands: a good one was refused');
  const bad = [{}, { target: -1 }, { target: 1.5 }, { target: 'a' }, { x: 1, y: 1 }, { x: 1, y: 1, r: 0 }, { x: 1, y: 1, r: -5 }, { x: 1, y: 1, r: AREA_MAX + 1 }, { x: 1, y: 1, r: NaN }, { x: 1, r: 5 }, { x: Infinity, y: 1, r: 5 }, { x: 1, y: 1, r: '5' }];
  for (const cmd of bad) check(none(cmd), `commands: took ${JSON.stringify(cmd)}`);
  const c = w.pending.at(-1).cmd;
  check(Object.isFrozen(c) && c.r === AREA_MAX && c.queue === false, `commands: kept as ${JSON.stringify(c)}`);

  // Wreck ids are their own: a unit's id says nothing, a wreck that isn't there does nothing, and nobody else's units obey.
  {
    const v = arena(), a = tough(v, 'builderBot', 0, 700, MID), b = tough(v, 'builderBot', 1, 700, 900), k = lay(v, 'anvil', MID, MID);
    check(k.id === 1 && v.wreck(1) === k && v.byId.get(1) === a && v.wreck(99) === null && v.wreck(0) === null, 'commands: wreck ids got mixed up with the others');
    v.submit({ type: 'reclaim', team: 0, ids: [a.id, b.id], target: 99 });
    v.submit({ type: 'reclaim', team: 0, ids: [b.id], target: 1 });
    run(v, 1);
    check(!a.orders.length && !b.orders.length, `commands: ${doing(a)} on a wreck that isn't there, ${doing(b)} on the other side's word`);
    v.submit({ type: 'reclaim', team: 0, ids: [a.id, b.id], target: 1 });
    v.submit({ type: 'reclaim', team: 0, ids: [a.id], x: MID, y: MID, r: 100, queue: true });
    run(v, 1);
    const [o, q] = a.orders;
    check(!b.orders.length && o.target === 1 && o.area === null && o.x === MID && q.target === 0 && q.area.r === 100 && q.x === MID && q.kind === 'reclaim', `commands: orders ${JSON.stringify(a.orders.map(({ field, ...rest }) => rest))}`);
  }
  // The dead leave them in id order, with all there was in them.
  {
    const v = arena();
    for (const [n, type] of ['trooper', 'anvil', 'prime'].entries()) tough(v, type, n & 1, 400 + 500 * n, MID).dmgIn = 2 * FOREVER;
    v.spawnBuilding('silo', 0, 20, 10, 0.5).hp = 1e-9;
    v.buildings[0].dmgIn = 1e9;
    run(v, 2);
    const due = [...['trooper', 'anvil', 'prime'].map((t) => UNIT_DEFS[t].wreck), Math.floor(BUILDING_DEFS.silo.wreck * 0.5)];
    check(v.wrecks.length === 4 && v.wrecks.every((k, n) => k.id === n + 1 && v.wreck(k.id) === k && k.alloy === k.full) && v.wrecks.map((k) => k.full).sort((a, b) => a - b).join() === due.sort((a, b) => a - b).join(), `commands: the dead left ${v.wrecks.map((k) => `${k.type} ${k.full}`)}`);
  }

  // Everything the future depends on is in the checksum.
  {
    const v = arena(), u = tough(v, 'anvil', 0, MID - 60, MID), k = lay(v, 'anvil', MID, MID), rubble = lay(v, 'silo', 500, 500), missing = [];
    const gun = tough(v, 'anvil', 0, 1500, 1500);
    dummy(v, 'anvil', 1, 1650, 1500);
    give(v, 'salvage', [u], { x: MID, y: MID, r: 200 });
    until(v, 200, () => u.strip > 0.3 && v.shots.length, () => { gun.cool = Math.min(gun.cool, 5); });
    const o = u.orders[0];
    o.passed.push(77);
    check(!!o && v.shots.length > 0, 'checksum: nothing going on');
    for (const [name, obj, keys] of [
      ['unit', u, ['marks', 'wreck', 'strip']], ['order', o, ['kind', 'target', 'x', 'y', 'goal', 'lost', 'seen']], ['wreck', k, ['alloy', 'full', 'x', 'y', 'type', 'id']],
      ['rubble', rubble, ['w', 'h', 'alloy']], ['shot', v.shots[0], ['damage']], ['passed', o.passed, [0]], ['ids', v.wreckage, ['nextId']],
    ]) {
      for (const key of keys) {
        const was = obj[key], before = v.checksum();
        obj[key] = typeof was === 'number' ? was + 0.001 * (key === 'alloy' || key === 'strip' || key === 'damage' || key === 'full') || was + 1 : typeof was === 'boolean' ? !was : key === 'kind' ? 'reclaim' : 'trooper';
        if (obj[key] === was) obj[key] = was + 1;
        if (v.checksum() === before) missing.push(`${name}.${key}`);
        obj[key] = was;
      }
    }
    for (const key of ['x', 'y', 'r']) {
      const was = o.area, before = v.checksum();
      o.area = { ...was, [key]: was[key] + 0.5 };
      if (v.checksum() === before) missing.push(`area.${key}`);
      o.area = null;
      if (v.checksum() === before) missing.push('area');
      o.area = was;
    }
    check(!missing.length, `checksum: doesn't notice ${missing}`);
  }
  console.log(`commands ${bad.length} bad forms refused; wreck ids are their own; the dead leave them in order; the checksum has all of it`);
}

// --- Neither side has an edge. ---
function fairChecks(check) {
  // Both sides at the same wrecks in the middle, each half the other turned right round: the same figures all the way.
  {
    const w = arena(FLAT, 3), rng = new Rng(12), TYPES = ['builderBot', 'builderRover', 'builderBot'];
    const at = [];
    while (at.length < 14) {
      const p = { x: rng.int(-160, 160) + 0.37 * at.length, y: rng.int(-260, 260) };
      if (at.every((o) => apart(o, p) > 30 && apart({ x: -o.x, y: -o.y }, p) > 30)) at.push(p);
    }
    for (const { x, y } of at) for (const s of [1, -1]) lay(w, 'highball', MID + s * x, MID + s * y);
    lay(w, 'drumroll', MID, MID);
    const teams = [0, 1].map((team) => TYPES.map((type, k) => tough(w, type, team, MID + (team ? 1 : -1) * 500, MID + (team ? 1 : -1) * (k * 60 - 50), team ? WEST : EAST)));
    for (const [team, mine] of teams.entries()) {
      stock(w, 0, team);
      give(w, 'reclaim', mine, { x: MID, y: MID, r: 400 });
    }
    const total = lying(w), got = [0, 0];
    let worst = 0, both = 0;
    const took = until(w, 12000 * SLOW, () => teams.flat().every((u) => !u.orders.length), () => {
      for (const team of [0, 1]) {
        got[team] += w.econ[team].alloy;
        stock(w, 0, team);
      }
      worst = Math.max(worst, Math.abs(got[0] - got[1]));
      const on = teams.map((mine) => new Set(mine.map((u) => u.wreck).filter(Boolean)));
      if ([...on[0]].some((id) => on[1].has(id))) both++;
    });
    check(took > 0 && both > 20 && close(got[0] + got[1], total, 1e-6) && !w.wrecks.length, `fair: ${took} ticks, ${both} with both sides at one wreck, ${got} of ${total}`);
    check(worst < 1e-6, `fair: two sides at the wrecks between them were ${worst.toFixed(1)} of ${total} apart`);
    console.log(`fair   ${at.length * 2 + 1} wrecks between two sides, ${both} ticks with both at one: ${got.map((v) => v.toFixed(1)).join(' and ')} of ${total}, never more than ${worst.toExponential(0)} apart`);
  }
  // Scrambles for wrecks in the middle, with everything that shouldn't matter turned about.
  const N = 160, wins = { team0: 0, west: 0, listedFirst: 0 };
  let draws = 0;
  for (let n = 0; n < N; n++) {
    const w = arena(FLAT, 9000 + n), rng = new Rng(50 + n), west = n & 1, first = (n >> 1) & 1, fight = n % 3 === 0;
    for (let k = 0; k < 14; k++) lay(w, rng.pick(['anvil', 'highball', 'trooper']), MID + rng.int(-120, 120), MID + rng.int(-160, 160));
    const FORCE = [['trooper', -40], ['trooper', 40], ['anvil', 0], ['builderBot', -80], ['builderRover', 80]];
    const teams = [];
    for (const team of [first, 1 - first]) {
      const s = team === west ? -1 : 1;
      teams[team] = FORCE.map(([type, dy]) => Object.assign(tough(w, type, team, MID + s * 330, MID + s * dy, s < 0 ? EAST : WEST), fight ? { hp: UNIT_DEFS[type].hp } : { cool: FOREVER }));
      stock(w, 0, team);
    }
    for (const team of [first, 1 - first]) {
      give(w, 'salvage', teams[team], { x: MID, y: MID, r: 260 });
      give(w, 'reclaim', teams[team].filter((u) => UNIT_DEFS[u.type].builds), { x: MID, y: MID, r: 260 });
    }
    until(w, 3000 * SLOW, () => !w.wrecks.length || w.entities.every((u) => !u.orders.length));
    const score = [0, 1].map((t) => w.econ[t].alloy / 40 + sum(teams[t], (u) => (u.dead ? 0 : u.marks + 1)));
    if (Math.abs(score[0] - score[1]) < 1e-6) {
      draws++;
      continue;
    }
    const winner = score[0] > score[1] ? 0 : 1;
    wins.team0 += winner === 0;
    wins.west += winner === west;
    wins.listedFirst += winner === first;
  }
  const m = N - draws, slack = 1.5 * Math.sqrt(m);
  for (const [what, won] of Object.entries(wins)) check(Math.abs(won - m / 2) <= slack, `fair: ${what} did better in ${won} of ${m} scrambles`);
  check(m > N * 0.6, `fair: ${draws} of ${N} scrambles drawn`);
  console.log(`fair   ${N} scrambles for the same wrecks, ${draws} drawn: team 0 did better in ${wins.team0}, the west side in ${wins.west}, the side listed first in ${wins.listedFirst} (${(m / 2 - slack).toFixed(0)}-${(m / 2 + slack).toFixed(0)} is chance)`);
}

// --- Whole games with everything in them, and all the Alloy accounted for. ---

/** On top of what `play` does: builders and idle fighters go after wrecks, and things get built on them. */
function scavenge(w, team, rng) {
  const mine = w.entities.filter((u) => u.team === team), submit = (cmd) => w.submit({ team, ...cmd });
  if (!w.wrecks.length) return;
  const near = () => rng.pick(w.wrecks), where = (k) => (rng.next() < 0.4 ? { target: k.id } : { x: k.x, y: k.y, r: rng.int(60, 500) });
  for (const u of mine) {
    const { builds, weapon } = UNIT_DEFS[u.type], free = !u.orders.length;
    if (builds && rng.next() < (free ? 0.25 : 0.02)) submit({ type: 'reclaim', ids: [u.id], ...where(near()), queue: rng.next() < 0.6 });
    else if (weapon && rng.next() < (free ? 0.06 : 0.01)) submit({ type: 'salvage', ids: [u.id], ...where(near()), queue: rng.next() < 0.5 });
    else if (builds && rng.next() < 0.04) {
      const k = near(), type = rng.pick(['barricade', 'solar', 'battery', 'pulseTower']), at = w.footprintAt(type, k.x, k.y);
      if (w.canPlace(team, type, at.tx, at.ty).ok) submit({ type: 'build', ids: [u.id], building: type, tx: at.tx, ty: at.ty, queue: rng.next() < 0.5 });
    }
  }
  if (rng.next() < 0.05) submit({ type: rng.next() < 0.5 ? 'reclaim' : 'salvage', ids: mine.map((u) => u.id), x: w.map.worldW / 2, y: w.map.worldH / 2, r: AREA_MAX, queue: true });
}

/**
 * An account of a game's Alloy, kept beside it: what came in, what was spent, what
 * a full store turned away, and what lies about. `off` is what it is out by.
 */
function bookkeeper(w) {
  const { economy } = w, books = { made: 0, spent: 0, refunded: 0, over: 0, spilt: 0, dropped: 0, stripped: 0, reclaimed: 0, odd: [] };
  const stocks = () => sum(w.econ, (e) => e.alloy), step = economy.step.bind(economy), start = stocks() + lying(w);
  let last = stocks(), known = new Map(w.wrecks.map((k) => [k.id, k.alloy]));
  economy.step = (jobs, digs) => {
    const before = stocks(), ground = lying(w), had = w.econ.map((e) => e.alloy);
    if (before - last > 1e-9 && !w.events.some((e) => e.type === 'scrapped')) books.odd.push(`${before - last} from nowhere`);
    books.refunded += before - last;
    step(jobs, digs);
    const out = ground - lying(w), clearing = new Set(digs.filter((d) => d.spill).map((d) => d.by.team));
    let said = 0;
    for (const [team, e] of w.econ.entries()) {
      const made = (e.alloyIn - e.reclaimIn) / TICK_RATE, spent = sum(jobs.filter((j) => j.team === team), (j) => j.alloy * j.rate), took = e.reclaimIn / TICK_RATE;
      const over = Math.max(0, had[team] + made - spent - e.alloyMax), short = had[team] + made - spent - over + took - e.alloy;
      books.made += made;
      books.spent += spent;
      books.over += over;
      books.spilt += short;
      said += took;
      if (Math.abs(short) > 1e-7 && (short < 0 || !clearing.has(team) || !close(e.alloy, e.alloyMax))) books.odd.push(`side ${team} lost ${short} of the ${took} it took out of wrecks`);
    }
    books.reclaimed += out;
    if (!close(out, said, 1e-7)) books.odd.push(`${out} left the wrecks, ${said} came out`);
  };
  /** Once a tick, after it. */
  books.look = () => {
    last = stocks();
    const now = new Map(w.wrecks.map((k) => [k.id, k.alloy]));
    for (const k of w.wrecks) if (!known.has(k.id)) books.dropped += k.full;
    for (const e of w.events) if (e.type === 'salvaged') books.stripped += known.get(e.id) ?? 0;
    known = now;
  };
  books.off = () => start + books.made + books.refunded + books.dropped - books.spent - books.over - books.spilt - books.stripped - stocks() - lying(w);
  return books;
}

function gameChecks(check) {
  const TICKS = 9000, EVERY = 50, tally = [];
  for (const seed of [5, 12]) {
    const tag = `game seed ${seed}:`, rng = new Rng(seed), w = headStart(seed), books = bookkeeper(w), sums = [], last = new Map();
    const seen = { reclaimed: 0, salvaged: 0, death: 0, collapse: 0, built: 0 }, ticks = { reclaim: 0, salvage: 0, clearing: 0, both: 0 };
    const at = new Map(), after = new Map(); // unit id -> the wreck it was at, or after, a tick ago
    const first = {}; // command type -> which in the log was the first that somebody took up
    let errors = 0, most = 0, logged = 0;
    const bad = (msg) => { if (errors++ < 5) check(false, `${tag} ${msg} at tick ${w.tick}`); };
    while (w.tick < TICKS) {
      if (w.tick % 40 === 0) {
        for (const team of [0, 1]) {
          play(w, team, rng);
          scavenge(w, team, rng);
        }
      }
      w.step();
      books.look();
      for (; logged < w.commandLog.length; logged++) {
        const { type, ids, queue } = w.commandLog[logged].cmd;
        if ((type === 'reclaim' || type === 'salvage') && !queue && ids.some((id) => w.byId.get(id)?.orders[0]?.kind === type)) first[type] ??= logged;
      }
      if (w.tick % EVERY === 0) sums.push(w.checksum());
      for (const e of w.events) if (e.type in seen) seen[e.type]++;
      const ends = w.events.filter((e) => e.type === 'reclaimed' || e.type === 'salvaged').map((e) => e.id);
      if (new Set(ends).size !== ends.length || ends.some((id) => w.wreck(id))) bad(`wrecks ${ends} ended twice, or not at all`);
      if (w.wrecks.some((k, n) => !(k.alloy > 0 && k.alloy <= k.full) || w.wreck(k.id) !== k || (n && k.id <= w.wrecks[n - 1].id))) bad('a wreck has odd figures');
      const strippers = new Map();
      for (const u of w.entities) {
        const def = UNIT_DEFS[u.type], o = u.orders[0], k = u.wreck ? w.wreck(u.wreck) : null;
        most = Math.max(most, u.marks);
        if (!(u.marks >= 0 && u.marks <= MOST) || !(u.strip >= 0 && u.strip <= 1) || (u.strip && u.task !== 'salvage')) bad(`${u.type} #${u.id} has ${u.marks} marks, ${u.strip} done of ${u.task}`);
        if (!!u.wreck !== (u.task === 'reclaim' || u.task === 'salvage') || (u.wreck && (u.building || !k || !o))) bad(`${u.type} #${u.id} is at wreck ${u.wreck} for ${u.task}`);
        if (o && (o.kind === 'reclaim' || o.kind === 'salvage')) {
          const t = w.wreck(o.target);
          if (o.kind === 'reclaim' ? !def.builds : !def.weapon) bad(`${u.type} #${u.id} shouldn't be on ${o.kind}`);
          if (!t && after.get(u.id) === o) bad(`${u.type} #${u.id} is still after wreck ${o.target}, which is gone`); // unless its turn has just come
          after.set(u.id, t ? null : o);
          if (o.area && t && apart(o.area, t) > o.area.r + 1e-6) bad(`${u.type} #${u.id} is after one outside its circle`);
          if (o.kind === 'salvage' && o.area && t) {
            const key = `${u.team} ${t.id}`;
            if (strippers.has(key)) bad(`two on circles, #${strippers.get(key)} and #${u.id}, are after wreck ${t.id}`);
            strippers.set(key, u.id);
          }
        }
        if (u.wreck) {
          ticks[u.task]++;
          if (o.kind === 'build') ticks.clearing++;
          // It may let off a Surge Shot and be back at it in the same tick.
          if (u.speed > 0 || (at.get(u.id) === u.wreck && events(w, 'shot').some((e) => e.id === u.id && e.weapon !== 'surge'))) bad(`${u.type} #${u.id} at a wreck is moving or shooting`);
          if (w.entities.some((f) => f.team !== u.team && f.wreck === u.wreck)) ticks.both++;
        }
        at.set(u.id, u.wreck);
        // Under way but going nowhere for a minute, and not fighting or working?
        const l = last.get(u.id);
        if (!l || !o || u.halt || u.building || u.wreck || (u.x - l.x) ** 2 + (u.y - l.y) ** 2 > 40 * 40) last.set(u.id, { x: u.x, y: u.y, tick: w.tick });
        else if (w.tick - l.tick === 1200) bad(`${u.type} #${u.id} has been stuck for a minute at ${u.x.toFixed(0)}, ${u.y.toFixed(0)} on a ${o.kind} order`);
      }
      if (w.tick % 500 === 0 && gridTrouble(w)) bad('the grids disagree with the buildings');
    }
    check(!books.odd.length && Math.abs(books.off()) < 1e-4, `${tag} the Alloy is out by ${books.off()}; ${books.odd.length} odd ticks: ${books.odd.slice(0, 3).join('; ')}`);
    check(seen.reclaimed > 10 && seen.salvaged > 2 && ticks.reclaim > 200 && ticks.salvage > 100 && ticks.clearing > 10 && seen.death > 15 && books.spent > 1000 && most > 0, `${tag} not much of a game: ${JSON.stringify({ ...seen, ...ticks, most })}`);

    const log = JSON.parse(JSON.stringify(w.commandLog));
    /** Play a log again. The first checksum that differs, or -1. */
    const again = (entries, from = 0) => {
      const v = headStart(seed);
      for (const e of entries) v.schedule(e.tick, e.cmd);
      while (v.tick < TICKS) {
        v.step();
        if (v.tick % EVERY === 0 && v.tick > from && v.checksum() !== sums[v.tick / EVERY - 1]) return v.tick;
      }
      return -1;
    };
    const off = again(log);
    check(off < 0, `${tag} the replay went another way by tick ${off}`);
    for (const kind of ['reclaim', 'salvage']) {
      const k = first[kind] ?? -1, at = k < 0 ? -1 : again(log.filter((_, i) => i !== k));
      check(at > 0, `${tag} leaving out a ${kind} at tick ${log[k]?.tick} showed at ${at}`);
    }
    const n = (v) => v.toFixed(0);
    tally.push(`${seen.reclaimed} reclaimed, ${seen.salvaged} salvaged, ${ticks.clearing} ticks clearing sites, ${ticks.both} with both sides at one; Alloy ${n(books.made)} made, ${n(books.spent)} spent, ${n(books.dropped)} fell, ${n(books.reclaimed)} reclaimed, ${n(books.stripped)} stripped, ${n(books.over + books.spilt)} lost to full stores, out by ${Math.abs(books.off()).toExponential(0)}; final ${sums.at(-1).toString(16)}`);
  }
  console.log(`games  ${TICKS / TICK_RATE} s each, replayed to the same ${TICKS / EVERY} checksums: ${tally.join(' | ')}`);
}

// --- What a battle leaves, and what it's worth either way. Reported, for tuning. ---
const SQUAD = ['trooper', 'chatter', 'anvil', 'trooper', 'stovepipe', 'riveter', 'trooper', 'gadfly', 'chatter', 'anvil', 'trooper', 'stovepipe', 'anvil', 'trooper', 'chatter', 'gadfly', 'trooper', 'riveter', 'stovepipe', 'anvil'];
function fieldReport(check) {
  const rows = [];
  for (const seed of [1, 2, 3, 4]) {
    const after = [];
    for (const kind of ['reclaim', 'salvage']) {
      const w = arena(WIDE, seed), rng = new Rng(seed), left = (t) => w.entities.filter((u) => u.team === t);
      for (const team of [0, 1]) SQUAD.forEach((type, k) => w.spawnUnit(type, team, 2048 + (team ? 1 : -1) * (300 + 45 * Math.floor(k / 5) + rng.int(0, 10)), 1950 + (k % 5) * 45 + rng.int(0, 10), team ? WEST : EAST));
      until(w, 6000 * SLOW, () => !left(0).length || !left(1).length, () => {
        for (const e of w.econ) e.power = e.powerMax;
        if (w.tick % 60 === 1) hunt(w, (w.tick / 60) & 1);
      });
      run(w, 100);
      const team = w.entities[0]?.team ?? 0, fallen = w.wrecks.length, worth = lying(w), area = { x: sum(w.wrecks, (k) => k.x) / fallen, y: sum(w.wrecks, (k) => k.y) / fallen };
      area.r = Math.min(AREA_MAX, Math.max(...w.wrecks.map((k) => apart(k, area))) + 5);
      const who = kind === 'salvage' ? left(team) : [0, 1].map((k) => w.spawnUnit('builderBot', team, area.x + (team ? 600 : -600), area.y + 40 * k));
      stock(w, 0, team);
      give(w, kind, who, area);
      const took = until(w, 12000 * SLOW, () => who.every((u) => !u.orders.length), () => stock(w, 0, team));
      after.push({ fallen, worth, survivors: left(team).length, secs: took / TICK_RATE, marks: sum(who, (u) => u.marks), left: w.wrecks.length });
    }
    rows.push(after);
  }
  check(rows.every(([a, b]) => a.secs > 0 && b.secs > 0 && a.left === 0), `field: somebody never finished: ${JSON.stringify(rows)}`);
  const avg = (i, key) => (sum(rows, (r) => r[i][key]) / rows.length).toFixed(0);
  console.log(`field  ${SQUAD.length} a side to the end, ${rows.length} times: ${avg(0, 'fallen')} wrecks with ${avg(0, 'worth')} Alloy; two Builder Bots clear that in ${avg(0, 'secs')} s; the ${avg(1, 'survivors')} survivors strip for ${avg(1, 'secs')} s and end with ${avg(1, 'marks')} marks`);
}

// --- Speed. Reported, but how much looking about is done isn't left to chance. ---
function speedChecks(check) {
  const rows = [];
  for (const busy of [true, false]) {
    const w = new World({ seed: 42, size: MAP_SIZES.medium, startingForces: false }), m = w.map, rng = new Rng(3), g = w.grids.vehicle;
    const mid = { x: m.worldW / 2, y: m.worldH / 2 }, home = g.compAt(m.starts[0].x, m.starts[0].y);
    while (w.wrecks.length < 1000) {
      const x = mid.x + rng.int(-1000, 1000), y = mid.y + rng.int(-1000, 1000);
      if (g.compAt(x, y) === home) lay(w, rng.pick(['anvil', 'trooper', 'highball', 'riveter', 'solar', 'pulseTower']), x, y);
    }
    // Busy: 40 on circles and 60 a side fighting. Not: 200 standing about.
    const place = (type, team, n, side) => {
      const out = [];
      for (let k = 0; k < 9000 && out.length < n; k++) {
        const x = mid.x + side * rng.int(60, 700), y = mid.y + rng.int(-700, 700);
        if (w.grids[UNIT_DEFS[type].cls].roomAt(x, y, 8) && w.grids[UNIT_DEFS[type].cls].compAt(x, y) >= 0) out.push(tough(w, type, team, x, y));
      }
      return out;
    };
    const fighters = [0, 1].flatMap((team) => ['anvil', 'trooper', 'stovepipe', 'gadfly', 'riveter'].flatMap((type) => place(type, team, busy ? 12 : 20, team ? 1 : -1)));
    const wreckers = busy ? [...place('builderBot', 0, 10, -1), ...place('builderRover', 1, 10, 1), ...place('anvil', 0, 10, -1), ...place('trooper', 1, 10, 1)] : [];
    if (busy) {
      for (const team of [0, 1]) {
        const mine = wreckers.filter((u) => u.team === team), area = { ...mid, r: 1200 };
        for (const u of mine) u.cool = FOREVER;
        give(w, 'reclaim', mine, area);
        give(w, 'salvage', mine.filter((u) => UNIT_DEFS[u.type].weapon), area);
        w.submit({ type: 'attackMove', team, ids: fighters.filter((u) => u.team === team).map((u) => u.id), x: mid.x, y: mid.y });
      }
    }
    // How many wrecks are looked at in a tick.
    let looks = 0, mostLooks = 0, total = 0, worst = 0, picked = 0, shots = 0;
    const { wreckage } = w, useful = wreckage.useful.bind(wreckage);
    wreckage.useful = (...a) => { looks++; return useful(...a); };
    for (let k = 0; k < 1000; k++) {
      for (const e of w.econ) Object.assign(e, { power: e.powerMax, alloy: 0 });
      looks = 0;
      const t = performance.now();
      w.step();
      const ms = performance.now() - t;
      total += ms;
      worst = Math.max(worst, ms);
      mostLooks = Math.max(mostLooks, looks);
      picked += used(w).length;
      shots += events(w, 'shot').length;
    }
    check(w.entities.length === (busy ? 160 : 200) && (busy ? picked > 40 && shots > 2000 : w.wrecks.length === 1000), `speed: ${w.entities.length} units, ${w.wrecks.length} wrecks, ${picked} used up, ${shots} shots`);
    check(busy ? mostLooks < 4000 : mostLooks === 0, `speed: ${mostLooks} wrecks looked at in one tick`);
    rows.push(`${busy ? `40 on circles among 1,000 wrecks and ${fighters.length} fighting (${picked} used up, at most ${mostLooks} looked at in a tick)` : '200 units standing among 1,000'}: ${(total / 1000).toFixed(3)} ms/tick avg, worst ${worst.toFixed(1)}`);
  }
  // 200 on one circle with nothing in it for any of them: that's found out once, not 200 times.
  {
    const w = arena(WIDE), rng = new Rng(8), TYPES = ['anvil', 'trooper'];
    for (let k = 0; k < 1000; k++) lay(w, 'solar', rng.int(1100, 3000), rng.int(1100, 3000));
    const team = Array.from({ length: 200 }, (_, k) => tough(w, TYPES[k % 2], 0, 300 + (k % 10) * 30, 900 + Math.floor(k / 10) * 30));
    let looks = 0;
    const { wreckage } = w, useful = wreckage.useful.bind(wreckage);
    wreckage.useful = (...a) => { looks++; return useful(...a); };
    give(w, 'salvage', team, { x: 2048, y: 2048, r: AREA_MAX });
    run(w, 1);
    check(looks > 0 && looks <= TYPES.length * 1000 && team.every((u) => !u.orders.length), `speed: 200 units looked at ${looks} of 1,000 wrecks that are no use to them`);
  }
  console.log(`perf   ${rows.join('; ')}`);
}
