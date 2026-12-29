// Headless checks: runs the simulation in Node, no browser.
//   node tools/headless.mjs            everything but the opponent
//   node tools/headless.mjs combat     only the combat checks (combat-checks.mjs)
//   node tools/headless.mjs base       only the base-building checks (base-checks.mjs)
//   node tools/headless.mjs t1         only the rest of T1: answering fire, guns on Power, builders and so on (t1-checks.mjs)
//   node tools/headless.mjs t2         only tech level 2: Advanced Builders, Deep Extractors, orders for turrets, the big guns (t2-checks.mjs)
//   node tools/headless.mjs fog        only the fog of war: sight, radar, jamming, what's remembered, and the Needle, Volley and Murk (fog-checks.mjs)
//   node tools/headless.mjs rift       only Isotope: Rift vents, what makes and stores it, the Crucible and its giants (rift-checks.mjs)
//   node tools/headless.mjs t3         only the end of a long game: Skybreaker, Skywheel, Groundswell and the Bell Jar (t3-checks.mjs)
//   node tools/headless.mjs sun        only the Sunfall Silo and the Parasol (missile-checks.mjs)
//   node tools/headless.mjs wrecks     only wrecks: reclaim and salvage (wreck-checks.mjs)
//   node tools/headless.mjs end        only how a game ends, and what it starts with (end-checks.mjs)
//   node tools/headless.mjs save       only saving a game and taking it up again (save-checks.mjs)
//   node tools/headless.mjs move       only the rest: maps, trig, movement, the idle world
//   node tools/headless.mjs ai         only the computer opponent (ai-checks.mjs): whole games, about a minute with six workers
// The parts share nothing, so they can run side by side; `ai` is best left to itself.
// Exits 1 if any check fails.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateMap, mapChecksum, heightAt, tileIndexAt } from '../game/src/sim/map.js';
import { World } from '../game/src/sim/world.js';
import { MAP_SIZES, SEA_LEVEL, TILE } from '../game/src/sim/constants.js';
import { MOVE_CLASSES, CLASS_NAMES, UNIT_DEFS } from '../game/src/sim/defs.js';
import { buildClassGrids } from '../game/src/sim/grid.js';
import { FlowField } from '../game/src/sim/flowfield.js';
import * as F from '../game/src/sim/fmath.js';
import { combatChecks } from './combat-checks.mjs';
import { baseChecks } from './base-checks.mjs';
import { t1Checks } from './t1-checks.mjs';
import { t2Checks } from './t2-checks.mjs';
import { fogChecks } from './fog-checks.mjs';
import { riftChecks } from './rift-checks.mjs';
import { t3Checks } from './t3-checks.mjs';
import { missileChecks } from './missile-checks.mjs';
import { wreckChecks } from './wreck-checks.mjs';
import { endChecks } from './end-checks.mjs';
import { saveChecks } from './save-checks.mjs';

let failures = 0;
const check = (ok, msg) => {
  if (!ok) {
    failures++;
    console.log(`  FAIL ${msg}`);
  }
  return ok;
};

const finish = () => {
  console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
  process.exit(failures ? 1 : 0);
};
const PARTS = { combat: combatChecks, base: baseChecks, t1: t1Checks, t2: t2Checks, fog: fogChecks, rift: riftChecks, t3: t3Checks, sun: missileChecks, wrecks: wreckChecks, end: endChecks, save: saveChecks };
if (process.argv[2] === 'ai') {
  const { aiChecks } = await import('./ai-checks.mjs');
  await aiChecks(check);
  finish();
}
if (PARTS[process.argv[2]]) {
  PARTS[process.argv[2]](check);
  finish();
}

const SEEDS = [1, 2, 3, 42, 1234, 99999, 31337, 4000000000];

