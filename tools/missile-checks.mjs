// Checks for the Sunfall Silo and the Parasol, run by headless.mjs: making missiles and keeping them,
// sending one, what it does where it lands, what goes up to meet it, who sees all that, whole games with it, and
// the computer opponent getting hit by it.

import { Opponent } from '../game/src/ai/opponent.js';
import { World } from '../game/src/sim/world.js';
import { MAP_SIZES, TILE, TICK_RATE } from '../game/src/sim/constants.js';
import { UNIT_DEFS, BUILDING_DEFS, MISSILE_DEFS } from '../game/src/sim/defs.js';
import { Rng } from '../game/src/sim/rng.js';
import { madeMap, arena, dummy, lost, run, FOREVER } from './combat-checks.mjs';
import { gridTrouble, placeNear } from './base-checks.mjs';
import { apart, close, events, headStart, play, tough, until } from './t1-checks.mjs';

const HUGE = madeMap(192); // flat, 6144 units across
const S = MISSILE_DEFS.sunfall, I = MISSILE_DEFS.interceptor;
const SILO = BUILDING_DEFS.sunfallSilo.loads, COVER = BUILDING_DEFS.parasol.loads;

export function missileChecks(check) {
  for (const part of [makingChecks, launchChecks, blastChecks, parasolChecks, knownChecks, gameChecks, opponentChecks, speedChecks]) {
    const t = performance.now();
    part(check);
    if (process.env.TIMES) console.log(`       ${part.name}: ${((performance.now() - t) / 1000).toFixed(1)} s`);
  }
}

const flush = (w) => {
  for (const e of w.econ) Object.assign(e, { alloy: e.alloyMax, power: e.powerMax, isotope: e.isotopeMax });
};
const silo = (w, team, tx, ty, stock = SILO.room) => Object.assign(w.spawnBuilding('sunfallSilo', team, tx, ty), { stock });
/** Parasols fill themselves up; one that's to stay as it is gets no Isotope. */
const parasol = (w, team, tx, ty, stock = COVER.room) => Object.assign(w.spawnBuilding('parasol', team, tx, ty), { stock });
const launch = (w, team, ids, x, y) => w.submit({ type: 'launch', team, ids, x, y });
const broke = (w) => { for (const e of w.econ) e.isotope = 0; };

