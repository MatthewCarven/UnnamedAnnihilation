// What several parts of the sim ask about a unit, a building or an order.
//
// `answer` (go and deal with whoever hurt us) and `return` (back to where we
// stood) are orders a unit gives itself; see answer.js. To everybody else a unit
// on one of those is as good as idle, and standing at its post.

import { TILE } from './constants.js';
import { UNIT_DEFS, BUILDING_DEFS, SALVAGE } from './defs.js';

/** The definition of a unit or a building. */
export const defOf = (o) => (o.kind === 'building' ? BUILDING_DEFS[o.type] : UNIT_DEFS[o.type]);

/** Is a building finished? */
export const finished = (b) => b.built >= 1;

/** Keep a unit's centre this far from impassable tiles. */
export const wallMargin = (def) => Math.min(def.radius, 8);

/** Squared distance from a point to the nearest point of a building's footprint. */
export function footprintDist2(b, x, y) {
  const dx = Math.max(0, Math.abs(x - b.x) - (b.w * TILE) / 2);
  const dy = Math.max(0, Math.abs(y - b.y) - (b.h * TILE) / 2);
  return dx * dx + dy * dy;
}

/** Squared distance from a point to the nearest edge of a unit or a building, or of the wreck of one. */
export function edgeDist2(o, x, y) {
  if (o.w) return footprintDist2(o, x, y);
  const dx = o.x - x, dy = o.y - y;
  const d = Math.max(0, Math.sqrt(dx * dx + dy * dy) - UNIT_DEFS[o.type].radius);
  return d * d;
}

/** Did a unit give itself this order? */
export const ownIdea = (order) => order.kind === 'answer' || order.kind === 'return';

/** Has a unit nothing to do that anybody told it to? */
export const idle = (u) => !u.orders.length || ownIdea(u.orders[0]);

/** Is this order about wrecks (wrecks.js)? */
export const onWrecks = (order) => order.kind === 'reclaim' || order.kind === 'salvage';

/** Is this order a job: walking up to something and working on it? */
export const isJob = (order) => order.kind === 'build' || order.kind === 'help' || onWrecks(order);

/** A unit is no longer working on a wreck. However far it had got with stripping it, that is lost. */
export function letGo(u) {
  if (!u.wreck) return;
  u.wreck = 0;
  u.strip = 0;
  u.task = '';
}

/** What a shot from this unit or turret does: its weapon's damage, and more for every mark. */
export const damageOf = (u, wp) => wp.damage * (1 + SALVAGE.damage * (u.marks ?? 0));

/** Where a unit will stand once it has done what it is doing: something with x and y. */
export function standsAt(u) {
  const o = u.orders[u.orders.length - 1];
  if (!o) return u;
  return o.kind === 'answer' ? o.post : o;
}
