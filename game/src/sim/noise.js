// 2D gradient noise, deterministic across engines: integer hashing and a fixed
// gradient table, no trig.

import { hash2i } from './rng.js';

const S = Math.SQRT1_2;
const GX = [1, -1, 0, 0, S, -S, S, -S];
const GY = [0, 0, 1, -1, S, S, -S, -S];

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Perlin-style gradient noise, roughly -1..1. */
export function perlin(x, y, seed) {
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const fx = x - x0, fy = y - y0;
  const g00 = hash2i(x0, y0, seed) & 7;
  const g10 = hash2i(x0 + 1, y0, seed) & 7;
  const g01 = hash2i(x0, y0 + 1, seed) & 7;
  const g11 = hash2i(x0 + 1, y0 + 1, seed) & 7;
  const n00 = GX[g00] * fx + GY[g00] * fy;
  const n10 = GX[g10] * (fx - 1) + GY[g10] * fy;
  const n01 = GX[g01] * fx + GY[g01] * (fy - 1);
  const n11 = GX[g11] * (fx - 1) + GY[g11] * (fy - 1);
  const u = fade(fx), v = fade(fy);
  const a = n00 + u * (n10 - n00);
  const b = n01 + u * (n11 - n01);
  return (a + v * (b - a)) * 1.41;
}

/** Fractal sum of octaves, roughly -1..1. */
export function fbm(x, y, seed, octaves = 5, lacunarity = 2, gain = 0.5) {
  let sum = 0, amp = 1, freq = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * perlin(x * freq, y * freq, (seed + i * 1013) | 0);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

/** Ridged multifractal: sharp crests, 0..1. Good for mountain chains. */
export function ridged(x, y, seed, octaves = 4) {
  let sum = 0, amp = 0.5, freq = 1, weight = 1, norm = 0;
  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(perlin(x * freq, y * freq, (seed + i * 7919) | 0));
    n *= n;
    n *= weight;
    weight = Math.min(1, n * 2);
    sum += n * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}
