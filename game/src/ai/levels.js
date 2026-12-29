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
//   crew      Alloy a second that calls for one more builder, on top of those there's something to dig for
//   spend     share of its Alloy that goes to factories of tech level 1, as far as `yards` lets it
//   spark     how much Power it wants, for each it needs
//   counts    1: it counts its buildings as they are when it hands out a job. 0: as they were at its last look, so now and then it begins one twice
//   savvy     reads the wind, uses the geothermal vent and the neighbour bonus, and puts Alloy it has no other use for into tech level 2
//   tech      goes for tech level 2 once this much Alloy comes in a second, but not before `techAt`,
//             and only while its army is worth this share of the enemy's: `lead`. Sooner costs Hard more games against
//             itself than it wins. With Alloy to spare (see `savvy`) none of that matters but `techAt`
//   masters   most Advanced Builders, `heavy` most Heavy Motor and Advanced Bot Yards together (one more with Alloy to spare), and `siege` most Longreaches and Downpours
// Isotope:
//   vents     squads out taking Rift vents at once, not before `ventsAt`, each worth at least `squad` in Alloy
//   giants    most Crucibles (with none it leaves Isotope alone altogether; `skies` and `silos`: does it build Skybreakers and Sunfall Silos too?), once there's a factory of tech level 2, and `giantFrom` Alloy comes in a second, or no more Extractor can be made a Deep one, or there's Alloy to spare; and `synths` most Synthesizers. Without any it doesn't put up Isotope Taps either
//   jars      most Bell Jars, once somebody shells it; and `parasols`, once somebody has a Sunfall Silo. Either way if it has Isotope to spare
// The army:
//   army      most fighting units
//   lean      how far it builds what beats the enemy's units (0: not at all)
//   first     no attack or raid before this, `rest` between two attacks
//   force     the least it attacks with (Alloy's worth); each wave after that is `swell` times the last
//   mercy     so many attacks are just that big, and come by the clock, whatever they'll meet. Then it presses: it sends all it
//             can spare, and more after it, and goes for the Prime with everybody once the enemy's army is broken
//   match     and it presses sooner against an army this many times its own
//   odds      goes if it's this much stronger than what it expects to meet...
//   patience  ...and settles for less the longer it has waited, down to `settle` of that after so long
//   wary      how much of the enemy's army it reckons with when it works that out
//   nerve     breaks off when it's down to this share of the enemy's strength
//   prongs    attacks at once; `raids` the same for small fast groups after Extractors
//   guard     share of the army that stays home
// In the fog:
//   scouts    units out looking at any one time
//   radars    1: a Radar Mast; 2: and a Long-range Radar, once it has a gun to go with it
//   jammers   Jammer Towers, with Alloy to spare; `murks` Murks to go along with a big enough army
// The Prime:
//   ducks     1: everybody gets out from under a Sunfall. 0: whoever has made one that far has earned it
//   shy       backs off from enemies who are this far from having it in range
//   surge     the least a Surge Shot must be worth to it, in Alloy
export const SKILL = Object.freeze({
  easy: {
    look: 60, hands: 1, queue: 1,
    builders: 2, yards: 2, digs: 4, claim: 0.4, guns: 2, posts: false, savvy: false,
    crew: 9, spend: 0.85, spark: 1.12, counts: 0,
    tech: 13, techAt: seconds(1500), lead: 0.5, masters: 1, heavy: 1, siege: 0,
    army: 30, lean: 0, first: seconds(720), rest: seconds(120), force: 200, swell: 1.4, mercy: 5, match: Infinity, odds: 0.9, patience: seconds(150), settle: 0, wary: 0.3, nerve: 0.2,
    prongs: 1, raids: 0, guard: 0.6,
    scouts: 0, radars: 0, jammers: 0, murks: 0,
    vents: 0, ventsAt: 0, squad: 0, giants: 0, giantFrom: 0, synths: 0, skies: 0, silos: 0, jars: 0, parasols: 0, ducks: 0,
    shy: 80, surge: 200,
  },
  normal: {
    look: 40, hands: 1, queue: 1,
    builders: 4, yards: 4, digs: 6, claim: 0.5, guns: 4, posts: true, savvy: true,
    crew: 9, spend: 0.85, spark: 1.12, counts: 0,
    tech: 12, techAt: seconds(600), lead: 0.8, masters: 1, heavy: 1, siege: 1,
    army: 60, lean: 0.5, first: seconds(540), rest: seconds(75), force: 450, swell: 1.4, mercy: 4, match: 1.2, odds: 1.1, patience: seconds(180), settle: 0.4, wary: 0.7, nerve: 0.55,
    prongs: 1, raids: 1, guard: 0.25,
    scouts: 1, radars: 1, jammers: 0, murks: 0,
    vents: 1, ventsAt: seconds(420), squad: 180, giants: 1, giantFrom: 40, synths: 1, skies: 1, silos: 1, jars: 1, parasols: 1, ducks: 1,
    shy: 170, surge: 110,
  },
  hard: {
    look: 12, hands: 2, queue: 2,
    builders: 8, yards: 9, digs: 40, claim: 0.65, guns: 2, posts: false, savvy: true,
    crew: 9, spend: 0.85, spark: 1.12, counts: 0,
    tech: 24, techAt: seconds(240), lead: 1.2, masters: 3, heavy: 1, siege: 2,
    army: 90, lean: 1, first: seconds(420), rest: seconds(15), force: 500, swell: 1.4, mercy: 0, match: 0, odds: 1.4, patience: seconds(180), settle: 0.5, wary: 1, nerve: 1.1,
    prongs: 2, raids: 1, guard: 0.1,
    scouts: 1, radars: 2, jammers: 1, murks: 1,
    vents: 1, ventsAt: seconds(180), squad: 200, giants: 1, giantFrom: 50, synths: 2, skies: 1, silos: 1, jars: 2, parasols: 2, ducks: 1,
    shy: 130, surge: 90,
  },
  // Nobody chose these: they're what won, out of some thousands of games between opponents with all sorts of numbers (tools/breed.mjs, docs/bred.md).
  // It looks oftener than Hard, puts up no turrets and no radar, spends less on factories and, once it starts, attacks again and again.
  // All but two. `claim` is Hard's again: it was bred down to 0.44 on maps two thirds as wide as today's; on these that left Full Spin
  // without enough Alloy for a long game. And `first` was 2:08: computers don't mind, but a person had hardly one fighter when it came. Ten
  // minutes are for a person to get a defence up. The start page promises them (`about` in opponent.js).
  spin: {
    look: 8, hands: 1, queue: 1,
    builders: 8, yards: 6, digs: 40, claim: 0.65, guns: 0, posts: false, savvy: true,
    crew: 9, spend: 0.65, spark: 1.17, counts: 1,
    tech: 39, techAt: seconds(240), lead: 1.85, masters: 1, heavy: 2, siege: 0,
    army: 90, lean: 0.86, first: seconds(600), rest: seconds(24), force: 525, swell: 1.38, mercy: 0, match: 0, odds: 1.45, patience: seconds(180), settle: 0.42, wary: 0.74, nerve: 0.65,
    prongs: 3, raids: 2, guard: 0.07,
    scouts: 2, radars: 0, jammers: 0, murks: 1,
    vents: 3, ventsAt: seconds(193), squad: 285, giants: 2, giantFrom: 55, synths: 3, skies: 1, silos: 1, jars: 1, parasols: 1, ducks: 1,
    shy: 120, surge: 120,
  },
});

