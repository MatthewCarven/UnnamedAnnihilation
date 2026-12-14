// The game world: map, entities and the fixed-rate tick. Nothing here knows
// about the screen. The renderer reads it and interpolates between ticks.

import { generateMap, mapChecksum } from './map.js';
import { Rng, hashWords } from './rng.js';
import { TICK_RATE, TAU } from './constants.js';

export class World {
  constructor({ seed = 1, size = 192 } = {}) {
    this.seed = seed >>> 0;
    this.map = generateMap({ seed: this.seed, size });
    this.rng = new Rng(this.seed ^ 0x5bd1e995);
    this.tick = 0;
    this.nextId = 1;
    this.entities = [];

    // M0 placeholder: a beacon on each start position, sweeping like radar.
    // It proves the tick/interpolation pipeline; the Prime replaces it in M1.
    this.map.starts.forEach((s, team) => {
      this.spawn({ kind: 'beacon', team, x: s.x, y: s.y, angle: 0, spin: TAU / (3 * TICK_RATE) });
    });
  }

  spawn(props) {
    const e = { id: this.nextId++, prevX: props.x, prevY: props.y, prevAngle: props.angle ?? 0, ...props };
    this.entities.push(e);
    return e;
  }

  step() {
    this.tick++;
    for (const e of this.entities) {
      e.prevX = e.x;
      e.prevY = e.y;
      e.prevAngle = e.angle;
      if (e.kind === 'beacon') {
        e.angle += e.spin;
        if (e.angle >= TAU) {
          e.angle -= TAU;
          e.prevAngle -= TAU; // keep the pair continuous for interpolation
        }
      }
    }
  }

  /** Hash of the whole simulation state, for determinism checks. */
  checksum() {
    const words = [this.tick, mapChecksum(this.map)];
    const f = new Float64Array(1), u = new Uint32Array(f.buffer);
    for (const e of this.entities) {
      for (const v of [e.x, e.y, e.angle]) {
        f[0] = v;
        words.push(u[0], u[1]);
      }
    }
    return hashWords(words);
  }
}
