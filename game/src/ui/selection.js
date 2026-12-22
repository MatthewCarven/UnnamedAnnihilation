// Which of the player's units are selected. This is UI state only: the sim
// never sees it, and orders reach units only as commands (world.submit).

import { UNIT_DEFS } from '../sim/defs.js';

export const PLAYER_TEAM = 0;
const PICK_PX = 6;      // slack around a unit when clicking it, in CSS pixels
const ICON_PX = 6;      // rough size of a unit's icon when zoomed far out

export class Selection {
  constructor() {
    this.ids = new Set();
  }

  clear() {
    this.ids.clear();
  }

  /** Selected ids in ascending order, for commands. */
  sortedIds() {
    return [...this.ids].sort((a, b) => a - b);
  }

  /** Forget units that no longer exist. */
  prune(world) {
    for (const id of this.ids) if (!world.byId.has(id)) this.ids.delete(id);
  }

  /** The player's unit nearest a screen point, if the point is on or near it; or the enemy's, with foe. */
  pick(world, cam, sx, sy, foe = false) {
    let best = null, bestD = Infinity;
    for (const u of world.entities) {
      if ((u.team !== PLAYER_TEAM) !== foe) continue;
      const p = cam.worldToScreen(u.x, u.y);
      const r = Math.max(UNIT_DEFS[u.type].radius * cam.zoom, ICON_PX) + PICK_PX;
      const d = (p.x - sx) * (p.x - sx) + (p.y - sy) * (p.y - sy);
      if (d <= r * r && d < bestD) {
        bestD = d;
        best = u;
      }
    }
    return best;
  }

  /**
   * Left click. On a unit: select it (Shift toggles it in or out); double-click
   * selects every unit of that type on screen (Shift adds them). On empty
   * ground, or an enemy: clear, unless Shift is held.
   */
  click(world, cam, sx, sy, shift, double) {
    const u = this.pick(world, cam, sx, sy);
    if (!u) {
      if (!shift) this.clear();
      return;
    }
    if (double) {
      if (!shift) this.clear();
      for (const o of world.entities) {
        if (o.team !== PLAYER_TEAM || o.type !== u.type) continue;
        const p = cam.worldToScreen(o.x, o.y);
        if (p.x >= 0 && p.y >= 0 && p.x <= cam.viewW && p.y <= cam.viewH) this.ids.add(o.id);
      }
      return;
    }
    if (shift) {
      if (this.ids.has(u.id)) this.ids.delete(u.id);
      else this.ids.add(u.id);
    } else {
      this.ids = new Set([u.id]);
    }
  }

  /** Drag box (CSS pixels): select the player's units inside it; Shift adds to the selection. */
  box(world, cam, b, shift) {
    const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1);
    const y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    if (!shift) this.clear();
    for (const u of world.entities) {
      if (u.team !== PLAYER_TEAM) continue;
      const p = cam.worldToScreen(u.x, u.y);
      const r = Math.min(UNIT_DEFS[u.type].radius * cam.zoom, 4); // touching the box is enough
      if (p.x + r >= x0 && p.x - r <= x1 && p.y + r >= y0 && p.y - r <= y1) this.ids.add(u.id);
    }
  }
}
