// The wind: one speed for the whole map, drifting between the map's lowest and
// highest. It goes by the seed and the tick alone, so it needs no state of its own
// and is the same for both sides.
//
// It moves from one level to the next, easing in and out. The changes come about
// every 30 s, each up to 5 s early or late, so a move takes 20 to 40 s.

import { TICK_RATE } from './constants.js';
import { hash2i } from './rng.js';
import { smoothstep } from './noise.js';

const EVERY = 30 * TICK_RATE;
const EARLY_LATE = 5 * TICK_RATE;
const LULL = 0.4, GALE = 0.6;  // rolls (0..1) under and over these are calm and strong spells...
const END = 0.12;              // ...which stay within this share of the range from its end

/** When move k is over, in ticks. */
const changeAt = (k, seed) => k * EVERY + (hash2i(k, 1, seed) % (2 * EARLY_LATE + 1)) - EARLY_LATE;

/** The level it gets to then, 0..1. Mostly near one end or the other. */
function levelAt(k, seed) {
  const roll = hash2i(k, 2, seed) / 4294967296;
  if (roll < LULL) return (roll / LULL) * END;
  if (roll > GALE) return 1 - ((1 - roll) / (1 - GALE)) * END;
  return END + ((roll - LULL) / (GALE - LULL)) * (1 - 2 * END);
}

export function windAt({ min, max }, seed, tick) {
  let k = Math.floor(tick / EVERY);
  if (tick < changeAt(k, seed)) k--;
  else if (tick >= changeAt(k + 1, seed)) k++;
  const from = changeAt(k, seed), a = levelAt(k, seed), b = levelAt(k + 1, seed);
  const level = a + (b - a) * smoothstep(0, 1, (tick - from) / (changeAt(k + 1, seed) - from));
  return min + (max - min) * level;
}
