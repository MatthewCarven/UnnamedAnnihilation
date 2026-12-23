// Keeping orders walkable while buildings come and go.
//
// Raising or losing a building changes the class grids, which leaves every flow
// field a little out of date and may put a building on somebody's goal. Each
// unit's current order is looked at once after every change (`order.seen` is
// the grid version it was last checked against). Fields are redone in place,
// so everyone sharing one gets the new paths, and only one is redone in any
// one tick: until its turn comes a unit follows the old field, which is wrong
// only close to the change, and slides along whatever is in the way.
//
// Orders further down a queue are looked at when they come up.
//
// Orders about something that moves (attack, answer, and help for a unit) have
// their path worked out again every so often: see follow.

import { TILE } from './constants.js';
import { UNIT_DEFS } from './defs.js';
import { ownIdea, wallMargin } from './common.js';

const REDO_PER_TICK = 1; // flow fields, at about 2 ms each on a medium map, 4 on a large one
const OWN_PER_TICK = 1;  // and as many for each side's units that are off answering fire, or after wrecks
const FOLLOW_TICKS = 16; // between new paths to a target that moved

export function keepPaths(world) {
  let budget = REDO_PER_TICK;
  const own = world.econ.map(() => OWN_PER_TICK); // a side each, so that neither has to wait for the other
  for (const u of world.entities) {
    const o = u.orders[0];
    if (!o) continue;
    const cls = UNIT_DEFS[u.type].cls, grid = world.grids[cls];
    if (o.seen === grid.version && !o.lost) continue;
    const here = grid.compAt(u.x, u.y);
    if (here < 0) continue;
    if (o.goal !== undefined) {
      ownPath(world, u, o, grid, here, own);
      continue;
    }
    if (grid.comp[o.field.goal] !== here) {
      // The goal has been built over or walled off: the nearest tile that can be reached instead.
      // Going by the old goal tile, not the unit's own slot, keeps a group on one field.
      const goal = grid.nearestInComp(tileX(world, o.field.goal), tileY(world, o.field.goal), here);
      if (!world.fields.ready(cls, goal)) {
        if (budget <= 0) continue;
        budget--;
      }
      o.field = world.fields.get(cls, goal);
    } else if (o.field.stale()) {
      if (budget <= 0) continue;
      budget--;
      world.fields.redo(o.field);
    }
    if (o.kind === 'move' || o.kind === 'attackMove') moveSlot(world, u, o, grid, here);
    o.seen = grid.version;
    lookAgain(world, u);
  }
}

/** The way has changed: pick a new point to steer at. It may be longer, too: don't take that for being stuck. */
export function lookAgain(world, u) {
  u.retargetAt = world.tick;
  u.progBest = Infinity;
  u.progMode = -1;
  u.progTick = world.tick;
}

/**
 * The same for an order that has a goal tile but gets a path only when it asks: those a unit
 * gave itself (answer.js), and those about wrecks, which come here with a goal that is good
 * (wrecks.js).
 */
function ownPath(world, u, o, grid, here, budget) {
  if (o.seen !== grid.version) {
    if (o.kind === 'return') moveSlot(world, u, o, grid, here);
    o.goal = grid.nearestInComp(o.x, o.y, here);
    if (o.field) o.lost = true;
    o.seen = grid.version;
    lookAgain(world, u);
  }
  if (!o.lost) return;
  if (!world.fields.ready(grid.name, o.goal)) {
    if (budget[u.team] <= 0) return;
    budget[u.team]--;
  }
  o.field = world.fields.get(grid.name, o.goal);
  o.lost = false;
  lookAgain(world, u);
}

/** Keep a path to a moving target fresh. Everyone after one target repaths in the same tick and shares the field. */
export function follow(world, u, order) {
  if (u.direct || (world.tick + order.target) % FOLLOW_TICKS !== 0) return;
  const { cls } = UNIT_DEFS[u.type], grid = world.grids[cls];
  const comp = grid.compAt(u.x, u.y);
  if (comp < 0) return;
  const goal = grid.nearestInComp(order.x, order.y, comp);
  if (goal < 0) return;
  if (ownIdea(order)) {
    if (goal !== order.goal) order.lost = true;
    order.goal = goal;
  } else if (goal !== order.field.goal) {
    order.field = world.fields.get(cls, goal);
  }
}

const tileX = (world, i) => ((i % world.map.W) + 0.5) * TILE;
const tileY = (world, i) => (Math.floor(i / world.map.W) + 0.5) * TILE;

/** If a unit's place to stop has been built on or cut off, find it another close by. */
export function moveSlot(world, u, o, grid, here) {
  const m = wallMargin(UNIT_DEFS[u.type]);
  const b = world.plots.crowding(o.x, o.y, m);
  if (!b && grid.compAt(o.x, o.y) === here) return;
  const to = b && world.plots.spotBeside(u, b.tx, b.ty, b.w, b.h, o.x, o.y);
  if (to) {
    o.x = to.x;
    o.y = to.y;
  } else {
    const t = grid.nearestInComp(o.x, o.y, here);
    o.x = tileX(world, t);
    o.y = tileY(world, t);
  }
}
