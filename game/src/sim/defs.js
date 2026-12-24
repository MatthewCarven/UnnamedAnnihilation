// Unit, building, weapon and movement-class definitions. Data only: the sim reads these,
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
//   damage            on a direct hit. vs: multiplier by movement class, or
//                     `building`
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
//   power             what it draws, for the guns that need any. A plain gun: Power
//                     a shot, taken in while it reloads. A rotary: Power a second
//                     at full spin. A special: Power a shot, taken in while it
//                     recharges. All of it is a rate, and a stall slows it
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
    ...rifle, range: 195, damage: 3.7, reload: 0.1, spread: 4.5, power: 2,
    rotary: { minRate: 0.2, spinUp: 2.2, spinDown: 1.8, heatTime: 7, coolTime: 6, vent: 2.6 },
  },
  cannon,
  chainCannon: {
    ...cannon, range: 215, damage: 9, reload: 0.15, spread: 4, splash: 0, look: 'bullet', turn: 110, power: 4,
    rotary: { minRate: 0.2, spinUp: 2.4, spinDown: 2, heatTime: 8, coolTime: 7, vent: 3 },
  },
  howitzer,
  chainMortar: {
    ...howitzer, range: 760, damage: 30, reload: 0.6, splash: 38, power: 8,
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
  // Turrets. The Spinner Post is the Pulse Tower's rotary cousin: bullets, not bolts.
  pulse: {
    range: 330, damage: 45, reload: 1.5, speed: 1100, spread: 0.4, power: 20,
    turn: 200, swing: 180, muzzle: [16, 30], size: 2, look: 'pulse',
  },
  spinner: {
    range: 275, damage: 7, reload: 0.1, speed: 680, spread: 3.5, power: 12,
    turn: 160, swing: 180, muzzle: [16, 28], size: 1.5, look: 'bullet',
    rotary: { minRate: 0.2, spinUp: 2.4, spinDown: 2, heatTime: 8, coolTime: 7, vent: 3 },
  },
  // The Prime's player-triggered shot: 40 Power a second for 15 s to recharge.
  surge: {
    range: 300, damage: 700, speed: 440, spread: 0, splash: 75, hurtsFriends: true, cooldown: 15, power: 600,
    turn: 260, swing: 120, muzzle: [19, 22], size: 5, look: 'surge',
  },
};

