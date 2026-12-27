// Choosing where a building goes: which type is waiting to be placed, what the
// world says about the tiles under the pointer, and, for Barricades, about every
// tile of the line being drawn. UI state only: the orders go out as commands, and
// the sim checks it all again when the builder gets there.

import { TILE } from '../sim/constants.js';
import { BUILDING_DEFS, SCRAP_SHARE } from '../sim/defs.js';
import { soundness } from '../render/bases.js';
import { comingUp, ordersOf } from './coming.js';
import { whole } from './topbar.js';

/**
 * The wrecks a builder will clear before it starts, and what's in them: for the tag under the ghost.
 * What the store has no room for is lost, so it says so.
 */
function clearing(world, team, wrecks) {
  if (!wrecks.length) return '';
  const { alloy, alloyMax } = world.econ[team], room = alloyMax - alloy, holds = wrecks.reduce((n, k) => n + k.alloy, 0);
  return `${wrecks.length === 1 ? 'A wreck' : `${wrecks.length} wrecks`} to clear first: ${whole(holds)} Alloy${room < holds ? `, but room for only ${whole(room)}` : ''}`;
}

/** The build orders a side has given and not yet begun, those waiting for the next tick too: [{ building, tx, ty, ... }]. */
export function plannedBuilds(world, team) {
  const plans = [], coming = comingUp(world, team), seen = new Set(); // several builders may have the same long line of Barricades to do
  for (const u of world.entities) {
    if (u.team !== team) continue;
    for (const o of ordersOf(coming, u)) {
      if (o.kind !== 'build') continue;
      const key = `${o.building} ${o.tx} ${o.ty}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const b = world.byId.get(world.plots.at(o.tx, o.ty));
      if (!(b && b.tx === o.tx && b.ty === o.ty && b.type === o.building)) plans.push(o);
    }
  }
  return plans;
}

/**
 * The tiles a line passes through, one step at a time, corner to corner on the
 * slant. Nothing can slip between two Barricades that touch at a corner.
 */
export function tilesBetween(ax, ay, bx, by) {
  const n = Math.max(Math.abs(bx - ax), Math.abs(by - ay)), out = [];
  for (let k = 0; k <= n; k++) {
    const f = n ? k / n : 0;
    out.push({ tx: Math.round(ax + (bx - ax) * f), ty: Math.round(ay + (by - ay) * f) });
  }
  return out;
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
    this.ghost = null;   // { type, tx, ty, ok, why, tiles, strip, links, wrecks, clearing } under the pointer, or null
    this.from = null;    // where a line being drawn began: { tx, ty }, or null
    this.line = null;    // the line itself: { type, tiles: [{ tx, ty, ok }], good, why, text, wrecks, clearing }, or null
  }

  start(type) {
    this.stop();
    this.type = type;
  }

  stop() {
    this.type = null;
    this.ghost = null;
    this.dropLine();
  }

  /** Is what's being placed drawn in lines? */
  get drawn() {
    return !!this.type && BUILDING_DEFS[this.type].role === 'wall';
  }

  startLine(world, x, y) {
    this.from = world.footprintAt(this.type, x, y); // walls only: they take nobody's place
  }

  dropLine() {
    this.from = null;
    this.line = null;
  }

  /** Work out the line from where it began to a world point. queueing: as for `aim`. */
  aimLine(world, team, x, y, queueing) {
    const { type, from } = this, to = world.footprintAt(type, x, y), planned = queueing ? plannedBuilds(world, team) : [];
    let good = 0, why = '';
    const wrecks = new Set(); // rubble may lie under several tiles
    const tiles = tilesBetween(from.tx, from.ty, to.tx, to.ty).map((t) => {
      const may = this.check(world, team, type, t.tx, t.ty, planned);
      if (may.ok) {
        good++;
        for (const k of world.wrecksUnder(type, t.tx, t.ty)) wrecks.add(k);
      } else why ||= may.why;
      return { ...t, ok: may.ok };
    });
    const bad = tiles.length - good, { name, cost } = BUILDING_DEFS[type];
    const text = good ? `${good} ${name}${good > 1 ? 's' : ''}: ${whole(good * cost.alloy)} Alloy${bad ? ` (${bad} can't go there)` : ''}` : why;
    this.line = { type, tiles, good, why, text, wrecks: [...wrecks], clearing: clearing(world, team, [...wrecks]) };
    this.ghost = null;
    return this.line;
  }

  /** May it go here, counting what's `planned` as already in the way? */
  check(world, team, type, tx, ty, planned) {
    const may = world.canPlace(team, type, tx, ty);
    if (!may.ok) return may;
    const mine = claims(type, tx, ty);
    for (const o of planned) {
      const theirs = claims(o.building, o.tx, o.ty);
      const hit = overlap(mine.on, theirs.on);
      if (!hit && !(theirs.exit && overlap(mine.on, theirs.exit)) && !(mine.exit && overlap(mine.exit, theirs.on))) continue;
      return { ...may, ok: false, why: hit ? 'Already planned there' : 'In the way of a planned factory', tiles: may.tiles.map(() => false) };
    }
    return may;
  }

  /**
   * Work out the ghost for a cursor at world point (x, y). queueing: Shift is
   * held, so buildings already ordered will still go up, and are in the way too.
   */
  aim(world, team, x, y, queueing) {
    const type = this.type;
    if (!type) return null;
    const { tx, ty } = world.footprintAt(type, x, y, team);
    const { ok, why, tiles, strip, old } = this.check(world, team, type, tx, ty, queueing ? plannedBuilds(world, team) : []);
    const wrecks = ok ? world.wrecksUnder(type, tx, ty) : [];
    this.ghost = { type, tx, ty, ok, why, tiles, strip: strip ?? [], links: world.neighbourPreview(team, type, tx, ty), wrecks,
      clearing: old ? `Takes the place of your ${BUILDING_DEFS[old.type].name}, for ${whole(Math.round(SCRAP_SHARE * BUILDING_DEFS[old.type].cost.alloy * soundness(old)))} of its Alloy back` : clearing(world, team, wrecks) };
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
