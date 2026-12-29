// Checks for how a game ends, run by headless.mjs: losing the Prime, draws, giving
// up, what becomes of the beaten side, what each side starts with, and the tally.

import { World } from '../game/src/sim/world.js';
import { MAP_SIZES, TICK_RATE } from '../game/src/sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS } from '../game/src/sim/defs.js';
import { Rng } from '../game/src/sim/rng.js';
import { SKILL } from '../game/src/ai/levels.js';
import { FOES, helpAgainst } from '../game/src/ui/options.js';
import { MID, run } from './combat-checks.mjs';
import { close, events, headStart, play, until, WIDE } from './t1-checks.mjs';

const game = (more = {}) => new World({ startingForces: false, map: WIDE, victory: 'prime', ...more });
const of = (w, team) => [...w.entities, ...w.buildings].filter((o) => o.team === team);
const prime = (w, team) => w.entities.find((u) => u.team === team && u.type === 'prime');
const kill = (o) => { o.dmgIn += o.hp; };

export function endChecks(check) {
  startChecks(check);
  helpChecks(check);
  winChecks(check);
  fallChecks(check);
  resignChecks(check);
  tallyChecks(check);
}

// --- What each side starts with: the same, turned round. ---
function startChecks(check) {
  const counts = {};
  for (const [force, n] of [['prime', 1], ['army', 18], [true, 18], [false, 0]]) {
    const w = new World({ seed: 5, size: MAP_SIZES.small, startingForces: force });
    const [a, b] = [0, 1].map((t) => w.entities.filter((u) => u.team === t));
    check(a.length === n && b.length === n, `start ${force}: ${a.length} and ${b.length} units, not ${n}`);
    const off = a.filter((u, i) => u.type !== b[i].type || !close(u.x + b[i].x, w.map.worldW, 1e-3) || !close(u.y + b[i].y, w.map.worldH, 1e-3));
    check(off.length === 0, `start ${force}: ${off.length} units without their mirror image`);
    check(!n || [a, b].every((s) => s.filter((u) => u.type === 'prime').length === 1), `start ${force}: not one Prime each`);
    counts[force] = n;
  }
  console.log(`start  ${counts.prime} unit each with a Prime only, ${counts.army} with an army, mirrored`);
}

// --- Two builders more for the player, against Full Spin alone, and the ten minutes the start page and the first message promise. ---
function helpChecks(check) {
  const helped = FOES.filter((o) => helpAgainst(o.key).length).map((o) => o.key), help = helpAgainst('spin');
  check(helped.join() === 'spin', `extra units against ${helped.join(', ') || 'nobody'}, not just Full Spin`);
  check(help.length === 2 && help.every((t) => UNIT_DEFS[t]?.builds?.includes('botYard')), `the help isn't two builders of tech level 1: ${help.join(', ')}`);
  const said = /ten minutes before it attacks/.test(FOES.find((o) => o.key === 'spin').about);
  check(said && SKILL.spin.first === 600 * TICK_RATE, `Full Spin may attack after ${SKILL.spin.first / TICK_RATE} s; the start page ${said ? 'says ten minutes' : "doesn't say when"}`);
  let games = 0;
  for (const size of Object.values(MAP_SIZES)) {
    for (const start of ['prime', 'army']) {
      for (let seed = 1; seed <= 3; seed++, games++) {
        const make = (more) => new World({ seed, size, startingForces: start, bases: start === 'army' ? [0, 1] : [], victory: 'prime', fog: true, ...more });
        const w = make({ extras: [help] }), bare = make(), tag = `help, seed ${seed}, ${size} tiles, ${start}`;
        const types = (list) => list.map((o) => o.type).sort().join();
        check(types(of(w, 1)) === types(of(bare, 1)), `${tag}: the other side starts with something else`);
        check(types(w.buildings) === types(bare.buildings), `${tag}: the starting base isn't what it was`);
        const two = w.entities.filter((u) => u.team === 0 && help.includes(u.type));
        check(two.length === 2 && w.entities.length === bare.entities.length + 2, `${tag}: ${two.length} extra builders`);
        check(!w.buildings.some((b) => w.plots.unitsOn(b.tx, b.ty, BUILDING_DEFS[b.type].w, BUILDING_DEFS[b.type].h).length), `${tag}: somebody stands in a building`);
        // They can get to work: some way towards the middle of the map, together.
        const s = w.map.starts[0], from = two.map((u) => [u.x, u.y]);
        w.submit({ type: 'move', team: 0, ids: two.map((u) => u.id), x: s.x + (w.map.worldW / 2 - s.x) * 0.15, y: s.y + (w.map.worldH / 2 - s.y) * 0.15 });
        run(w, 100);
        check(two.every((u, k) => (u.x - from[k][0]) ** 2 + (u.y - from[k][1]) ** 2 > 40 * 40), `${tag}: an extra builder couldn't walk away`);
      }
    }
  }
  console.log(`help   a ${help.map((t) => UNIT_DEFS[t].name).join(' and a ')} more for the player against Full Spin, and nothing against anybody else: ${games} starts`);
}

