// A game under way, written down and taken up again. No DOM in here: Node uses it too.

import { STAMP } from './stamp.js';
import { freeze, thaw } from './freeze.js';

const TRIAL = 100; // ticks

/**
 * The bytes of a game: { world, foe (or null), screen: what the page wants to find again }. It can be taken at any
 * time between two ticks. The game itself goes on as if nothing had been, except that the opponent begins a new round of thinking.
 */
export function saveOf({ world, foe, screen = null }) {
  foe?.startAfresh();
  world.sight.forget();
  return freeze({ world, foe, screen, sum: world.checksum() });
}

/**
 * The game in those bytes: { world, foe, screen }. stamp: that of the version it was saved with. If that isn't this one, a copy
 * has to play a few seconds first: something may be missing that this version counts on. Throws if it can't be taken up.
 */
export function gameOf(bytes, stamp = STAMP) {
  const game = thaw(bytes);
  if (game.world.checksum() !== game.sum) throw new Error("It isn't the game that was saved");
  if (stamp !== STAMP) {
    const { world, foe } = thaw(bytes);
    for (let i = 0; i < TRIAL && !world.over; i++) {
      foe?.think();
      world.step();
    }
    if (!world.entities.every((u) => Number.isFinite(u.x) && Number.isFinite(u.hp))) throw new Error('It goes wrong in this version of the game');
  }
  return game;
}

/** All it takes to play a game over again from its start (tools/story.mjs): what it was, and every order of both sides. */
export function replayOf({ world, foe, game }) {
  return JSON.stringify({ game, first: foe?.army.first, temper: foe?.temper.key, stamp: STAMP, tick: world.tick, over: world.over, sum: world.checksum(), tally: world.tally, log: world.commandLog });
}
