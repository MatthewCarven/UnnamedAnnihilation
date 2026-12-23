// Alloy and Power: what each side has, makes and spends. Everything is a rate.
//
// Once a tick, all the work that anyone wants to do is added up first, then
// each resource's share is worked out (all of what's wanted, or whatever there
// is divided by it), and only then is anything done. So a stall slows every job
// alike, and being first in a list is worth nothing.
//
// Guns come first: they share out the Power there is among themselves, and the
// builders and factories share what's left (combat.js says how guns ask for it).

import { TICK_RATE } from './constants.js';
import { BUILDING_DEFS, UNIT_DEFS, START_STOCK, START_ROOM } from './defs.js';
import { finished } from './common.js';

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
        gunOut: 0, gunShare: 1,                                   // what guns want (powerOut has it too), and how much of it they get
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

  /** Power a second a building is making as things stand: its own, its neighbours' help and the wind. */
  powerOf(b) {
    const { makes, wind } = BUILDING_DEFS[b.type];
    if (!finished(b)) return 0;
    return (makes.power + wind * this.world.wind) * (1 + (b.bonus.generatorPower ?? 0));
  }

  countIncome() {
    for (const e of this.teams) {
      e.alloyIn = 0;
      e.powerIn = 0;
    }
    for (const b of this.world.buildings) {
      if (!finished(b)) continue;
      const e = this.teams[b.team], { makes, role } = BUILDING_DEFS[b.type];
      e.alloyIn += makes.alloy * (role === 'extractor' ? b.richness : 1) * (1 + (b.bonus.extractorAlloy ?? 0));
      e.powerIn += this.powerOf(b);
    }
    for (const u of this.world.entities) {
      const { makes } = UNIT_DEFS[u.type];
      if (!makes) continue;
      this.teams[u.team].alloyIn += makes.alloy;
      this.teams[u.team].powerIn += makes.power;
    }
  }

  /**
   * One tick of income and spending: guns, then jobs. Each job is { team, alloy, power }, what it
   * would use this tick at full speed; it comes back with `rate`, the share of
   * that it gets, already paid for.
   */
  step(jobs) {
    const { combat } = this.world;
    this.countRoom();
    this.countIncome();
    for (const e of this.teams) {
      e.alloyOut = 0;
      e.powerOut = 0;
      e.gunOut = 0;
    }
    // Some of the guns may have been lost since they asked.
    const guns = combat ? combat.wants.filter((g) => !g.by.dead) : [];
    for (const g of guns) this.teams[g.by.team].gunOut += g.power * TICK_RATE;
    for (const j of jobs) {
      this.teams[j.team].alloyOut += j.alloy * TICK_RATE;
      this.teams[j.team].powerOut += j.power * TICK_RATE;
    }
    for (const e of this.teams) {
      e.alloy += e.alloyIn / TICK_RATE;
      e.power += e.powerIn / TICK_RATE;
      e.gunShare = shareOf(e.power, e.gunOut / TICK_RATE);
    }
    for (const g of guns) {
      const e = this.teams[g.by.team];
      e.power -= combat.load(g, e.gunShare);
    }
    for (const e of this.teams) {
      e.power = Math.max(0, e.power); // rounding could leave a hair under
      e.alloyShare = shareOf(e.alloy, e.alloyOut / TICK_RATE);
      e.powerShare = shareOf(e.power, e.powerOut / TICK_RATE);
      e.powerOut += e.gunOut;
    }
    for (const j of jobs) {
      const e = this.teams[j.team];
      j.rate = Math.min(j.alloy > 0 ? e.alloyShare : 1, j.power > 0 ? e.powerShare : 1);
      e.alloy -= j.alloy * j.rate;
      e.power -= j.power * j.rate;
    }
    for (const e of this.teams) {
      // Never below nothing (rounding again), never more than there's room for.
      e.alloy = Math.min(e.alloyMax, Math.max(0, e.alloy));
      e.power = Math.min(e.powerMax, Math.max(0, e.power));
    }
  }
}

const shareOf = (have, want) => (want > have ? have / want : 1);
