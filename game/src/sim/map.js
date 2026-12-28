// Map generation. A map is a square grid of tiles with a height at each tile
// centre (0..1, sea below SEA_LEVEL), plus the places that matter: start
// positions, Alloy deposits, Rift vents (Isotope) and geothermal vents.
//
// Every map has 180-degree rotational symmetry: tile (x, y) mirrors to
// (W-1-x, H-1-y), and flat index i mirrors to N-1-i. Both players get the same
// map, turned round.

import { Rng, hashWords } from './rng.js';
import { fbm, ridged, smoothstep } from './noise.js';
import { TILE, SEA_LEVEL, HEIGHT_SCALE, MAP_SIZES } from './constants.js';

const FEATURE = 1 / 44; // base terrain features span about 44 tiles

export function generateMap({ seed, size }) {
  if (size % 2 !== 0) throw new Error('map size must be even');
  const W = size, H = size, N = W * H;
  const rng = new Rng(seed);
  const sd = {
    warpX: rng.int(1, 1e9), warpY: rng.int(1, 1e9), base: rng.int(1, 1e9),
    ridge: rng.int(1, 1e9), mask: rng.int(1, 1e9), terrace: rng.int(1, 1e9),
  };
  const h = new Float64Array(N);

  // --- 1. Raw terrain: warped rolling land plus ridged mountain chains. ---
  const field = (x, y) => {
    const wx = x + 12 * fbm(x * FEATURE * 1.7, y * FEATURE * 1.7, sd.warpX, 3);
    const wy = y + 12 * fbm(x * FEATURE * 1.7 + 19.1, y * FEATURE * 1.7 + 7.3, sd.warpY, 3);
    const base = fbm(wx * FEATURE, wy * FEATURE, sd.base, 5);
    const mountains = smoothstep(-0.05, 0.45, fbm(x * FEATURE * 0.55, y * FEATURE * 0.55, sd.mask, 2));
    const ridge = ridged(wx * FEATURE * 1.4, wy * FEATURE * 1.4, sd.ridge, 4);
    return base * 0.55 + ridge * mountains * 0.75;
  };
  for (let i = 0; i < N / 2; i++) {
    const x = i % W, y = (i / W) | 0;
    const v = (field(x, y) + field(W - 1 - x, H - 1 - y)) * 0.5;
    h[i] = v;
    h[N - 1 - i] = v;
  }

  // --- 2. Normalise: a chosen share of the map under water, the rest 0.3..1. ---
  const sorted = Float64Array.from(h).sort();
  const waterFraction = rng.range(0.07, 0.15);
  const lo = sorted[0], hi = sorted[N - 1], sea = sorted[Math.floor(N * waterFraction)];
  for (let i = 0; i < N; i++) {
    const v = h[i];
    if (v < sea) {
      h[i] = SEA_LEVEL * (v - lo) / (sea - lo);
    } else {
      const t = (v - sea) / (hi - sea);
      h[i] = SEA_LEVEL + (1 - SEA_LEVEL) * t * (0.55 + 0.45 * t); // favour lowland
    }
  }

  // --- 3. Terraces in places: mesas and ramps, so high ground is a place. ---
  const STEP = 0.075;
  for (let i = 0; i < N / 2; i++) {
    if (h[i] <= SEA_LEVEL) continue;
    const x = i % W, y = (i / W) | 0;
    const mt = (fbm(x * FEATURE * 0.8, y * FEATURE * 0.8, sd.terrace, 2) +
                fbm((W - 1 - x) * FEATURE * 0.8, (H - 1 - y) * FEATURE * 0.8, sd.terrace, 2)) * 0.5;
    const m = smoothstep(0.05, 0.35, mt);
    if (m <= 0) continue;
    const v = (h[i] - SEA_LEVEL) / STEP;
    const k = Math.floor(v);
    const terraced = SEA_LEVEL + (k + smoothstep(0.35, 0.65, v - k)) * STEP;
    const out = h[i] + (terraced - h[i]) * m * 0.85;
    h[i] = out;
    h[N - 1 - i] = out;
  }

  // --- helpers on the tile grid ---
  const at = (x, y) => h[y * W + x];
  const mirror = (p) => ({ tx: W - 1 - p.tx, ty: H - 1 - p.ty });
  const dist = (ax, ay, bx, by) => Math.sqrt((ax - bx) * (ax - bx) + (ay - by) * (ay - by));
  const inMap = (x, y) => x >= 0 && y >= 0 && x < W && y < H;

  function avgHeight(cx, cy, r) {
    let sum = 0, n = 0;
    for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
      for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
        if (!inMap(x, y) || dist(x, y, cx, cy) > r) continue;
        sum += at(x, y);
        n++;
      }
    }
    return n ? sum / n : SEA_LEVEL;
  }

  function roughness(cx, cy, r) {
    let mn = Infinity, mx = -Infinity;
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (!inMap(x, y)) return Infinity;
        const v = at(x, y);
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
    }
    return mx - mn;
  }

  /** Pull terrain toward `target` inside radius r, easing out to 1.7r. */
  function flatten(cx, cy, r, target) {
    const R = r * 1.7;
    for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(H - 1, Math.ceil(cy + R)); y++) {
      for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(W - 1, Math.ceil(cx + R)); x++) {
        const w = 1 - smoothstep(r, R, dist(x, y, cx, cy));
        if (w > 0) h[y * W + x] += (target - h[y * W + x]) * w;
      }
    }
  }
  const flattenPair = (p, r, target) => {
    flatten(p.tx, p.ty, r, target);
    const m = mirror(p);
    flatten(m.tx, m.ty, r, target);
  };

  // --- 4. Start positions, one per player, on a wide flat pad. ---
  const s0 = {
    tx: Math.round(W * rng.range(0.16, 0.24)),
    ty: Math.round(H * rng.range(0.16, 0.24)),
  };
  const starts = [s0, mirror(s0)];
  const START_PAD = 10;
  const startH = Math.min(0.62, Math.max(SEA_LEVEL + 0.1, avgHeight(s0.tx, s0.ty, 6)));
  flattenPair(s0, START_PAD, startH);

  // --- 5. Features. Placed on the first half (rows above the middle), each
  //        with its mirror on the other half. ---
  const placed = []; // every feature point on both halves, for spacing checks
  const farFromAll = (tx, ty, d) => placed.every((p) => dist(p.tx, p.ty, tx, ty) >= d);
  const farFromStarts = (tx, ty, d) => starts.every((s) => dist(s.tx, s.ty, tx, ty) >= d);
  const addPair = (list, p, extra = {}) => {
    const m = mirror(p);
    list.push({ ...p, ...extra }, { ...m, ...extra });
    placed.push(p, m);
  };

  // Alloy deposits near each start: four, inside the base.
  const deposits = [];
  for (let k = 0, tries = 0; k < 4 && tries < 400; tries++) {
    const tx = s0.tx + rng.int(-8, 8), ty = s0.ty + rng.int(-8, 8);
    const d = dist(tx, ty, s0.tx, s0.ty);
    if (d < 4.5 || d > 7.5 || !farFromAll(tx, ty, 3.5)) continue;
    addPair(deposits, { tx, ty }, { richness: 1 });
    k++;
  }

  // Alloy deposit clusters out in the field: three pairs on a small map, five on a medium one, seven on a large one.
  const clusters = Math.round(5 * (size / MAP_SIZES.medium));
  for (let c = 0, tries = 0; c < clusters && tries < 2000; tries++) {
    const tx = rng.int(3, W - 4), ty = rng.int(3, H / 2 - 3);
    if (at(tx, ty) < SEA_LEVEL + 0.04 || roughness(tx, ty, 2) > 0.08) continue;
    if (!farFromStarts(tx, ty, 16) || !farFromAll(tx, ty, 9)) continue;
    const n = rng.int(1, 3);
    const richness = Math.round(rng.range(0.8, 1.4) * 100) / 100;
    addPair(deposits, { tx, ty }, { richness });
    for (let j = 1, t2 = 0; j < n && t2 < 40; t2++) {
      const ox = tx + rng.int(-3, 3), oy = ty + rng.int(-3, 3);
      if (!inMap(ox, oy) || oy >= H / 2 - 1 || at(ox, oy) < SEA_LEVEL + 0.03) continue;
      if (!farFromAll(ox, oy, 2.5)) continue;
      addPair(deposits, { tx: ox, ty: oy }, { richness });
      j++;
    }
    c++;
  }

  // Rift vents (Isotope): one dead centre, plus a mirrored pair in the midfield.
  const rifts = [];
  const centre = { tx: W / 2 - 0.5, ty: H / 2 - 0.5 }; // grid coords of the exact centre
  rifts.push({ ...centre });
  placed.push(centre);
  for (let tries = 0; tries < 2000; tries++) {
    const tx = rng.int(3, W - 4), ty = rng.int(3, H / 2 - 3);
    const dc = dist(tx, ty, centre.tx, centre.ty);
    if (dc < W * 0.16 || dc > W * 0.32) continue;
    if (at(tx, ty) < SEA_LEVEL + 0.04 || roughness(tx, ty, 2) > 0.1) continue;
    if (!farFromStarts(tx, ty, 22) || !farFromAll(tx, ty, 8)) continue;
    addPair(rifts, { tx, ty });
    break;
  }

  // Geothermal vents: one mirrored pair, a short walk from each base.
  const vents = [];
  for (let tries = 0; tries < 2000; tries++) {
    const tx = rng.int(3, W - 4), ty = rng.int(3, H / 2 - 3);
    const ds = dist(tx, ty, s0.tx, s0.ty);
    if (ds < 14 || ds > W * 0.233) continue;
    if (at(tx, ty) < SEA_LEVEL + 0.04 || roughness(tx, ty, 2) > 0.1) continue;
    if (!farFromStarts(tx, ty, 14) || !farFromAll(tx, ty, 8)) continue;
    addPair(vents, { tx, ty });
    break;
  }

  // Small flat pads under every feature so it can be built on.
  const padAround = (p, r, minH) => Math.max(minH, avgHeight(p.tx, p.ty, r));
  for (let i = 0; i < deposits.length; i += 2) {
    const p = deposits[i];
    if (dist(p.tx, p.ty, s0.tx, s0.ty) < START_PAD) continue; // already flat
    flattenPair(p, 1.5, padAround(p, 1.5, SEA_LEVEL + 0.03));
  }
  flatten(centre.tx, centre.ty, 3, padAround(centre, 3, SEA_LEVEL + 0.06));
  for (let i = 1; i < rifts.length; i += 2) flattenPair(rifts[i], 2.5, padAround(rifts[i], 2.5, SEA_LEVEL + 0.04));
  for (let i = 0; i < vents.length; i += 2) flattenPair(vents[i], 2.5, padAround(vents[i], 2.5, SEA_LEVEL + 0.04));

  // --- 6. Enforce exact symmetry (pads near the middle can overlap their mirrors). ---
  for (let i = 0; i < N / 2; i++) {
    const v = Math.min(1, Math.max(0, (h[i] + h[N - 1 - i]) * 0.5));
    h[i] = v;
    h[N - 1 - i] = v;
  }

  // --- 7. Slope per tile: steepest rise to a neighbour, as rise over run. ---
  const slope = new Float32Array(N);
  const k = HEIGHT_SCALE / TILE;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = at(x, y);
      let s = 0;
      if (x > 0) s = Math.max(s, Math.abs(v - at(x - 1, y)));
      if (x < W - 1) s = Math.max(s, Math.abs(v - at(x + 1, y)));
      if (y > 0) s = Math.max(s, Math.abs(v - at(x, y - 1)));
      if (y < H - 1) s = Math.max(s, Math.abs(v - at(x, y + 1)));
      slope[y * W + x] = s * k;
    }
  }

  const windMin = rng.int(0, 8);
  const toWorld = (p) => ({ ...p, x: (p.tx + 0.5) * TILE, y: (p.ty + 0.5) * TILE });

  return {
    seed, size, W, H, tile: TILE,
    worldW: W * TILE, worldH: H * TILE,
    heights: h, slope, waterFraction,
    starts: starts.map(toWorld),
    deposits: deposits.map(toWorld),
    rifts: rifts.map(toWorld),
    vents: vents.map(toWorld),
    wind: { min: windMin, max: windMin + rng.int(6, 18) },
  };
}

