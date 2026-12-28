// Combat checks, run by headless.mjs. Most use a small hand-made map (flat, or
// flat with a ridge or a plateau) so that only the thing under test varies.

import { World } from '../game/src/sim/world.js';
import { MAP_SIZES, SEA_LEVEL, HEIGHT_SCALE, TILE, TICK_RATE } from '../game/src/sim/constants.js';
import { UNIT_DEFS, UNIT_TYPES, WEAPONS } from '../game/src/sim/defs.js';
import { angleDiff } from '../game/src/sim/fmath.js';
import { groundZ } from '../game/src/sim/map.js';
import { idle } from '../game/src/sim/common.js';

const EAST = 0, WEST = 32768;
export const FOREVER = 1e9; // hit points for a target that has to last

/** A hand-made map in generateMap's format. height(x, y) gives world units above sea at a tile; `has` adds deposits and so on. */
export function madeMap(size, height = () => 60, has = {}) {
  const N = size * size, heights = new Float64Array(N), slope = new Float32Array(N);
  for (let i = 0; i < N; i++) heights[i] = SEA_LEVEL + height(i % size, Math.floor(i / size)) / HEIGHT_SCALE;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = (X, Y) => (X < 0 || Y < 0 || X >= size || Y >= size ? heights[y * size + x] : heights[Y * size + X]);
      const v = heights[y * size + x];
      slope[y * size + x] = Math.max(...[at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)].map((o) => Math.abs(o - v))) * HEIGHT_SCALE / TILE;
    }
  }
  const W = size * TILE;
  return {
    seed: 0, size, W: size, H: size, tile: TILE, worldW: W, worldH: W, heights, slope, waterFraction: 0,
    starts: [{ x: 300, y: W / 2 }, { x: W - 300, y: W / 2 }], deposits: [], rifts: [], vents: [], wind: { min: 0, max: 0 }, ...has,
  };
}
export const FLAT = madeMap(64);
export const MID = 1024; // the middle of a 64-tile map
/** A ridge 120 units high across the middle, running north to south, six tiles wide. */
const RIDGE = madeMap(64, (x) => 40 + 120 * Math.max(0, 1 - Math.abs(x - 31.5) / 3.5));

export const arena = (map = FLAT, seed = 1) => new World({ seed, startingForces: false, map });
/** Something to shoot at: never dies, never shoots back, never goes after whoever is shooting. */
export function dummy(w, type, team, x, y, angle = WEST) {
  const u = w.spawnUnit(type, team, x, y, angle);
  u.hp = FOREVER;
  u.cool = FOREVER;
  u.hold = true;
  return u;
}
export const lost = (u) => FOREVER - u.hp;
export const run = (w, ticks, each = () => {}) => {
  for (let k = 0; k < ticks; k++) {
    w.step();
    each(w);
  }
};
const count = (w) => {
  const c = [0, 0];
  for (const u of w.entities) c[u.team]++;
  return c;
};

/** Idle units (those off answering fire too) go looking for the nearest enemy: enough of a mind to finish a battle. Team `first` orders first. */
export function hunt(w, first = 0) {
  for (const team of [first, 1 - first]) {
    const free = w.entities.filter((u) => u.team === team && idle(u));
    if (!free.length) continue;
    let best = null, bestD = Infinity;
    for (const f of w.entities) {
      if (f.team === team) continue;
      const d = (f.x - free[0].x) ** 2 + (f.y - free[0].y) ** 2;
      if (d < bestD) {
        bestD = d;
        best = f;
      }
    }
    if (best) w.submit({ type: 'attackMove', team, ids: free.map((u) => u.id), x: best.x, y: best.y });
  }
}