// --- Making them. ---
function makingChecks(check) {
  // One missile: how long, what it costs, and that it's kept. Then with a builder helping, on half the Isotope, and no more than there's room for.
  const make = (each = flush, helper = false) => {
    const w = arena(HUGE), b = silo(w, 0, 90, 90, 0), e = w.econ[0], spent = { alloy: 0, power: 0, isotope: 0 };
    for (let k = 0; k < 6; k++) w.spawnBuilding('battery', 0, 100 + k, 100);
    if (helper) w.submit({ type: 'help', team: 0, ids: [w.spawnUnit('advancedBot', 0, b.x + 100, b.y).id], target: b.id });
    w.submit({ type: 'produce', team: 0, ids: [b.id], unit: 'sunfall', count: 1 });
    let had = 0;
    const took = until(w, 9000, () => b.stock > had, () => {
      for (const k in spent) spent[k] += (e[`${k}Out`] * e[`${k}Share`]) / TICK_RATE;
      each(w);
    });
    had = b.stock;
    return { w, b, e, spent, secs: took / TICK_RATE };
  };
  const one = make();
  check(close(one.secs, S.work, 0.2), `making: a Sunfall took ${one.secs} s, not ${S.work}`);
  for (const k in one.spent) check(close(one.spent[k], S.cost[k], S.cost[k] * 0.002), `making: it cost ${one.spent[k].toFixed(1)} ${k}, not ${S.cost[k]}`);
  run(one.w, 1);
  check(one.b.stock === 1 && !one.b.queue.length && one.b.progress === 0 && !one.b.working, 'making: something is left over from it');
  const helped = make(flush, true), pace = 1 + UNIT_DEFS.advancedBot.workRate;
  check(close(helped.secs, S.work / pace, 3), `making: with a builder at it, ${helped.secs} s, about ${(S.work / pace).toFixed(0)} expected`);
  const poor = make((w) => { flush(w); w.econ[0].isotope = (0.5 * S.cost.isotope) / (S.work * TICK_RATE); });
  check(close(poor.secs, S.work * 2, 1), `making: on half the Isotope ${poor.secs} s`);

  const { w, b } = one;
  w.submit({ type: 'produce', team: 0, ids: [b.id], unit: 'sunfall', count: 5 });
  w.submit({ type: 'produce', team: 0, ids: [b.id], unit: 'sunfall', count: -1 });
  run(w, 2);
  check(b.queue.length === 4, `making: ${b.queue.length} on the list, not 4`);
  w.submit({ type: 'produce', team: 0, ids: [b.id], unit: 'trooper', count: 1 });
  const yard = w.spawnBuilding('botYard', 0, 60, 60), shade = parasol(w, 0, 120, 90, 0);
  w.submit({ type: 'produce', team: 0, ids: [yard.id, shade.id], unit: 'sunfall', count: 1 });
  w.submit({ type: 'produce', team: 0, ids: [shade.id], unit: 'interceptor', count: 5 });
  run(w, 2);
  check(b.queue.length === 4 && !yard.queue.length && shade.queue.length <= COVER.room, `making: orders for the wrong thing were taken: ${b.queue.length}, ${yard.queue.length}, ${shade.queue.length}`);
  b.stock = SILO.room;
  const was = w.econ[0].isotope = 500;
  shade.stock = COVER.room;
  shade.queue.length = 0;
  run(w, 100);
  check(b.stock === SILO.room && b.progress < 0.01 && w.econ[0].isotope === was, 'making: a full silo goes on making them');
  // A Parasol needs no telling, stops when it's full, and starts again when one has gone. Without Isotope it stands still.
  shade.stock = 0;
  let spent = 0;
  const full = until(w, 4000, () => shade.stock === COVER.room, () => {
    spent += w.econ[0].isotopeOut / TICK_RATE;
    flush(w);
  });
  check(close(full / TICK_RATE, I.work * COVER.room, 1) && close(spent, I.cost.isotope * COVER.room, 2), `making: a Parasol was full after ${full / TICK_RATE} s and ${spent.toFixed(0)} Isotope`);
  run(w, 50, flush);
  check(!shade.queue.length && w.econ[0].isotopeOut === 0, 'making: a full Parasol goes on');
  shade.stock--;
  run(w, 100, broke);
  check(shade.queue.length === 1 && shade.progress < 0.01, 'making: a Parasol makes one without Isotope');
  const site = w.spawnBuilding('sunfallSilo', 0, 30, 30, 0.9);
  w.submit({ type: 'produce', team: 0, ids: [site.id], unit: 'sunfall', count: 1 });
  run(w, 100, flush);
  check(site.stock === 0 && site.progress === 0, 'making: an unfinished silo makes missiles');
  console.log(`make   a Sunfall in ${one.secs.toFixed(0)} s for ${S.cost.alloy} Alloy, ${S.cost.power} Power and ${S.cost.isotope} Isotope, ${helped.secs.toFixed(0)} s with an Advanced Builder; a Parasol fills itself up in ${(full / TICK_RATE).toFixed(0)} s`);
}

