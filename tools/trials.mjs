// What are units worth, and is a change to the opponent any good? Trials for balance and tuning; never uploaded.
//
//   node tools/trials.mjs table                          every unit against every other and the towers, equal Alloy on open ground:
//                                                        the table AGAINST in src/ai/levels.js
//     --alloy 2700 --rounds 8 --rows slab,millstone --cols limelight,turnstile
//   node tools/trials.mjs mix slab millstone             what Alloy in one type holds up against, of a mix of tech level 1: EDGE in src/ai/view.js
//     --alloy 7200 --against slab=0.5,millstone=0.5 --ratios 1,1.5,2     for giants, which cost more than all that by themselves
//   node tools/trials.mjs units hard hard                whole games: the damage each type did for its price, in Alloy's worth
//                                                        (hard:needle=3,volley=3 for both, to see enough of something they seldom make)
//   node tools/trials.mjs paired hard hard:heavy=2       the same seeds with side X as the first and then as the second: which games does it turn round?
//     --foe hard:masters=0                               who plays the other side (the first, if it's left out)
//     --size medium --seeds 1-30                         for both of those
//   --jobs 4                                             workers, 6 if left out. All of it runs at low priority
//
// Games between two alike go either way at the least change, so 30 of them show only a big difference.

import os from 'node:os';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { World } from '../game/src/sim/world.js';
import { Combat } from '../game/src/sim/combat.js';
import { TICK_RATE, TILE } from '../game/src/sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS } from '../game/src/sim/defs.js';
import { clock, median, playGame } from './match.mjs';
import { madeMap } from './combat-checks.mjs';

const MIX = { trooper: 0.3, anvil: 0.3, chatter: 0.15, stovepipe: 0.15, riveter: 0.1 }; // more or less what the opponent makes
const RATIOS = [1, 1.25, 1.5, 1.75, 2, 2.5];
const MIDDLE = 2048, LONGEST = 180 * TICK_RATE;
const PRIME_WORTH = 1500;
const defOf = (type) => UNIT_DEFS[type] ?? BUILDING_DEFS[type];
const priceOf = (type) => (type === 'prime' ? PRIME_WORTH : defOf(type).cost.alloy);

// --- One trial each, in a worker. ---

let field = null; // flat and open, made once

/** Two armies on open ground, { type: Alloy } each, at each other until one is gone. How much of the first is left, less how much of the second. */
function fight({ armies, seed }) {
  field ??= madeMap(128);
  const w = new World({ seed, startingForces: false, map: field }), side = seed % 2 ? 1 : -1;
  const far = Math.max(...armies.flatMap((a) => Object.keys(a)).map((t) => defOf(t).weapon.range)), gap = Math.max(420, 1.25 * far) / 2;
  const started = armies.map((army, team) => {
    const types = Object.entries(army).flatMap(([t, alloy]) => Array(Math.max(1, Math.round(alloy / priceOf(t)))).fill(t)), wide = Math.ceil(Math.sqrt(types.length * 2)), way = team ? -side : side;
    types.forEach((t, k) => {
      const step = UNIT_DEFS[t] ? Math.max(30, UNIT_DEFS[t].radius * 2 + 8) : 96;
      const x = MIDDLE + way * (gap + Math.floor(k / wide) * step), y = MIDDLE + ((k % wide) - (wide - 1) / 2) * step;
      if (UNIT_DEFS[t]) w.spawnUnit(t, team, x, y, way < 0 ? 0 : 32768);
      else w.spawnBuilding(t, team, Math.floor(x / TILE), Math.floor(y / TILE));
    });
    return types.reduce((sum, t) => sum + priceOf(t), 0);
  });
  const all = () => [...w.entities, ...w.buildings];
  while (w.tick < LONGEST && [0, 1].every((team) => all().some((o) => o.team === team))) {
    if (w.tick % TICK_RATE === 0) {
      for (const team of [0, 1]) {
        const free = w.entities.filter((u) => u.team === team && !u.orders.length && !u.target), foe = all().find((o) => o.team !== team);
        if (free.length) w.submit({ type: 'attackMove', team, ids: free.map((u) => u.id), x: foe.x, y: foe.y });
      }
    }
    for (const e of w.econ) e.power = e.powerMax;
    w.step();
  }
  const left = (team) => all().filter((o) => o.team === team).reduce((sum, o) => sum + priceOf(o.type) * (0.3 + (0.7 * o.hp) / defOf(o.type).hp), 0) / started[team];
  return left(0) - left(1);
}

