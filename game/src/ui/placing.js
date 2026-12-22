// Choosing where a building goes: which type is waiting to be placed, and what
// the world says about the tiles under the pointer. UI state only: the order goes
// out as a command, and the sim checks it all again when the builder gets there.

import { TILE } from '../sim/constants.js';
import { BUILDING_DEFS } from '../sim/defs.js';

/** The build orders a side has given and not yet begun: [{ building, tx, ty, ... }]. */
export function plannedBuilds(world, team) {
  const plans = [];
  for (const u of world.entities) {
    if (u.team !== team) continue;
    for (const o of u.orders) {
      if (o.kind !== 'build') continue;
      const begun = world.buildings.some((b) => b.tx === o.tx && b.ty === o.ty && b.type === o.building);
      if (!begun && !plans.some((p) => p.tx === o.tx && p.ty === o.ty && p.building === o.building)) plans.push(o);
    }
  }
  return plans;
}

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The tiles a type takes up at (tx, ty), and the ones it needs kept clear. */
function claims(type, tx, ty) {
  const d = BUILDING_DEFS[type], e = d.exit;
  return { on: { x: tx, y: ty, w: d.w, h: d.h }, exit: e && { x: tx + e.dx, y: ty + e.dy, w: e.w, h: e.h } };
}

export class Placing {
  constructor() {
    this.type = null;    // building type waiting for a click, or null
    this.ghost = null;   // { type, tx, ty, ok, why, tiles, strip, links } under the pointer, or null
  }

  start(type) {
    this.type = type;
    this.ghost = null;
  }

  stop() {
    this.type = null;
    this.ghost = null;
  }

  /**
   * Work out the ghost for a cursor at world point (x, y). queueing: Shift is
   * held, so buildings already ordered will still go up, and are in the way too.
   */
  aim(world, team, x, y, queueing) {
    const type = this.type;
    if (!type) return null;
    const { tx, ty } = world.footprintAt(type, x, y);
    const may = world.canPlace(team, type, tx, ty);
    let { ok, why, tiles } = may;
    if (queueing && ok) {
      const mine = claims(type, tx, ty);
      for (const o of plannedBuilds(world, team)) {
        const theirs = claims(o.building, o.tx, o.ty);
        const hit = overlap(mine.on, theirs.on);
        if (!hit && !(theirs.exit && overlap(mine.on, theirs.exit)) && !(mine.exit && overlap(mine.exit, theirs.on))) continue;
        ok = false;
        why = hit ? 'Already planned there' : 'In the way of a planned factory';
        tiles = tiles.map(() => false);
        break;
      }
    }
    this.ghost = { type, tx, ty, ok, why, tiles, strip: may.strip ?? [], links: world.neighbourPreview(team, type, tx, ty) };
    return this.ghost;
  }

  /** The pointer has left the map. */
  lose() {
    this.ghost = null;
  }

  /** The middle of the ghost, in world units: where the order's marker goes. */
  get centre() {
    const g = this.ghost, d = BUILDING_DEFS[g.type];
    return { x: (g.tx + d.w / 2) * TILE, y: (g.ty + d.h / 2) * TILE };
  }
}