// --- Sending one. ---
function launchChecks(check) {
  const w = arena(HUGE), a = silo(w, 0, 60, 60, 1), b = silo(w, 0, 60, 80, 3), site = w.spawnBuilding('sunfallSilo', 0, 60, 100, 0.99), foe = silo(w, 1, 150, 90, 2);
  site.stock = 3;
  const flying = () => w.missiles.list.length;
  // One order, one missile, from the fullest that isn't too near.
  launch(w, 0, [a.id, b.id, site.id, foe.id], 4500, 3000);
  run(w, 1);
  check(flying() === 1 && w.missiles.list[0].by === b.id && b.stock === 2 && a.stock === 1 && foe.stock === 2, `launch: ${flying()} in the air, from ${w.missiles.list[0]?.by}`);
  launch(w, 0, [a.id, b.id], b.x + S.minRange - 10, b.y); // near b, further from a
  run(w, 1);
  check(flying() === (apart(a, { x: b.x + S.minRange - 10, y: b.y }) >= S.minRange ? 2 : 1) && b.stock === 2, 'launch: the wrong silo sent it, or none');
  const n = flying(), stocks = () => [a, b, site, foe].map((s) => s.stock).join();
  const before = stocks();
  launch(w, 0, [b.id], b.x + S.minRange - 10, b.y);
  launch(w, 0, [site.id], 4500, 3000);
  launch(w, 0, [foe.id], 1000, 1000);
  launch(w, 0, [w.spawnBuilding('silo', 0, 20, 20).id], 4500, 3000);
  a.stock = 0;
  launch(w, 0, [a.id], 4500, 3000);
  run(w, 2);
  check(flying() === n && b.stock === 2 && site.stock === 3 && foe.stock === 2, `launch: refused ones went anyway: ${before} and now ${stocks()}`);
  check(!w.submit({ type: 'launch', team: 0, ids: [b.id], x: NaN, y: 3 }) && !w.submit({ type: 'launch', team: 0, ids: [], x: 1, y: 1 }), 'launch: nonsense was taken');
  // A spot off the map is the nearest one on it.
  launch(w, 0, [b.id], 99999, -50);
  run(w, 1);
  const edge = w.missiles.list.at(-1).to;
  check(close(edge.x, w.map.worldW, 0.01) && edge.y === 0, `launch: off the map went to ${edge.x}, ${edge.y}`);

  // It lands when and where it said, and nothing that happens to the silo or on the way changes that. It goes up, over, and comes down.
  const rows = [];
  for (const [x, y] of [[1700, 3000], [3600, 1200], [5900, 5900]]) {
    const v = arena(HUGE), s = silo(v, 0, 20, 90, 1);
    for (let k = 0; k < 40; k++) Object.assign(v.spawnBuilding('pulseTower', 1, 60 + (k % 8) * 6, 60 + Math.floor(k / 8) * 8), { hp: FOREVER });
    launch(v, 0, [s.id], x, y);
    const says = v.missiles.flight(s.x, s.y, x, y);
    let last = null, top = 0, jump = 0, shots = 0;
    const took = until(v, 2000, () => events(v, 'landed').length, () => {
      flush(v);
      const m = v.missiles.list[0];
      if (v.tick === 40) s.dmgIn = 1e9;
      if (m) {
        if (last) jump = Math.max(jump, Math.hypot(m.x - last.x, m.y - last.y, m.z - last.z));
        last = { x: m.x, y: m.y, z: m.z };
        top = Math.max(top, m.z);
      }
      shots += events(v, 'shot').length;
    });
    const at = events(v, 'landed')[0];
    check(close(took / TICK_RATE, says, 0.11) && at.x === x && at.y === y, `launch: to ${x}, ${y} in ${took / TICK_RATE} s, not ${says.toFixed(2)}`);
    check(jump < 40 && top > 500 && last.z < top / 4 && !shots, `launch: ${jump.toFixed(0)} in a tick, ${top.toFixed(0)} high, ${last.z.toFixed(0)} just before; ${shots} shots at it`);
    rows.push(`${Math.round(apart(s, { x, y }))} in ${says.toFixed(0)} s`);
  }
  const maps = {};
  for (const [size, tiles] of Object.entries(MAP_SIZES)) {
    let sum = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const v = new World({ seed, size: tiles, startingForces: false }), [p, q] = v.map.starts;
      sum += v.missiles.flight(p.x, p.y, q.x, q.y) / 4;
    }
    maps[size] = sum;
  }
  check(maps.small > 15 && maps.large < 60, `launch: from start to start ${JSON.stringify(maps)}`);
  console.log(`launch one order, one missile, from the fullest silo that isn't too near; ${rows.join(', ')}; from start to start ${Object.entries(maps).map(([k, v]) => `${v.toFixed(0)} s on a ${k} map`).join(', ')}`);
}

