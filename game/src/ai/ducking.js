// Getting out from under a Sunfall. Everybody knows where one comes down and when, twenty seconds and
// more before it does: so whoever stands in the ring walks out of it, the shortest way there is, and stays out
// until it has landed. Until then they get no other orders, and nobody else is sent in there.
//
// One of its own is no different: it hurts friends too.

import { MISSILE_DEFS, UNIT_DEFS } from '../sim/defs.js';
import { TILE } from '../sim/constants.js';
import { nearestOpen } from './land.js';
import { near2 } from './view.js';

const CLEAR = 45;        // so far past the edge of the ring is out of it
const HEADED = 260;      // whoever is on the way into it and this near turns round, too
const ROOM = 20;         // a crowd needs room: so much further out for each one, times the root of how many
const ROUND_ABOUT = 300; // a way that isn't straight is taken to be this much longer
const FOES = 0.5;        // and one towards enemies, so much for each Alloy's worth of them
const OUT = [];          // sixteen ways out of a circle
for (const [x, y] of [[1, 0], [0.924, 0.383], [0.707, 0.707], [0.383, 0.924]]) OUT.push([x, y], [-y, x], [-x, -y], [y, -x]);

export class Ducking {
  constructor(mind) {
    this.mind = mind;
    this.rings = [];         // where one will come down: { x, y, r }
    this.gone = new Set();   // those who are on the way out, or out of it and waiting
  }

  /** At every look, before anybody gets an order: who has to get out of where he is? */
  run() {
    const { world, team, skill, view } = this.mind, { missiles, byId } = world;
    this.rings = [];
    if (!missiles.list.length || !skill.ducks) {
      this.gone.clear();
      return;
    }
    const held = missiles.held(team), r = MISSILE_DEFS.sunfall.splash;
    for (const m of missiles.list) if (!held.has(m.id)) this.rings.push({ x: m.to.x, y: m.to.y, r });
    if (!this.rings.length) {
      this.gone.clear();
      return;
    }
    const { me } = view, parties = new Map(); // by where they go: { x, y, dx, dy, units }
    for (const u of [...me.builders, ...me.fighters, ...me.others]) {
      if (u.dead || !byId.has(u.id)) continue;
      const wide = UNIT_DEFS[u.type].radius, inside = this.ring(u.x, u.y, wide + 10), end = u.orders[u.orders.length - 1];
      if (this.gone.has(u.id)) {
        if (!inside || (end && !this.ring(end.x, end.y, wide))) continue;
      } else if (!inside && !(end && this.ring(u.x, u.y, HEADED) && this.ring(end.x, end.y, wide))) continue;
      const way = this.wayOut(u);
      if (!way) continue;
      this.gone.add(u.id);
      const key = `${way.x},${way.y}`;
      if (!parties.has(key)) parties.set(key, { ...way, units: [] });
      parties.get(key).units.push(u);
    }
    for (const { x, y, dx, dy, units } of parties.values()) this.send(units, x, y, dx, dy);
    for (const u of me.builders) if (this.gone.has(u.id)) this.mind.fleeing.add(u.id);
  }

  /** The ring a place is in, or this near to, or null. */
  ring(x, y, more = 0) {
    return this.rings.find((o) => near2(o, x, y) < (o.r + more) * (o.r + more)) ?? null;
  }

  /** The nearest place outside every ring that somebody can walk to, or null: { x, y }, and which way out that is. */
  wayOut(u) {
    const { view, world } = this.mind, { cls, radius } = UNIT_DEFS[u.type], grid = world.grids[cls], ways = [];
    let here = grid.compAt(u.x, u.y);
    if (here < 0) here = grid.comp[nearestOpen(grid, u)] ?? -1; // pushed up against something
    if (here < 0) return null;
    for (const o of this.rings) {
      if (near2(o, u.x, u.y) > (o.r + HEADED) * (o.r + HEADED)) continue;
      for (const [dx, dy] of OUT) {
        const x = o.x + dx * (o.r + radius + CLEAR), y = o.y + dy * (o.r + radius + CLEAR);
        if (grid.compAt(x, y) !== here || this.ring(x, y, radius)) continue;
        ways.push({ x, y, dx, dy, far: Math.sqrt(near2(u, x, y)) + FOES * view.theirs(x, y, 400) });
      }
    }
    ways.sort((a, b) => a.far - b.far);
    // The nearest, unless there's a straight way to one not much further off.
    return ways.find((w) => w.far < ways[0].far + ROUND_ABOUT && grid.clearLine(u.x, u.y, w.x, w.y, 0)) ?? ways[0] ?? null;
  }

  /** Off they go, before any other order that is waiting. The more there are, the further out: they need room to stand. */
  send(units, x, y, dx, dy) {
    const { world, outbox, team } = this.mind, more = ROOM * Math.sqrt(units.length - 1);
    for (const cls of new Set(units.map((u) => UNIT_DEFS[u.type].cls))) {
      const list = units.filter((u) => UNIT_DEFS[u.type].cls === cls), grid = world.grids[cls];
      const far = { x: x + dx * more, y: y + dy * more }, ok = grid.compAt(far.x, far.y) === grid.compAt(x, y) && !this.ring(far.x, far.y);
      outbox.unshift({ type: 'move', team, ids: list.map((u) => u.id), x: ok ? far.x : x, y: ok ? far.y : y, ducking: true });
    }
  }

  /** An order somebody wants to give, without those who are getting out of a ring; null if it would send somebody into one. */
  allow(cmd) {
    if (!this.rings.length || cmd.ducking) return cmd;
    const { byId } = this.mind.world;
    if (byId.get(cmd.ids[0])?.kind !== 'unit') return cmd;
    const at = cmd.target ? byId.get(cmd.target) : cmd.tx !== undefined ? { x: cmd.tx * TILE, y: cmd.ty * TILE } : cmd;
    if (at?.x !== undefined && this.ring(at.x, at.y)) return null;
    const ids = cmd.ids.filter((id) => !this.gone.has(id));
    return ids.length ? { ...cmd, ids } : null;
  }
}