export function combatChecks(check) {
  // --- Hills stop straight shots; artillery goes over them. ---
  {
    // Aim cannon shells straight through the ridge.
    const w = arena(RIDGE);
    const gun = w.spawnUnit('anvil', 0, MID - 110, MID, EAST), foe = dummy(w, 'anvil', 1, MID + 110, MID);
    let through = 0, stopped = 0;
    w.combat.operate = () => {}; // only the shots fired here
    for (let k = 0; k < 40; k++) {
      w.combat.launch(gun, WEAPONS.cannon, k - 20, 220, foe.z + 10, 0);
      run(w, 1, () => w.events.forEach((e) => { if (e.type === 'hit') (e.what === 'ground' && e.x < MID ? stopped++ : through++); }));
    }
    run(w, 60, () => w.events.forEach((e) => { if (e.type === 'hit') (e.what === 'ground' && e.x < MID ? stopped++ : through++); }));
    check(stopped === 40 && through === 0 && lost(foe) === 0, `ridge: ${stopped}/40 cannon shells stopped by the near slope, ${through} got through`);

    // Left to itself, an Anvil doesn't waste shots on it, but does fire on flat ground.
    const shotsAt = (map) => {
      const v = arena(map);
      v.spawnUnit('anvil', 0, MID - 110, MID, EAST);
      const t = dummy(v, 'anvil', 1, MID + 110, MID);
      let n = 0;
      run(v, 200, () => { n += v.events.filter((e) => e.type === 'shot').length; });
      return [n, lost(t)];
    };
    const [blind, none] = shotsAt(RIDGE), [open, some] = shotsAt(FLAT);
    check(blind === 0 && none === 0, `ridge: an Anvil fired ${blind} shots at something behind a hill`);
    check(open >= 5 && some > 0, `flat: an Anvil in range fired only ${open} shots`);

    // Highball and Drumroll over the same ridge.
    const over = {};
    for (const type of ['highball', 'drumroll']) {
      const v = arena(RIDGE, 5), wp = UNIT_DEFS[type].weapon;
      const u = v.spawnUnit(type, 0, MID - 300, MID, EAST);
      const t = dummy(v, 'anvil', 1, MID + 300, MID);
      let hits = 0, worst = 0, peak = 0;
      run(v, 1200, () => {
        for (const p of v.shots) peak = Math.max(peak, p.z);
        for (const e of v.events) {
          if (e.type !== 'hit') continue;
          hits++;
          worst = Math.max(worst, Math.sqrt((e.x - t.x) ** 2 + (e.y - t.y) ** 2));
        }
      });
      const most = wp.arc.scatter * 600 + 14 + 3; // scatter, or the hull it met on the way down
      check(hits >= 10 && worst <= most, `ridge: ${type} shells strayed ${worst.toFixed(0)} units (${most.toFixed(0)} allowed), ${hits} landed`);
      check(peak > groundZ(RIDGE, MID, MID), `ridge: ${type} shells peaked at ${peak.toFixed(0)}, under the crest`);
      check(lost(t) > 0, `ridge: ${type} did no damage over the hill`);
      over[type] = `${hits} landed within ${worst.toFixed(0)}`;
      void u;
    }

    // Without scatter a lobbed shell lands where it was aimed, near or far, up or down.
    let off = 0, lobs = 0;
    const plateau = madeMap(64, (x) => (x < 32 ? 150 : 30));
    for (const map of [FLAT, plateau]) {
      for (const [x0, dir] of [[500, 1], [1500, -1]]) {
        for (const d of [200, 350, 500, 700, 900]) {
          const v = arena(map);
          const u = v.spawnUnit('highball', 0, x0, MID, dir > 0 ? EAST : WEST);
          const X = x0 + dir * d, Y = MID + d * 0.1;
          v.combat.lob(u, WEAPONS.howitzer, X, Y, groundZ(map, X, Y));
          let end = null;
          run(v, 400, () => { end ??= v.events.find((e) => e.type === 'hit') ?? null; });
          off = Math.max(off, end ? Math.sqrt((end.x - X) ** 2 + (end.y - Y) ** 2) : Infinity);
          lobs++;
        }
      }
    }
    check(off < 6, `arc: an unscattered shell landed ${off.toFixed(1)} units from its aim point`);
    console.log(`hills  40/40 cannon shells stopped by a ridge, none fired blind; over it, Highball ${over.highball}, ` +
      `Drumroll ${over.drumroll} units of the target (600 away); ${lobs} unscattered lobs within ${off.toFixed(1)}`);
  }

  // --- High ground reaches further, and shots lead what moves. ---
  {
    const step = madeMap(64, (x) => (x < 30 ? 160 : 40));
    const edge = 30 * TILE - 20;
    const reachFrom = (map, x, dir) => {
      let far = 0;
      for (let d = 100; d < 420; d += 2) {
        const w = arena(map);
        const u = w.spawnUnit('anvil', 0, x, MID, 0), t = w.spawnUnit('trooper', 1, x + dir * d, MID, 0);
        if (w.combat.canHit(u, UNIT_DEFS.anvil.weapon, t)) far = d;
      }
      return far;
    };
    const level = reachFrom(FLAT, edge, 1), high = reachFrom(step, edge, 1);
    const R = WEAPONS.cannon.range;
    check(Math.abs(level - R - 8) <= 4, `range: an Anvil on the flat reaches ${level}, expected about ${R + 8}`);
    check(high >= R * 1.15 && high <= R * 1.2 + 12, `range: an Anvil 120 units up reaches ${high}, expected about ${(R * 1.2).toFixed(0)}`);

    // A Gadfly drives past at full speed, side on, 200 away.
    const pass = (type) => {
      let shots = 0, hits = 0;
      for (let s = 1; s <= 12; s++) {
        const w = arena(FLAT, s);
        w.spawnUnit(type, 0, MID, MID, 49152);
        const g = dummy(w, 'gadfly', 1, MID - 150, MID - 200, EAST);
        w.submit({ type: 'move', team: 1, ids: [g.id], x: MID + 700, y: MID - 200 });
        run(w, 90, () => {
          for (const e of w.events) {
            if (e.type === 'shot' && e.id !== g.id && w.tick < 70) shots++;
            if (e.type === 'hit' && e.id === g.id) hits++;
          }
        });
      }
      return hits / shots;
    };
    const lead = { anvil: pass('anvil'), trooper: pass('trooper') };
    check(lead.anvil > 0.8 && lead.trooper > 0.8, `lead: hits on a passing Gadfly: Anvil ${(lead.anvil * 100).toFixed(0)}%, Trooper ${(lead.trooper * 100).toFixed(0)}%`);
    console.log(`aim    Anvil reaches ${level} on the flat, ${high} from 120 units up; hits on a Gadfly driving past: ` +
      `Anvil ${(lead.anvil * 100).toFixed(0)}%, Trooper ${(lead.trooper * 100).toFixed(0)}%`);
  }

  // --- Whose side: shots pass friends by; splash falls off, and spares friends unless you aimed it. ---
  {
    const w = arena();
    const gun = w.spawnUnit('anvil', 0, MID, MID, EAST);
    const friend = dummy(w, 'prime', 0, MID + 80, MID), foe = dummy(w, 'anvil', 1, MID + 200, MID);
    const beside = dummy(w, 'trooper', 0, MID + 200, MID + 21);
    run(w, 300);
    check(lost(foe) > 0 && lost(friend) === 0 && lost(beside) === 0,
      `friends: target lost ${lost(foe).toFixed(0)}, a friend in the way ${lost(friend).toFixed(0)}, one beside it ${lost(beside).toFixed(0)}`);
    void gun;

    const v = arena();
    v.combat.operate = () => {};
    const ring = [0, 15, 30, 45, 60].map((d) => dummy(v, 'trooper', 1, MID, MID + 8 + d));
    const pal = dummy(v, 'trooper', 0, MID - 30, MID);
    v.combat.buildHash(v.entities);
    v.combat.splash(MID, MID, 60, 100, 50, null, 0, null, 0);
    const got = ring.map((u) => u.dmgIn);
    check(got[0] === 100 && got[0] > got[1] && got[1] > got[2] && got[2] > got[3] && got[3] > 15 && got[4] === 0, `splash falloff: ${got.map((g) => g.toFixed(0)).join(', ')}`);
    check(pal.dmgIn === 0, 'splash: a weapon fired by a unit hurt its own side');
    v.combat.splash(MID, MID, 60, 100, 50, null, -1, null, 0);
    check(pal.dmgIn > 0, 'splash: a blast that spares nobody spared a friend');

    // Two units that kill each other in one tick both die, whichever comes first in the list.
    const d = arena(FLAT, 3);
    for (const [team, x, a] of [[0, MID - 60, EAST], [1, MID + 60, WEST]]) d.spawnUnit('anvil', team, x, MID, a).hp = 1;
    run(d, 40);
    check(d.entities.length === 0 && d.wrecks.length === 2, `same tick: ${d.entities.length} of two mutual kills survived`);

    // A dying Prime takes its neighbours with it, both sides, and can set off another.
    const p = arena();
    const doomed = p.spawnUnit('prime', 0, MID, MID), second = p.spawnUnit('prime', 1, MID + 100, MID);
    second.hp = 300;
    const near = [p.spawnUnit('trooper', 0, MID, MID + 60), p.spawnUnit('trooper', 1, MID, MID - 60), p.spawnUnit('trooper', 1, MID + 330, MID)];
    const safe = p.spawnUnit('trooper', 0, MID - 400, MID);
    p.combat.operate = () => {};
    doomed.dmgIn = 1e6;
    p.step();
    check(p.entities.length === 1 && p.entities[0] === safe, `blast: ${p.entities.length} left after two Primes went up, expected 1`);
    check(p.wrecks.length === 5 && p.wrecks.every((k) => k.alloy === UNIT_DEFS[k.type].wreck && k.alloy > 0), 'blast: wrecks missing, or without their Alloy');
    void near;
    console.log(`splash 100 damage at 0/15/30/45/60 units (radius 50): ${got.map((g) => g.toFixed(0)).join('/')}; ` +
      'friends spared by unit fire, not by blasts; mutual kills both die; Prime blast chains');
  }

  // --- Rotary: ramps up, overheats, vents, recovers. ---
  for (const type of ['chatter', 'riveter', 'drumroll', 'millstone']) {
    const wp = UNIT_DEFS[type].weapon, r = wp.rotary, full = 1 / wp.reload;
    const w = arena();
    const u = w.spawnUnit(type, 0, MID - 100, MID, EAST), foe = dummy(w, 'anvil', 1, MID + (wp.arc ? 200 : 60), MID);
    const shots = [], vents = [];
    let spinAtVent = 0, peakHeat = 0;
    run(w, 1000, () => {
      peakHeat = Math.max(peakHeat, u.heat);
      for (const e of w.events) {
        if (e.type === 'shot') shots.push(w.tick);
        if (e.type === 'vent') {
          vents.push(w.tick);
          spinAtVent = u.spin;
        }
      }
    });
    const t0 = shots[0];
    const between = (a, b) => shots.filter((t) => t > t0 + a * TICK_RATE && t <= t0 + b * TICK_RATE).length;
    // What the row promises: rounds fired by time t of a linear ramp from minRate to 1.
    const ramp = (t) => full * (t < r.spinUp ? r.minRate * t + ((1 - r.minRate) * t * t) / (2 * r.spinUp) : r.spinUp * (1 + r.minRate) / 2 + t - r.spinUp);
    const half = r.spinUp / 2;
    const early = between(0, half), late = between(half, r.spinUp), top = between(r.spinUp, r.spinUp + 2) / 2;
    check(Math.abs(early - ramp(half)) <= 1.5 && Math.abs(late - (ramp(r.spinUp) - ramp(half))) <= 1.5,
      `${type}: spinning up fired ${early} then ${late}, expected ${ramp(half).toFixed(1)} then ${(ramp(r.spinUp) - ramp(half)).toFixed(1)}`);
    check(Math.abs(top - full) <= Math.max(0.5, full * 0.05), `${type}: ${top.toFixed(1)} shots/s at full spin, expected ${full.toFixed(1)}`);
    const firstShots = between(-1, 0.999) / full;
    check(firstShots < 0.75, `${type}: ${(firstShots * 100).toFixed(0)}% of full rate in the first second, cold`);
    // Overheats after heatTime's worth of full-rate rounds, goes quiet for `vent`, then starts again.
    const burst = shots.filter((t) => t <= vents[0]).length;
    check(vents.length >= 2 && Math.abs(burst - full * r.heatTime) <= 1.5, `${type}: ${vents.length} vents, the first after ${burst} rounds (expected ${(full * r.heatTime).toFixed(0)})`);
    const next = shots.find((t) => t > vents[0]);
    const quiet = (next - vents[0]) / TICK_RATE;
    check(Math.abs(quiet - r.vent) <= 0.15, `${type}: quiet for ${quiet.toFixed(2)} s, expected ${r.vent}`);
    check(peakHeat <= 1, `${type}: heat went to ${peakHeat}`);
    // Out of targets: spin and heat run down to nothing.
    foe.dmgIn = 2 * FOREVER;
    w.step();
    const s0 = u.spin;
    let spinGone = 0, heatGone = 0;
    for (let k = 1; k <= 400; k++) {
      w.step();
      if (!spinGone && u.spin === 0) spinGone = k;
      if (!heatGone && u.heat === 0) heatGone = k;
    }
    check(spinGone > 0 && spinGone <= r.spinDown * TICK_RATE + 1 && heatGone > 0 && heatGone <= r.coolTime * TICK_RATE + 1,
      `${type}: idle spin gone after ${spinGone} ticks (from ${s0.toFixed(2)}), heat after ${heatGone}`);
    console.log(`rotary ${type.padEnd(8)} full rate ${full.toFixed(1)}/s: ${early} + ${late} rounds while spinning up (${r.spinUp} s), then ${top.toFixed(1)}/s; ` +
      `vents after ${burst} rounds (${((vents[0] - t0) / TICK_RATE).toFixed(1)} s, spin ${spinAtVent.toFixed(2)}) for ${quiet.toFixed(1)} s`);
  }

  // --- Single against rotary, face to face: who deals more, when. ---
  for (const [single, rotary, gap] of [['trooper', 'chatter', 120], ['anvil', 'riveter', 150], ['highball', 'drumroll', 500], ['slab', 'millstone', 180]]) {
    const N = 20;
    // Damage from what each fires in the first `seconds` after its first shot.
    const duel = (seconds) => {
      const sum = [0, 0];
      for (let s = 1; s <= N; s++) {
        const w = arena(FLAT, s * 17);
        const pair = [w.spawnUnit(s & 1 ? single : rotary, 0, MID - gap / 2, MID, EAST), w.spawnUnit(s & 1 ? rotary : single, 1, MID + gap / 2, MID, WEST)];
        for (const u of pair) u.hp = FOREVER;
        const began = [0, 0];
        run(w, seconds * TICK_RATE + 200, () => {
          for (const e of w.events) if (e.type === 'shot' && !began[e.id - 1]) began[e.id - 1] = w.tick;
          pair.forEach((u, i) => { if (began[i] && w.tick >= began[i] + seconds * TICK_RATE - 1) u.cool = FOREVER; });
        });
        for (const u of pair) sum[pair[1 - pair.indexOf(u)].type === single ? 0 : 1] += lost(u) / N;
      }
      return sum;
    };
    const quick = duel(1), long = duel(40);
    check(quick[0] > quick[1], `${single} v ${rotary}: first second ${quick[0].toFixed(0)} v ${quick[1].toFixed(0)}, the single barrel should win it`);
    check(long[1] > long[0] * 1.1, `${single} v ${rotary}: 40 s ${long[0].toFixed(0)} v ${long[1].toFixed(0)}, the rotary should win it`);
    console.log(`duel   ${single} v ${rotary} at ${gap}: first second ${quick[0].toFixed(0)} v ${quick[1].toFixed(0)} damage, 40 s ${long[0].toFixed(0)} v ${long[1].toFixed(0)}`);
  }

  orderChecks(check);
  battleChecks(check);
}