/** Watch who hurts whom in the games to come: `tell(owner's id, victim, damage)`. The damage of a tick piles up in `dmgIn` before anybody is told. */
function watchDamage(tell) {
  const plain = Combat.prototype.noteHurt, seen = new WeakMap();
  Combat.prototype.noteHurt = function noteHurt(victim, owner) {
    const was = seen.get(victim), { tick } = this.world;
    tell(owner, victim, victim.dmgIn - (was?.tick === tick ? was.sum : 0));
    seen.set(victim, { tick, sum: victim.dmgIn });
    return plain.call(this, victim, owner);
  };
}

const book = { types: new Map(), rows: {} };
let watching = false;

/** A whole game, and what each type of either side spent and did. */
function game({ levels, seed, size, side }) {
  if (!watching) {
    watching = true;
    watchDamage((owner, victim, damage) => {
      const type = book.types.get(owner);
      if (type) book.rows[type].did += (Math.min(damage, Math.max(0, victim.hp)) / defOf(victim.type).hp) * priceOf(victim.type);
    });
  }
  book.types.clear();
  book.rows = {};
  const saw = { master: 0, yard: 0, heavy: 0, deep: 0, big: 0 }, known = new Set();
  const r = playGame({
    levels, seed, size,
    each(w) {
      for (const o of [...w.entities, ...w.buildings]) {
        if (known.has(o.id) || (o.kind === 'building' && o.built < 1)) continue;
        known.add(o.id);
        const def = defOf(o.type);
        if (def.weapon) {
          book.types.set(o.id, o.type);
          const row = (book.rows[o.type] ??= { made: 0, spent: 0, did: 0 });
          row.made++;
          row.spent += priceOf(o.type);
        }
        if (o.team !== side) continue;
        if (o.kind === 'unit' && def.builds?.some((t) => BUILDING_DEFS[t].tier > 1)) saw.master ||= w.tick;
        else if (o.type === 'heavyYard') saw.yard ||= w.tick;
        else if (o.type === 'deepExtractor') saw.deep++;
        else if (def.weapon?.siege) saw.big++;
        else if (BUILDING_DEFS.heavyYard.builds.includes(o.type)) saw.heavy++;
      }
    },
  });
  return { won: r.winner === side ? 1 : r.winner < 0 ? 0.5 : 0, tick: r.tick, saw, rows: book.rows };
}

if (!isMainThread) parentPort.on('message', ({ k, job }) => parentPort.postMessage({ k, result: job.armies ? fight(job) : game(job) }));

// --- Many of them. ---

function runAll(jobs, workers) {
  const out = new Array(jobs.length);
  let next = 0, left = jobs.length;
  return new Promise((done, fail) => {
    for (let n = 0; n < Math.min(workers, jobs.length); n++) {
      const worker = new Worker(fileURLToPath(import.meta.url));
      const feed = () => (next < jobs.length ? worker.postMessage({ k: next, job: jobs[next++] }) : worker.terminate());
      worker.on('message', ({ k, result }) => {
        out[k] = result;
        feed();
        if (--left === 0) done(out);
      });
      worker.on('error', fail);
      feed();
    }
  });
}

const mean = (list) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
const fixed = (v, n = 1) => (Math.abs(v) < 0.5 / 10 ** n ? 0 : v).toFixed(n);

