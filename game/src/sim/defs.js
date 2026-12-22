// Unit, weapon and movement-class definitions. Data only: the sim reads these,
// the renderer reads `look` and the sizes. Distances are world units (a tile is
// 32), speeds world units per second, times seconds, angles and turn rates
// degrees (per second).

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

// --- Weapons ---
//
//   range, minRange   how far it reaches; high ground adds some (see combat.js)
//   damage            on a direct hit. vs: multiplier by movement class
//   reload            seconds between shots (at full rate, for a rotary)
//   speed             of the shot (direct fire). Arc weapons work theirs out
//   splash            blast radius; damage falls off towards the rim
//   hurtsFriends      splash hits your own side too
//   spread            direct fire: most it strays either side, in degrees
//   arc               lobbed fire: { gravity, climbs, scatter }. `climbs` are the
//                     launch slopes to try (rise over run), flattest first;
//                     scatter is the radius it strays by, as a share of distance
//   turn, swing       turret turn rate, and how far it turns either side of the
//                     hull (180: all the way round)
//   steady            must be standing still to fire
//   muzzle            [ahead of the unit's centre, above the ground]
//   size              radius of the shot itself
//   rotary            makes it a gatling. minRate: share of the full rate of
//                     fire when cold; spinUp, spinDown: seconds from cold to
//                     full rate and back; heatTime: seconds of full-rate fire
//                     until it must vent; coolTime: seconds to cool from the
//                     top when it isn't firing; vent: seconds it goes quiet
//
// A gatling version is the single-barrel row, copied, with a `rotary` block and
// lighter, faster, looser shots.

const rifle = {
  range: 215, damage: 18, reload: 1.15, speed: 640, spread: 1.2,
  turn: 420, swing: 70, muzzle: [11, 14], size: 1.5, look: 'bullet',
};
const cannon = {
  range: 250, damage: 40, reload: 1.75, speed: 480, spread: 0.8, splash: 24,
  turn: 130, swing: 180, muzzle: [15, 14], size: 2, look: 'shell',
};
const howitzer = {
  range: 900, minRange: 190, damage: 72, reload: 4.6, splash: 54,
  arc: { gravity: 170, climbs: [1.1, 1.9, 3.4], scatter: 0.035 },
  turn: 50, swing: 180, steady: true, muzzle: [16, 16], size: 2.5, look: 'mortar',
};

const WEAPON_ROWS = {
  rifle,
  chainRifle: {
    ...rifle, range: 185, damage: 3.5, reload: 0.1, spread: 4.5,
    rotary: { minRate: 0.2, spinUp: 2.2, spinDown: 1.8, heatTime: 7, coolTime: 6, vent: 2.6 },
  },
  cannon,
  chainCannon: {
    ...cannon, range: 215, damage: 9, reload: 0.15, spread: 4, splash: 0, look: 'bullet', turn: 110,
    rotary: { minRate: 0.2, spinUp: 2.4, spinDown: 2, heatTime: 8, coolTime: 7, vent: 3 },
  },
  howitzer,
  chainMortar: {
    ...howitzer, range: 760, damage: 30, reload: 0.6, splash: 38,
    arc: { ...howitzer.arc, scatter: 0.075 }, turn: 40,
    rotary: { minRate: 0.2, spinUp: 4, spinDown: 3, heatTime: 10, coolTime: 9, vent: 4.5 },
  },
  rockets: {
    range: 310, damage: 60, reload: 2.8, speed: 270, spread: 1, splash: 20, vs: { bot: 0.4 },
    turn: 160, swing: 25, muzzle: [8, 18], size: 2, look: 'rocket',
  },
  autogun: {
    range: 175, damage: 4.5, reload: 0.32, speed: 680, spread: 2.2,
    turn: 330, swing: 180, muzzle: [9, 13], size: 1.5, look: 'bullet',
  },
  primeRifle: {
    range: 265, damage: 24, reload: 0.6, speed: 660, spread: 0.7,
    turn: 260, swing: 120, muzzle: [19, 22], size: 2, look: 'shell',
  },
  // The Prime's player-triggered shot. `cooldown` stands in for its Power cost until M3.
  overcharge: {
    range: 300, damage: 700, speed: 440, spread: 0, splash: 75, hurtsFriends: true, cooldown: 30,
    turn: 260, swing: 120, muzzle: [19, 22], size: 5, look: 'overcharge',
  },
};