function weapon(key, d) {
  const w = {
    minRange: 0, splash: 0, spread: 0, power: 0, steady: false, hurtsFriends: false, vs: null, arc: null, rotary: null,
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
  // Power a tick, loading or spinning at full speed.
  w.powerT = d.rotary ? w.power / TICK_RATE : w.power / (w.cooldownT || w.reloadT);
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
//   wreck             Alloy left in the wreck, for builders to reclaim. It also says
//                     whose wrecks are good enough for whom to salvage (SALVAGE)
//   weapon, special   keys above; `special` fires only when ordered. Builders
//                     have no weapon (null)
//   blast             what it does when it dies: { damage, splash }
//   cost, work        what a factory pays for one, spread over the job; and how
//                     long the job is, in seconds at work rate 1. Repairs go by
//                     them too, so units no factory makes have them as well
//   builds            building types it can put up, at `workRate`, from up to
//                     `buildRange` away from the footprint's edge
//   makes             { alloy, power } a second, wherever it is

const unit = (d) => ({
  special: null,
  blast: null,
  cost: null,
  work: 0,
  builds: null,
  workRate: 0,
  buildRange: 0,
  makes: null,
  ...d,
  weapon: d.weapon ? WEAPONS[d.weapon] : null,
  ...(d.special ? { special: WEAPONS[d.special] } : {}),
  speedT: d.speed / TICK_RATE,
  accelT: d.accel / (TICK_RATE * TICK_RATE),
  brakeT: d.brake / (TICK_RATE * TICK_RATE),
  turnT: degrees(d.turn / TICK_RATE),
});

/** What a builder can put up, in the order the panel shows them. */
const T1_BUILDINGS = [
  'extractor', 'solar', 'silo', 'battery', 'botYard', 'motorYard', 'wind', 'geo', 'pulseTower', 'spinnerPost', 'barricade',
];

export const UNIT_DEFS = {
  prime: unit({
    name: 'Prime', cls: 'bot', radius: 15, height: 34, mass: 6, hp: 3500, wreck: 400,
    speed: 54, accel: 110, brake: 220, turn: 220,
    weapon: 'primeRifle', special: 'surge', blast: { damage: 900, splash: 260 },
    cost: { alloy: 1600, power: 12800 }, work: 160,
    builds: T1_BUILDINGS, workRate: 1, buildRange: 110,
    makes: { alloy: 1, power: 10 }, // a trickle, so nobody can get stuck for good
  }),
  builderBot: unit({
    name: 'Builder Bot', cls: 'bot', radius: 9, height: 20, mass: 1.3, hp: 160, wreck: 22,
    speed: 66, accel: 210, brake: 340, turn: 460, weapon: null,
    cost: { alloy: 90, power: 720 }, work: 18,
    builds: T1_BUILDINGS, workRate: 0.5, buildRange: 100,
  }),
  builderRover: unit({
    name: 'Builder Rover', cls: 'vehicle', radius: 12, height: 18, mass: 2.6, hp: 340, wreck: 32,
    speed: 88, accel: 130, brake: 230, turn: 190, weapon: null,
    cost: { alloy: 130, power: 1040 }, work: 24,
    builds: T1_BUILDINGS, workRate: 0.7, buildRange: 100,
  }),
  trooper: unit({
    name: 'Trooper', cls: 'bot', radius: 8, height: 20, mass: 1, hp: 110, wreck: 12,
    speed: 72, accel: 240, brake: 380, turn: 540, weapon: 'rifle',
    cost: { alloy: 50, power: 400 }, work: 10,
  }),
  chatter: unit({
    name: 'Chatter', cls: 'bot', radius: 9, height: 20, mass: 1.3, hp: 165, wreck: 17,
    speed: 64, accel: 210, brake: 340, turn: 460, weapon: 'chainRifle',
    cost: { alloy: 70, power: 560 }, work: 14,
  }),
  stovepipe: unit({
    name: 'Stovepipe', cls: 'bot', radius: 8, height: 20, mass: 1.2, hp: 105, wreck: 18,
    speed: 62, accel: 200, brake: 340, turn: 420, weapon: 'rockets',
    cost: { alloy: 75, power: 600 }, work: 15,
  }),
  gadfly: unit({
    name: 'Gadfly', cls: 'vehicle', radius: 10, height: 15, mass: 1.5, hp: 110, wreck: 14,
    speed: 128, accel: 170, brake: 260, turn: 260, weapon: 'autogun',
    cost: { alloy: 56, power: 450 }, work: 11,
  }),
  anvil: unit({
    name: 'Anvil', cls: 'vehicle', radius: 12, height: 18, mass: 3, hp: 460, wreck: 36,
    speed: 62, accel: 100, brake: 200, turn: 150, weapon: 'cannon',
    cost: { alloy: 145, power: 1160 }, work: 24,
  }),
  riveter: unit({
    name: 'Riveter', cls: 'vehicle', radius: 12, height: 19, mass: 3.3, hp: 560, wreck: 50,
    speed: 57, accel: 90, brake: 200, turn: 140, weapon: 'chainCannon',
    cost: { alloy: 200, power: 1600 }, work: 33,
  }),
  highball: unit({
    name: 'Highball', cls: 'vehicle', radius: 13, height: 20, mass: 3.4, hp: 240, wreck: 70,
    speed: 50, accel: 70, brake: 170, turn: 110, weapon: 'howitzer',
    cost: { alloy: 280, power: 2240 }, work: 46,
  }),
  drumroll: unit({
    name: 'Drumroll', cls: 'vehicle', radius: 14, height: 21, mass: 3.8, hp: 270, wreck: 98,
    speed: 47, accel: 65, brake: 170, turn: 100, weapon: 'chainMortar',
    cost: { alloy: 392, power: 3136 }, work: 64,
  }),
};
export const UNIT_TYPES = Object.keys(UNIT_DEFS);

// --- Buildings ---
//
//   w, h              footprint, in tiles
//   height, hp        as for units
//   cost, work        paid as the work is done; seconds for one Prime
//   role              extractor, generator, silo, battery, factory, gun or wall:
//                     what the neighbour rules go by
//   on                must cover one of these: 'deposit' or 'vent'. Nothing else
//                     may cover either
//   makes             { alloy, power } a second. An extractor's is multiplied by
//                     the richness of its deposit
//   wind              Power a second for each unit of wind speed, on top
//   weapon            guns: a key above
//   stores            { alloy, power } of room it adds
//   blast             as for units. An unfinished one goes off in proportion
//   wreck             Alloy in the rubble: a quarter of what it cost
//   builds, workRate  factories: the units it makes, and how fast
//   exit              factories: tiles kept clear for what comes out,
//                     { dx, dy, w, h } from the building's top-left tile
//
// `cls` is what weapons' `vs` tables call them.

const NOTHING = Object.freeze({ alloy: 0, power: 0 });

const building = (d) => ({
  cls: 'building',
  on: null,
  wind: 0,
  makes: NOTHING,
  stores: NOTHING,
  blast: null,
  builds: null,
  workRate: 0,
  exit: null,
  wreck: Math.floor(d.cost.alloy / 4),
  ...d,
  weapon: d.weapon ? WEAPONS[d.weapon] : null,
});

export const BUILDING_DEFS = {
  extractor: building({
    name: 'Extractor', role: 'extractor', on: 'deposit', w: 2, h: 2, height: 22, hp: 400,
    cost: { alloy: 60, power: 400 }, work: 10, makes: { alloy: 2, power: 0 },
  }),
  solar: building({
    name: 'Solar Array', role: 'generator', w: 2, h: 2, height: 14, hp: 260,
    cost: { alloy: 100, power: 0 }, work: 12, makes: { alloy: 0, power: 8 },
    blast: { damage: 220, splash: 90 },
  }),
  silo: building({
    name: 'Alloy Silo', role: 'silo', w: 2, h: 2, height: 32, hp: 500,
    cost: { alloy: 120, power: 300 }, work: 12, stores: { alloy: 1000, power: 0 },
  }),
  battery: building({
    name: 'Battery', role: 'battery', w: 1, h: 1, height: 20, hp: 220,
    cost: { alloy: 80, power: 600 }, work: 12, stores: { alloy: 0, power: 2000 },
    blast: { damage: 400, splash: 110 },
  }),
  botYard: building({
    name: 'Bot Yard', role: 'factory', w: 4, h: 3, height: 36, hp: 1600,
    cost: { alloy: 450, power: 1200 }, work: 30,
    builds: ['trooper', 'chatter', 'stovepipe', 'builderBot'], workRate: 1, exit: { dx: 0, dy: 3, w: 4, h: 2 },
  }),
  motorYard: building({
    name: 'Motor Yard', role: 'factory', w: 4, h: 4, height: 38, hp: 2200,
    cost: { alloy: 600, power: 2000 }, work: 40,
    builds: ['gadfly', 'anvil', 'riveter', 'builderRover'], workRate: 1, exit: { dx: 0, dy: 4, w: 4, h: 2 },
  }),
  wind: building({
    name: 'Wind Turbine', role: 'generator', w: 2, h: 2, height: 40, hp: 200,
    cost: { alloy: 75, power: 0 }, work: 9, wind: 0.6,
    blast: { damage: 80, splash: 70 },
  }),
  geo: building({
    name: 'Geothermal Tap', role: 'generator', on: 'vent', w: 3, h: 3, height: 26, hp: 700,
    cost: { alloy: 250, power: 1500 }, work: 30, makes: { alloy: 0, power: 40 },
    blast: { damage: 700, splash: 140 },
  }),
  pulseTower: building({
    name: 'Pulse Tower', role: 'gun', w: 2, h: 2, height: 34, hp: 650,
    cost: { alloy: 120, power: 900 }, work: 15, weapon: 'pulse',
  }),
  spinnerPost: building({
    name: 'Spinner Post', role: 'gun', w: 2, h: 2, height: 32, hp: 750,
    cost: { alloy: 170, power: 1260 }, work: 21, weapon: 'spinner',
  }),
  barricade: building({
    name: 'Barricade', role: 'wall', w: 1, h: 1, height: 22, hp: 600,
    cost: { alloy: 15, power: 0 }, work: 2,
  }),
};
export const BUILDING_TYPES = Object.keys(BUILDING_DEFS);

/** A repair costs, and takes, this share of what making the thing did, for the share of its health put back. */
export const REPAIR_SHARE = 0.5;

/** Scrapping your own building gives back this share of its Alloy, times how whole it is. */
export const SCRAP_SHARE = 0.5;

/** Reclaiming takes this much Alloy a second out of a wreck, at work rate 1. */
export const RECLAIM_RATE = 10;

/**
 * Salvage: a unit strips a wreck to better its gun. How long that takes (seconds);
 * the least the wreck must hold, as a share of what the unit's own would; the most
 * marks a unit can have; and what each adds to its damage.
 */
export const SALVAGE = Object.freeze({ time: 3, share: 0.5, marks: 3, damage: 0.2 });

/** The biggest circle a reclaim or salvage order can cover: its radius, in world units. */
export const AREA_MAX = 1500;

/** The steepest ground a building can stand on (rise over run, as map.slope). */
export const BUILD_SLOPE = 0.35;

/** What each side has to begin with, and the room it has before any storage is built. */
export const START_STOCK = Object.freeze({ alloy: 1000, power: 1000 });
export const START_ROOM = Object.freeze({ alloy: 1500, power: 1500 });

/**
 * The neighbour bonus: a finished `giver` sharing a tile of edge with a finished
 * `taker` of the same side helps it by `step`, counting up to `cap` neighbours.
 * Givers and takers are roles; `gun` is any turret (they all spend Power).
 * `key` is what the building's `bonus` table calls it.
 */
export const NEIGHBOUR_RULES = [
  { key: 'factoryPower', giver: 'generator', taker: 'factory', step: 0.1, cap: 3, label: 'less Power' },
  { key: 'gunPower', giver: 'generator', taker: 'gun', step: 0.1, cap: 3, label: 'less Power to fire' },
  { key: 'factoryAlloy', giver: 'silo', taker: 'factory', step: 0.05, cap: 3, label: 'less Alloy' },
  { key: 'extractorAlloy', giver: 'silo', taker: 'extractor', step: 0.05, cap: 3, label: 'more Alloy' },
  { key: 'generatorPower', giver: 'battery', taker: 'generator', step: 0.05, cap: 3, label: 'more Power' },
];