async function main(args) {
  const [what, ...rest] = args, flags = {}, plain = [];
  for (let i = 0; i < rest.length; i++) {
    if (rest[i].startsWith('--')) flags[rest[i].slice(2)] = rest[++i];
    else plain.push(rest[i]);
  }
  const workers = Number(flags.jobs ?? 6), alloy = Number(flags.alloy ?? 2700), rounds = Number(flags.rounds ?? 8), size = flags.size ?? 'small';
  const [from, to = from] = (flags.seeds ?? '1-30').split('-').map(Number), seeds = Array.from({ length: to - from + 1 }, (_, k) => from + k);
  const fighters = Object.keys(UNIT_DEFS).filter((t) => UNIT_DEFS[t].weapon && !UNIT_DEFS[t].builds);
  const towers = Object.keys(BUILDING_DEFS).filter((t) => BUILDING_DEFS[t].weapon && !BUILDING_DEFS[t].weapon.siege);

  if (what === 'table') {
    const rows = flags.rows?.split(',') ?? fighters, cols = flags.cols?.split(',') ?? [...fighters, ...towers], jobs = [];
    for (const a of rows) for (const b of cols) if (a !== b) for (let r = 1; r <= rounds; r++) jobs.push({ armies: [{ [a]: alloy }, { [b]: alloy }], seed: r });
    const out = await runAll(jobs, workers);
    console.log(`${alloy} Alloy a side, ${rounds} fights each: what's left of the row's, less what's left of the column's`);
    console.log(''.padEnd(11) + cols.map((c) => c.slice(0, 8).padStart(9)).join(''));
    let k = 0;
    for (const a of rows) console.log(a.padEnd(11) + cols.map((b) => (a === b ? '.' : fixed(mean(out.slice(k, k += rounds)))).padStart(9)).join(''));
  } else if (what === 'mix') {
    const jobs = [], ratios = flags.ratios?.split(',').map(Number) ?? RATIOS, mix = flags.against ? Object.fromEntries(flags.against.split(',').map((s) => s.split('=')).map(([t, n]) => [t, Number(n ?? 1)])) : MIX;
    for (const t of plain) for (const ratio of ratios) for (let r = 1; r <= rounds; r++) jobs.push({ armies: [{ [t]: alloy }, Object.fromEntries(Object.entries(mix).map(([m, share]) => [m, share * ratio * alloy]))], seed: r });
    const out = await runAll(jobs, workers);
    console.log(`${alloy} Alloy in one type against so many times as much in ${flags.against ?? 'a mix of tech level 1'}, ${rounds} fights each. Where it goes from + to - is what it's worth`);
    console.log(''.padEnd(13) + ratios.map((r) => `x${r}`.padStart(7)).join(''));
    let k = 0;
    for (const t of plain) console.log(t.padEnd(13) + ratios.map(() => fixed(mean(out.slice(k, k += rounds)), 2).padStart(7)).join(''));
  } else if (what === 'units') {
    const [a = 'hard', b = a] = plain, out = await runAll(seeds.map((seed) => ({ seed, size, side: seed % 2 ? 0 : 1, levels: seed % 2 ? [a, b] : [b, a] })), workers), sum = {};
    for (const { rows } of out) {
      for (const [type, row] of Object.entries(rows)) {
        const s = (sum[type] ??= { made: 0, spent: 0, did: 0 });
        for (const key in s) s[key] += row[key];
      }
    }
    console.log(`${seeds.length} games of ${a} against ${b} on ${size} maps, both sides together. Damage in Alloy's worth, for each Alloy the type cost`);
    for (const [type, s] of Object.entries(sum).sort((p, q) => q[1].did / q[1].spent - p[1].did / p[1].spent)) console.log(`  ${type.padEnd(12)} ${fixed(s.did / s.spent, 2).padStart(5)}   ${String(s.made).padStart(5)} made for ${s.spent}`);
  } else if (what === 'paired') {
    const [a = 'hard', b] = plain, foe = flags.foe ?? a;
    if (!b) throw new Error('Two levels to compare, please');
    const jobs = [a, b].flatMap((level) => seeds.map((seed) => ({ seed, size, side: seed % 2 ? 0 : 1, levels: seed % 2 ? [level, foe] : [foe, level] })));
    const out = await runAll(jobs, workers), first = out.slice(0, seeds.length), second = out.slice(seeds.length);
    const other = second.filter((r, k) => r.won !== first[k].won || r.tick !== first[k].tick), up = second.filter((r, k) => r.won > first[k].won).length, down = second.filter((r, k) => r.won < first[k].won).length;
    console.log(`${seeds.length} seeds on ${size} maps against ${foe}: ${a} won ${mean(first.map((r) => r.won)) * seeds.length}, ${b} won ${mean(second.map((r) => r.won)) * seeds.length}`);
    console.log(`  ${other.length} games went another way: ${up} for the better, ${down} for the worse; median length ${clock(median(first.map((r) => r.tick)))}, then ${clock(median(second.map((r) => r.tick)))}`);
    for (const [level, list] of [[a, first], [b, second]]) {
      const did = list.filter((r) => r.saw.master), of = (key) => fixed(mean(did.map((r) => r.saw[key])));
      console.log(`  ${level}: tech level 2 in ${did.length}${did.length ? `, from ${clock(median(did.map((r) => r.saw.master)))}; ${of('heavy')} heavy vehicles, ${of('deep')} Deep Extractors, ${of('big')} big guns in each` : ''}`);
    }
  } else throw new Error('table, mix, units or paired: see the top of tools/trials.mjs');
}

if (isMainThread) {
  os.setPriority(0, os.constants.priority.PRIORITY_LOW);
  await main(process.argv.slice(2));
}