// --- Who has won, and when. ---
function winChecks(check) {
  // Without the rule nothing ends; with it, a side that never had a Prime can't lose one.
  const off = game({ victory: null });
  for (const t of [0, 1]) off.spawnUnit('prime', t, MID + t * 1500, MID);
  off.step();
  kill(prime(off, 0));
  off.submit({ type: 'resign', team: 1 });
  run(off, 100);
  check(off.over === null && !prime(off, 0) && !!prime(off, 1), 'a game without the rule ended, or let somebody resign');
  const bare = game();
  bare.spawnUnit('trooper', 0, MID, MID);
  run(bare, 40);
  kill(bare.entities[0]);
  run(bare, 5);
  check(bare.over === null, 'a game with no Primes ended');

  for (const loser of [0, 1]) {
    const w = game();
    for (const t of [0, 1]) w.spawnUnit('prime', t, MID + t * 1500, MID);
    run(w, 20);
    check(w.over === null, 'over before anybody lost a Prime');
    kill(prime(w, loser));
    w.step();
    const o = w.over, e = events(w, 'over');
    check(o?.winner === 1 - loser && o.beaten.join() === `${loser}` && o.why === 'prime' && o.tick === w.tick, `team ${loser} lost its Prime: ${JSON.stringify(o)}`);
    check(e.length === 1 && e[0].winner === 1 - loser, 'no event, or not one, for the end');
    // The result stands, whatever comes after.
    run(w, 10);
    kill(prime(w, 1 - loser));
    let more = 0;
    run(w, 200, () => { more += events(w, 'over').length; });
    check(w.over === o && more === 0, 'the result changed after the end');
  }

  // Two Primes at once is a draw, whichever is first in the list; one of two Primes is nothing.
  for (const first of [0, 1]) {
    const w = game();
    for (const t of [first, 1 - first]) w.spawnUnit('prime', t, MID + t * 1500, MID);
    w.step();
    kill(prime(w, 0));
    kill(prime(w, 1));
    w.step();
    check(w.over?.winner === -1 && w.over.beaten.join() === '0,1', `both Primes gone in one tick: ${JSON.stringify(w.over)}`);
  }
  const two = game();
  for (const x of [0, 400]) two.spawnUnit('prime', 0, MID + x, MID);
  two.spawnUnit('prime', 1, MID + 1500, MID);
  two.step();
  kill(prime(two, 0));
  run(two, 5);
  check(two.over === null, 'lost with a Prime to spare');

  // Fought out: two Primes shooting it out, each killed by the other's gun or blast. It ends, and by the rule.
  const w = game();
  for (const t of [0, 1]) w.spawnUnit('prime', t, MID + t * 200, MID);
  prime(w, 1).hp = 1200;
  const took = until(w, 60 * TICK_RATE, () => w.over);
  check(took > 0 && w.over.winner !== 1, `two Primes fought for ${took} ticks: ${JSON.stringify(w.over)}`);
  console.log(`win    the last Prime decides it, both at once is a draw; a duel of Primes took ${(took / TICK_RATE).toFixed(0)} s`);
}