/** Terrain height (0..1) at a world position, bilinear between tile centres. */
export function heightAt(map, wx, wy) {
  const gx = Math.min(map.W - 1, Math.max(0, wx / TILE - 0.5));
  const gy = Math.min(map.H - 1, Math.max(0, wy / TILE - 0.5));
  const x0 = Math.min(map.W - 2, Math.floor(gx)), y0 = Math.min(map.H - 2, Math.floor(gy));
  const fx = gx - x0, fy = gy - y0;
  const h = map.heights, W = map.W, i = y0 * W + x0;
  const a = h[i] + (h[i + 1] - h[i]) * fx;
  const b = h[i + W] + (h[i + W + 1] - h[i + W]) * fx;
  return a + (b - a) * fy;
}

/** Height of the ground, or the water's surface, in world units above sea level. */
export function groundZ(map, wx, wy) {
  return Math.max(0, (heightAt(map, wx, wy) - SEA_LEVEL) * HEIGHT_SCALE);
}

/** Tile under a world position, or -1 off the map. */
export function tileIndexAt(map, wx, wy) {
  const tx = Math.floor(wx / TILE), ty = Math.floor(wy / TILE);
  if (tx < 0 || ty < 0 || tx >= map.W || ty >= map.H) return -1;
  return ty * map.W + tx;
}

/** Hash of everything generated, for determinism checks. */
export function mapChecksum(map) {
  let hsh = hashWords(new Uint32Array(map.heights.buffer));
  const pts = [...map.starts, ...map.deposits, ...map.rifts, ...map.vents];
  return hashWords(pts.map((p) => Math.round(p.x * 16) ^ (Math.round(p.y * 16) << 16)), hsh);
}
