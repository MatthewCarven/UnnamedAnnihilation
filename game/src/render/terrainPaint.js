// Terrain colouring: height ramp, hillshade, faint contour lines, shoreline.
// DOM-free on purpose, so Node can paint map previews to PNG (tools/map-preview.mjs).
// The browser side (terrain.js) wraps this in canvases.

import { TILE, SEA_LEVEL, HEIGHT_SCALE } from '../sim/constants.js';
import { fbm } from '../sim/noise.js';
import { hash2i } from '../sim/rng.js';

const RELIEF = 1.8;          // hillshade exaggeration (look only; the sim uses true heights)
const CONTOUR_LEVELS = 28;   // contour lines across the land's height range
const LUT_SIZE = 2048;

const s = SEA_LEVEL;
const RAMP = [
  [0.0, 12, 28, 46],
  [s * 0.6, 20, 46, 68],
  [s - 0.03, 34, 74, 94],
  [s - 0.004, 62, 108, 116],
  [s, 92, 124, 118],
  [s + 0.004, 150, 142, 104],   // wet sand
  [s + 0.016, 128, 126, 86],
  [s + 0.04, 96, 112, 66],      // lowland grass
  [0.45, 82, 102, 58],
  [0.56, 94, 100, 60],
  [0.66, 118, 106, 74],         // dry upland
  [0.76, 110, 102, 92],         // rock
  [0.88, 138, 134, 128],
  [1.0, 190, 188, 182],         // peaks
];

const LUT = (() => {
  const lut = new Float32Array(LUT_SIZE * 3);
  let j = 0;
  for (let i = 0; i < LUT_SIZE; i++) {
    const v = i / (LUT_SIZE - 1);
    while (j < RAMP.length - 2 && v > RAMP[j + 1][0]) j++;
    const a = RAMP[j], b = RAMP[j + 1];
    const t = Math.min(1, Math.max(0, (v - a[0]) / (b[0] - a[0])));
    lut[i * 3] = a[1] + (b[1] - a[1]) * t;
    lut[i * 3 + 1] = a[2] + (b[2] - a[2]) * t;
    lut[i * 3 + 2] = a[3] + (b[3] - a[3]) * t;
  }
  return lut;
})();

// Fine ground mottling: a tileable 512x512 noise texture, one texel per 2 world
// units, so close-ups aren't smooth plastic. Lattice wraps, so it tiles seamlessly.
const DETAIL_N = 512;
const DETAIL = (() => {
  const d = new Float32Array(DETAIL_N * DETAIL_N);
  const S = Math.SQRT1_2;
  const GX = [1, -1, 0, 0, S, -S, S, -S], GY = [0, 0, 1, -1, S, S, -S, -S];
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const periodic = (x, y, P, seed) => {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const g = (ix, iy) => hash2i(((ix % P) + P) % P, ((iy % P) + P) % P, seed) & 7;
    const g00 = g(x0, y0), g10 = g(x0 + 1, y0), g01 = g(x0, y0 + 1), g11 = g(x0 + 1, y0 + 1);
    const n00 = GX[g00] * fx + GY[g00] * fy, n10 = GX[g10] * (fx - 1) + GY[g10] * fy;
    const n01 = GX[g01] * fx + GY[g01] * (fy - 1), n11 = GX[g11] * (fx - 1) + GY[g11] * (fy - 1);
    const u = fade(fx), v = fade(fy), a = n00 + u * (n10 - n00), b = n01 + u * (n11 - n01);
    return (a + v * (b - a)) * 1.41;
  };
  for (let y = 0; y < DETAIL_N; y++) {
    for (let x = 0; x < DETAIL_N; x++) {
      d[y * DETAIL_N + x] =
        periodic(x / 32, y / 32, DETAIL_N / 32, 101) * 0.5 +
        periodic(x / 16, y / 16, DETAIL_N / 16, 102) * 0.3 +
        periodic(x / 4, y / 4, DETAIL_N / 4, 103) * 0.2;
    }
  }
  return d;
})();

// Light from the north-west, fairly low, so ridges read clearly.
const L = (() => {
  const x = -1, y = -1.25, z = 1.5, n = Math.sqrt(x * x + y * y + z * z);
  return [x / n, y / n, z / n];
})();