// --- The beaten side goes up, outwards from where its Prime fell, and is deaf from then on. ---
function fallChecks(check) {
  const w = game(), X = 600, near = [], far = [];
  for (const t of [0, 1]) w.spawnUnit('prime', t, t ? 3500 : X, MID);
  for (let k = 0; k < 12; k++) {
    const at = 400 + k * 200, u = w.spawnUnit('trooper', 0, X + at, MID + 300);
    (k < 6 ? near : far).push(u);
  }
  const yard = w.spawnBuilding('botYard', 0, 40, 10), site = w.spawnBuilding('solar', 0, 60, 40, 0.3);
  const winners = [w.spawnUnit('anvil', 1, 3500, 400), w.spawnBuilding('silo', 1, 110, 8)];
  w.submit({ type: 'produce', team: 0, ids: [yard.id], unit: 'trooper', count: 20 });
  w.econ[0].alloy = w.econ[0].power = 1e6;
  run(w, 10);
  kill(prime(w, 0));
  w.step();
  const spots = far.map((u) => `${u.x},${u.y}`).join(' '), ids = far.map((u) => u.id);
  w.submit({ type: 'move', team: 0, ids, x: 3900, y: 3900 });
  const when = new Map();
  let made = 0;
  const gone = until(w, 20 * TICK_RATE, () => !of(w, 0).length, () => {
    for (const e of w.events) if (e.type === 'death' || e.type === 'collapse') when.set(e.id, w.tick);
    made += events(w, 'produced').length;
    if (w.tick === w.over.tick + 40) check(far.every((u) => !u.orders.length) && far.map((u) => `${u.x},${u.y}`).join(' ') === spots, 'the beaten side still takes orders');
  });
  const order = [...near, ...far].map((u) => when.get(u.id) ?? 0);
  check(gone > 0, `after 20 s the beaten side still has ${of(w, 0).map((o) => o.type).join()}`);
  check(order.every((t, i) => i === 0 || t > order[i - 1]), `the end doesn't spread outwards: ${order.join()}`);
  check(when.has(yard.id) && when.has(site.id), 'a building or a site was left standing');
  check(winners.every((o) => !o.dead) && !!prime(w, 1), 'the winner lost something it had out of harm\'s way');
  const mine = winners[0];
  w.submit({ type: 'move', team: 1, ids: [mine.id], x: 3300, y: 800 });
  run(w, 10);
  check(mine.orders.length === 1, 'the winner can no longer give orders');
  console.log(`fall   the beaten side was gone ${(gone / TICK_RATE).toFixed(1)} s after its Prime, nearest first`);
}

// --- Giving up, and playing it back. ---
function resignChecks(check) {
  const make = () => new World({ seed: 11, size: MAP_SIZES.small, startingForces: 'prime', victory: 'prime', bases: [0, 1] });
  const w = make();
  run(w, 30);
  check(w.submit({ type: 'resign', team: 0 }), 'resign refused');
  check(w.submit({ type: 'resign', team: 'x' }) === false, 'a team that makes no sense may resign');
  w.step();
  check(w.over?.winner === 1 && w.over.why === 'resigned' && w.over.tick === 31, `resigned: ${JSON.stringify(w.over)}`);
  run(w, 400);
  check(of(w, 0).length === 0 && of(w, 1).length > 4, `resigned: ${of(w, 0).length} left of one side, ${of(w, 1).length} of the other`);
  const b = make();
  for (const { tick, cmd } of JSON.parse(JSON.stringify(w.commandLog))) b.schedule(tick, cmd);
  run(b, w.tick);
  check(b.checksum() === w.checksum() && b.over.winner === 1, 'a game somebody gave up plays back differently');
  // The checksum sees the result, not only what follows from it.
  const sum = w.checksum();
  w.over = { ...w.over, winner: 0 };
  check(w.checksum() !== sum, 'the checksum misses who won');

  const both = make();
  both.step();
  for (const team of [0, 1]) both.submit({ type: 'resign', team });
  both.step();
  check(both.over?.winner === -1 && both.over.why === 'resigned', `both resigned: ${JSON.stringify(both.over)}`);
  console.log(`resign ends it on the tick, plays back the same`);
}