// Temperaments, one picked for each game:
//   opening   what goes up first, in this order (what the start gives counts)
//   taste     how much it likes each unit, whatever the enemy has
//   raiders   Gadflies it likes to have about
//   haste     multiplies `rest` and `patience`, and `first` if that makes it later
//   guns      multiplies the turrets
//   wheels    share of its factories that are Motor Yards
//   finish    what its Isotope goes on, the first first (late.js)
export const TEMPERS = Object.freeze([
  {
    key: 'steady', raiders: 3, haste: 1, guns: 1, wheels: 0.5, finish: ['giants', 'sunfalls', 'guns'],
    opening: ['extractor', 'solar', 'extractor', 'botYard', 'solar', 'extractor', 'solar', 'extractor', 'solar'],
    taste: { trooper: 1, chatter: 0.8, stovepipe: 0.6, gadfly: 0.2, anvil: 1.3, riveter: 0.7, slab: 1.3, millstone: 0.8, highball: 1, drumroll: 0.5, needle: 0.6, volley: 0.5, steeplejack: 1.1, carousel: 0.9, groundswell: 0.5 },
  },
  {
    key: 'swarm', raiders: 3, haste: 0.8, guns: 0.7, wheels: 0.25, finish: ['giants', 'guns', 'sunfalls'],
    opening: ['extractor', 'extractor', 'solar', 'botYard', 'solar', 'extractor', 'extractor', 'solar', 'solar'],
    taste: { trooper: 1.4, chatter: 1.4, stovepipe: 0.8, gadfly: 0.2, anvil: 0.8, riveter: 0.4, slab: 0.9, millstone: 1.3, highball: 0.9, drumroll: 0.7, needle: 0.6, volley: 0.4, steeplejack: 0.8, carousel: 1.2, groundswell: 0.3 },
  },
  {
    key: 'tanks', raiders: 3, haste: 1.15, guns: 1, wheels: 0.75, finish: ['giants', 'guns', 'sunfalls'],
    opening: ['extractor', 'solar', 'extractor', 'extractor', 'solar', 'solar', 'extractor', 'motorYard', 'solar', 'botYard'],
    taste: { trooper: 0.5, chatter: 0.6, stovepipe: 0.7, gadfly: 0.2, anvil: 1.6, riveter: 1.1, slab: 1.6, millstone: 1.1, highball: 1, drumroll: 0.5, needle: 0.6, volley: 0.5, steeplejack: 1.2, carousel: 0.8, groundswell: 0.7 },
  },
  {
    key: 'raider', raiders: 7, haste: 0.9, guns: 0.8, wheels: 0.6, finish: ['sunfalls', 'giants', 'guns'],
    opening: ['extractor', 'solar', 'extractor', 'botYard', 'extractor', 'solar', 'extractor', 'solar', 'motorYard'],
    taste: { trooper: 1, chatter: 0.8, stovepipe: 0.7, gadfly: 0.7, anvil: 1.2, riveter: 0.6, slab: 1.2, millstone: 0.8, highball: 1.1, drumroll: 0.5, needle: 0.6, volley: 0.6, steeplejack: 1, carousel: 1, groundswell: 0.4 },
  },
  {
    key: 'digger', raiders: 3, haste: 1.25, guns: 1.5, wheels: 0.5, finish: ['guns', 'sunfalls', 'giants'],
    opening: ['extractor', 'extractor', 'solar', 'extractor', 'solar', 'extractor', 'solar', 'botYard', 'solar', 'solar'],
    taste: { trooper: 0.8, chatter: 1, stovepipe: 0.7, gadfly: 0.2, anvil: 1.3, riveter: 1, slab: 1, millstone: 1, highball: 1.1, drumroll: 0.7, needle: 0.6, volley: 0.6, steeplejack: 1, carousel: 1, groundswell: 0.6 },
  },
]);

