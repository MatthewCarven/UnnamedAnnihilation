// Bell Jars, and the domes they put up. A dome stops every shot of an enemy's that comes in from
// outside, whatever kind it is. Shots fired inside it are nobody's business, and neither is who
// walks in or out: so what gets the better of one is going in, or more fire than it can take.
//
// Each shot takes its damage off the dome's strength, and the Bell Jar puts that back, for Power: it asks
// for it as guns do (combat.js), and gets the same share. With nothing left the dome is gone until it's
// back to a part of its full strength. A new one has to fill up that far first, too.
//
// Damage to a dome lands at the end of the tick, like all other: whatever arrives in the
// tick that breaks it is still stopped, so nothing hangs on who shot first.
//
// On the building: `shield`, what strength it has, and `domed`, whether the dome is up.

import { BUILDING_DEFS } from './defs.js';
import { finished } from './common.js';

export class Shields {
  constructor(world) {
    this.world = world;
    this.up = [];              // the domes there are this tick, in id order
    this.hits = new Map();     // Bell Jar -> what its dome has stopped this tick
    this.f = 2;                // the last answer of `meet`: how far along the step
  }

  /** Before anybody shoots: which domes are up, and what Power they could all use. */
  gather(wants) {
    this.up.length = 0;
    this.hits.clear();
    for (const b of this.world.buildings) {
      const { shield: s } = BUILDING_DEFS[b.type];
      if (!s || !finished(b)) continue;
      if (b.domed) this.up.push(b);
      const fill = Math.min(s.strength - b.shield, s.fillT);
      if (fill > 0) wants.push({ by: b, fill, power: fill * s.power });
    }
  }

  /** The first enemy dome a shot runs into on this step from outside, or null. How far along: this.f. */
  meet(p, x0, y0, z0, x1, y1, z1) {
    let best = null, bestF = 2;
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, a = dx * dx + dy * dy + dz * dz;
    for (const b of this.up) {
      if (b.team === p.team || a < 1e-12) continue;
      const { radius } = BUILDING_DEFS[b.type].shield;
      const ex = x0 - b.x, ey = y0 - b.y, ez = z0 - b.z, c = ex * ex + ey * ey + ez * ez - radius * radius;
      if (c <= 0) continue;    // it's inside already
      const k = ex * dx + ey * dy + ez * dz, disc = k * k - a * c;
      if (k >= 0 || disc < 0) continue;
      const f = (-k - Math.sqrt(disc)) / a;
      if (f > 1 || f >= bestF) continue;
      bestF = f;
      best = b;
    }
    this.f = bestF;
    return best;
  }

  /** A dome has stopped a shot. */
  take(b, damage) {
    this.hits.set(b, (this.hits.get(b) ?? 0) + damage);
  }

  /** The end of the tick's fighting: what the domes have stopped comes off them. */
  settle() {
    for (const [b, damage] of this.hits) {
      b.shield -= damage;
      if (b.shield > 0) continue;
      b.shield = 0;
      b.domed = false;
      if (!b.dead) this.tell('domeDown', b);
    }
  }

  /** So much strength back, now that there's Power for it. */
  fill(b, much) {
    const { shield: s } = BUILDING_DEFS[b.type];
    b.shield = Math.min(s.strength, b.shield + much);
    if (b.domed || b.shield < s.strength * s.back) return;
    b.domed = true;
    this.tell('domeUp', b);
  }

  tell(type, b) {
    this.world.events.push({ type, id: b.id, team: b.team, x: b.x, y: b.y });
  }
}
