// The tool behind Reclaim and Salvage: a click takes one wreck, a drag draws a circle
// round some. What the circle would catch, what a wreck is good for, and the words for
// it. UI state only: the orders go out as commands.

import { AREA_MAX, BUILDING_DEFS, SALVAGE, UNIT_DEFS } from '../sim/defs.js';
import { whole } from './topbar.js';

/** Who can do it at all. A Prime can do both. */
const CAN = {
  reclaim: (u) => !!UNIT_DEFS[u.type].builds?.length,
  salvage: (u) => armedUnit(u) && !(u.marks >= SALVAGE.marks),
};
export const armedUnit = (u) => !!UNIT_DEFS[u.type].weapon;

/** The units among these that could reclaim, or salvage. */
export const sweepers = (kind, units) => units.filter(CAN[kind]);

export const wreckName = (k) => `${(BUILDING_DEFS[k.type] ?? UNIT_DEFS[k.type]).name} ${k.kind === 'building' ? 'rubble' : 'wreck'}`;

/** Why these units can't salvage a wreck, by World.whyNotSalvage's answer. The first that any of them gives is the one to tell: for one gun, and for more. */
const WHY = {
  unarmed: 'no gun in it',
  small: ['too little in it to better this gun', 'too little in it to better these guns'],
  marks: ['this gun has every mark it can take', 'these guns have every mark they can take'],
  noGun: 'nobody here has a gun to better',
};

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** One unit of every kind that matters: what a wreck is good for depends only on a unit's type and marks. */
function kindsOf(units) {
  const kinds = new Map();
  for (const u of units) {
    const key = `${u.type} ${u.marks ?? 0}`, have = kinds.get(key);
    if (have) have.n++;
    else kinds.set(key, { u, n: 1, use: false });
  }
  return [...kinds.values()];
}

/** What a wreck is to these units: { n: how many could better their gun with it, why: '' or why none can }. */
export function salvageOf(world, units, k) {
  let n = 0;
  const said = new Set();
  for (const kind of kindsOf(units)) {
    const why = world.whyNotSalvage(kind.u, k);
    if (why) said.add(why);
    else n += kind.n;
  }
  const why = n ? '' : WHY[Object.keys(WHY).find((w) => said.has(w))] ?? '';
  return { n, why: Array.isArray(why) ? why[units.length > 1 ? 1 : 0] : why };
}

export class Sweep {
  constructor() {
    this.stop();
  }

  start(kind) {
    this.stop();
    this.kind = kind;
  }

  stop() {
    this.kind = null;       // 'reclaim', 'salvage' or null
    this.drop();
  }

  /** The button has gone down here, in world units. */
  begin(p) {
    this.from = { x: p.x, y: p.y };
  }

  drop() {
    this.from = null;
    this.circle = null;     // what's drawn: see `aim`
  }

  /**
   * Work out the circle from where the button went down to a world point p, for these units.
   * least: a drag shorter than this (in world units) is still a click, so no circle. Returns
   * { kind, area: { x, y, r }, to, good: Set of the wrecks that count, users: ids of
   * the units with any use for them, text }, or null.
   */
  aim(world, units, p, least) {
    const { from, kind } = this, d = Math.hypot(p.x - from.x, p.y - from.y);
    if (d <= least) return (this.circle = null);
    const area = { ...from, r: Math.min(AREA_MAX, d) };
    const to = { x: from.x + ((p.x - from.x) * area.r) / d, y: from.y + ((p.y - from.y) * area.r) / d };
    const found = world.wrecksIn(area.x, area.y, area.r), able = sweepers(kind, units), good = new Set();
    let users = able, text;
    if (kind === 'reclaim') {
      let alloy = 0;
      for (const k of found) {
        good.add(k.id);
        alloy += k.alloy;
      }
      text = `${plural(found.length, 'wreck')}, ${whole(alloy)} Alloy`;
    } else {
      const kinds = kindsOf(able);
      for (const k of found) {
        for (const c of kinds) {
          if (world.whyNotSalvage(c.u, k)) continue;
          c.use = true;
          good.add(k.id);
        }
      }
      const has = new Set(kinds.filter((c) => c.use).map((c) => `${c.u.type} ${c.u.marks ?? 0}`));
      users = able.filter((u) => has.has(`${u.type} ${u.marks ?? 0}`));
      const some = users.length < units.filter(armedUnit).length ? ` for ${users.length} of your ${units.filter(armedUnit).length}` : '';
      text = good.size ? `${good.size} of ${found.length} good for a better gun${some}` : `None of ${plural(found.length, 'wreck')} any good for ${units.length > 1 ? 'these guns' : 'this gun'}`;
    }
    if (!found.length) text = 'No wrecks in here';
    return (this.circle = { kind, area, to, good, users: good.size ? users.map((u) => u.id) : [], text });
  }

  /** What the one wreck under the pointer is to these units: { k, kind, lines, users, why }. kind is '' if it's no use to them. */
  point(world, units, k) {
    const { kind } = this, name = wreckName(k);
    if (kind === 'reclaim') return { k, kind, lines: [`Reclaim: ${name}, ${whole(k.alloy)} Alloy`], users: sweepers(kind, units).map((u) => u.id), why: '' };
    const guns = units.filter(armedUnit), { n, why } = salvageOf(world, guns, k);
    if (!n) return { k, kind: '', lines: [`${name}: ${why}`], users: [], why };
    const lines = [`Salvage: ${name}, for a better gun`];
    if (n < guns.length) lines.push(`${n} of your ${guns.length} can use it`);
    return { k, kind, lines, users: guns.filter((u) => !world.whyNotSalvage(u, k)).map((u) => u.id), why: '' };
  }
}

/** With no tool in hand: what a wreck was, what's in it, and what the selected units could do with it. */
export function tellWreck(world, units, k) {
  const lines = [`${wreckName(k)}: ${k.alloy < k.full ? `${whole(k.alloy)} of ${whole(k.full)}` : whole(k.alloy)} Alloy`];
  const builders = sweepers('reclaim', units), guns = units.filter(armedUnit), { n, why } = salvageOf(world, guns, k);
  if (builders.length) lines.push('Right-click: reclaim it');
  if (n) lines.push(`V, then click: a better gun${n < guns.length ? ` for ${n} of your ${guns.length}` : ''}`);
  else if (guns.length && !builders.length) lines.push(`Salvage: ${why}`);
  return { k, kind: builders.length ? 'reclaim' : n ? 'salvage' : '', lines };
}
