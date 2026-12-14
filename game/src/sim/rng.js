// Seeded randomness. Integer-only, so it gives the same numbers in every engine.

/** 32-bit FNV-1a hash of a string, for turning typed seeds into numbers. */
export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Hash two integers and a seed to a 32-bit unsigned integer. */
export function hash2i(x, y, seed) {
  let h = (Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1)) | 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Fold a list of 32-bit words into one hash (for checksums). */
export function hashWords(words, h = 2166136261) {
  for (let i = 0; i < words.length; i++) {
    h = Math.imul(h ^ words[i], 16777619);
  }
  return h >>> 0;
}

/** mulberry32: small, fast, good enough for games. */
export class Rng {
  constructor(seed) {
    this.state = seed >>> 0;
  }

  /** Float in [0, 1). */
  next() {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Float in [a, b). */
  range(a, b) {
    return a + (b - a) * this.next();
  }

  /** Integer in [a, b], both ends included. */
  int(a, b) {
    return a + Math.floor(this.next() * (b - a + 1));
  }

  pick(list) {
    return list[Math.floor(this.next() * list.length)];
  }
}
