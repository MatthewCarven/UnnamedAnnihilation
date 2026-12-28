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
// Bots get 1.0 (45 degrees): only the sheerest cliffs stop them. Giants get up nearly
// anything, and step over whatever has a role in `over`. A crawler rolls over the same, but
// it's no climber. Nothing enters water yet.
export const MOVE_CLASSES = {
  bot: { maxSlope: 1.0, over: [] },
  vehicle: { maxSlope: 0.6, over: [] },
  walker: { maxSlope: 1.6, over: ['wall'] },
  crawler: { maxSlope: 0.8, over: ['wall'] },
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
//   siege             for taking down bases from far off: left to itself it picks
//                     buildings and whoever stands still, not whoever is nearest
//   muzzle            [ahead of the unit's centre, above the ground]
//   arms              a gun on either side, so far from the middle, that fire in turn (with `burst: 2`)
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
//   burst, gap        so many shots one after the other, `gap` seconds apart, and then `reload`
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

const heavyCannon = {
  range: 295, damage: 170, reload: 2.5, speed: 520, spread: 0.6, splash: 34,
  turn: 85, swing: 180, muzzle: [23, 17], size: 3, look: 'shell',
};
const twinCannon = {
  range: 380, damage: 420, reload: 2.6, burst: 2, gap: 0.55, speed: 560, spread: 0.6, splash: 45,
  turn: 60, swing: 100, muzzle: [40, 44], arms: 27, size: 4.5, look: 'shell',
};
const siegeGun = {
  range: 2200, minRange: 500, damage: 650, reload: 12, splash: 110, power: 1200, siege: true,
  arc: { gravity: 170, climbs: [1.1, 1.9, 3.4], scatter: 0.012 },
  turn: 16, swing: 180, muzzle: [46, 40], size: 5, look: 'siege',
};
/** Most of the map: from one base to the other, but on the biggest maps. */
const skyGun = {
  ...siegeGun, range: 5200, minRange: 900, damage: 1500, reload: 14, splash: 150, power: 3500,
  arc: { ...siegeGun.arc, scatter: 0.011 }, turn: 9, muzzle: [80, 52], size: 7,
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
  // T2: heavy tanks, heavy turrets, and the two big guns.
  heavyCannon,
  heavyChain: {
    ...heavyCannon, range: 270, damage: 30, reload: 0.14, spread: 3.2, splash: 0, size: 2, look: 'bullet', turn: 75, power: 9,
    rotary: { minRate: 0.2, spinUp: 2.5, spinDown: 2.2, heatTime: 9, coolTime: 8, vent: 3.2 },
  },
  lance: {
    range: 430, damage: 140, reload: 2, speed: 2600, spread: 0.2, power: 80,
    turn: 130, swing: 180, muzzle: [20, 40], size: 2.5, look: 'lance',
  },
  heavySpinner: {
    range: 350, damage: 16, reload: 0.09, speed: 760, spread: 3, power: 34,
    turn: 120, swing: 180, muzzle: [22, 34], size: 2, look: 'bullet',
    rotary: { minRate: 0.2, spinUp: 3, spinDown: 2.4, heatTime: 10, coolTime: 8, vent: 3.6 },
  },
  siegeGun,
  chainSiege: {
    ...siegeGun, range: 1900, damage: 155, reload: 0.8, splash: 80, size: 3.5, power: 170, turn: 13,
    arc: { ...siegeGun.arc, scatter: 0.085 },
    rotary: { minRate: 0.2, spinUp: 8, spinDown: 6, heatTime: 20, coolTime: 16, vent: 8 },
  },
  // T3: what the giants carry, one on each arm.
  twinCannon,
  twinChain: {
    ...twinCannon, range: 340, damage: 60, reload: 0.07, gap: 0.07, spread: 3.2, splash: 32, size: 2.6, look: 'bullet', turn: 52, power: 40,
    rotary: { minRate: 0.2, spinUp: 3, spinDown: 2.6, heatTime: 10, coolTime: 8, vent: 3.6 },
  },
  // A Longreach that goes along with the army, with a little less of everything.
  crawlerGun: {
    ...siegeGun, range: 1700, minRange: 420, damage: 600, reload: 11, splash: 105, power: 900, steady: true,
    arc: { ...siegeGun.arc, scatter: 0.016 }, turn: 20, muzzle: [48, 38], size: 4.6,
  },
  skyGun,
  chainSky: {
    ...skyGun, range: 4600, damage: 360, reload: 0.9, splash: 115, size: 4.6, power: 850, turn: 7,
    arc: { ...skyGun.arc, scatter: 0.055 },
    rotary: { minRate: 0.2, spinUp: 10, spinDown: 8, heatTime: 24, coolTime: 20, vent: 10 },
  },
  // Only as far as somebody can see for it: it reaches further than the Needle's own eyes.
  needleBeam: {
    range: 520, damage: 190, reload: 4.2, speed: 3000, spread: 0.12, power: 130, vs: { building: 0.5 },
    turn: 240, swing: 60, steady: true, muzzle: [13, 19], size: 1.5, look: 'lance',
  },
  salvo: {
    range: 1050, minRange: 260, damage: 34, reload: 9, burst: 8, gap: 0.16, splash: 40, vs: { bot: 0.35, vehicle: 0.45, building: 1.5 },
    arc: { gravity: 170, climbs: [1.1, 1.9, 3.4], scatter: 0.03 },
    turn: 45, swing: 180, steady: true, muzzle: [8, 24], size: 2.2, look: 'missile',
  },
  // The Prime's player-triggered shot: 40 Power a second for 15 s to recharge.
  surge: {
    range: 300, damage: 700, speed: 440, spread: 0, splash: 75, hurtsFriends: true, cooldown: 15, power: 600,
    turn: 260, swing: 120, muzzle: [19, 22], size: 5, look: 'surge',
  },
};

function weapon(key, d) {
  const w = {
    minRange: 0, splash: 0, spread: 0, arms: 0, power: 0, steady: false, siege: false, hurtsFriends: false, vs: null, arc: null, rotary: null, burst: 1, gap: 0,
    ...d,
    key,
    // Per-tick values the sim uses directly.
    speedT: (d.speed ?? 0) / TICK_RATE,
    reloadT: (d.reload ?? 0) * TICK_RATE,
    gapT: (d.gap ?? 0) * TICK_RATE,
    cooldownT: Math.round((d.cooldown ?? 0) * TICK_RATE),
    turnT: degrees(d.turn / TICK_RATE),
    swingT: degrees(d.swing),
    spreadT: degrees(d.spread ?? 0),
  };
  /** Damage a second at full rate, if it all hits. */
  w.perSecond = d.reload ? (w.damage * w.burst) / (d.reload + (w.burst - 1) * w.gap) : 0;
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
//   cost, work        what a factory pays for one, spread over the job, { alloy, power, isotope }; and how
//                     long the job is, in seconds at work rate 1. Repairs go by
//                     them too, all but the Isotope, so units no factory makes have them as well
//   builds            building types it can put up, at `workRate`, from up to
//                     `buildRange` away from the footprint's edge
//   makes             { alloy, power, isotope } a second, wherever it is
//   sight             how far it sees, from its middle, where no hill is in the way (sight.js)
//   radar             how far off it notices enemies, hills or no hills: that somebody is there, not who
//   jams              its side's units and buildings this near aren't on anybody's radar
//   upkeep            Power a second that its radar or jammer takes

const NOTHING = Object.freeze({ alloy: 0, power: 0, isotope: 0 });
/** Whatever isn't mentioned is none. */
const each = (some) => Object.freeze({ ...NOTHING, ...some });

const unit = (d) => ({
  special: null,
  blast: null,
  work: 0,
  builds: null,
  workRate: 0,
  buildRange: 0,
  radar: 0,
  jams: 0,
  upkeep: 0,
  ...d,
  cost: each(d.cost),
  makes: d.makes ? each(d.makes) : null,
  weapon: d.weapon ? WEAPONS[d.weapon] : null,
  ...(d.special ? { special: WEAPONS[d.special] } : {}),
  speedT: d.speed / TICK_RATE,
  accelT: d.accel / (TICK_RATE * TICK_RATE),
  brakeT: d.brake / (TICK_RATE * TICK_RATE),
  turnT: degrees(d.turn / TICK_RATE),
});

/** What a builder can put up, in the order the panel shows them. An Advanced Builder can do both lists. */
const T1_BUILDINGS = [
  'extractor', 'solar', 'silo', 'battery', 'botYard', 'motorYard', 'wind', 'geo', 'pulseTower', 'spinnerPost', 'barricade', 'radarMast',
];
const T2_BUILDINGS = ['deepExtractor', 'fusionPlant', 'heavyYard', 'limelight', 'turnstile', 'longreach', 'downpour', 'advancedYard', 'longRadar', 'jammerTower'];
const T3_BUILDINGS = ['isotopeTap', 'synthesizer', 'vault', 'crucible', 'bellJar', 'skybreaker', 'skywheel', 'sunfallSilo', 'parasol']; // all that Isotope is about
const ADVANCED_BUILDINGS = [...T1_BUILDINGS, ...T2_BUILDINGS, ...T3_BUILDINGS];

export const UNIT_DEFS = {
  prime: unit({
    name: 'Prime', cls: 'bot', radius: 15, height: 34, mass: 6, hp: 3500, wreck: 400, sight: 480,
    speed: 54, accel: 110, brake: 220, turn: 220,
    weapon: 'primeRifle', special: 'surge', blast: { damage: 900, splash: 260 },
    cost: { alloy: 1600, power: 12800 }, work: 160,
    builds: T1_BUILDINGS, workRate: 1, buildRange: 110,
    makes: { alloy: 1, power: 10 }, // a trickle, so nobody can get stuck for good
  }),
  builderBot: unit({
    name: 'Builder Bot', cls: 'bot', radius: 9, height: 20, mass: 1.3, hp: 160, wreck: 22, sight: 340,
    speed: 66, accel: 210, brake: 340, turn: 460, weapon: null,
    cost: { alloy: 90, power: 720 }, work: 18,
    builds: T1_BUILDINGS, workRate: 0.5, buildRange: 100,
  }),
  builderRover: unit({
    name: 'Builder Rover', cls: 'vehicle', radius: 12, height: 18, mass: 2.6, hp: 340, wreck: 32, sight: 360,
    speed: 88, accel: 130, brake: 230, turn: 190, weapon: null,
    cost: { alloy: 130, power: 1040 }, work: 24,
    builds: T1_BUILDINGS, workRate: 0.7, buildRange: 100,
  }),
  advancedBot: unit({
    name: 'Advanced Builder Bot', cls: 'bot', radius: 11, height: 24, mass: 2, hp: 340, wreck: 80, sight: 380,
    speed: 62, accel: 190, brake: 320, turn: 400, weapon: null,
    cost: { alloy: 240, power: 2000 }, work: 40,
    builds: ADVANCED_BUILDINGS, workRate: 1, buildRange: 120,
  }),
  advancedRover: unit({
    name: 'Advanced Builder Rover', cls: 'vehicle', radius: 14, height: 21, mass: 3.6, hp: 680, wreck: 105, sight: 400,
    speed: 80, accel: 115, brake: 210, turn: 160, weapon: null,
    cost: { alloy: 320, power: 2700 }, work: 52,
    builds: ADVANCED_BUILDINGS, workRate: 1.3, buildRange: 120,
  }),
  trooper: unit({
    name: 'Trooper', cls: 'bot', radius: 8, height: 20, mass: 1, hp: 110, wreck: 12, sight: 400,
    speed: 72, accel: 240, brake: 380, turn: 540, weapon: 'rifle',
    cost: { alloy: 50, power: 400 }, work: 10,
  }),
  chatter: unit({
    name: 'Chatter', cls: 'bot', radius: 9, height: 20, mass: 1.3, hp: 165, wreck: 17, sight: 380,
    speed: 64, accel: 210, brake: 340, turn: 460, weapon: 'chainRifle',
    cost: { alloy: 70, power: 560 }, work: 14,
  }),
  stovepipe: unit({
    name: 'Stovepipe', cls: 'bot', radius: 8, height: 20, mass: 1.2, hp: 105, wreck: 18, sight: 420,
    speed: 62, accel: 200, brake: 340, turn: 420, weapon: 'rockets',
    cost: { alloy: 75, power: 600 }, work: 15,
  }),
  gadfly: unit({
    name: 'Gadfly', cls: 'vehicle', radius: 10, height: 15, mass: 1.5, hp: 110, wreck: 14, sight: 640,
    speed: 128, accel: 170, brake: 260, turn: 260, weapon: 'autogun',
    cost: { alloy: 56, power: 450 }, work: 11,
  }),
  anvil: unit({
    name: 'Anvil', cls: 'vehicle', radius: 12, height: 18, mass: 3, hp: 460, wreck: 36, sight: 420,
    speed: 62, accel: 100, brake: 200, turn: 150, weapon: 'cannon',
    cost: { alloy: 145, power: 1160 }, work: 24,
  }),
  riveter: unit({
    name: 'Riveter', cls: 'vehicle', radius: 12, height: 19, mass: 3.3, hp: 560, wreck: 50, sight: 400,
    speed: 57, accel: 90, brake: 200, turn: 140, weapon: 'chainCannon',
    cost: { alloy: 200, power: 1600 }, work: 33,
  }),
  highball: unit({
    name: 'Highball', cls: 'vehicle', radius: 13, height: 20, mass: 3.4, hp: 240, wreck: 70, sight: 380,
    speed: 50, accel: 70, brake: 170, turn: 110, weapon: 'howitzer',
    cost: { alloy: 280, power: 2240 }, work: 46,
  }),
  drumroll: unit({
    name: 'Drumroll', cls: 'vehicle', radius: 14, height: 21, mass: 3.8, hp: 270, wreck: 98, sight: 380,
    speed: 47, accel: 65, brake: 170, turn: 100, weapon: 'chainMortar',
    cost: { alloy: 392, power: 3136 }, work: 64,
  }),
  slab: unit({
    name: 'Slab', cls: 'vehicle', radius: 15, height: 21, mass: 7, hp: 1800, wreck: 112, sight: 440,
    speed: 46, accel: 62, brake: 150, turn: 95, weapon: 'heavyCannon',
    cost: { alloy: 450, power: 3600 }, work: 70,
  }),
  millstone: unit({
    name: 'Millstone', cls: 'vehicle', radius: 15.5, height: 23, mass: 7.6, hp: 2600, wreck: 150, sight: 420,
    speed: 42, accel: 56, brake: 150, turn: 88, weapon: 'heavyChain',
    cost: { alloy: 600, power: 4800 }, work: 93,
  }),
  needle: unit({
    name: 'Needle', cls: 'bot', radius: 9, height: 25, mass: 1.3, hp: 190, wreck: 65, sight: 460,
    speed: 58, accel: 190, brake: 330, turn: 400, weapon: 'needleBeam',
    cost: { alloy: 260, power: 2300 }, work: 42,
  }),
  volley: unit({
    name: 'Volley', cls: 'vehicle', radius: 14, height: 22, mass: 3.6, hp: 260, wreck: 88, sight: 380,
    speed: 50, accel: 70, brake: 170, turn: 110, weapon: 'salvo',
    cost: { alloy: 350, power: 2900 }, work: 56,
  }),
  murk: unit({
    name: 'Murk', cls: 'vehicle', radius: 12, height: 22, mass: 2.8, hp: 320, wreck: 45, sight: 360,
    speed: 60, accel: 100, brake: 200, turn: 150, weapon: null, jams: 480, upkeep: 8,
    cost: { alloy: 180, power: 1600 }, work: 30,
  }),
  // The giants. A Crucible's work, and nothing else in the game is a match for one alone.
  steeplejack: unit({
    name: 'Steeplejack', cls: 'walker', radius: 27, height: 60, mass: 34, hp: 13000, wreck: 600, sight: 540,
    speed: 38, accel: 50, brake: 130, turn: 80, weapon: 'twinCannon', blast: { damage: 500, splash: 150 },
    cost: { alloy: 1900, power: 16000, isotope: 500 }, work: 200,
  }),
  carousel: unit({
    name: 'Carousel', cls: 'walker', radius: 28, height: 62, mass: 38, hp: 17000, wreck: 840, sight: 500,
    speed: 35, accel: 45, brake: 130, turn: 74, weapon: 'twinChain', blast: { damage: 500, splash: 150 },
    cost: { alloy: 2660, power: 22400, isotope: 700 }, work: 280,
  }),
  groundswell: unit({
    name: 'Groundswell', cls: 'crawler', radius: 26, height: 44, mass: 36, hp: 6500, wreck: 700, sight: 420,
    speed: 26, accel: 24, brake: 90, turn: 40, weapon: 'crawlerGun', blast: { damage: 500, splash: 150 },
    cost: { alloy: 2200, power: 19000, isotope: 550 }, work: 230,
  }),
};
export const UNIT_TYPES = Object.keys(UNIT_DEFS);
/** The biggest unit's radius, for whoever has to search far enough round a place. */
export const WIDEST = Math.max(...Object.values(UNIT_DEFS).map((d) => d.radius));
/** Units this wide have a formation of their own, in front of the others'. */
export const GIANT = 20;

// --- Missiles ---
//
// What a Sunfall Silo and a Parasol make for themselves and keep until it's wanted (missiles.js).
//
//   cost, work        as for units
//   damage, splash    the blast when it lands. It hurts everybody there, friends too, and less towards the rim
//   minRange          it can't come down any nearer to its silo than that. Any further is fine
//   lift, speed       how long it's in the air: `lift` seconds, and one more for every `speed` world units of the way

export const MISSILE_DEFS = {
  sunfall: {
    name: 'Sunfall', cost: each({ alloy: 1500, power: 24000, isotope: 600 }), work: 180,
    damage: 9000, splash: 420, minRange: 900, lift: 10, speed: 260,
  },
  interceptor: { name: 'Interceptor', cost: each({ alloy: 350, power: 5000, isotope: 120 }), work: 60 },
};
export const MISSILE_TYPES = Object.keys(MISSILE_DEFS);

// --- Buildings ---
//
//   w, h              footprint, in tiles
//   height, hp        as for units
//   cost, work        paid as the work is done; seconds for one Prime
//   role              extractor, generator, silo, battery, factory, gun, wall and so on:
//                     what the neighbour rules go by
//   tier              tech level: 1, or 2 and 3 for what only an Advanced Builder can put up
//   lot               which tab of the panel it's under, if that's not its tech level's: 3 is all that's about Isotope
//   on                must cover one of these: 'deposit', 'vent' or 'rift'. Nothing else
//                     may cover any of them
//   replaces          can go up in exactly the place of a finished building of this type of
//                     your own, which comes down as it's started
//   makes             { alloy, power, isotope } a second. An extractor's is multiplied by
//                     the richness of its deposit; what's on a rift only pays while its side holds that (rifts.js)
//   turns             { power, isotope }: takes so much Power a second, if there's any to spare, and makes so much Isotope of it
//   wind              Power a second for each unit of wind speed, on top
//   weapon            guns: a key above
//   stores            { alloy, power, isotope } of room it adds
//   blast             as for units. An unfinished one goes off in proportion
//   wreck             Alloy in the rubble: a quarter of what it cost
//   builds, workRate  factories: the units it makes, and how fast
//   loads             makes missiles, at `workRate` too, and keeps them: { type, room: how many, launches: it sends them where
//                     it's told, covers: or up by itself, at what's coming down that near, alone: it goes on making them by itself }
//   shield            a dome that stops shots from outside (shields.js): { radius, strength: how much damage it can
//                     take, fill: how much of that comes back in a second, power: what each point of it takes, back:
//                     the share of its strength at which one that was broken goes up again }
//   exit              factories: tiles kept clear for what comes out,
//                     { dx, dy, w, h } from the building's top-left tile
//   sight, radar, jams, upkeep   as for units. An unfinished one sees SITE_SIGHT, and no more
//
// `cls` is what weapons' `vs` tables call them.

const building = (d) => ({
  cls: 'building',
  tier: 1,
  lot: d.tier ?? 1,
  on: null,
  replaces: null,
  wind: 0,
  turns: null,
  blast: null,
  builds: null,
  workRate: 0,
  exit: null,
  loads: null,
  shield: null,
  sight: 260,
  radar: 0,
  jams: 0,
  upkeep: 0,
  wreck: Math.floor(d.cost.alloy / 4),
  ...d,
  cost: each(d.cost),
  makes: each(d.makes),
  stores: each(d.stores),
  weapon: d.weapon ? WEAPONS[d.weapon] : null,
  shield: d.shield ? Object.freeze({ ...d.shield, fillT: d.shield.fill / TICK_RATE }) : null,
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
    name: 'Bot Yard', role: 'factory', w: 4, h: 3, height: 36, hp: 1600, sight: 340,
    cost: { alloy: 450, power: 1200 }, work: 30,
    builds: ['trooper', 'chatter', 'stovepipe', 'builderBot', 'advancedBot'], workRate: 1, exit: { dx: 0, dy: 3, w: 4, h: 2 },
  }),
  motorYard: building({
    name: 'Motor Yard', role: 'factory', w: 4, h: 4, height: 38, hp: 2200, sight: 340,
    cost: { alloy: 600, power: 2000 }, work: 40,
    builds: ['gadfly', 'anvil', 'riveter', 'builderRover', 'advancedRover'], workRate: 1, exit: { dx: 0, dy: 4, w: 4, h: 2 },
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
    name: 'Pulse Tower', role: 'gun', w: 2, h: 2, height: 34, hp: 650, sight: 480,
    cost: { alloy: 120, power: 900 }, work: 15, weapon: 'pulse',
  }),
  spinnerPost: building({
    name: 'Spinner Post', role: 'gun', w: 2, h: 2, height: 32, hp: 750, sight: 440,
    cost: { alloy: 170, power: 1260 }, work: 21, weapon: 'spinner',
  }),
  barricade: building({
    name: 'Barricade', role: 'wall', w: 1, h: 1, height: 22, hp: 600,
    cost: { alloy: 15, power: 0 }, work: 2, sight: 90,
  }),
  radarMast: building({
    name: 'Radar Mast', role: 'radar', w: 2, h: 2, height: 46, hp: 320,
    cost: { alloy: 110, power: 900 }, work: 14, sight: 420, radar: 1500, upkeep: 5,
  }),
  deepExtractor: building({
    name: 'Deep Extractor', role: 'extractor', tier: 2, on: 'deposit', replaces: 'extractor', w: 2, h: 2, height: 30, hp: 1100,
    cost: { alloy: 330, power: 2800 }, work: 36, makes: { alloy: 5, power: 0 },
  }),
  fusionPlant: building({
    name: 'Fusion Plant', role: 'generator', tier: 2, w: 3, h: 3, height: 34, hp: 1700,
    cost: { alloy: 950, power: 9000 }, work: 95, makes: { alloy: 0, power: 150 },
    blast: { damage: 1500, splash: 230 },
  }),
  heavyYard: building({
    name: 'Heavy Motor Yard', role: 'factory', tier: 2, w: 5, h: 4, height: 44, hp: 4000, sight: 380,
    cost: { alloy: 900, power: 5600 }, work: 66,
    builds: ['slab', 'millstone', 'highball', 'drumroll', 'volley', 'murk'], workRate: 1.5, exit: { dx: 0, dy: 4, w: 5, h: 2 },
  }),
  advancedYard: building({
    name: 'Advanced Bot Yard', role: 'factory', tier: 2, w: 5, h: 3, height: 42, hp: 3000, sight: 380,
    cost: { alloy: 700, power: 4400 }, work: 52,
    builds: ['needle', 'chatter', 'stovepipe', 'advancedBot'], workRate: 1.5, exit: { dx: 0, dy: 3, w: 5, h: 2 },
  }),
  limelight: building({
    name: 'Limelight', role: 'gun', tier: 2, w: 2, h: 2, height: 44, hp: 2400, sight: 580,
    cost: { alloy: 420, power: 3600 }, work: 46, weapon: 'lance',
  }),
  turnstile: building({
    name: 'Turnstile', role: 'gun', tier: 2, w: 2, h: 2, height: 38, hp: 3200, sight: 500,
    cost: { alloy: 590, power: 5000 }, work: 64, weapon: 'heavySpinner',
  }),
  longreach: building({
    name: 'Longreach', role: 'gun', tier: 2, w: 3, h: 3, height: 42, hp: 2800, sight: 420,
    cost: { alloy: 1800, power: 16000 }, work: 150, weapon: 'siegeGun',
  }),
  downpour: building({
    name: 'Downpour', role: 'gun', tier: 2, w: 3, h: 3, height: 42, hp: 3200, sight: 420,
    cost: { alloy: 2500, power: 22000 }, work: 208, weapon: 'chainSiege',
  }),
  longRadar: building({
    name: 'Long-range Radar', role: 'radar', tier: 2, w: 3, h: 3, height: 54, hp: 900,
    cost: { alloy: 420, power: 3800 }, work: 44, sight: 460, radar: 3200, upkeep: 25,
  }),
  jammerTower: building({
    name: 'Jammer Tower', role: 'jammer', tier: 2, w: 2, h: 2, height: 48, hp: 700,
    cost: { alloy: 360, power: 3200 }, work: 40, sight: 360, jams: 760, upkeep: 30,
  }),
  isotopeTap: building({
    name: 'Isotope Tap', role: 'tap', tier: 2, lot: 3, on: 'rift', w: 3, h: 3, height: 34, hp: 1700,
    cost: { alloy: 480, power: 4000 }, work: 48, makes: { isotope: 2 },
  }),
  synthesizer: building({
    name: 'Synthesizer', role: 'synthesizer', tier: 2, lot: 3, w: 3, h: 3, height: 36, hp: 1500,
    cost: { alloy: 650, power: 6000 }, work: 64, turns: { power: 90, isotope: 0.5 },
  }),
  vault: building({
    name: 'Vault', role: 'silo', tier: 2, lot: 3, w: 3, h: 3, height: 30, hp: 2800,
    cost: { alloy: 750, power: 4000 }, work: 56, stores: { alloy: 5000, power: 6000, isotope: 1500 },
  }),
  crucible: building({
    name: 'Crucible', role: 'factory', tier: 3, w: 6, h: 5, height: 56, hp: 9000, sight: 420,
    cost: { alloy: 1800, power: 16000 }, work: 120,
    builds: ['steeplejack', 'carousel', 'groundswell'], workRate: 2.5, exit: { dx: 0, dy: 5, w: 6, h: 3 },
  }),
  // The end of a long game: guns that reach most of the map, and what keeps their shells out.
  bellJar: building({
    name: 'Bell Jar', role: 'shield', tier: 3, w: 3, h: 3, height: 44, hp: 2200, sight: 320,
    cost: { alloy: 900, power: 9000, isotope: 250 }, work: 80, shield: { radius: 300, strength: 8000, fill: 100, power: 1.5, back: 0.5 },
  }),
  skybreaker: building({
    name: 'Skybreaker', role: 'gun', tier: 3, w: 4, h: 4, height: 54, hp: 4500, sight: 420,
    cost: { alloy: 3600, power: 34000, isotope: 900 }, work: 280, weapon: 'skyGun',
  }),
  skywheel: building({
    name: 'Skywheel', role: 'gun', tier: 3, w: 4, h: 4, height: 54, hp: 5200, sight: 420,
    cost: { alloy: 5000, power: 48000, isotope: 1300 }, work: 390, weapon: 'chainSky',
  }),
  sunfallSilo: building({
    name: 'Sunfall Silo', role: 'launcher', tier: 3, w: 4, h: 4, height: 30, hp: 5000, sight: 320,
    cost: { alloy: 3400, power: 30000, isotope: 800 }, work: 260, workRate: 1,
    loads: Object.freeze({ type: 'sunfall', room: 3, launches: true, covers: 0, alone: false }), blast: { damage: 900, splash: 220 },
  }),
  parasol: building({
    name: 'Parasol', role: 'parasol', tier: 3, w: 3, h: 3, height: 42, hp: 2400, sight: 320,
    cost: { alloy: 1100, power: 11000, isotope: 300 }, work: 95, workRate: 1,
    loads: Object.freeze({ type: 'interceptor', room: 2, launches: false, covers: 1100, alone: true }),
  }),
};
export const BUILDING_TYPES = Object.keys(BUILDING_DEFS);

/** Units and missiles by type: whatever something can be made of in a building. */
export const MADE = { ...UNIT_DEFS, ...MISSILE_DEFS };
/** What a type of building makes when it's told to, or null. A Parasol sees to its own. */
export const makesOf = (type) => {
  const { builds, loads } = BUILDING_DEFS[type];
  return builds ?? (loads && !loads.alone ? [loads.type] : null);
};

/** How far a building sees while it's going up. */
export const SITE_SIGHT = 120;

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
export const START_STOCK = Object.freeze({ alloy: 2000, power: 2000, isotope: 0 });
export const START_ROOM = Object.freeze({ alloy: 2500, power: 2500, isotope: 1000 });

/**
 * Rift vents (rifts.js): how near its middle units have to be to take one, for how long
 * (seconds) with nobody else there, and the Isotope a second it pays whoever holds it.
 */
export const RIFT = Object.freeze({ radius: 192, time: 10, makes: 0.5 });

/** A Synthesizer leaves this share of the room for Power alone. */
export const SYNTH_LEAVES = 0.5;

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