// --- What it does. ---
function blastChecks(check) {
  // By distance, to friend and foe alike. Units lose nothing for being bots or tanks.
  const w = arena(HUGE), s = silo(w, 0, 20, 90, 3), x = 4000, y = 3000, R = S.splash, all = [];
  for (const [k, d] of [0, 0.25, 0.5, 0.75, 0.98, 1.1].entries()) {
    for (const [team, type, q] of [[0, 'trooper', 0], [1, 'anvil', 1], [1, 'steeplejack', 2]]) {
      const b = q * 2 + k * 0.3, r = UNIT_DEFS[type].radius;
      if (!d && q !== 1) continue; // only one fits right in the middle
      all.push({ u: dummy(w, type, team, x + Math.cos(b) * (d * R + (d ? r : 0)), y + Math.sin(b) * (d * R + (d ? r : 0))) });
    }
  }
  const near = Object.assign(w.spawnBuilding('silo', 1, 131, 93), { hp: FOREVER }), far = Object.assign(w.spawnBuilding('silo', 1, 145, 93), { hp: FOREVER });
  const marks = w.tally.map((t) => t.marks);
  launch(w, 0, [s.id], x, y);
  until(w, 1000, () => events(w, 'landed').length);
  for (const { u } of all) {
    const d = Math.max(0, apart(u, { x, y }) - UNIT_DEFS[u.type].radius), want = d >= R ? 0 : S.damage * (1 - 0.8 * (d / R));
    check(close(lost(u), want, S.damage * 0.012), `blast: ${u.type} ${d.toFixed(0)} away lost ${lost(u).toFixed(0)}, not ${want.toFixed(0)}`);
  }
  check(lost(near) > S.damage * 0.5 && lost(far) === 0, `blast: buildings lost ${lost(near).toFixed(0)} and ${lost(far).toFixed(0)}`);
  check(w.tally.every((t, k) => t.marks === marks[k]) && w.entities.every((u) => !u.orders.length), 'blast: somebody set off after it');
  // What's left standing after one: giants, just. Everything else within half of its reach is gone.
  const gone = (type) => S.damage * 0.6 >= (UNIT_DEFS[type] ?? BUILDING_DEFS[type]).hp;
  const stand = [...Object.keys(UNIT_DEFS), ...Object.keys(BUILDING_DEFS)].filter((t) => !gone(t));
  check(stand.every((t) => ['groundswell', 'steeplejack', 'carousel', 'crucible'].includes(t)), `blast: at half its reach these stand: ${stand}`);
  check(UNIT_DEFS.steeplejack.hp > S.damage && UNIT_DEFS.prime.hp < S.damage * 0.2 + 2000, 'blast: a giant is gone, or a Prime at the edge has nothing to fear');
  // A dome doesn't help. It's broken if it comes down on it, and not if it lands beside it.
  for (const [off, breaks] of [[250, true], [360, false]]) {
    const v = arena(HUGE), a = silo(v, 0, 20, 90, 1), jar = Object.assign(v.spawnBuilding('bellJar', 1, 120, 90), { shield: 8000, domed: true, hp: FOREVER }), u = dummy(v, 'anvil', 1, jar.x + off - 40, jar.y);
    launch(v, 0, [a.id], jar.x + off, jar.y);
    let down = 0;
    until(v, 1000, () => events(v, 'landed').length, () => {
      flush(v);
      down += events(v, 'domeDown').length;
    });
    check(jar.domed !== breaks && down === (breaks ? 1 : 0) && lost(u) > S.damage * 0.5, `blast: ${off} from a Bell Jar: dome ${jar.domed ? 'up' : 'down'}, ${lost(u).toFixed(0)} to somebody under it`);
  }
  // Whoever is walking has time to get out of the way: a Prime in the middle of it, from the moment it's launched.
  const v = new World({ seed: 1, startingForces: false, map: HUGE }), a = silo(v, 0, 40, 90, 1), prime = v.spawnUnit('prime', 1, a.x + 3000, a.y);
  launch(v, 0, [a.id], prime.x, prime.y);
  run(v, 1);
  const time = v.missiles.flight(a.x, a.y, prime.x, prime.y), needs = (S.splash + 15) / UNIT_DEFS.prime.speed;
  run(v, Math.round((time - needs - 2) * TICK_RATE)); // and doesn't have to hurry
  v.submit({ type: 'move', team: 1, ids: [prime.id], x: prime.x, y: prime.y + 900 });
  until(v, 1000, () => events(v, 'landed').length);
  check(prime.hp === UNIT_DEFS.prime.hp, `blast: a Prime that left ${(needs + 2).toFixed(0)} s before has ${prime.hp.toFixed(0)}`);
  console.log(`blast  ${S.damage} in the middle and ${S.damage * 0.2} at the edge, ${S.splash} away, for everybody; left standing half way out: ${stand.join(', ')}; a Prime gets clear of it in ${needs.toFixed(0)} s, and has ${time.toFixed(0)} from 3,000 away`);
}

