// Finding your own: the Prime, the next idle builder, everybody who fights, and the place the
// last warning was about. Each has a key and a button (hud.js), and each selects whom it finds.

import { army, idleBuilders, primeOf } from './hud.js';

const CLOSE_UP = 0.55;     // the zoom to look at one place with, if the view is further out than FAR_OUT
const FAR_OUT = 0.5;

/** Go and look at a place on the map, near enough to see what's there. */
export function lookAt(camera, { x, y }) {
  if (camera.zoom < FAR_OUT) camera.zoom = CLOSE_UP;
  camera.centreOn(x, y);
}

export class Finder {
  /** say(text): a short message. disarm(): put away what's in hand, it belonged to whoever was selected. */
  constructor({ camera, selection, alerts, say, disarm }) {
    Object.assign(this, { camera, selection, alerts, say, disarm });
  }

  pick(units) {
    this.disarm();
    this.selection.ids = new Set(units.map((u) => u.id));
  }

  prime(world) {
    const u = primeOf(world);
    if (!u) return;
    this.pick([u]);
    lookAt(this.camera, u);
  }

  /** The next idle builder after the one selected, round and round. */
  idle(world) {
    const list = idleBuilders(world), on = this.selection.sortedIds()[0] ?? 0;
    const u = list.find((b) => b.id > on) ?? list[0];
    if (!u) {
      this.say('Every builder is busy');
      return;
    }
    this.pick([u]);
    lookAt(this.camera, u);
  }

  /** Every fighting unit. If they're selected already, go to whoever is nearest the middle of them. */
  army(world) {
    const units = army(world), { ids } = this.selection;
    if (!units.length) {
      this.say('No fighting units yet: a yard makes them');
      return;
    }
    if (units.length === ids.size && units.every((u) => ids.has(u.id))) {
      const middle = (k) => units.reduce((n, u) => n + u[k], 0) / units.length, x = middle('x'), y = middle('y');
      const off = (u) => Math.hypot(u.x - x, u.y - y);
      lookAt(this.camera, units.reduce((a, b) => (off(b) < off(a) ? b : a)));
    }
    this.pick(units);
  }

  /** Where the last warning was. */
  trouble(world) {
    const at = this.alerts.place(world);
    if (!at) {
      this.say('Nothing of yours has been attacked');
      return;
    }
    lookAt(this.camera, at);
    this.alerts.last.seen = true;
  }
}