/**
 * And Full Spin's own. The first is as it was bred; the others lean another way, but not far. They come out
 * about even with it or a little behind, and with the leanings that TEMPERS have they lost clearly (docs/bred.md).
 */
export const SPINS = Object.freeze([
  {
    key: 'anvils', raiders: 6, haste: 1, guns: 1, wheels: 0.62, finish: ['giants', 'guns', 'sunfalls'],
    opening: ['solar', 'extractor', 'botYard', 'extractor', 'solar', 'extractor', 'solar', 'motorYard'],
    taste: { trooper: 1.35, chatter: 0.3, stovepipe: 1.25, gadfly: 0.17, anvil: 2.9, riveter: 0.35, slab: 1, millstone: 1, highball: 1.75, drumroll: 0.6, needle: 0.65, volley: 0.16, steeplejack: 2.15, carousel: 1.15, groundswell: 0.6 },
  },
  {
    key: 'troopers', raiders: 6, haste: 1, guns: 1, wheels: 0.55, finish: ['sunfalls', 'giants', 'guns'],
    opening: ['solar', 'extractor', 'botYard', 'extractor', 'solar', 'extractor', 'motorYard'],
    taste: { trooper: 1.6, chatter: 0.45, stovepipe: 1.25, gadfly: 0.17, anvil: 2.7, riveter: 0.35, slab: 1, millstone: 1, highball: 1.75, drumroll: 0.6, needle: 0.65, volley: 0.16, steeplejack: 2.15, carousel: 1.15, groundswell: 0.6 },
  },
  {
    key: 'shells', raiders: 4, haste: 1, guns: 1, wheels: 0.62, finish: ['guns', 'giants', 'sunfalls'],
    opening: ['solar', 'extractor', 'extractor', 'botYard', 'solar', 'extractor', 'solar', 'motorYard'],
    taste: { trooper: 1.35, chatter: 0.3, stovepipe: 1.4, gadfly: 0.17, anvil: 2.9, riveter: 0.35, slab: 1, millstone: 1, highball: 2.2, drumroll: 0.6, needle: 0.65, volley: 0.16, steeplejack: 2.15, carousel: 1.15, groundswell: 0.6 },
  },
  {
    key: 'slabs', raiders: 6, haste: 1, guns: 1, wheels: 0.66, finish: ['sunfalls', 'guns', 'giants'],
    opening: ['extractor', 'solar', 'extractor', 'botYard', 'solar', 'extractor', 'solar', 'extractor', 'solar'],
    taste: { trooper: 1.35, chatter: 0.3, stovepipe: 1.25, gadfly: 0.17, anvil: 3.1, riveter: 0.35, slab: 1.2, millstone: 1, highball: 1.75, drumroll: 0.6, needle: 0.65, volley: 0.16, steeplejack: 2.15, carousel: 0.95, groundswell: 0.6 },
  },
]);