// --- Shooting them down. ---
function parasolChecks(check) {
  // Anywhere in the circle, and nowhere outside.
  let stopped = 0, landed = 0;
  const rng = new Rng(8);
  for (let k = 0; k < 24; k++) {
    const w = arena(HUGE), s = silo(w, 0, 10, 10 + (k % 6) * 30, 1), b = parasol(w, 1, 120, 90, 1), inside = k < 16;
    const far = inside ? (COVER.covers - 3) * (k ? Math.sqrt(rng.next()) : 1) : COVER.covers + 3 + (k > 16 ? rng.int(0, 600) : 0); // the first of each right at the edge
    const at = rng.next() * 6.283, x = b.x + Math.cos(at) * far, y = b.y + Math.sin(at) * far, by = dummy(w, 'anvil', 1, x, y);
    launch(w, 0, [s.id], x, y);
    let cut = 0, down = 0, foretold = null, meets = 0;
    until(w, 1200, () => cut + down, () => {
      broke(w);
      foretold ??= w.missiles.held(1).size;
      const g = w.missiles.guards[0], m = w.missiles.list[0];
      if (g && m) meets = Math.hypot(g.x - m.x, g.y - m.y, g.z - m.z);
      cut += events(w, 'intercepted').length;
      down += events(w, 'landed').length;
    });
    check(cut === (inside ? 1 : 0) && down === (inside ? 0 : 1) && foretold === cut, `parasol: ${far.toFixed(0)} away: ${cut} stopped, ${down} landed, and it had said ${foretold}`);
    check((lost(by) === 0) === inside && b.stock === (inside ? 0 : 1), `parasol: ${lost(by).toFixed(0)} lost, ${b.stock} left`);
    if (inside) check(meets < 60, `parasol: they were ${meets.toFixed(0)} apart just before they met`);
    stopped += cut;
    landed += down;
  }
  // Several at once: as many as it has interceptors for. held() tells the truth about which.
  const salvo = (parasols, missiles, team = 1, each = broke) => {
    const w = arena(HUGE), s = [0, 1].map((k) => silo(w, 0, 10, 60 + k * 40)), ps = parasols.map((n, k) => parasol(w, team, 120 + k * 8, 90, n));
    let sent = 0, cut = 0, down = 0;
    const through = new Set(), said = new Set();
    until(w, 1500, () => sent === missiles && cut + down === missiles, () => {
      each(w, ps);
      if (sent < missiles) launch(w, 0, s.map((b) => b.id), 4000 + sent++ * 30, 2900);
      if (w.tick === 60) for (const m of w.missiles.list) if (!w.missiles.held(team).has(m.id)) said.add(m.id);
      const were = new Set(w.missiles.list.map((m) => m.id));
      cut += events(w, 'intercepted').length;
      down += events(w, 'landed').length;
      for (const m of w.missiles.list) were.delete(m.id);
      for (const m of w.missiles.list) through.add(m.id);
      for (const e of events(w, 'intercepted')) through.delete(e.missile);
    });
    return { cut, down, left: ps.map((b) => b.stock), true: [...said].every((id) => through.has(id)) && said.size === down };
  };
  for (const [ps, n, want] of [[[1], 2, [1, 1]], [[2], 2, [2, 0]], [[2], 3, [2, 1]], [[2, 2], 3, [3, 0]], [[2, 1], 5, [3, 2]]]) {
    const r = salvo(ps, n);
    check(r.cut === want[0] && r.down === want[1] && r.true, `parasol: ${ps} against ${n}: ${JSON.stringify(r)}`);
  }
  // Of two Parasols the nearer to the spot goes, and of two missiles the first to land is met, launched later or not.
  {
    const w = arena(HUGE), far = silo(w, 0, 10, 90, 1), near = silo(w, 0, 80, 40, 1), ps = [130, 118, 142].map((tx) => parasol(w, 1, tx, 90, 1)), { x, y } = ps[1];
    launch(w, 0, [far.id], x, y);
    until(w, 1200, () => !w.missiles.list.length && w.tick > 5, broke);
    check(ps.map((b) => b.stock).join() === '1,0,1', `parasol: left after one that came down on the second: ${ps.map((b) => b.stock)}`);
    for (const b of ps) b.stock = b === ps[1] ? 1 : 0;
    far.stock = 1;
    launch(w, 0, [far.id], x, y);
    run(w, 20, broke);
    const first = w.missiles.list[0];
    launch(w, 0, [near.id], x, y + 40);
    run(w, 1, broke);
    const second = w.missiles.list[1];
    let met = 0;
    until(w, 1200, () => !w.missiles.list.length, () => {
      broke(w);
      for (const e of events(w, 'intercepted')) met = e.missile;
    });
    check(second.lands < first.lands - 40 && met === second.id, `parasol: it met ${met}, and the first to land was ${second.id}`);
  }
  const own = salvo([2], 1, 0);
  check(own.cut === 0 && own.down === 1 && own.left[0] === 2, 'parasol: it shot down one of its own side\'s');
  // Not finished, or out of them: nothing. One that's made just in time goes up; one that's made too late stays in.
  const late = (secs) => {
    const w = arena(HUGE), s = silo(w, 0, 10, 90, 1), b = parasol(w, 1, 120, 90, 0);
    launch(w, 0, [s.id], b.x + 200, b.y);
    run(w, 1, broke);
    const { lands } = w.missiles.list[0];
    let cut = 0;
    until(w, 1200, () => !w.missiles.list.length, () => {
      broke(w);
      if (lands - w.tick === Math.round(secs * TICK_RATE)) b.stock = 1;
      cut += events(w, 'intercepted').length;
    });
    return cut;
  };
  check(late(9) === 1 && late(3.7) === 1 && late(3.3) === 0 && late(1) === 0, 'parasol: just in time isn\'t, or too late is');
  // The Parasol dies while its interceptor is on the way up: that goes on, and does its job. So does a missile whose silo is gone (above).
  const w = arena(HUGE), s = silo(w, 0, 10, 90, 1), b = parasol(w, 1, 120, 90, 1);
  launch(w, 0, [s.id], b.x + 200, b.y);
  let cut = 0;
  until(w, 1200, () => cut, () => {
    broke(w);
    if (w.missiles.guards.length) b.dmgIn = 1e9;
    cut += events(w, 'intercepted').length;
  });
  check(cut === 1 && !w.byId.has(b.id), 'parasol: its interceptor went with it');
  const { alloy, power, isotope } = S.cost;
  console.log(`shade  ${stopped} of 16 stopped within ${COVER.covers}, ${landed} of 8 outside let by; as many at once as there are interceptors, and which is known from the start; one costs ${I.cost.alloy}, ${I.cost.power} and ${I.cost.isotope} against ${alloy}, ${power} and ${isotope}`);
}