// --- The sim's own rules, and the opponent's: nothing engine-dependent under src/sim/ and src/ai/. ---
{
  const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'game', 'src');
  const files = ['sim', 'ai'].flatMap((d) => fs.readdirSync(path.join(src, d)).filter((f) => f.endsWith('.js')).map((f) => `${d}/${f}`));
  const banned = /Math\.(random|sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|pow|log|log1p|log2|log10|hypot|cbrt)\b|\*\*|\bperformance\.|\bDate\b|\bdocument\b|\bwindow\b/g;
  for (const f of files) {
    const code = fs.readFileSync(path.join(src, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    const hits = code.match(banned);
    check(!hits, `${f} uses ${[...new Set(hits ?? [])].join(', ')}`);
  }
  console.log(`rules  ${files.length} sim and opponent files scanned for engine-dependent Math, clocks and DOM`);
}

// --- Deterministic trig: accurate, and the table is the one we expect. ---
{
  let sinErr = 0;
  for (let a = 0; a < F.TURN; a++) {
    const r = a * F.RAD_PER_ANGLE;
    sinErr = Math.max(sinErr, Math.abs(F.sin(a) - Math.sin(r)), Math.abs(F.cos(a) - Math.cos(r)));
  }
  let atanOff = 0;
  for (let i = 0; i < 100000; i++) {
    const x = ((i * 7919) % 2001) - 1000, y = ((i * 104729) % 1999) - 999.5;
    const want = Math.round(Math.atan2(y, x) / F.RAD_PER_ANGLE) & F.ANGLE_MASK;
    atanOff = Math.max(atanOff, Math.abs(F.angleDiff(want, F.atan2(y, x))));
  }
  const fp = F.tableFingerprint();
  check(sinErr < 1e-14, `fmath sin/cos off by ${sinErr}`);
  check(atanOff <= 1, `fmath atan2 off by ${atanOff} units`);
  check(F.sin(-1) === -F.sin(1) && F.cos(F.HALF_TURN) === -1 && F.atan2(0, -5) === F.HALF_TURN, 'fmath edge cases');
  check(fp === 0x6b0e6b93, `fmath sine table fingerprint ${fp.toString(16)} changed`);
  console.log(`fmath  sin/cos max error ${sinErr.toExponential(1)}, atan2 within ${atanOff} unit, table ${fp.toString(16)}`);
}

// --- Maps, and whether every movement class can get from start to start. ---
for (const [sizeName, size] of Object.entries(MAP_SIZES)) {
  let ms = 0, gridMs = 0, fieldMs = 0, fields = 0;
  const sums = new Set();
  const counts = { rifts: [], vents: [], deposits: [] };
  const linked = Object.fromEntries(CLASS_NAMES.map((c) => [c, 0]));
  for (const seed of SEEDS) {
    const t = performance.now();
    const m = generateMap({ seed, size });
    ms += performance.now() - t;
    const tag = `${sizeName} seed ${seed}:`;
    const N = m.W * m.H;

    let asym = 0, water = 0;
    for (let i = 0; i < N; i++) {
      if (m.heights[i] !== m.heights[N - 1 - i]) asym++;
      if (m.heights[i] < SEA_LEVEL) water++;
    }
    check(asym === 0, `${tag} ${asym} tiles break the 180° symmetry`);
    check(water / N > 0.03 && water / N < 0.22, `${tag} water ${(100 * water / N).toFixed(1)}% out of range`);

    const sum = mapChecksum(m);
    check(mapChecksum(generateMap({ seed, size })) === sum, `${tag} same seed gave a different map`);
    sums.add(sum);

    // Starts: dry, flat ground with room for a base.
    for (const s of m.starts) {
      check(heightAt(m, s.x, s.y) > SEA_LEVEL + 0.05, `${tag} start is not on dry land`);
      let maxSlope = 0;
      for (let dy = -5; dy <= 5; dy++) {
        for (let dx = -5; dx <= 5; dx++) {
          if (dx * dx + dy * dy > 25) continue;
          const ti = tileIndexAt(m, s.x + dx * m.tile, s.y + dy * m.tile);
          if (ti >= 0) maxSlope = Math.max(maxSlope, m.slope[ti]);
        }
      }
      check(maxSlope < 0.1, `${tag} start area too steep (slope ${maxSlope.toFixed(2)})`);
    }

    // Features: on land, buildable, and every one has its mirror.
    const mirrored = (list, p) => list.some((q) => Math.abs(q.x - (m.worldW - p.x)) < 1e-6 && Math.abs(q.y - (m.worldH - p.y)) < 1e-6);
    for (const [name, list] of [['deposit', m.deposits], ['rift', m.rifts], ['vent', m.vents]]) {
      for (const p of list) {
        check(heightAt(m, p.x, p.y) > SEA_LEVEL, `${tag} ${name} at ${p.x},${p.y} is under water`);
        check(m.slope[tileIndexAt(m, p.x, p.y)] < 0.35, `${tag} ${name} at ${p.x},${p.y} sits on a slope`);
        check(mirrored(list, p), `${tag} ${name} at ${p.x},${p.y} has no mirror`);
      }
    }
    check(m.deposits.length >= 8, `${tag} only ${m.deposits.length} deposits`);
    check(m.rifts.length >= 1, `${tag} no rift vents`);
    counts.rifts.push(m.rifts.length);
    counts.vents.push(m.vents.length);
    counts.deposits.push(m.deposits.length);

    // Every movement class can get from one start to the other: same region,
    // and a flow field from one start reaches the other.
    const tg = performance.now();
    const grids = buildClassGrids(m);
    gridMs += performance.now() - tg;
    const [a, b] = m.starts.map((s) => s.ty * m.W + s.tx);
    for (const cls of CLASS_NAMES) {
      const g = grids[cls];
      const tf = performance.now();
      const field = new FlowField(g, b);
      fieldMs += performance.now() - tf;
      fields++;
      const ok = g.comp[a] >= 0 && g.comp[a] === g.comp[b] && field.reachable(a);
      if (check(ok, `${tag} starts not connected for ${cls}`)) linked[cls]++;
    }
  }
  check(sums.size === SEEDS.length, `${sizeName}: different seeds gave identical maps`);
  console.log(`${sizeName.padEnd(6)} ${SEEDS.length} maps, avg ${(ms / SEEDS.length).toFixed(0)} ms each; ` +
    `deposits ${counts.deposits.join('/')}, rifts ${counts.rifts.join('/')}, vents ${counts.vents.join('/')}`);
  console.log(`       starts linked: ${CLASS_NAMES.map((c) => `${c} ${linked[c]}/${SEEDS.length}`).join(', ')}; ` +
    `class grids ${(gridMs / SEEDS.length).toFixed(1)} ms, flow field ${(fieldMs / fields).toFixed(1)} ms`);
}

// --- Movement: both sides cross the map to the other start. ---
// These runs are about walking, so the guns are cold (combat: false): the two
// squads meet halfway, and would otherwise fight instead of arriving.

// Passability and distances computed here, independently of grid.js.
function testPassable(m, cls) {
  const p = new Uint8Array(m.W * m.H);
  for (let i = 0; i < p.length; i++) p[i] = m.heights[i] >= SEA_LEVEL && m.slope[i] <= MOVE_CLASSES[cls].maxSlope ? 1 : 0;
  return p;
}
function testBfs(m, pass, goal) {
  const { W, H } = m;
  const dist = new Int32Array(W * H).fill(-1);
  const q = new Int32Array(W * H);
  let qh = 0, qt = 0;
  dist[goal] = 0;
  q[qt++] = goal;
  const ok = (x, y) => x >= 0 && y >= 0 && x < W && y < H && pass[y * W + x] === 1;
  while (qh < qt) {
    const i = q[qh++], x = i % W, y = (i - x) / W;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if ((!dx && !dy) || !ok(x + dx, y + dy)) continue;
        if (dx && dy && (!ok(x + dx, y) || !ok(x, y + dy))) continue;
        const j = (y + dy) * W + x + dx;
        if (dist[j] >= 0) continue;
        dist[j] = dist[i] + 1;
        q[qt++] = j;
      }
    }
  }
  return dist;
}

