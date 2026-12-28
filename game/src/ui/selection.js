// Which of the player's units or buildings are selected: one kind or the other,
// never a mixture, since they take different orders. This is UI state only: the
// sim never sees it, and orders go out only as commands (world.submit).

import { TILE } from '../sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS } from '../sim/defs.js';

export const PLAYER_TEAM = 0;
const PICK_PX = 6;      // slack around a unit when clicking it, in CSS pixels
const ICON_PX = 6;      // rough size of a unit's icon when zoomed far out
const DOT_PX = 3;       // and of a wreck's dot

export class Selection {
  constructor() {
    this.ids = new Set();
  }

  clear() {
    this.ids.clear();
  }

  /** The selected units, in id order. */
  units(world) {
    return this.sortedIds().map((id) => world.byId.get(id)).filter((u) => u?.kind === 'unit');
  }

  /** The selected buildings, in id order. */
  buildings(world) {
    return this.sortedIds().map((id) => world.byId.get(id)).filter((b) => b?.kind === 'building');
  }

  /** Selected units that can put up buildings. */
  builders(world) {
    return this.units(world).filter((u) => UNIT_DEFS[u.type].builds?.length);
  }

  /** Selected buildings that make units. */
  factories(world) {
    return this.buildings(world).filter((b) => BUILDING_DEFS[b.type].builds?.length);
  }

  /** Selected buildings that send missiles where they're told. */
  silos(world) {
    return this.buildings(world).filter((b) => BUILDING_DEFS[b.type].loads?.launches);
  }

  /** Selected ids in ascending order, for commands. */
  sortedIds() {
    return [...this.ids].sort((a, b) => a - b);
  }

  /** Forget units and buildings that no longer exist. */
  prune(world) {
    for (const id of this.ids) if (!world.byId.has(id)) this.ids.delete(id);
  }

  /** The player's unit nearest a screen point, if the point is on or near it; or the enemy's, with foe. `wanted` can turn some down. */
  pickUnit(world, cam, sx, sy, foe = false, wanted = null) {
    let best = null, bestD = Infinity;
    for (const u of world.entities) {
      if ((u.team !== PLAYER_TEAM) !== foe) continue;
      const p = cam.worldToScreen(u.x, u.y);
      const r = Math.max(UNIT_DEFS[u.type].radius * cam.zoom, ICON_PX) + PICK_PX;
      const d = (p.x - sx) * (p.x - sx) + (p.y - sy) * (p.y - sy);
      if (d <= r * r && d < bestD && (!wanted || wanted(u))) {
        bestD = d;
        best = u;
      }
    }
    return best;
  }

  /** The building under a screen point: the player's, or the enemy's with foe. */
  pickBuilding(world, cam, sx, sy, foe = false) {
    for (const b of world.buildings) {
      if ((b.team !== PLAYER_TEAM) !== foe) continue;
      const p = cam.worldToScreen(b.x, b.y);
      const hw = Math.max((b.w * TILE * cam.zoom) / 2, ICON_PX), hh = Math.max((b.h * TILE * cam.zoom) / 2, ICON_PX);
      if (Math.abs(p.x - sx) <= hw && Math.abs(p.y - sy) <= hh) return b;
    }
    return null;
  }

  /**
   * The wreck a screen point means, or null. Units' wrecks lie on top of rubble, and where
   * they overlap it's the one whose middle is nearest. `wanted` ones win over the rest, if given.
   * slack: how far off its edge still counts, in CSS pixels.
   */
  pickWreck(world, cam, sx, sy, slack = 2, wanted = null) {
    let best = null, score = Infinity;
    for (const k of world.wrecks) {
      const p = cam.worldToScreen(k.x, k.y), dx = p.x - sx, dy = p.y - sy;
      let s;
      if (k.kind === 'building') {
        const hw = (k.w * TILE * cam.zoom) / 2 + slack, hh = (k.h * TILE * cam.zoom) / 2 + slack;
        if (Math.abs(dx) > hw || Math.abs(dy) > hh) continue;
        s = 1e6 + dx * dx + dy * dy;
      } else {
        const r = Math.max(UNIT_DEFS[k.type].radius * cam.zoom, DOT_PX) + slack;
        s = dx * dx + dy * dy;
        if (s > r * r) continue;
      }
      if (wanted && !wanted(k)) s += 1e9;
      if (s <= score) {
        score = s;
        best = k;
      }
    }
    return best;
  }

  /** What's on radar under a screen point, { id, x, y }, or null. */
  pickBlip(world, cam, sx, sy) {
    let best = null, bestD = (ICON_PX + PICK_PX) ** 2;
    for (const b of world.blips ?? []) {
      const p = cam.worldToScreen(b.x, b.y), d = (p.x - sx) ** 2 + (p.y - sy) ** 2;
      if (d > bestD) continue;
      bestD = d;
      best = b;
    }
    return best;
  }

  /** Whatever is under a screen point. Units win over buildings. */
  pick(world, cam, sx, sy, foe = false) {
    return this.pickUnit(world, cam, sx, sy, foe) ?? this.pickBuilding(world, cam, sx, sy, foe);
  }

  /**
   * Left click. On a unit or building: select it (Shift toggles it in or out);
   * double-click selects every one of that type on screen (Shift adds them). On
   * empty ground, or an enemy: clear, unless Shift is held. Shift-clicking a
   * building with units selected, or the other way round, changes nothing.
   */
  click(world, cam, sx, sy, shift, double) {
    const hit = this.pick(world, cam, sx, sy);
    if (!hit) {
      if (!shift) this.clear();
      return;
    }
    const [first] = this.ids;
    if (shift && first !== undefined && world.byId.get(first)?.kind !== hit.kind) return;
    if (double) {
      if (!shift) this.clear();
      for (const o of hit.kind === 'unit' ? world.entities : world.buildings) {
        if (o.team !== PLAYER_TEAM || o.type !== hit.type) continue;
        const p = cam.worldToScreen(o.x, o.y);
        if (p.x >= 0 && p.y >= 0 && p.x <= cam.viewW && p.y <= cam.viewH) this.ids.add(o.id);
      }
      return;
    }
    if (shift) {
      if (this.ids.has(hit.id)) this.ids.delete(hit.id);
      else this.ids.add(hit.id);
    } else {
      this.ids = new Set([hit.id]);
    }
  }

  /** Drag box (CSS pixels): select the player's units inside it, never buildings; Shift adds to the units selected. */
  box(world, cam, b, shift) {
    const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1);
    const y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    const caught = [];
    for (const u of world.entities) {
      if (u.team !== PLAYER_TEAM) continue;
      const p = cam.worldToScreen(u.x, u.y);
      const r = Math.min(UNIT_DEFS[u.type].radius * cam.zoom, 4); // touching the box is enough
      if (p.x + r >= x0 && p.x - r <= x1 && p.y + r >= y0 && p.y - r <= y1) caught.push(u.id);
    }
    const keep = shift ? this.units(world).map((u) => u.id) : [];
    if (shift && !caught.length) return; // an empty Shift-box leaves things as they were
    this.ids = new Set([...keep, ...caught]);
  }
}
