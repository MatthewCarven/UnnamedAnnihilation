// Unit and movement-class definitions. Data only: the sim reads these, the
// renderer reads `draw` hints. Distances are world units (a tile is 32), speeds
// world units per second, turn rates degrees per second.

import { degrees } from './fmath.js';
import { TICK_RATE } from './constants.js';

// Slope is map.slope: the steepest rise to a 4-neighbour, as rise over run.
// Measured on 450 generated maps (150 per size): land slope median is about
// 0.17 (medium), 95th percentile 0.58, 99th 0.80. Vehicles need 0.58 to link
// the two starts on the worst of those maps, so 0.6 is the floor for them.
// Bots get 1.0 (45 degrees): only the sheerest cliffs stop them. Nothing
// enters water yet.
export const MOVE_CLASSES = {
  bot: { maxSlope: 1.0 },
  vehicle: { maxSlope: 0.6 },
};
export const CLASS_NAMES = Object.keys(MOVE_CLASSES); // fixed iteration order

const unit = (d) => ({
  ...d,
  // Per-tick values the sim uses directly.
  speedT: d.speed / TICK_RATE,
  accelT: d.accel / (TICK_RATE * TICK_RATE),
  brakeT: d.brake / (TICK_RATE * TICK_RATE),
  turnT: degrees(d.turn / TICK_RATE),
});

export const UNIT_DEFS = {
  prime: unit({
    name: 'Prime', cls: 'bot', radius: 15, mass: 6,
    speed: 54, accel: 110, brake: 220, turn: 220,
  }),
  trooper: unit({
    name: 'Trooper', cls: 'bot', radius: 8, mass: 1,
    speed: 72, accel: 240, brake: 380, turn: 540,
  }),
  brawler: unit({
    name: 'Brawler', cls: 'vehicle', radius: 12, mass: 3,
    speed: 62, accel: 100, brake: 200, turn: 150,
  }),
  skimmer: unit({
    name: 'Skimmer', cls: 'vehicle', radius: 10, mass: 1.5,
    speed: 128, accel: 170, brake: 260, turn: 260,
  }),
};
export const UNIT_TYPES = Object.keys(UNIT_DEFS);