/** Order team 0 to team 1's start and back the other way; watch every unit every tick. */
function crossing(seed, limitSeconds) {
  const w = new World({ seed, size: MAP_SIZES.medium, combat: false });
  const m = w.map, starts = m.starts;
  const tag = `cross seed ${seed}:`;
  const pass = Object.fromEntries(CLASS_NAMES.map((c) => [c, testPassable(m, c)]));
  const bfs = starts.map((s) => Object.fromEntries(CLASS_NAMES.map((c) => [c, testBfs(m, pass[c], s.ty * m.W + s.tx)])));
  for (const team of [0, 1]) {
    const goal = starts[1 - team];
    w.submit({ type: 'move', team, ids: w.entities.filter((u) => u.team === team).map((u) => u.id), x: goal.x, y: goal.y });
  }
  for (const u of w.entities) {
    check(pass[UNIT_DEFS[u.type].cls][tileIndexAt(m, u.x, u.y)], `${tag} ${u.type} #${u.id} starts on an impassable tile`);
  }
  const watch = new Map(w.entities.map((u) => [u.id, { bestBfs: Infinity, bestD: Infinity, slot: null, last: 0, done: -1, stuck: false }]));
  let errors = 0;
  const limit = limitSeconds * 20;
  while (w.tick < limit) {
    w.step();
    let moving = 0;
    for (const u of w.entities) {
      const s = watch.get(u.id), cls = UNIT_DEFS[u.type].cls;
      if (!Number.isFinite(u.x) || !Number.isFinite(u.y) || !Number.isInteger(u.angle) || !Number.isFinite(u.speed)) {
        if (errors++ < 5) check(false, `${tag} ${u.type} #${u.id} has a bad position or speed at tick ${w.tick}`);
        continue;
      }
      const t = tileIndexAt(m, u.x, u.y);
      if (t < 0 || !pass[cls][t]) {
        if (errors++ < 5) check(false, `${tag} ${u.type} #${u.id} on impassable tile at ${u.x.toFixed(1)},${u.y.toFixed(1)}, tick ${w.tick}`);
      }
      if (!u.orders.length) {
        if (s.done < 0) s.done = w.tick;
        continue;
      }
      s.done = -1;
      moving++;
      // Progress: closer by path (independent BFS), or closer to its slot.
      const o = u.orders[0];
      if (s.slot !== o) {
        s.slot = o;
        s.bestD = Infinity;
      }
      const bd = t >= 0 ? bfs[1 - u.team][cls][t] : -1;
      const d = Math.sqrt((o.x - u.x) ** 2 + (o.y - u.y) ** 2);
      if ((bd >= 0 && bd < s.bestBfs) || d < s.bestD - 8) s.last = w.tick;
      if (bd >= 0) s.bestBfs = Math.min(s.bestBfs, bd);
      s.bestD = Math.min(s.bestD, d);
      if (!s.stuck && w.tick - s.last > 200) {
        s.stuck = true;
        check(false, `${tag} ${u.type} #${u.id} made no progress for 10 s at ${u.x.toFixed(0)},${u.y.toFixed(0)} (tick ${w.tick})`);
      }
    }
    if (!moving) break;
  }
  let lastArrival = 0, maxDist = 0;
  for (const u of w.entities) {
    const s = watch.get(u.id), goal = starts[1 - u.team];
    const dist = Math.sqrt((u.x - goal.x) ** 2 + (u.y - goal.y) ** 2) / TILE;
    maxDist = Math.max(maxDist, dist);
    check(s.done >= 0, `${tag} ${u.type} #${u.id} still under way after ${limitSeconds} s`);
    check(dist <= 5, `${tag} ${u.type} #${u.id} stopped ${dist.toFixed(1)} tiles from its goal`);
    lastArrival = Math.max(lastArrival, s.done);
  }
  console.log(`cross  medium seed ${seed}: ${w.entities.length} units, last arrived at ${(lastArrival / 20).toFixed(1)} s, ` +
    `all within ${maxDist.toFixed(1)} tiles of the goal, ${w.fields.built} flow fields`);
}
// The slowest unit is the Drumroll at 47 u/s; seed 2 is the long way round (the Prime needs 136 s at 54).
for (const seed of [1, 2, 42, 1234, 31337]) crossing(seed, 260);