// --- The tally agrees with what happened, and stops with the game. ---
function tallyChecks(check) {
  let units = 0, buildings = 0;
  for (const seed of [3, 8]) {
    const w = headStart(seed), rng = new Rng(seed);
    const want = w.econ.map(() => ({ made: 0, lost: 0, built: 0, fallen: 0, marks: 0, alloy: 0, reclaimed: 0 }));
    const tell = { produced: 'made', death: 'lost', built: 'built', collapse: 'fallen', salvaged: 'marks' };
    run(w, 3600, () => {
      if (w.tick % 40 === 0) for (const t of [0, 1]) play(w, t, rng);
      for (const e of w.events) if (tell[e.type] && (e.type !== 'collapse' || e.built >= 1)) want[e.team][tell[e.type]]++;
      w.econ.forEach((e, t) => {
        want[t].alloy += e.alloyIn / TICK_RATE;
        want[t].reclaimed += e.reclaimIn / TICK_RATE;
      });
    });
    w.tally.forEach((t, team) => {
      for (const [k, v] of Object.entries(want[team])) check(close(t[k], v, 1e-3), `tally seed ${seed}, team ${team}: ${k} is ${t[k]}, counted ${v}`);
      units += t.made + t.lost;
      buildings += t.built + t.fallen;
    });
  }
  check(units > 30 && buildings > 5, `tally: too little happened (${units} units, ${buildings} buildings)`);

  // What those games may not get round to: reclaiming, salvage, and losing a site that was never finished.
  const a = game(), lay = (x) => {
    a.wreckage.add({ kind: 'unit', type: 'anvil', team: 1, x, y: MID, angle: 0, turret: 0, alloy: 36, tick: 0 });
    return a.wrecks.at(-1).id;
  };
  const rover = a.spawnUnit('builderRover', 0, MID, MID), tank = a.spawnUnit('anvil', 0, MID + 600, MID);
  const site = a.spawnBuilding('solar', 0, 10, 10, 0.5), whole = a.spawnBuilding('solar', 0, 20, 10);
  a.submit({ type: 'reclaim', team: 0, ids: [rover.id], target: lay(MID + 40) });
  a.submit({ type: 'salvage', team: 0, ids: [tank.id], target: lay(MID + 640) });
  let income = 0;
  const count = () => { income += (a.econ[0].alloyIn - a.econ[0].reclaimIn) / TICK_RATE; };
  const both = until(a, 400, () => !a.wrecks.length, count);
  kill(site);
  run(a, 1, count);
  const t = a.tally[0];
  check(both > 0 && t.marks === 1 && close(t.reclaimed, 36, 1e-3) && close(t.alloy, income + 36, 1e-3), `tally of wrecks: ${JSON.stringify(t)}, and ${income} other income`);
  check(t.fallen === 0, 'a site that was never finished counts as a building lost');
  kill(whole);
  run(a, 1);
  check(t.fallen === 1, 'a finished building lost is not in the tally');

  const w = new World({ seed: 11, size: MAP_SIZES.small, victory: 'prime' });
  run(w, 5);
  w.submit({ type: 'resign', team: 0 });
  w.step();
  const then = JSON.stringify(w.tally);
  check(w.tally[0].lost >= 1, 'the last Prime is not in the tally');
  run(w, 300);
  check(w.entities.every((u) => u.team === 1) && JSON.stringify(w.tally) === then, 'the tally went on after the end');
  console.log(`tally  ${units} units made or lost and ${buildings} buildings, all accounted for; it stops at the end`);
}
