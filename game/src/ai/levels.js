// How the levels differ, and how one game differs from the next. Numbers only: nothing
// else in src/ai/ knows what level it's playing at. No level is given anything the
// others aren't: they differ in how often they look, how much they do at once, how
// well they choose and how hard they press.

import { TICK_RATE } from '../sim/constants.js';

const seconds = (s) => s * TICK_RATE;

// Looking and doing:
//   look      ticks between two looks at the whole game
//   hands     builders given a new job per look
//   queue     units waiting in each factory: with 1 it stands still until the next look
// The base:
//   builders  most builders, apart from the Prime
//   yards     most factories
//   digs      most Extractors on a small map; more on a bigger one
//   claim     how far it goes for a deposit, as a share of the way to the enemy
//   guns      turrets for the front of the base once its income is good; and `posts`: does it guard outlying Extractors too?
//   savvy     reads the wind, uses the geothermal vent and the neighbour bonus
// The army:
//   army      most fighting units
//   lean      how far it builds what beats the enemy's units (0: not at all)
//   first     no attack or raid before this, `rest` between two attacks
//   force     the least it attacks with (Alloy's worth); each wave after that is 40% bigger than the last
//   mercy     so many attacks are just that big, and come by the clock, whatever they'll meet. Then it presses: it sends all it
//             can spare, and more after it, and goes for the Prime with everybody once the enemy's army is broken
//   match     and it presses sooner against an army this many times its own
//   odds      goes if it's this much stronger than what it expects to meet...
//   patience  ...and settles for less the longer it has waited, down to `settle` of that after so long
//   wary      how much of the enemy's army it reckons with when it works that out
//   nerve     breaks off when it's down to this share of the enemy's strength
//   prongs    attacks at once; `raids` the same for small fast groups after Extractors
//   guard     share of the army that stays home
// The Prime:
//   shy       backs off from enemies who are this far from having it in range
//   surge     the least a Surge Shot must be worth to it, in Alloy
export const SKILL = Object.freeze({
  easy: {
    look: 60, hands: 1, queue: 1,
    builders: 2, yards: 2, digs: 4, claim: 0.4, guns: 2, posts: false, savvy: false,
    army: 30, lean: 0, first: seconds(720), rest: seconds(120), force: 200, mercy: 5, match: Infinity, odds: 0.9, patience: seconds(150), settle: 0, wary: 0.3, nerve: 0.2,
    prongs: 1, raids: 0, guard: 0.6,
    shy: 80, surge: 200,
  },
  normal: {
    look: 40, hands: 1, queue: 1,
    builders: 4, yards: 4, digs: 6, claim: 0.5, guns: 4, posts: true, savvy: true,
    army: 60, lean: 0.5, first: seconds(480), rest: seconds(60), force: 450, mercy: 4, match: 1.2, odds: 1.1, patience: seconds(180), settle: 0.4, wary: 0.7, nerve: 0.55,
    prongs: 1, raids: 1, guard: 0.25,
    shy: 170, surge: 110,
  },
  hard: {
    look: 12, hands: 2, queue: 2,
    builders: 8, yards: 9, digs: 40, claim: 0.65, guns: 2, posts: false, savvy: true,
    army: 90, lean: 1, first: seconds(360), rest: seconds(15), force: 500, mercy: 0, match: 0, odds: 1.4, patience: seconds(180), settle: 0.5, wary: 1, nerve: 1.1,
    prongs: 2, raids: 1, guard: 0.1,
    shy: 130, surge: 90,
  },
});

// Temperaments, one picked for each game:
//   opening   what goes up first, in this order (what the start gives counts)
//   taste     how much it likes each unit, whatever the enemy has
//   raiders   Gadflies it likes to have about
//   haste     multiplies `rest` and `patience`, and `first` if that makes it later
//   guns      multiplies the turrets
//   wheels    share of its factories that are Motor Yards
export const TEMPERS = Object.freeze([
  {
    key: 'steady', raiders: 3, haste: 1, guns: 1, wheels: 0.5,
    opening: ['extractor', 'solar', 'extractor', 'botYard', 'solar', 'extractor', 'solar', 'extractor', 'solar'],
    taste: { trooper: 1, chatter: 0.8, stovepipe: 0.6, gadfly: 0.2, anvil: 1.3, riveter: 0.7 },
  },
  {
    key: 'swarm', raiders: 3, haste: 0.8, guns: 0.7, wheels: 0.25,
    opening: ['extractor', 'extractor', 'solar', 'botYard', 'solar', 'extractor', 'extractor', 'solar', 'solar'],
    taste: { trooper: 1.4, chatter: 1.4, stovepipe: 0.8, gadfly: 0.2, anvil: 0.8, riveter: 0.4 },
  },
  {
    key: 'tanks', raiders: 3, haste: 1.15, guns: 1, wheels: 0.75,
    opening: ['extractor', 'solar', 'extractor', 'extractor', 'solar', 'solar', 'extractor', 'motorYard', 'solar', 'botYard'],
    taste: { trooper: 0.5, chatter: 0.6, stovepipe: 0.7, gadfly: 0.2, anvil: 1.6, riveter: 1.1 },
  },
  {
    key: 'raider', raiders: 7, haste: 0.9, guns: 0.8, wheels: 0.6,
    opening: ['extractor', 'solar', 'extractor', 'botYard', 'extractor', 'solar', 'extractor', 'solar', 'motorYard'],
    taste: { trooper: 1, chatter: 0.8, stovepipe: 0.7, gadfly: 0.7, anvil: 1.2, riveter: 0.6 },
  },
  {
    key: 'digger', raiders: 3, haste: 1.25, guns: 1.5, wheels: 0.5,
    opening: ['extractor', 'extractor', 'solar', 'extractor', 'solar', 'extractor', 'solar', 'botYard', 'solar', 'solar'],
    taste: { trooper: 0.8, chatter: 1, stovepipe: 0.7, gadfly: 0.2, anvil: 1.3, riveter: 1 },
  },
]);

/**
 * What a unit is worth against another, for the same Alloy: what was left of the winner in trial
 * fights on open ground, 1000 a side, + if the row won and - if the column did. Measured
 * 2026-12-23; worth measuring again when weapons change.
 */
export const AGAINST = Object.freeze({
  trooper: { trooper: 0, chatter: -0.1, stovepipe: 0.5, gadfly: 0.5, anvil: -0.4, riveter: 0.1, pulseTower: -0.5, spinnerPost: -0.3 },
  chatter: { trooper: 0.2, chatter: 0, stovepipe: 0.5, gadfly: 0.6, anvil: -0.2, riveter: 0.3, pulseTower: -0.6, spinnerPost: -0.3 },
  stovepipe: { trooper: -0.5, chatter: -0.5, stovepipe: 0, gadfly: 0.4, anvil: -0.2, riveter: 0, pulseTower: 0.1, spinnerPost: 1 },
  gadfly: { trooper: -0.5, chatter: -0.6, stovepipe: -0.4, gadfly: 0, anvil: -0.6, riveter: -0.5, pulseTower: -0.7, spinnerPost: -0.7 },
  anvil: { trooper: 0.4, chatter: 0.2, stovepipe: 0.3, gadfly: 0.6, anvil: 0, riveter: 0.1, pulseTower: -0.4, spinnerPost: -0.1 },
  riveter: { trooper: -0.1, chatter: -0.3, stovepipe: 0, gadfly: 0.5, anvil: 0, riveter: 0, pulseTower: -0.5, spinnerPost: -0.3 },
});