// --- Walls: a crowd ordered into the sea piles up on the shore, and a unit
//     driven straight at a cliff slides along it. Nobody ends up in the water. ---
{
  const w = new World({ seed: 42, size: MAP_SIZES.medium, combat: false });
  const m = w.map, s = m.starts[0];
  const pass = Object.fromEntries(CLASS_NAMES.map((c) => [c, testPassable(m, c)]));
  // The water tile nearest team 0's start.
  let sea = -1, best = Infinity;
  for (let i = 0; i < m.W * m.H; i++) {
    if (m.heights[i] >= SEA_LEVEL) continue;
    const dx = ((i % m.W) + 0.5) * TILE - s.x, dy = (Math.floor(i / m.W) + 0.5) * TILE - s.y;
    if (dx * dx + dy * dy < best) {
      best = dx * dx + dy * dy;
      sea = i;
    }
  }
  const types = ['trooper', 'anvil', 'gadfly'];
  for (let k = 0; k < 30; k++) w.spawnUnit(types[k % 3], 0, s.x - 100 + (k % 6) * 30, s.y + 150 + Math.floor(k / 6) * 30, 0);
  const sx = ((sea % m.W) + 0.5) * TILE, sy = (Math.floor(sea / m.W) + 0.5) * TILE;
  w.submit({ type: 'move', team: 0, ids: w.entities.filter((u) => u.team === 0).map((u) => u.id), x: sx, y: sy });
  let wet = 0;
  for (let k = 0; k < 1200; k++) {
    w.step();
    for (const u of w.entities) if (!pass[UNIT_DEFS[u.type].cls][tileIndexAt(m, u.x, u.y)]) wet++;
  }
  const near = w.entities.filter((u) => u.team === 0 && Math.sqrt((u.x - sx) ** 2 + (u.y - sy) ** 2) < 8 * TILE).length;
  check(wet === 0, `shore: ${wet} unit-ticks on impassable tiles`);
  check(near >= 30, `shore: only ${near} units reached the shore`);

  // Drive an Anvil straight at the first impassable tile east of a passable one, 200 ticks.
  const g = w.grids.vehicle;
  const spots = [];
  for (let i = m.W; i < m.W * (m.H - 1); i++) {
    if (i % m.W < m.W - 2 && pass.vehicle[i] && !pass.vehicle[i + 1]) spots.push(i);
  }
  let slid = 0, into = 0, tries = 0;
  for (let k = 0; k < spots.length; k += Math.max(1, Math.floor(spots.length / 40))) {
    const i = spots[k];
    tries++;
    const u = w.spawnUnit('anvil', 1, ((i % m.W) + 0.5) * TILE, (Math.floor(i / m.W) + 0.5) * TILE, 0);
    const y0 = u.y;
    for (let k = 0; k < 200; k++) {
      w.mover.moveBy(u, g, 3, 1, 8); // mostly into the wall, a little along it
      if (!pass.vehicle[tileIndexAt(m, u.x, u.y)]) into++;
    }
    if (u.y > y0 + 1) slid++;
  }
  check(tries > 10 && into === 0, `walls: ${into} steps onto impassable tiles in ${tries} pushes at a wall`);
  console.log(`walls  30 units ordered into the sea: ${near} on the shore, ${wet} wet unit-ticks; ` +
    `${tries} anvils driven at walls: ${into} entered, ${slid} slid along`);
}

