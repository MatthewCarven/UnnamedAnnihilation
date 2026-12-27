// Idle units answering fire.
//
// A unit with nothing to do that is hurt by something it can't shoot from where it
// stands goes and deals with it. Its idle friends close by go too, and a building
// that is hurt calls the ones round it. The order such a unit gives itself is
// `answer`: an attack-move after a moving target. Then `return` takes it back to
// its post, which is where it stood when it was last idle.
//
// Whoever is hurt knows where that came from, even out of the fog. If there's nobody to be seen when
// they get there, they go back.
//
// Any order from the player replaces these at once (World.command). Everything else
// in the sim takes a unit on one of them for idle (common.js).
//
// Paths: a whole crowd may set off, or go home, at once, each to a place of its own,
// and a flow field takes milliseconds. So these orders start without one. Mostly a
// unit can see where it's going and never needs one; one that can't is `lost`, and
// waits for its turn to get a path to its `goal` tile (repath.js).

import { UNIT_DEFS } from './defs.js';
import { TILE } from './constants.js';
import { moveSlot } from './repath.js';
import { idle, footprintDist2 } from './common.js';

const LEASH = 750;         // how far beyond its own range from its post a unit will go after somebody
const CALL_UNIT = 220;     // idle friends this close to a unit that is hurt answer too...
const CALL_BUILDING = 350; // ...and this close to the edge of a building

/** Squared distance from something (from its nearest edge, for a building) to a place. */
const dist2 = (o, p) => (o.kind === 'building'
  ? footprintDist2(o, p.x, p.y)
  : (o.x - p.x) * (o.x - p.x) + (o.y - p.y) * (o.y - p.y));

/** Is somebody near enough to a unit's post to go after? */
function inLeash(foe, post, wp) {
  const far = LEASH + wp.range;
  return dist2(foe, post) <= far * far;
}

/** Where an idle unit belongs. */
function postOf(u) {
  const o = u.orders[0];
  if (!o) return { x: u.x, y: u.y };
  return o.kind === 'answer' ? o.post : { x: o.x, y: o.y };
}

/** Who a unit is already answering, if it still should be. */
export function quarry(world, u) {
  const o = u.orders[0];
  if (!o || o.kind !== 'answer') return null;
  const foe = world.byId.get(o.target);
  return foe && inLeash(foe, o.post, UNIT_DEFS[u.type].weapon) ? foe : null;
}

/**
 * At the end of a tick's fighting: whoever was hurt, and the idle friends round
 * them, see about whoever did it. `hurts` is a list of { who, by }, `by` an id.
 */
export function answerFire(combat, hurts) {
  const { byId } = combat.world, going = new Map();
  for (const { who, by } of hurts) {
    const foe = byId.get(by);
    if (!foe || foe.team === who.team) continue; // dead by now, or one of our own
    const far = who.kind === 'building' ? CALL_BUILDING : CALL_UNIT;
    combat.eachNear(who, far, (u) => {
      if (u.team !== who.team || u.dead || !idle(u) || dist2(who, u) > far * far) return;
      // The nearest of all it hears about, and of whoever it's after already.
      const best = going.get(u) ?? quarry(combat.world, u);
      if (best) {
        const a = dist2(foe, u), b = dist2(best, u);
        if (a > b || (a === b && foe.id >= best.id)) return;
      }
      if (wouldGo(combat, u, foe)) going.set(u, foe);
    });
  }
  for (const [u, foe] of going) {
    const order = { kind: 'answer', x: foe.x, y: foe.y, field: null, goal: goalFor(combat.world, u, foe), lost: false, target: foe.id, post: postOf(u) };
    combat.world.giveOrder(u, order, false);
  }
}

/**
 * Is this one for a unit to go after? Not if it can shoot it from here, and never
 * for anybody who builds. Artillery does go: it has only to step up until it's in range.
 */
function wouldGo(combat, u, foe) {
  const def = UNIT_DEFS[u.type], wp = def.weapon;
  if (!wp || def.builds || u.hold) return false;
  if (!inLeash(foe, postOf(u), wp) || (combat.spots(u, wp, foe) && combat.canHit(u, wp, foe))) return false;
  // Is there a way there, or at least to somewhere in range of it?
  const { map } = combat.world, goal = goalFor(combat.world, u, foe);
  if (goal < 0) return false;
  const end = { x: ((goal % map.W) + 0.5) * TILE, y: (Math.floor(goal / map.W) + 0.5) * TILE };
  return dist2(foe, end) <= wp.range * wp.range;
}

/** The nearest tile to a place that a unit can get to, or -1. */
function goalFor(world, u, { x, y }) {
  const grid = world.grids[UNIT_DEFS[u.type].cls], here = grid.compAt(u.x, u.y);
  return here < 0 ? -1 : grid.nearestInComp(x, y, here);
}

/** Done with it, or it got away: back to its post, or right beside if that has been built on. */
export function goBack(world, u) {
  const { post } = u.orders[0], grid = world.grids[UNIT_DEFS[u.type].cls], here = grid.compAt(u.x, u.y);
  const order = { kind: 'return', x: post.x, y: post.y, field: null, goal: -1, lost: false, target: 0 };
  if (here >= 0) moveSlot(world, u, order, grid, here);
  order.goal = goalFor(world, u, order);
  world.giveOrder(u, order, false);
}
