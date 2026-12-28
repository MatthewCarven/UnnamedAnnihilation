// Rift vents: who holds them, and what they pay.
//
// Each has a circle round it (RIFT in defs.js). Units of one side alone in it for long enough take
// it, whatever they are, and it stays theirs when they leave, until somebody else takes it. An enemy
// in the circle stops it paying at once. With both sides in it neither gets any further, and with
// nobody what they had got towards it runs back.
//
// Everybody can see from anywhere who holds a vent. That somebody is at one, or how far he has
// got with it, is only for those who see the place, and for whoever stands to lose it (`shown`).

import { RIFT, BUILDING_DEFS } from './defs.js';
import { TILE, TICK_RATE } from './constants.js';
import { finished } from './common.js';

const TAKES = RIFT.time * TICK_RATE;

export class Rifts {
  constructor(world) {
    this.world = world;
    // holder: a team, or -1. by, progress: who is taking it, and how many ticks he has been at it.
    // quiet: is it paying? Not with an enemy of its holder about.
    this.list = world.map.rifts.map((place, id) => ({ id, x: place.x, y: place.y, place, holder: -1, by: -1, progress: 0, quiet: true, crowded: false }));
  }

  /** The one at a place of the map's. */
  at(place) {
    return this.list.find((r) => r.place === place);
  }

  /** After moving and shooting, so that it goes by who is left. */
  step() {
    const near = RIFT.radius * RIFT.radius, { entities, events } = this.world;
    for (const r of this.list) {
      let there = -1, many = false, foes = false;
      for (const u of entities) {
        const dx = u.x - r.x, dy = u.y - r.y;
        if (dx * dx + dy * dy > near) continue;
        if (u.team !== r.holder) foes = true;
        if (there >= 0 && there !== u.team) many = true;
        there = u.team;
      }
      r.quiet = !foes;
      r.crowded = many;
      if (many) continue;
      if (there < 0 || there === r.holder) {
        r.progress = Math.max(0, r.progress - 1);
        if (!r.progress) r.by = -1;
        continue;
      }
      if (r.by !== there) {
        r.by = there;
        r.progress = 0;
      }
      if (++r.progress < TAKES) continue;
      events.push({ type: 'taken', rift: r.id, team: there, from: r.holder, x: r.x, y: r.y });
      r.holder = there;
      r.by = -1;
      r.progress = 0;
      r.quiet = true;
    }
  }

  /** The finished Tap of its holder's on a vent, or null. */
  tapOn(r) {
    const { plots, byId } = this.world, id = plots.at(Math.floor(r.x / TILE), Math.floor(r.y / TILE)), b = id ? byId.get(id) : null;
    return b && b.team === r.holder && finished(b) ? b : null;
  }

  /** Isotope a second that a vent is paying its holder just now. */
  pays(r) {
    if (r.holder < 0 || !r.quiet) return 0;
    const tap = this.tapOn(r);
    return RIFT.makes + (tap ? BUILDING_DEFS[tap.type].makes.isotope : 0);
  }

  /** The vents as one side knows them: see the top. */
  shown(team, sees) {
    return this.list.map((r) => (r.holder === team || sees(r.x, r.y) ? r : { ...r, by: -1, progress: 0, quiet: true, crowded: false }));
  }

  state(words) {
    for (const r of this.list) words.push(r.holder, r.by, r.progress, r.quiet ? 1 : 0);
  }
}
