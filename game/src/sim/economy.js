// Alloy and Power: what each side has, makes and spends. Everything is a rate.

import { BUILDING_DEFS, START_STOCK, START_ROOM } from './defs.js';
import { finished } from './buildings.js';

export class Economy {
  constructor(world) {
    this.world = world;
    this.teams = [];
    const n = Math.max(2, world.map.starts.length);
    for (let team = 0; team < n; team++) {
      this.teams.push({
        alloy: START_STOCK.alloy, power: START_STOCK.power,       // in store
        alloyMax: START_ROOM.alloy, powerMax: START_ROOM.power,   // room for
        alloyIn: 0, powerIn: 0,                                   // made, a second
        alloyOut: 0, powerOut: 0,                                 // wanted, a second
        alloyShare: 1, powerShare: 1,                             // how much of that there was, 0..1
      });
    }
  }

  /** How much each side has room for. */
  countRoom() {
    for (const e of this.teams) {
      e.alloyMax = START_ROOM.alloy;
      e.powerMax = START_ROOM.power;
    }
    for (const b of this.world.buildings) {
      if (!finished(b)) continue;
      const e = this.teams[b.team], { stores } = BUILDING_DEFS[b.type];
      e.alloyMax += stores.alloy;
      e.powerMax += stores.power;
    }
  }
}