function weapon(key, d) {
  const w = {
    minRange: 0, splash: 0, spread: 0, steady: false, hurtsFriends: false, vs: null, arc: null, rotary: null,
    ...d,
    key,
    // Per-tick values the sim uses directly.
    speedT: (d.speed ?? 0) / TICK_RATE,
    reloadT: (d.reload ?? 0) * TICK_RATE,
    cooldownT: Math.round((d.cooldown ?? 0) * TICK_RATE),
    turnT: degrees(d.turn / TICK_RATE),
    swingT: degrees(d.swing),
    spreadT: degrees(d.spread ?? 0),
  };
  if (d.arc) w.gravityT = d.arc.gravity / (TICK_RATE * TICK_RATE);
  if (d.rotary) {
    const r = d.rotary;
    w.rotary = {
      ...r,
      upT: 1 / (r.spinUp * TICK_RATE),
      downT: 1 / (r.spinDown * TICK_RATE),
      heatPerShot: d.reload / r.heatTime,
      coolT: 1 / (r.coolTime * TICK_RATE),
      ventT: Math.round(r.vent * TICK_RATE),
    };
  }
  return Object.freeze(w);
}

export const WEAPONS = Object.fromEntries(Object.entries(WEAPON_ROWS).map(([k, d]) => [k, weapon(k, d)]));

// --- Units ---
//
//   hp                health
//   height            how tall it stands, for shots passing over
//   wreck             Alloy left in the wreck (reclaimed from M3 on)
//   weapon, special   keys above; `special` fires only when ordered
//   blast             what it does when it dies: { damage, splash }

const unit = (d) => ({
  special: null,
  blast: null,
  ...d,
  weapon: WEAPONS[d.weapon],
  ...(d.special ? { special: WEAPONS[d.special] } : {}),
  speedT: d.speed / TICK_RATE,
  accelT: d.accel / (TICK_RATE * TICK_RATE),
  brakeT: d.brake / (TICK_RATE * TICK_RATE),
  turnT: degrees(d.turn / TICK_RATE),
});

export const UNIT_DEFS = {
  prime: unit({
    name: 'Prime', cls: 'bot', radius: 15, height: 34, mass: 6, hp: 3500, wreck: 400,
    speed: 54, accel: 110, brake: 220, turn: 220,
    weapon: 'primeRifle', special: 'overcharge', blast: { damage: 900, splash: 260 },
  }),
  trooper: unit({
    name: 'Trooper', cls: 'bot', radius: 8, height: 20, mass: 1, hp: 110, wreck: 12,
    speed: 72, accel: 240, brake: 380, turn: 540, weapon: 'rifle',
  }),
  chatter: unit({
    name: 'Chatter', cls: 'bot', radius: 9, height: 20, mass: 1.3, hp: 150, wreck: 17,
    speed: 64, accel: 210, brake: 340, turn: 460, weapon: 'chainRifle',
  }),
  rocketeer: unit({
    name: 'Rocketeer', cls: 'bot', radius: 8, height: 20, mass: 1.2, hp: 105, wreck: 18,
    speed: 62, accel: 200, brake: 340, turn: 420, weapon: 'rockets',
  }),
  gadfly: unit({
    name: 'Gadfly', cls: 'vehicle', radius: 10, height: 15, mass: 1.5, hp: 110, wreck: 14,
    speed: 128, accel: 170, brake: 260, turn: 260, weapon: 'autogun',
  }),
  anvil: unit({
    name: 'Anvil', cls: 'vehicle', radius: 12, height: 18, mass: 3, hp: 460, wreck: 36,
    speed: 62, accel: 100, brake: 200, turn: 150, weapon: 'cannon',
  }),
  grinder: unit({
    name: 'Grinder', cls: 'vehicle', radius: 12, height: 19, mass: 3.3, hp: 560, wreck: 50,
    speed: 57, accel: 90, brake: 200, turn: 140, weapon: 'chainCannon',
  }),
  howler: unit({
    name: 'Howler', cls: 'vehicle', radius: 13, height: 20, mass: 3.4, hp: 240, wreck: 70,
    speed: 50, accel: 70, brake: 170, turn: 110, weapon: 'howitzer',
  }),
  drumfire: unit({
    name: 'Drumfire', cls: 'vehicle', radius: 14, height: 21, mass: 3.8, hp: 270, wreck: 98,
    speed: 47, accel: 65, brake: 170, turn: 100, weapon: 'chainMortar',
  }),
};
export const UNIT_TYPES = Object.keys(UNIT_DEFS);
