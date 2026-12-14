// Shared simulation constants.
//
// Rules for everything under src/sim/ (see DESIGN.md, "Under the hood"):
//   - no DOM, no canvas, no window: Node must be able to run it headless;
//   - no Math.random: use the seeded Rng from rng.js;
//   - no Math.sin/cos/tan/atan2/exp/pow/log: engines may round them differently,
//     which would split a lockstep game. + - * /, Math.sqrt, floor, abs, min and
//     max are exact everywhere.

export const TICK_RATE = 20;                // simulation ticks per second
export const TICK_MS = 1000 / TICK_RATE;
export const TAU = 2 * Math.PI;

export const TILE = 32;                     // world units per map tile
export const MAP_SIZES = { small: 128, medium: 192, large: 256 }; // tiles per side

export const SEA_LEVEL = 0.3;               // heights run 0..1; below this is water
export const HEIGHT_SCALE = 320;            // world units of altitude at height 1.0