export const tempersOf = (level) => (level === 'spin' ? SPINS : TEMPERS);

/**
 * What a unit is worth against another, for the same Alloy: what was left of the winner in trial
 * fights on open ground without fog, 1000 a side (2700 where one of them is tech level 2, 7200 with a giant), + if the row won and - if
 * the column did. Measured 2026-12-23, 27 and 28; worth measuring again when weapons change. In whole games artillery does
 * better than this says, as it has somebody to stand behind: hence what `taste` has for it.
 */
export const AGAINST = Object.freeze({
  trooper: { trooper: 0, chatter: -0.1, stovepipe: 0.5, gadfly: 0.5, anvil: -0.4, riveter: 0.1, pulseTower: -0.5, spinnerPost: -0.3, slab: -0.8, millstone: -0.8, highball: 0.1, drumroll: 0.1, limelight: -0.7, turnstile: -0.8, needle: 0.6, volley: 0.5, steeplejack: -0.9, carousel: -0.8, groundswell: -0.2 },
  chatter: { trooper: 0.2, chatter: 0, stovepipe: 0.5, gadfly: 0.6, anvil: -0.2, riveter: 0.3, pulseTower: -0.6, spinnerPost: -0.3, slab: -0.8, millstone: -0.7, highball: -0.5, drumroll: 0, limelight: -0.3, turnstile: -0.8, needle: 0.4, volley: 0.6, steeplejack: -0.9, carousel: -0.8, groundswell: -0.8 },
  stovepipe: { trooper: -0.5, chatter: -0.5, stovepipe: 0, gadfly: 0.4, anvil: -0.2, riveter: 0, pulseTower: 0.1, spinnerPost: 1, slab: -0.8, millstone: -0.7, highball: -0.3, drumroll: -0.1, limelight: -0.8, turnstile: -0.8, needle: 0.1, volley: 0.4, steeplejack: -0.9, carousel: -0.9, groundswell: -1 },
  gadfly: { trooper: -0.5, chatter: -0.6, stovepipe: -0.4, gadfly: 0, anvil: -0.6, riveter: -0.5, pulseTower: -0.7, spinnerPost: -0.7, slab: -0.9, millstone: -0.8, highball: 0.3, drumroll: 0.5, limelight: -0.7, turnstile: -0.9, needle: 0.6, volley: 0.7, steeplejack: -0.9, carousel: -0.1, groundswell: 0.2 },
  anvil: { trooper: 0.4, chatter: 0.2, stovepipe: 0.3, gadfly: 0.6, anvil: 0, riveter: 0.1, pulseTower: -0.4, spinnerPost: -0.1, slab: -0.8, millstone: -0.8, highball: 0.2, drumroll: 0.2, limelight: -0.7, turnstile: -0.8, needle: 0.6, volley: 0.5, steeplejack: -0.9, carousel: -0.9, groundswell: -1 },
  riveter: { trooper: -0.1, chatter: -0.3, stovepipe: 0, gadfly: 0.5, anvil: 0, riveter: 0, pulseTower: -0.5, spinnerPost: -0.3, slab: -0.7, millstone: -0.8, highball: -0.5, drumroll: 0.2, limelight: -0.8, turnstile: -0.9, needle: 0.3, volley: 0.4, steeplejack: -0.9, carousel: -0.9, groundswell: -1 },
  highball: { trooper: -0.1, chatter: 0.5, stovepipe: 0.3, gadfly: -0.3, anvil: -0.2, riveter: 0.6, pulseTower: 1, spinnerPost: 1, slab: -0.4, millstone: -0.6, highball: 0, drumroll: 0.5, limelight: 1, turnstile: 1, needle: 0.8, volley: 0.8, steeplejack: -0.8, carousel: -0.8, groundswell: -1 },
  drumroll: { trooper: -0.2, chatter: 0, stovepipe: 0.1, gadfly: -0.5, anvil: -0.2, riveter: -0.2, pulseTower: 1, spinnerPost: 1, slab: -0.6, millstone: -0.6, highball: -0.5, drumroll: 0, limelight: 1, turnstile: 1, needle: 0.1, volley: -0.8, steeplejack: -0.8, carousel: -0.8, groundswell: -1 },
  slab: { trooper: 0.8, chatter: 0.8, stovepipe: 0.8, gadfly: 0.9, anvil: 0.8, riveter: 0.7, pulseTower: 0.8, spinnerPost: 1, slab: 0, millstone: -0.5, highball: 0.4, drumroll: 0.6, limelight: -0.6, turnstile: -0.5, needle: 0.7, volley: 0.7, steeplejack: -0.8, carousel: -0.8, groundswell: -0.8 },
  millstone: { trooper: 0.8, chatter: 0.7, stovepipe: 0.7, gadfly: 0.8, anvil: 0.8, riveter: 0.8, pulseTower: 0.7, spinnerPost: 1, slab: 0.5, millstone: 0, highball: 0.6, drumroll: 0.6, limelight: 0.4, turnstile: 0, needle: 0.7, volley: 0.7, steeplejack: -0.5, carousel: -0.6, groundswell: -0.1 },
  needle: { trooper: -0.6, chatter: -0.4, stovepipe: -0.1, gadfly: -0.7, anvil: -0.6, riveter: -0.3, pulseTower: 1, spinnerPost: 1, slab: -0.7, millstone: -0.7, highball: -0.9, drumroll: -0.1, limelight: 1, turnstile: 1, needle: 0, volley: -0.8, steeplejack: -0.9, carousel: -0.7, groundswell: -1 },
  volley: { trooper: -0.5, chatter: -0.6, stovepipe: -0.4, gadfly: -0.7, anvil: -0.5, riveter: -0.4, pulseTower: 1, spinnerPost: 1, slab: -0.7, millstone: -0.7, highball: -0.8, drumroll: 0.8, limelight: 1, turnstile: 1, needle: 0.8, volley: 0, steeplejack: -0.7, carousel: -0.6, groundswell: -1 },
  steeplejack: { trooper: 0.9, chatter: 0.9, stovepipe: 0.9, gadfly: 0.9, anvil: 0.9, riveter: 0.9, highball: 0.8, drumroll: 0.8, slab: 0.8, millstone: 0.5, needle: 0.9, volley: 0.7, steeplejack: 0, carousel: -0.5, pulseTower: 1, spinnerPost: 1, limelight: 0.7, turnstile: 1, groundswell: 0.7 },
  carousel: { trooper: 0.8, chatter: 0.8, stovepipe: 0.9, gadfly: 0.1, anvil: 0.9, riveter: 0.9, highball: 0.8, drumroll: 0.8, slab: 0.8, millstone: 0.6, needle: 0.7, volley: 0.6, steeplejack: 0.5, carousel: 0, pulseTower: 1, spinnerPost: 1, limelight: 0.6, turnstile: 0.8, groundswell: 0.8 },
  groundswell: { trooper: 0.2, chatter: 0.7, stovepipe: 1, gadfly: -0.2, anvil: 1, riveter: 1, highball: 1, drumroll: 1, slab: 0.8, millstone: 0.3, needle: 1, volley: 1, steeplejack: -0.7, carousel: -0.8, groundswell: 0, pulseTower: 0.8, spinnerPost: 1, limelight: 1, turnstile: 1 },
});
