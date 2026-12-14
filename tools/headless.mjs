// Headless checks: runs the simulation in Node, no browser.
//   node tools/headless.mjs
// Exits 1 if any check fails.

import { generateMap, mapChecksum, heightAt, tileIndexAt } from '../game/src/sim/map.js';
import { World } from '../game/src/sim/world.js';
import { MAP_SIZES, SEA_LEVEL } from '../game/src/sim/constants.js';

let failures = 0;
const check = (ok, msg) => {
  if (!ok) {
    failures++;
    console.log(`  FAIL ${msg}`);
  }
};

const SEEDS = [1, 2, 3, 42, 1234, 99999, 31337, 4000000000];

for (const [sizeName, size] of Object.entries(MAP_SIZES)) {
  let ms = 0;
  const sums = new Set();
  const counts = { rifts: [], vents: [], deposits: [] };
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
  }
  check(sums.size === SEEDS.length, `${sizeName}: different seeds gave identical maps`);
  console.log(`${sizeName.padEnd(6)} ${SEEDS.length} maps, avg ${(ms / SEEDS.length).toFixed(0)} ms each; ` +
    `deposits ${counts.deposits.join('/')}, rifts ${counts.rifts.join('/')}, vents ${counts.vents.join('/')}`);
}

// The world ticks deterministically.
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
  console.log(`world  2000 ticks, ${(perTick * 1000).toFixed(1)} µs/tick, checksum ${a.checksum().toString(16)}`);
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nall checks passed');
process.exit(failures ? 1 : 0);