// --- Determinism: a second world replays the first one's command log. ---
{
  const SEED = 42;
  const A = new World({ seed: SEED, size: MAP_SIZES.medium });
  const m = A.map, [s0, s1] = m.starts;
  const team = (t, type) => A.entities.filter((u) => u.team === t && (!type || u.type === type)).map((u) => u.id);
  let water = 0;
  while (m.heights[water] >= SEA_LEVEL) water++;
  const cx = m.worldW / 2, cy = m.worldH / 2;
  const script = {
    0: [{ type: 'move', team: 0, ids: team(0), x: cx, y: cy }, { type: 'move', team: 1, ids: team(1), x: s0.x, y: s0.y }],
    240: [{ type: 'move', team: 0, ids: team(0, 'trooper'), x: s1.x, y: s1.y }],
    250: [{ type: 'move', team: 0, ids: team(0, 'trooper'), x: cx + 400, y: cy - 300, queue: true }],
    400: [
      { type: 'move', team: 1, ids: team(1, 'gadfly'), x: cx, y: cy + 500 },
      { type: 'move', team: 1, ids: team(1, 'gadfly'), x: cx - 600, y: cy, queue: true },
      { type: 'move', team: 1, ids: team(1, 'gadfly'), x: s1.x, y: s1.y, queue: true },
    ],
    600: [{ type: 'move', team: 0, ids: team(0, 'anvil'), x: ((water % m.W) + 0.5) * TILE, y: (Math.floor(water / m.W) + 0.5) * TILE }],
    800: [{ type: 'move', team: 0, ids: team(1), x: cx, y: cy }], // not your units: ignored
  };
  const TICKS = 1600, EVERY = 100;
  const run = (w, feed) => {
    const sums = [];
    while (w.tick < TICKS) {
      feed(w);
      w.step();
      if (w.tick % EVERY === 0) sums.push(w.checksum());
    }
    return sums;
  };
  const sumsA = run(A, (w) => (script[w.tick] ?? []).forEach((c) => w.submit(c)));
  const log = JSON.parse(JSON.stringify(A.commandLog)); // commands are plain data
  const B = new World({ seed: SEED, size: MAP_SIZES.medium });
  for (const e of log) B.schedule(e.tick, e.cmd);
  const sumsB = run(B, () => {});
  const firstDiff = sumsA.findIndex((s, i) => s !== sumsB[i]);
  check(firstDiff < 0, `replay diverged at tick ${(firstDiff + 1) * EVERY}`);
  // Control: the checksum must notice a missing command.
  const C = new World({ seed: SEED, size: MAP_SIZES.medium });
  for (const e of log.filter((e) => e.tick !== 401)) C.schedule(e.tick, e.cmd);
  const sumsC = run(C, () => {});
  check(sumsC[sumsC.length - 1] !== sumsA[sumsA.length - 1], 'dropping a command changed nothing: checksum too weak');
  console.log(`replay ${log.length} logged commands, ${TICKS} ticks, ${sumsA.length} checksums matched; final ${sumsA[sumsA.length - 1].toString(16)}`);
}