// --- Orders, turrets and the Surge Shot. ---
function orderChecks(check) {
  // Attack: chase something out of range, kill it, then carry on with the queue.
  {
    const w = arena();
    const u = w.spawnUnit('anvil', 0, 500, MID, EAST);
    const a = w.spawnUnit('highball', 1, 1100, MID, EAST), b = w.spawnUnit('highball', 1, 1100, 500, EAST);
    a.cool = b.cool = FOREVER;
    w.submit({ type: 'attack', team: 0, ids: [u.id], target: b.id });
    w.submit({ type: 'attack', team: 0, ids: [u.id], target: a.id, queue: true });
    w.submit({ type: 'move', team: 0, ids: [u.id], x: 500, y: 1500, queue: true });
    let firstDead = 0, closest = Infinity;
    run(w, 1500, () => {
      if (!w.byId.has(a.id) && w.byId.has(b.id)) firstDead ||= a.id;
      if (w.byId.has(b.id)) closest = Math.min(closest, Math.sqrt((u.x - b.x) ** 2 + (u.y - b.y) ** 2));
    });
    check(w.entities.length === 1 && firstDead === 0, `attack: ${w.entities.length - 1} targets left, or killed in the wrong order`);
    check(closest > 180 && closest < 270, `attack: came within ${closest.toFixed(0)} of its target, expected about ${WEAPONS.cannon.range}`);
    check(!u.orders.length && Math.abs(u.x - 500) < 40 && Math.abs(u.y - 1500) < 40, `attack: the queued move wasn't carried out (at ${u.x.toFixed(0)}, ${u.y.toFixed(0)})`);

    // Not at your own side, not at nothing; and malformed commands are refused.
    const v = arena();
    const x = v.spawnUnit('anvil', 0, 500, MID), y = v.spawnUnit('anvil', 0, 700, MID);
    v.submit({ type: 'attack', team: 0, ids: [x.id], target: y.id });
    v.submit({ type: 'attack', team: 0, ids: [x.id], target: 999 });
    v.submit({ type: 'surge', team: 0, ids: [x.id], x: 700, y: MID }); // no such gun
    run(v, 3);
    check(x.orders.length === 0, 'attack: accepted a friend, a missing unit, or a Surge Shot from an Anvil');
    const bad = [{ type: 'attack', team: 0, ids: [1] }, { type: 'attack', team: 0, ids: [1], target: -2 }, { type: 'attackMove', team: 0, ids: [1], x: NaN, y: 2 },
      { type: 'surge', team: 0, ids: [1], x: 1 }, { type: 'stop', team: 0, ids: [] }, { type: 'stop', team: -1, ids: [1] }, { type: 'explode', team: 0, ids: [1] }];
    check(bad.every((c) => v.submit(c) === false), 'commands: a malformed command was accepted');

    // Something nobody can walk to: a bot on a plateau too steep for vehicles.
    const mesa = arena(madeMap(64, (tx, ty) => (Math.abs(tx - 40) < 12 && Math.abs(ty - 32) < 12 ? 130 : 40)));
    const tank = mesa.spawnUnit('anvil', 0, 500, MID), bot = dummy(mesa, 'trooper', 1, 40.5 * TILE, MID);
    mesa.submit({ type: 'attack', team: 0, ids: [tank.id], target: bot.id });
    run(mesa, 900);
    check(!tank.orders.length && lost(bot) === 0, 'attack: an Anvil is still chasing something it can never reach');
  }

  // Attack-move stops to fight and then goes on; a plain move doesn't stop, but shoots if the gun allows.
  const trip = (type, kind, foeY) => {
    const w = arena();
    const u = w.spawnUnit(type, 0, 400, MID, EAST), foe = w.spawnUnit('anvil', 1, 1000, MID + foeY, EAST);
    foe.cool = FOREVER;
    foe.hold = true;
    w.submit({ type: kind, team: 0, ids: [u.id], x: 1600, y: MID });
    let stood = 0, shots = 0, arrived = 0;
    run(w, 1600, () => {
      if (u.orders.length && u.speed === 0 && w.tick > 5) stood++;
      if (!u.orders.length) arrived ||= w.tick;
      else shots += w.events.filter((e) => e.type === 'shot').length;
    });
    return { stood, shots, arrived, killed: !w.byId.has(foe.id), near: Math.abs(u.x - 1600) < 20 };
  };
  const am = trip('anvil', 'attackMove', 100), mv = trip('anvil', 'move', 100), tr = trip('trooper', 'move', 60), ho = trip('highball', 'move', 100);
  check(am.killed && am.stood > 60 && am.near, `attack-move: ${JSON.stringify(am)}`);
  check(!mv.killed && mv.shots > 0 && mv.stood === 0 && mv.near, `move: an Anvil should fire on the move without stopping: ${JSON.stringify(mv)}`);
  check(tr.shots > 0 && tr.stood === 0, `move: a Trooper should fire ahead of itself on the move: ${JSON.stringify(tr)}`);
  check(ho.shots === 0 && ho.near, `move: a Highball has to stand still to fire: ${JSON.stringify(ho)}`);

  // Stop: orders gone, standing still, still shooting back.
  {
    const w = arena();
    const u = w.spawnUnit('anvil', 0, 500, MID, EAST);
    w.submit({ type: 'attackMove', team: 0, ids: [u.id], x: 1500, y: MID });
    w.submit({ type: 'move', team: 0, ids: [u.id], x: 1500, y: 500, queue: true });
    run(w, 60);
    w.submit({ type: 'stop', team: 0, ids: [u.id] });
    run(w, 40);
    const x = u.x;
    const foe = dummy(w, 'anvil', 1, u.x - 150, MID + 60);
    run(w, 200);
    check(!u.orders.length && u.speed === 0 && Math.abs(u.x - x) < 1, 'stop: still going');
    check(lost(foe) > 0, 'stop: an idle Anvil ignored an enemy in range');
  }

  // Turrets: no faster than their turn rate, apart from the hull, and within their swing.
  {
    const armed = UNIT_TYPES.filter((type) => UNIT_DEFS[type].weapon);
    for (const type of armed) {
      const def = UNIT_DEFS[type], wp = def.weapon;
      const w = arena();
      const u = w.spawnUnit(type, 0, MID, MID, EAST);
      dummy(w, 'anvil', 1, MID - 10, MID + (wp.minRange > 350 ? 700 : wp.arc ? 400 : 150));
      let fastest = 0, widest = 0, hull = 0;
      run(w, 300, () => {
        // The turret holds its heading while the hull turns under it, unless the hull drags it round.
        const dragged = Math.abs(angleDiff(u.angle, u.prevTurret)) > wp.swingT;
        if (!dragged) fastest = Math.max(fastest, Math.abs(angleDiff(u.prevTurret, u.turret)));
        widest = Math.max(widest, Math.abs(angleDiff(u.angle, u.turret)));
        hull = Math.max(hull, Math.abs(angleDiff(EAST, u.angle)));
      });
      const allowed = Math.max(wp.turnT, def.special ? def.special.turnT : 0);
      check(fastest <= allowed, `turret: ${type} turned ${fastest} a tick, ${allowed} allowed`);
      check(widest <= wp.swingT, `turret: ${type} swung ${widest}, ${wp.swingT} allowed`);
      check(wp.swingT < 32768 ? (wp.swing < 90 ? hull > 0 : true) : hull === 0, `turret: ${type} hull turned ${hull}`);
      check(Math.abs(angleDiff(u.turret, 16384)) < 1500, `turret: ${type} never came to bear`);
    }
    check(armed.length === 16, `turret: expected 16 unit types with a gun, saw ${armed.length}`);
  }

  // Surge Shot: one shot when ordered, ahead of the current orders, then a long wait.
  {
    const w = arena();
    const p = w.spawnUnit('prime', 0, 500, MID, EAST);
    const foe = w.spawnUnit('anvil', 1, 1000, MID, EAST);
    const close = w.spawnUnit('trooper', 1, 1000, MID + 40, EAST), away = w.spawnUnit('trooper', 1, 1500, 300, EAST);
    foe.cool = close.cool = away.cool = FOREVER;
    w.submit({ type: 'move', team: 0, ids: [p.id], x: 500, y: 1500 });
    run(w, 10);
    w.submit({ type: 'surge', team: 0, ids: [p.id], x: foe.x, y: foe.y, target: foe.id });
    let fired = 0, at = 0;
    run(w, 200, () => w.events.forEach((e) => {
      if (e.type === 'shot' && e.weapon === 'surge') {
        fired++;
        at ||= w.tick;
      }
    }));
    check(fired === 1 && !w.byId.has(foe.id) && !w.byId.has(close.id) && w.byId.has(away.id), `surge: fired ${fired}, target ${w.byId.has(foe.id) ? 'alive' : 'dead'}`);
    check(p.orders.length === 1 && p.orders[0].kind === 'move', 'surge: the order it interrupted was lost');
    // Not ready: ignored. Queued: waits its turn, and for the charge.
    w.submit({ type: 'surge', team: 0, ids: [p.id], x: p.x + 100, y: p.y });
    run(w, 2);
    check(p.orders.length === 1 && p.charge > 0, 'surge: accepted while recharging');
    w.submit({ type: 'surge', team: 0, ids: [p.id], x: 700, y: 1500, queue: true });
    let second = 0;
    run(w, 900, () => w.events.forEach((e) => { if (e.type === 'shot' && e.weapon === 'surge') second ||= w.tick; }));
    const wait = (second - at) / TICK_RATE;
    check(second > 0 && wait >= WEAPONS.surge.cooldown && wait < WEAPONS.surge.cooldown + 10, `surge: again after ${wait.toFixed(1)} s, cooldown ${WEAPONS.surge.cooldown}`);
    check(!p.orders.length, 'surge: the queued shot never finished');
  }
  console.log(`orders attack chases and queues, attack-move stood ${(am.stood / TICK_RATE).toFixed(1)} s to win its fight, move fired ${mv.shots} on the go ` +
    '(Highball 0), stop, surge, turret limits');
}