/** Per-tile fields the painter interpolates: hillshade, gradient, colour tint. */
export function prepareTerrain(map) {
  const { W, H, heights: h } = map;
  const N = W * H;
  const shade = new Float32Array(N), grad = new Float32Array(N), tint = new Float32Array(N);
  const relief = (HEIGHT_SCALE * RELIEF) / TILE;
  for (let y = 0; y < H; y++) {
    const yu = Math.max(0, y - 1), yd = Math.min(H - 1, y + 1);
    for (let x = 0; x < W; x++) {
      const xl = Math.max(0, x - 1), xr = Math.min(W - 1, x + 1);
      const i = y * W + x;
      const dhx = (h[y * W + xr] - h[y * W + xl]) / (xr - xl);
      const dhy = (h[yd * W + x] - h[yu * W + x]) / (yd - yu);
      grad[i] = Math.sqrt(dhx * dhx + dhy * dhy);
      const nx = -dhx * relief, ny = -dhy * relief;
      shade[i] = (nx * L[0] + ny * L[1] + L[2]) / Math.sqrt(nx * nx + ny * ny + 1);
      tint[i] = fbm(x / 9, y / 9, (map.seed ^ 0x2545f491) | 0, 3);
    }
  }
  return { shade, grad, tint };
}

/**
 * Paint a w-by-h block of terrain pixels into `out` (RGBA bytes).
 * (px0, py0) is the block's top-left in map pixels at `scale` pixels per world unit.
 */
export function paintTerrain(map, prep, px0, py0, w, h, scale, out) {
  const { W, H, heights } = map;
  const { shade, grad, tint } = prep;
  const inv = 1 / (TILE * scale); // tiles per pixel
  const flat = L[2];
  const toDetail = 1 / (2 * scale); // pixels to detail texels (2 world units each)

  for (let py = 0; py < h; py++) {
    const gy = Math.min(H - 1, Math.max(0, (py0 + py + 0.5) * inv - 0.5));
    const y0 = Math.min(H - 2, Math.floor(gy));
    const fy = gy - y0;
    const drow = (Math.floor((py0 + py) * toDetail) & (DETAIL_N - 1)) * DETAIL_N;
    for (let px = 0; px < w; px++) {
      const gx = Math.min(W - 1, Math.max(0, (px0 + px + 0.5) * inv - 0.5));
      const x0 = Math.min(W - 2, Math.floor(gx));
      const fx = gx - x0;
      const i = y0 * W + x0;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      const hv = heights[i] * w00 + heights[i + 1] * w10 + heights[i + W] * w01 + heights[i + W + 1] * w11;
      const sh = shade[i] * w00 + shade[i + 1] * w10 + shade[i + W] * w01 + shade[i + W + 1] * w11;

      const li = Math.min(LUT_SIZE - 1, Math.max(0, Math.round(hv * (LUT_SIZE - 1)))) * 3;
      let r = LUT[li], g = LUT[li + 1], b = LUT[li + 2];
      let light;

      if (hv >= SEA_LEVEL) {
        const tn = tint[i] * w00 + tint[i + 1] * w10 + tint[i + W] * w01 + tint[i + W + 1] * w11;
        const dt = DETAIL[drow + (Math.floor((px0 + px) * toDetail) & (DETAIL_N - 1))];
        r += tn * 7 + dt * 6; g += tn * 5 + dt * 4; b -= tn * 3;
        light = Math.min(1.4, Math.max(0.3, 0.3 + 0.7 * (sh / flat))) * (1 + dt * 0.07);

        // Contour lines, about a pixel wide whatever the zoom; faded out where
        // they'd crowd together on steep ground.
        const gr = grad[i] * w00 + grad[i + 1] * w10 + grad[i + W] * w01 + grad[i + W + 1] * w11;
        const perPx = gr * CONTOUR_LEVELS * inv;
        if (perPx > 1e-5) {
          const lv = (hv - SEA_LEVEL) * CONTOUR_LEVELS;
          const fr = lv - Math.floor(lv);
          const dd = Math.min(fr, 1 - fr) / perPx;            // distance to line, pixels
          const crowd = Math.min(1, Math.max(0, (1 / perPx - 3) / 5));
          const a = Math.min(1, Math.max(0, 1 - dd / 0.9)) * crowd;
          if (a > 0) {
            const major = Math.round(lv) % 5 === 0;
            light *= 1 - a * (major ? 0.22 : 0.11);
          }
        }
      } else {
        const depth = SEA_LEVEL - hv;
        light = 1 + (sh / flat - 1) * 0.3 * Math.max(0, 1 - depth / 0.08);
        if (depth < 0.006) { // surf line
          const f = (1 - depth / 0.006) * 0.35;
          r += (196 - r) * f; g += (208 - g) * f; b += (198 - b) * f;
        }
      }

      const o = (py * w + px) * 4;
      out[o] = r * light;
      out[o + 1] = g * light;
      out[o + 2] = b * light;
      out[o + 3] = 255;
    }
  }
}