// --- Performance: about 200 units on the move, guns cold. Reported, not gated (laptop speed varies). ---
{
  const w = new World({ seed: 42, size: MAP_SIZES.medium, combat: false });
  const m = w.map;
  const TYPES = ['trooper', 'anvil', 'gadfly', 'trooper'];
  for (let team = 0; team < 2; team++) {
    const s = m.starts[team];
    let fx = m.worldW / 2 - s.x, fy = m.worldH / 2 - s.y;
    const len = Math.sqrt(fx * fx + fy * fy);
    fx /= len;
    fy /= len;
    let placed = 0;
    for (let r = 0; r < 12 && placed < 90; r++) {
      for (let c = 0; c < 10 && placed < 90; c++) {
        const back = -60 - r * 28, lat = (c - 4.5) * 28, type = TYPES[(r * 10 + c) % 4];
        const x = s.x + fx * back - fy * lat, y = s.y + fy * back + fx * lat;
        if (!w.grids[UNIT_DEFS[type].cls].okAt(x, y)) continue;
        w.spawnUnit(type, team, x, y, 0);
        placed++;
      }
    }
  }
  for (const t of [0, 1]) {
    const goal = m.starts[1 - t];
    w.submit({ type: 'move', team: t, ids: w.entities.filter((u) => u.team === t).map((u) => u.id), x: goal.x, y: goal.y });
  }
  const TICKS = 1400;
  let total = 0, worstWindow = 0, win = 0, first = 0, bad = 0;
  for (let k = 0; k < TICKS; k++) {
    const t = performance.now();
    w.step();
    const dt = performance.now() - t;
    if (k === 0) first = dt;
    else total += dt;
    win += dt;
    if ((k + 1) % 100 === 0) {
      worstWindow = Math.max(worstWindow, win / 100);
      win = 0;
    }
    if (k % 20 === 0) {
      for (const u of w.entities) if (!w.grids[UNIT_DEFS[u.type].cls].okAt(u.x, u.y) || !Number.isFinite(u.x)) bad++;
    }
  }
  check(bad === 0, `perf run: ${bad} unit-samples on impassable tiles or NaN`);
  const moving = w.entities.filter((u) => u.orders.length).length;
  console.log(`perf   ${w.entities.length} units, ${TICKS} ticks (${TICKS / 20} s, ${moving} still moving at the end): ` +
    `${(total / (TICKS - 1)).toFixed(3)} ms/tick avg, worst 100-tick window ${worstWindow.toFixed(3)} ms/tick, ` +
    `order tick ${first.toFixed(1)} ms`);
}

// The idle world ticks deterministically.
{
  const a = new World({ seed: 7, size: 128 }), b = new World({ seed: 7, size: 128 });
  const t = performance.now();
  for (let i = 0; i < 2000; i++) {
    a.step();
    b.step();
  }
  const perTick = (performance.now() - t) / 4000;
  check(a.checksum() === b.checksum(), 'two worlds from one seed diverged');
  check(a.tick === 2000, 'tick counter wrong');
  console.log(`world  2000 idle ticks, ${(perTick * 1000).toFixed(1)} µs/tick, checksum ${a.checksum().toString(16)}`);
}

if (process.argv[2] !== 'move') for (const part of Object.values(PARTS)) part(check);
finish();
