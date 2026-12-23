// How a game ends: lose your Prime, lose the game.
//
// It's looked at once a tick, after everything else, so two sides that lose their
// last Primes in the same tick have drawn, whoever comes first in a list. The result is in
// `world.over`, and never changes after that: { winner, beaten, why, tick }. `winner` is a team, or -1
// for a draw; `beaten` the teams that lost; `why` is 'prime' or 'resigned'.
//
// The beaten side's commands count for nothing from then on, and what it has left goes up,
// from where the Prime fell outwards. Those are ordinary deaths: they leave wrecks, and the
// blasts hurt whoever is near. The winner plays on for as long as anybody cares to watch.
//
// Only a world made with `victory: 'prime'` ends. A side that never had a Prime can't lose it.

import { TICK_RATE } from './constants.js';
import { edgeDist2 } from './common.js';

const FALL_SPEED = 450 / TICK_RATE; // how fast the beaten side's end spreads, world units a tick

export class Ending {
  constructor(world, victory) {
    this.world = world;
    this.victory = victory;
    this.last = [];         // by team: where its Prime was last seen, or undefined if it never had one
    this.resigned = [];     // teams that have given up
  }

  /** A side gives up: its Primes go up with everything else. */
  resign(team) {
    if (!this.victory || this.world.over) return;
    const primes = this.world.entities.filter((u) => u.team === team && u.type === 'prime');
    for (const u of primes) u.dmgIn += u.hp;
    if (primes.length) this.resigned.push(team);
  }

  step() {
    const w = this.world;
    if (!this.victory) return;
    if (w.over) {
      this.fall();
      return;
    }
    const standing = [];
    for (const u of w.entities) {
      if (u.type !== 'prime') continue;
      this.last[u.team] = { x: u.x, y: u.y };
      if (!standing.includes(u.team)) standing.push(u.team);
    }
    const beaten = [];
    this.last.forEach((at, team) => { if (!standing.includes(team)) beaten.push(team); });
    if (!beaten.length) return;
    w.over = Object.freeze({
      winner: standing.length ? standing[0] : -1,
      beaten: Object.freeze(beaten),
      why: beaten.every((team) => this.resigned.includes(team)) ? 'resigned' : 'prime',
      tick: w.tick,
    });
    w.events.push({ type: 'over', ...w.over });
  }

  /** Everything the beaten have within reach of the spreading end goes next tick, new units and sites too. */
  fall() {
    const w = this.world, reach = (w.tick - w.over.tick) * FALL_SPEED;
    for (const list of [w.entities, w.buildings]) {
      for (const o of list) {
        const at = w.over.beaten.includes(o.team) && this.last[o.team];
        if (at && edgeDist2(o, at.x, at.y) <= reach * reach) o.dmgIn += o.hp;
      }
    }
  }
}