// --- Whole battles: they end, nothing is left over, sides are even, and they replay. ---
function battleChecks(check) {
  const LIMIT = 12000;
  const battle = (seed) => {
    const w = new World({ seed, size: MAP_SIZES.small });
    const tag = `battle seed ${seed}:`;
    const inAir = new Set();
    let alive = new Set(w.entities.map((u) => u.id)), errors = 0, shots = 0, deaths = 0, most = 0;
    const bad = (msg) => { if (errors++ < 5) check(false, `${tag} ${msg} at tick ${w.tick}`); };
    const total = w.entities.length;
    let over = 0;
    while (w.tick < LIMIT) {
      if (!over && w.tick % 100 === 0) hunt(w);
      w.step();
      for (const e of w.events) {
        if (e.type === 'shot') {
          shots++;
          inAir.add(e.shot);
          if (!alive.has(e.id)) bad(`unit #${e.id} fired after it died`);
        } else if (e.type === 'hit') {
          if (!inAir.delete(e.shot)) bad(`shot #${e.shot} landed twice, or was never fired`);
          if (![e.x, e.y, e.z, e.f].every(Number.isFinite)) bad(`shot #${e.shot} landed at a bad place`);
        } else if (e.type === 'death') {
          deaths++;
          if (!alive.has(e.id)) bad(`#${e.id} died twice`);
        }
      }
      alive = new Set(w.entities.map((u) => u.id));
      if (inAir.size !== w.shots.length) bad(`${w.shots.length} shots in the air, ${inAir.size} expected`);
      if (w.byId.size !== w.entities.length || w.entities.length + deaths !== total || w.wrecks.length !== deaths) bad('unit, wreck and death counts disagree');
      for (const u of w.entities) {
        if (![u.x, u.y, u.z, u.hp, u.cool, u.spin, u.heat, u.speed].every(Number.isFinite) || !Number.isInteger(u.turret)) bad(`#${u.id} has a NaN`);
        if (u.dead || u.hp <= 0 || u.hp > UNIT_DEFS[u.type].hp || w.byId.get(u.id) !== u) bad(`#${u.id} should be gone, or has odd health ${u.hp}`);
      }
      for (const p of w.shots) if (![p.x, p.y, p.z, p.vx, p.vy, p.vz].every(Number.isFinite)) bad(`shot #${p.id} has a NaN`);
      most = Math.max(most, w.shots.length);
      const c = count(w);
      if (!over && (!c[0] || !c[1])) over = w.tick;
      if (over && w.tick > over + 300) break;
    }
    check(over > 0, `${tag} still going after ${LIMIT / TICK_RATE} s`);
    check(w.shots.length === 0, `${tag} ${w.shots.length} shots still in the air 15 s after it ended`);
    return { over, shots, deaths, most, winner: count(w)[0] ? 0 : 1 };
  };
  const res = [1, 2, 42, 1234, 31337, 99999].map(battle);
  console.log(`battle ${res.length} starting forces fought out on small maps: over in ${res.map((r) => (r.over / TICK_RATE).toFixed(0)).join('/')} s, ` +
    `${res.reduce((a, r) => a + r.shots, 0)} shots, ${res.reduce((a, r) => a + r.deaths, 0)} deaths, at most ${Math.max(...res.map((r) => r.most))} in the air, none left over`);

  // Fairness: identical forces, mirrored, on flat ground. Which side of the field
  // team 0 has, and whether it comes first in every list, vary separately.
  {
    const N = 200;
    const wins = { team0: 0, west: 0, listedFirst: 0 };
    let draws = 0, ticks = 0;
    const FORCE = [['prime', 0, 0], ['highball', -56, -36], ['drumroll', -56, 36], ['gadfly', 8, -110], ['gadfly', 8, 110], ['stovepipe', 32, -48],
      ['stovepipe', 32, 48], ['trooper', 72, -60], ['chatter', 72, 0], ['trooper', 72, 60], ['anvil', 118, -46], ['riveter', 118, 0], ['anvil', 118, 46]];
    for (let k = 0; k < N; k++) {
      const westTeam = k & 1, first = (k >> 1) & 1;
      const w = arena(FLAT, 1000 + k);
      for (const team of [first, 1 - first]) {
        const dir = team === westTeam ? 1 : -1; // west faces east, and the other is it turned round
        for (const [type, fwd, right] of FORCE) w.spawnUnit(type, team, MID + dir * (fwd - 420), MID + dir * right, dir > 0 ? EAST : WEST);
      }
      let c = count(w);
      while (c[0] && c[1] && w.tick < LIMIT) {
        if (w.tick % 60 === 0) hunt(w, first);
        w.step();
        c = count(w);
      }
      ticks += w.tick;
      if (!c[0] === !c[1]) {
        draws++;
        continue;
      }
      const winner = c[0] ? 0 : 1;
      if (winner === 0) wins.team0++;
      if (winner === westTeam) wins.west++;
      if (winner === first) wins.listedFirst++;
    }
    const n = N - draws, slack = 3 * Math.sqrt(n) / 2; // three standard deviations
    for (const [what, won] of Object.entries(wins)) {
      check(Math.abs(won - n / 2) <= slack, `fairness: ${what} won ${won} of ${n}, outside ${(n / 2 - slack).toFixed(0)}-${(n / 2 + slack).toFixed(0)}`);
    }
    check(draws < N / 10, `fairness: ${draws} of ${N} battles had no winner`);
    console.log(`fair   ${N} mirrored battles (13 a side, avg ${(ticks / N / TICK_RATE).toFixed(0)} s), ${draws} drawn: team 0 won ${wins.team0}, ` +
      `the west side ${wins.west}, the side listed first ${wins.listedFirst} (${(n / 2 - slack).toFixed(0)}-${(n / 2 + slack).toFixed(0)} is chance)`);
  }

  // Determinism: a second world fed the first one's log fights the same battle.
  {
    const SEED = 77, TICKS = 3000, EVERY = 50;
    const go = (w, feed) => {
      const sums = [];
      while (w.tick < TICKS) {
        feed(w);
        w.step();
        if (w.tick % EVERY === 0) sums.push(w.checksum());
      }
      return sums;
    };
    const A = new World({ seed: SEED, size: MAP_SIZES.small });
    const sumsA = go(A, (w) => {
      if (w.tick % 100 === 0) hunt(w);
      // Some of everything, on top of the hunting.
      const prime = w.entities.find((u) => u.type === 'prime' && u.team === 0), foe = w.entities.find((u) => u.team === 1);
      if (w.tick % 250 === 120 && prime && foe) w.submit({ type: 'surge', team: 0, ids: [prime.id], x: foe.x, y: foe.y, target: foe.id });
      if (w.tick % 300 === 170 && foe) w.submit({ type: 'attack', team: 0, ids: w.entities.filter((u) => u.type === 'anvil').map((u) => u.id), target: foe.id, queue: w.tick > 400 });
      if (w.tick === 700) w.submit({ type: 'stop', team: 1, ids: w.entities.map((u) => u.id) });
    });
    const log = JSON.parse(JSON.stringify(A.commandLog));
    const replay = (entries) => {
      const w = new World({ seed: SEED, size: MAP_SIZES.small });
      for (const e of entries) w.schedule(e.tick, e.cmd);
      return go(w, () => {});
    };
    const sumsB = replay(log);
    const diff = sumsA.findIndex((s, i) => s !== sumsB[i]);
    check(diff < 0, `battle replay diverged by tick ${(diff + 1) * EVERY}`);
    check(A.wrecks.length > 10, `battle replay: only ${A.wrecks.length} deaths, not much of a test`);
    const kinds = [...new Set(log.map((e) => e.cmd.type))].sort();
    check(kinds.length === 4, `battle replay: only covered ${kinds.join(', ')}`);
    // Control: one attack order fewer must show.
    const at = log.findIndex((e) => e.cmd.type === 'attack');
    const sumsC = replay(log.filter((_, i) => i !== at));
    check(sumsC[sumsC.length - 1] !== sumsA[sumsA.length - 1], 'battle replay: dropping an attack order changed nothing');
    console.log(`replay battle: ${log.length} commands (${kinds.join(', ')}), ${A.wrecks.length} deaths, ${sumsA.length} checksums over ${TICKS} ticks matched; final ${sumsA[sumsA.length - 1].toString(16)}`);
  }

  // Performance: 200 units that can't die, all firing. Reported, not gated.
  {
    const w = new World({ seed: 42, size: MAP_SIZES.medium, startingForces: false });
    const m = w.map, TYPES = ['trooper', 'anvil', 'chatter', 'riveter', 'stovepipe', 'trooper', 'gadfly', 'anvil', 'highball', 'drumroll'];
    const [s0, s1] = m.starts;
    let fx = s1.x - s0.x, fy = s1.y - s0.y;
    const len = Math.sqrt(fx * fx + fy * fy);
    fx /= len;
    fy /= len;
    for (const team of [0, 1]) {
      const dir = team ? -1 : 1;
      for (let k = 0, placed = 0; placed < 100 && k < 600; k++) {
        const type = TYPES[placed % 10], back = 90 + Math.floor(k / 20) * 32, lat = ((k % 20) - 9.5) * 32;
        const x = m.worldW / 2 + dir * (-fx * back - fy * lat), y = m.worldH / 2 + dir * (-fy * back + fx * lat);
        if (!w.grids[UNIT_DEFS[type].cls].okAt(x, y)) continue;
        w.spawnUnit(type, team, x, y, 0).hp = FOREVER;
        placed++;
      }
    }
    for (const t of [0, 1]) w.submit({ type: 'attackMove', team: t, ids: w.entities.filter((u) => u.team === t).map((u) => u.id), x: m.starts[1 - t].x, y: m.starts[1 - t].y });
    run(w, 100);
    let shots = 0, air = 0, worst = 0, win = 0;
    const TICKS = 1000, t0 = performance.now();
    let last = t0;
    for (let k = 1; k <= TICKS; k++) {
      w.step();
      shots += w.events.reduce((a, e) => a + (e.type === 'shot' ? 1 : 0), 0);
      air += w.shots.length;
      if (k % 100 === 0) {
        const now = performance.now();
        win = (now - last) / 100;
        worst = Math.max(worst, win);
        last = now;
      }
    }
    const ms = (performance.now() - t0) / TICKS;
    check(w.entities.length === 200, `perf: ${w.entities.length} units placed, expected 200`);
    check(shots > 5000, `perf: only ${shots} shots, the armies aren't fighting`);
    console.log(`perf   ${w.entities.length} units fighting (none allowed to die), ${(shots / TICKS * TICK_RATE).toFixed(0)} shots/s, ${(air / TICKS).toFixed(0)} in the air: ` +
      `${ms.toFixed(3)} ms/tick avg, worst 100-tick window ${worst.toFixed(3)}`);
  }
}