// --- Who knows, and the checksum. ---
function knownChecks(check) {
  const heard = (jam) => {
    const w = new World({ seed: 1, startingForces: false, map: HUGE, fog: true }), s = silo(w, 1, 150, 90, 1), b = parasol(w, 0, 60, 20, 1);
    dummy(w, 'gadfly', 0, 1000, 3000);
    if (jam) w.spawnBuilding('jammerTower', 1, 156, 90);
    run(w, 5, flush);
    const quiet = w.known(0).blips.length;
    launch(w, 1, [s.id], 2000, 5000);
    const news = {};
    let seen = 0, shown = 0;
    run(w, 40 * TICK_RATE, () => {
      flush(w);
      const k = w.known(0);
      for (const e of k.events) news[e.type] = (news[e.type] ?? 0) + 1;
      if (k.missiles.list.length === w.missiles.list.length) seen++;
      shown += k.blips.filter((o) => o.id === s.id).length;
    });
    return { quiet, news, seen, shown: shown / TICK_RATE, stock: b.stock };
  };
  const open = heard(false), hidden = heard(true);
  check(!open.quiet && open.news.launch === 1 && open.news.landed === 1 && open.seen === 40 * TICK_RATE, `known: ${JSON.stringify(open)}`);
  check(close(open.shown, 15, 1.1) && hidden.shown === 0 && hidden.news.launch === 1, `known: a silo that launched was on the radar for ${open.shown} s, beside a jammer ${hidden.shown}`);
  const w = arena(HUGE), s = silo(w, 0, 60, 90, 2);
  let sum = w.checksum();
  const differs = (what) => {
    const now = w.checksum();
    check(now !== sum, `checksum: doesn't notice ${what}`);
    sum = now;
  };
  s.stock = 1;
  differs('stock');
  launch(w, 0, [s.id], 4500, 3000);
  run(w, 1);
  sum = w.checksum();
  const m = w.missiles.list[0];
  m.to = { ...m.to, x: m.to.x + 1 };
  differs('where a missile goes');
  m.lands++;
  differs('when it lands');
  m.met = true;
  differs('that somebody is on the way to it');
  w.missiles.guards.push({ id: 9, team: 1, by: 1, target: m.id, at: 1, meets: 9, from: m.from, to: m.to });
  differs('an interceptor');
  console.log(`known  a launch is everybody's news, fog or not, and puts the silo on the radar for ${open.shown.toFixed(0)} s, but not beside a jammer`);
}

