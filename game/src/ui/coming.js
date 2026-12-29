// What orders will look like once the commands waiting for the next tick are in. At full speed
// that's a twentieth of a second away and nobody would notice; while the game is paused it's
// the only way to see what you've told anybody to do.

import { TILE } from '../sim/constants.js';
import { BUILDING_DEFS } from '../sim/defs.js';
import { idle } from '../sim/common.js';

/** The order a command would give, as far as the screen needs it: { kind, x, y, ... }, or null if there's nothing to see. */
function orderOf(world, cmd) {
  const { type: kind } = cmd;
  if (kind === 'build') {
    const { building, tx, ty } = cmd, d = BUILDING_DEFS[building];
    return { kind, building, tx, ty, target: 0, x: (tx + d.w / 2) * TILE, y: (ty + d.h / 2) * TILE };
  }
  const on = cmd.target ? (kind === 'reclaim' || kind === 'salvage' ? world.wreck(cmd.target) : world.byId.get(cmd.target) ?? world.blips?.find((b) => b.id === cmd.target)) : null;
  if (cmd.target && !on) return null;
  const { x, y } = on ?? cmd;
  return { kind, x, y, target: cmd.target ?? 0, area: cmd.r ? { x, y, r: cmd.r } : null };
}

/**
 * { orders: Map of unit id -> its orders to be, queues: Map of factory id -> its queue to be, guns: Map of
 * turret id -> what it will have been told to shoot, quiet: Map of turret id -> whether it will be holding its fire, off: Map of
 * Synthesizer id -> whether it will be switched off }, of those that will change. Null if nothing is waiting.
 */
export function comingUp(world, team) {
  if (!world.pending.length) return null;
  const orders = new Map(), queues = new Map(), guns = new Map(), quiet = new Map(), off = new Map();
  for (const { cmd } of world.pending) {
    if (cmd.team !== team) continue;
    const next = ['stop', 'holdFire', 'switch', 'launch', 'produce', 'rally', 'scrap', 'resign'].includes(cmd.type) ? null : orderOf(world, cmd);
    for (const id of cmd.ids) {
      const o = world.byId.get(id);
      if (o?.team !== team) continue;
      if (cmd.type === 'produce' && o.queue) queues.set(id, queueWith(queues.get(id) ?? o.queue, cmd));
      if (o.fireAt !== undefined) {
        if (cmd.type === 'stop' || (cmd.type === 'holdFire' && cmd.on)) guns.set(id, null);
        else if ((cmd.type === 'attack' || cmd.type === 'bombard') && next && world.inReach(o, cmd.target ?? 0, cmd.x, cmd.y)) guns.set(id, next);
      }
      if (cmd.type === 'holdFire' && o.holdFire !== undefined) quiet.set(id, cmd.on);
      if (cmd.type === 'switch' && BUILDING_DEFS[o.type]?.turns) off.set(id, !cmd.on);
      if (o.kind !== 'unit' || cmd.type === 'holdFire' || cmd.type === 'switch') continue;
      const has = orders.get(id) ?? (idle(o) ? [] : o.orders);
      if (cmd.type === 'stop') orders.set(id, []);
      else if (next) orders.set(id, cmd.queue ? [...has, next] : cmd.type === 'surge' ? [next, ...has] : [next]);
    }
  }
  return { orders, queues, guns, quiet, off };
}

function queueWith(queue, { unit, count }) {
  const out = [...queue];
  for (let k = 0; k < count; k++) out.push(unit);
  for (let k = 0; k > count; k--) {
    const at = out.lastIndexOf(unit);
    if (at >= 0) out.splice(at, 1);
  }
  return out;
}

/** A unit's orders, a factory's queue, what a turret has been told to shoot ({ target, x, y } or null), whether it holds its fire and whether a Synthesizer is off, counting what's on its way. */
export const ordersOf = (coming, u) => coming?.orders.get(u.id) ?? u.orders;
export const queueOf = (coming, b) => coming?.queues.get(b.id) ?? b.queue;
export const fireAtOf = (coming, b) => (coming?.guns.has(b.id) ? coming.guns.get(b.id) : b.fireAt);
export const quietIn = (coming, b) => coming?.quiet.get(b.id) ?? b.holdFire;
export const offIn = (coming, b) => coming?.off.get(b.id) ?? !!b.off;
