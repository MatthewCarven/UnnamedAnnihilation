// What the big guns shoot at. Left alone they take whatever building is nearest; a Longreach
// has better things to do with 1,200 Power than hit a Barricade.

import { BUILDING_DEFS } from '../sim/defs.js';
import { near2, soft } from './view.js';

const SPREAD = 110;     // what stands this near a target is likely to be hit as well...
const BESIDE = 0.35;    // ...and counts for this much of its worth
const STARTED = 0.3;    // a site counts for at least this share of the finished thing
const UNDER = 0.12;     // under a dome a building counts for no more than this: what we shoot goes into that
const DOME = BUILDING_DEFS.bellJar.shield.radius;

/** What a shell on a building is worth to us. */
export const prize = (b) => BUILDING_DEFS[b.type].cost.alloy * soft(BUILDING_DEFS[b.type]) * Math.max(STARTED, b.built);

/** The enemy building most worth shelling from a point with this gun, and how much there is within its reach altogether: { target, all }. */
export function shelling(view, wp, x, y) {
  let target = null, best = 0, all = 0;
  const near = view.foe.buildings.filter((b) => {
    const d = near2(b, x, y);
    return !b.dead && d < wp.range * wp.range && d > (wp.minRange + 40) * (wp.minRange + 40);
  });
  const domes = near.filter((b) => b.domed);
  const value = (b) => prize(b) * (domes.some((o) => near2(o, b.x, b.y) < DOME * DOME) ? UNDER : 1);
  for (const b of near) {
    const own = value(b);
    let score = own;
    all += own;
    for (const o of near) if (o !== b && near2(o, b.x, b.y) < SPREAD * SPREAD) score += BESIDE * value(o);
    if (score > best) {
      best = score;
      target = b;
    }
  }
  return { target, all };
}

/** Point every big gun that has nothing in particular to shoot at something worth it. */
export function aimBigGuns(mind) {
  const { view, world } = mind;
  for (const b of view.me.guns) {
    const wp = BUILDING_DEFS[b.type].weapon;
    if (!wp.siege || !world.byId.has(b.id) || (b.fireAt && world.byId.has(b.fireAt.target))) continue;
    const { target } = shelling(view, wp, b.x, b.y);
    if (target) mind.submit({ type: 'attack', ids: [b.id], target: target.id });
  }
}