// --- Whole games. ---
function playOn(w, team, rng) {
  play(w, team, rng);
  const own = w.buildings.filter((b) => b.team === team && b.built >= 1), foes = w.buildings.filter((b) => b.team !== team), submit = (cmd) => w.submit({ team, ...cmd });
  const silos = own.filter((b) => b.type === 'sunfallSilo'), s = w.map.starts[team];
  for (const b of silos) if (b.queue.length < 2) submit({ type: 'produce', ids: [b.id], unit: 'sunfall', count: 1 });
  if (silos.length && foes.length && rng.next() < 0.1) {
    const { x, y } = rng.pick(foes);
    for (let k = 0; k < 3; k++) submit({ type: 'launch', ids: silos.map((b) => b.id), x: x + rng.int(-200, 200), y: y + rng.int(-200, 200) }); // all it has: a Parasol stops two
  }
  for (const u of w.entities) {
    if (u.team !== team || u.type !== 'advancedBot' || (u.orders.length && rng.next() < 0.97)) continue;
    const type = rng.pick(['sunfallSilo', 'parasol', 'fusionPlant', 'fusionPlant']);
    if (own.filter((b) => b.type === type).length > 2) continue;
    for (let k = 0; k < 25; k++) {
      const at = w.footprintAt(type, s.x + rng.int(-16, 16) * TILE, s.y + rng.int(-16, 16) * TILE, team);
      if (!w.canPlace(team, type, at.tx, at.ty).ok) continue;
      submit({ type: 'build', ids: [u.id], building: type, tx: at.tx, ty: at.ty });
      break;
    }
  }
}

