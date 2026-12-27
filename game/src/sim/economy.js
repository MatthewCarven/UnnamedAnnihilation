// Alloy and Power: what each side has, makes and spends. Everything is a rate.
//
// Once a tick, all the work that anyone wants to do is added up first, then
// each resource's share is worked out (all of what's wanted, or whatever there
// is divided by it), and only then is anything done. So a stall slows every job
// alike, and being first in a list is worth nothing.
//
// Guns come first: they share out the Power there is among themselves, and the
// builders and factories share what's left (combat.js says how guns ask for it).
// In between come radars and jammers. They can't run slower, so if there isn't enough
// for all of a side's they all go off for a while.
//
// The Alloy that builders take out of wrecks comes last of all, when it's known how
// much room is left for it.

import { TICK_RATE } from './constants.js';
import { BUILDING_DEFS, UNIT_DEFS, START_STOCK, START_ROOM, RECLAIM_RATE } from './defs.js';
import { finished } from './common.js';

const BLACKOUT = 2 * TICK_RATE; // radars and jammers stay off this long before they try again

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
        reclaimIn: 0,                                             // Alloy coming out of wrecks, a second (alloyIn has it too)
        gunOut: 0, gunShare: 1,                                   // what guns want (powerOut has it too), and how much of it they get
        watchOut: 0, blackout: 0,                                 // what radars and jammers take (powerOut has it too), and ticks until they try again: 0 while they're on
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
      e.watchOut = 0;
    }
    for (const b of this.world.buildings) {
      if (!finished(b)) continue;
      const e = this.teams[b.team], { makes, role, upkeep } = BUILDING_DEFS[b.type];
      e.watchOut += upkeep;
      e.alloyIn += makes.alloy * (role === 'extractor' ? b.richness : 1) * (1 + (b.bonus.extractorAlloy ?? 0));
      e.powerIn += this.powerOf(b);
    }
    for (const u of this.world.entities) {
      const { makes, upkeep } = UNIT_DEFS[u.type];
      this.teams[u.team].watchOut += upkeep;
      if (!makes) continue;
      this.teams[u.team].alloyIn += makes.alloy;
      this.teams[u.team].powerIn += makes.power;
    }
  }

  /**
   * One tick of income and spending: guns, then jobs. Each job is { team, alloy, power }, what it
   * would use this tick at full speed; it comes back with `rate`, the share of
   * that it gets, already paid for. `digs` are the builders reclaiming: see reclaim.
   */
  step(jobs, digs) {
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
      const watch = e.watchOut / TICK_RATE;
      if (e.blackout > 0) e.blackout--;
      if (watch > e.power) e.blackout ||= BLACKOUT;
      else if (!e.blackout) e.power -= watch;
      e.alloyShare = shareOf(e.alloy, e.alloyOut / TICK_RATE);
      e.powerShare = shareOf(e.power, e.powerOut / TICK_RATE);
      e.powerOut += e.gunOut + e.watchOut;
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
    this.reclaim(digs);
  }

  /**
   * Alloy out of wrecks and into store. Each dig is { by, k, spill }: a builder and the wreck
   * it's at. Everybody at a wreck that hasn't enough left for all of them gets a share by work
   * rate. A side with no room for all it could take shares the room it has in the same way, and
   * leaves the rest in the wrecks: which may leave more for the others there, so round again.
   * With `spill` (clearing a building site) what there is no room for comes out and is lost.
   */
  reclaim(digs) {
    const { teams } = this;
    const room = teams.map((e) => e.alloyMax - e.alloy), out = teams.map(() => 0);
    for (const d of digs) d.want = (RECLAIM_RATE * UNIT_DEFS[d.by.type].workRate) / TICK_RATE;
    for (let again = digs.length > 0; again;) {
      const asked = new Map(), spilt = teams.map(() => 0), fair = teams.map(() => 0);
      for (const { k, want } of digs) asked.set(k, (asked.get(k) ?? 0) + want);
      for (const d of digs) {
        d.offer = d.want * shareOf(d.k.alloy, asked.get(d.k));
        (d.spill ? spilt : fair)[d.by.team] += d.offer;
      }
      // What is coming out in any case has the room first: then the least is lost.
      const share = teams.map((_, team) => shareOf(Math.max(0, room[team] - spilt[team]), fair[team]));
      again = false;
      for (const d of digs) {
        const { team } = d.by, full = !d.spill && share[team] < 1, got = d.offer * (full ? share[team] : 1);
        d.k.alloy -= got;
        room[team] -= got;
        out[team] += got;
        d.want = full ? 0 : d.want - got;
        if (full && d.offer > 0) again = true; // that side is out of it now, so this ends
      }
    }
    teams.forEach((e, team) => {
      e.alloy = Math.min(e.alloyMax, e.alloy + out[team]);
      e.reclaimIn = out[team] * TICK_RATE;
      e.alloyIn += e.reclaimIn;
      this.world.count(team, 'alloy', e.alloyIn / TICK_RATE);
      this.world.count(team, 'reclaimed', out[team]);
    });
  }
}

const shareOf = (have, want) => (want > have ? have / want : 1);
