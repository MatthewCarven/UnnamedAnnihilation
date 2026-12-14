// Paint a generated map to PNG without a browser.
//   node tools/map-preview.mjs [seed] [small|medium|large] [outdir]
// Writes map-<seed>-overview.png (whole map, features marked) and
// map-<seed>-closeup.png (the area around player 1's start at in-game bake scale).

import fs from 'node:fs';
import path from 'node:path';
import { generateMap } from '../game/src/sim/map.js';
import { MAP_SIZES, TILE } from '../game/src/sim/constants.js';
import { prepareTerrain, paintTerrain } from '../game/src/render/terrainPaint.js';
import { BAKE_SCALE } from '../game/src/render/bakeScale.js';
import { encodePNG } from './png.mjs';

const seed = Number(process.argv[2] ?? 42) >>> 0;
const sizeName = process.argv[3] ?? 'medium';
const outDir = process.argv[4] ?? '.';
const size = MAP_SIZES[sizeName];
if (!size) throw new Error(`size must be one of ${Object.keys(MAP_SIZES).join(', ')}`);

const t0 = performance.now();
const map = generateMap({ seed, size });
const prep = prepareTerrain(map);
const t1 = performance.now();

// Overview: 4 pixels per tile.
const oScale = 4 / TILE;
const ow = map.W * 4, oh = map.H * 4;
const over = new Uint8ClampedArray(ow * oh * 4);
paintTerrain(map, prep, 0, 0, ow, oh, oScale, over);

function mark(buf, bw, bh, x, y, r, [cr, cg, cb], ring = false) {
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > r || (ring && d < r - 1.5)) continue;
      const px = Math.round(x + dx), py = Math.round(y + dy);
      if (px < 0 || py < 0 || px >= bw || py >= bh) continue;
      const o = (py * bw + px) * 4;
      buf[o] = cr; buf[o + 1] = cg; buf[o + 2] = cb;
    }
  }
}
for (const d of map.deposits) mark(over, ow, oh, d.x * oScale, d.y * oScale, 3, [225, 232, 240]);
for (const r of map.rifts) mark(over, ow, oh, r.x * oScale, r.y * oScale, 5, [190, 110, 255]);
for (const v of map.vents) mark(over, ow, oh, v.x * oScale, v.y * oScale, 4, [255, 140, 40]);
map.starts.forEach((s, i) => mark(over, ow, oh, s.x * oScale, s.y * oScale, 14, i ? [255, 122, 47] : [61, 139, 255], true));

// Close-up around player 1's start, at the scale the game bakes terrain.
const cw = 1024, ch = 640;
const cx0 = Math.max(0, Math.round(map.starts[0].x * BAKE_SCALE - cw / 2));
const cy0 = Math.max(0, Math.round(map.starts[0].y * BAKE_SCALE - ch / 2));
const close = new Uint8ClampedArray(cw * ch * 4);
paintTerrain(map, prep, cx0, cy0, cw, ch, BAKE_SCALE, close);
const t2 = performance.now();

fs.mkdirSync(outDir, { recursive: true });
const a = path.join(outDir, `map-${seed}-overview.png`);
const b = path.join(outDir, `map-${seed}-closeup.png`);
fs.writeFileSync(a, encodePNG(ow, oh, over));
fs.writeFileSync(b, encodePNG(cw, ch, close));
console.log(`seed ${seed} ${sizeName} (${size}x${size}): generate+prepare ${(t1 - t0).toFixed(0)} ms, paint ${(t2 - t1).toFixed(0)} ms`);
console.log(`water ${(map.waterFraction * 100).toFixed(1)}%, deposits ${map.deposits.length}, rifts ${map.rifts.length}, vents ${map.vents.length}, wind ${map.wind.min}-${map.wind.max}`);
console.log(a);
console.log(b);
