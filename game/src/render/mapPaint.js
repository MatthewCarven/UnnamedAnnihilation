// A small picture of a map from its seed: the same terrain, painted at a few pixels a
// tile, and what's worth knowing about it. DOM-free, so a worker can do it.

import { generateMap } from '../sim/map.js';
import { paintTerrain, prepareTerrain } from './terrainPaint.js';

/** { px, pixels: RGBA bytes, px by px, worldW, starts, deposits, vents, rifts, wind, water } */
export function mapPicture({ seed, size, px }) {
  const map = generateMap({ seed, size });
  const pixels = new Uint8ClampedArray(px * px * 4);
  paintTerrain(map, prepareTerrain(map), 0, 0, px, px, px / map.worldW, pixels);
  const at = (list) => list.map(({ x, y }) => ({ x, y }));
  return {
    px, pixels, worldW: map.worldW, wind: map.wind, water: map.waterFraction,
    starts: at(map.starts), deposits: at(map.deposits), vents: at(map.vents), rifts: at(map.rifts),
  };
}