function gameChecks(check) {
  const TICKS = 7000, EVERY = 100, tally = [], total = {};
  for (const [seed, fog] of [[11, false], [23, true]]) {
    const tag = `game seed ${seed}:`, rng = new Rng(seed), sums = [], seen = {};
    const start = () => {
      const w = headStart(seed, fog);
      for (const [team, m] of w.map.starts.entries()) {
        for (const type of ['fusionPlant', 'fusionPlant', 'sunfallSilo', 'parasol', 'bellJar']) {
          const { w: wide, h } = BUILDING_DEFS[type], at = placeNear(w, type, m.tx, m.ty, (x, y) => !w.plots.unitsOn(x, y, wide, h).length);
          const b = w.spawnBuilding(type, team, at.tx, at.ty);
          if (BUILDING_DEFS[type].loads) b.stock = team ? 2 : BUILDING_DEFS[type].loads.room;
        }
        const { x, y } = w.entities.find((u) => u.team === team && u.type === 'prime');
        for (const d of [30, -30]) w.spawnUnit('advancedBot', team, x + d, y + 30);
      }
      return w;
    };
    const w = start();
    let errors = 0;
    const bad = (msg) => { if (errors++ < 5) check(false, `${tag} ${msg} at tick ${w.tick}`); };
    const gift = (v) => { if (v.tick % 100 === 0) for (const e of v.econ) Object.assign(e, { alloy: Math.min(e.alloyMax, e.alloy + 700), power: Math.min(e.powerMax, e.power + 9000), isotope: Math.min(e.isotopeMax, e.isotope + 500) }); };
    while (w.tick < TICKS) {
      if (w.tick % 40 === 0) for (const team of [0, 1]) playOn(w, team, rng);
      gift(w);
      w.step();
      if (w.tick % EVERY === 0) sums.push(w.checksum());
      for (const e of w.events) seen[e.type] = (seen[e.type] ?? 0) + 1;
      for (const b of w.buildings) {
        const { loads } = BUILDING_DEFS[b.type];
        if (loads && !(b.stock >= 0 && b.stock <= loads.room && Number.isInteger(b.stock))) bad(`a ${b.type} has ${b.stock}`);
      }
      if (w.missiles.guards.some((g) => !w.missiles.list.some((m) => m.id === g.target && m.met))) bad('an interceptor is after nothing');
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
    check(seen.launch >= (seen.landed ?? 0) + (seen.intercepted ?? 0), `${tag} ${JSON.stringify(seen)}`);
    for (const k of ['launch', 'landed', 'intercepted', 'loaded']) total[k] = (total[k] ?? 0) + (seen[k] ?? 0);
    tally.push(`${seen.launch ?? 0} launched, ${seen.landed ?? 0} landed, ${seen.intercepted ?? 0} met, final ${sums.at(-1).toString(16)}`);
  }
  check(total.launch >= 4 && total.landed > 0 && total.intercepted > 0 && total.loaded > 4, `game: not much of it: ${JSON.stringify(total)}`);
  console.log(`game   ${tally.join('; ')}; replays agree`);
}

// --- The computer has to live with it: one on its Prime's head every 50 seconds, on real maps, and he walks out of it every time. ---
function opponentChecks(check) {
  const tally = [];
  for (const [level, seed] of [['normal', 4], ['hard', 2]]) {
    const w = new World({ seed, size: MAP_SIZES.small, startingForces: 'prime', victory: 'prime', fog: true }), [p] = w.map.starts, mind = new Opponent(w, 1, level);
    const at = placeNear(w, 'sunfallSilo', p.tx, p.ty), s = silo(w, 0, at.tx, at.ty, 3), prime = w.entities.find((u) => u.team === 1);
    s.hp = FOREVER;
    let hits = 0, hurt = 0, crash = '';
    while (w.tick < 8 * 60 * TICK_RATE && !w.over && !crash) {
      try {
        mind.think();
      } catch (e) {
        crash = String(e.stack).slice(0, 300);
      }
      if (w.tick % (50 * TICK_RATE) === 600) {
        s.stock = 1;
        launch(w, 0, [s.id], prime.x, prime.y);
      }
      const had = prime.hp;
      w.step();
      if (!events(w, 'landed').length) continue;
      hits++;
      if (prime.hp < had) hurt++;
    }
    check(!crash && !w.over && hits >= 8 && !hurt, `opponent: ${level}: ${crash || `${hits} landed, ${hurt} on its Prime${w.over ? ', and it lost' : ''}`}`);
    tally.push(`${level} under ${hits}`);
  }
  console.log(`foe    a Sunfall on its Prime every 50 s for 8 minutes: ${tally.join(', ')}, and never caught by one`);
}

// --- How long it takes. ---
function speedChecks(check) {
  const w = arena(HUGE), silos = [], TYPES = ['trooper', 'anvil', 'chatter', 'slab'];
  for (let k = 0; k < 12; k++) silos.push(silo(w, k % 2, k % 2 ? 180 : 6, 10 + k * 14));
  for (let k = 0; k < 10; k++) parasol(w, k % 2, k % 2 ? 150 : 36, 10 + k * 16, 2);
  for (let k = 0; k < 200; k++) tough(w, TYPES[k % 4], k % 2, 2600 + (k % 20) * 45, 2700 + Math.floor(k / 20) * 60);
  run(w, 20, broke);
  let total = 0, worst = 0, most = 0;
  for (let k = 0; k < 600; k++) {
    broke(w);
    if (k % 30 === 0) for (const b of silos) {
      b.stock = 3;
      launch(w, b.team, [b.id], b.team ? 1200 : 4900, b.y);
    }
    most = Math.max(most, w.missiles.list.length);
    const t = performance.now();
    w.step();
    const ms = performance.now() - t;
    total += ms;
    worst = Math.max(worst, ms);
  }
  check(most > 100 && total / 600 < 10, `speed: ${most} in the air, ${(total / 600).toFixed(2)} ms`);
  console.log(`perf   200 units fighting and up to ${most} Sunfalls in the air: ${(total / 600).toFixed(3)} ms/tick avg, worst tick ${worst.toFixed(1)}`);
}
