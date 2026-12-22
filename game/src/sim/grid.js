// Where each movement class can go, on the map's tile grid.
//
// A tile is passable for a class if it is dry (height >= SEA_LEVEL) and no
// steeper than the class's maxSlope. Movement is 8-connected, but a diagonal
// step needs both tiles beside it passable too (no cutting corners).
//
// Buildings take tiles away and give them back (block). That touches only the
// tiles round about, except for the region numbers, which are redone the next
// time somebody asks: several changes in one tick cost one renumbering.

import { TILE, SEA_LEVEL } from './constants.js';
import { MOVE_CLASSES, CLASS_NAMES } from './defs.js';

// Neighbour order: E, SE, S, SW, W, NW, N, NE (y runs down the screen).
export const DIR_X = [1, 1, 0, -1, -1, -1, 0, 1];
export const DIR_Y = [0, 1, 1, 1, 0, -1, -1, -1];

let floodStack = new Int32Array(1024); // shared by every renumbering (they never overlap)

export class ClassGrid {
  constructor(map, name) {
    const { W, H } = map;
    const N = W * H;
    const maxSlope = MOVE_CLASSES[name].maxSlope;
    this.name = name;
    this.W = W;
    this.H = H;
    this.ground = new Uint8Array(N);  // the land by itself
    for (let i = 0; i < N; i++) {
      this.ground[i] = map.heights[i] >= SEA_LEVEL && map.slope[i] <= maxSlope ? 1 : 0;
    }
    this.passable = this.ground.slice();
    // steps[i] has bit d set if a unit on tile i may step in direction d.
    // nearWall marks tiles touching something impassable (or the map edge):
    // paths pay extra to use them, so units keep off cliff edges and shores.
    this.steps = new Uint8Array(N);
    this.nearWall = new Uint8Array(N);
    this.lookAround(0, 0, W, H);
    this.version = 0;                 // goes up with every change
    this.regions = new Int32Array(N); // see `comp`
    this.renumber = true;
  }

  /** Work out steps and nearWall for the tiles from (x0, y0) up to, not including, (x1, y1). */
  lookAround(x0, y0, x1, y1) {
    const { W, H } = this;
    for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) {
      for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) {
        let mask = 0, near = 0;
        for (let d = 0; d < 8; d++) {
          if (this.canStep(x, y, d)) mask |= 1 << d;
          const nx = x + DIR_X[d], ny = y + DIR_Y[d];
          if (nx < 0 || ny < 0 || nx >= W || ny >= H || !this.passable[ny * W + nx]) near = 1;
        }
        this.steps[y * W + x] = this.passable[y * W + x] ? mask : 0;
        this.nearWall[y * W + x] = near;
      }
    }
  }

  /** A building goes up on a rectangle of tiles (on), or is gone from it. */
  block(tx, ty, w, h, on) {
    for (let y = ty; y < ty + h; y++) {
      for (let x = tx; x < tx + w; x++) {
        const i = y * this.W + x;
        this.passable[i] = on ? 0 : this.ground[i];
      }
    }
    this.lookAround(tx - 1, ty - 1, tx + w + 1, ty + h + 1);
    this.version++;
    this.renumber = true;
  }

  /** Connected regions: comp[i] is tile i's region number, or -1 for impassable. */
  get comp() {
    if (this.renumber) {
      this.renumber = false;
      this.labelComponents();
    }
    return this.regions;
  }

  ok(tx, ty) {
    return tx >= 0 && ty >= 0 && tx < this.W && ty < this.H && this.passable[ty * this.W + tx] === 1;
  }

  /** Passable at a world position (off the map counts as blocked). */
  okAt(wx, wy) {
    return this.ok(Math.floor(wx / TILE), Math.floor(wy / TILE));
  }

  /** Room to stand at a world position, with `m` clear on every side? */
  roomAt(wx, wy, m) {
    return this.okAt(wx, wy) && this.okAt(wx - m, wy) && this.okAt(wx + m, wy) && this.okAt(wx, wy - m) && this.okAt(wx, wy + m);
  }

  /** Can you step from tile (x, y) in direction d? */
  canStep(x, y, d) {
    const nx = x + DIR_X[d], ny = y + DIR_Y[d];
    if (!this.ok(nx, ny)) return false;
    if (d & 1) return this.ok(nx, y) && this.ok(x, ny);
    return true;
  }

  labelComponents() {
    const { W, H, steps } = this;
    const comp = this.regions.fill(-1);
    if (floodStack.length < W * H) floodStack = new Int32Array(W * H);
    const stack = floodStack;
    const offs = DIR_X.map((dx, d) => DIR_Y[d] * W + dx);
    let label = 0;
    for (let s = 0; s < W * H; s++) {
      if (!this.passable[s] || comp[s] >= 0) continue;
      let sp = 0;
      stack[sp++] = s;
      comp[s] = label;
      while (sp) {
        const i = stack[--sp];
        const mask = steps[i];
        for (let d = 0; d < 8; d++) {
          if (!((mask >> d) & 1)) continue;
          const j = i + offs[d];
          if (comp[j] >= 0) continue;
          comp[j] = label;
          stack[sp++] = j;
        }
      }
      label++;
    }
    this.components = label;
  }

  compAt(wx, wy) {
    const tx = Math.floor(wx / TILE), ty = Math.floor(wy / TILE);
    if (tx < 0 || ty < 0 || tx >= this.W || ty >= this.H) return -1;
    return this.comp[ty * this.W + tx];
  }

  /**
   * The tile in region `comp` nearest the world point (px, py), by distance to
   * tile centres; ties go to the lower index. -1 if the region is empty.
   */
  nearestInComp(px, py, comp) {
    const { W, H } = this, regions = this.comp;
    const cx = Math.min(W - 1, Math.max(0, Math.floor(px / TILE)));
    const cy = Math.min(H - 1, Math.max(0, Math.floor(py / TILE)));
    let best = -1, bestD = Infinity;
    const R = Math.max(W, H);
    for (let r = 0; r <= R; r++) {
      if (best >= 0 && (r - 1) * TILE > Math.sqrt(bestD)) break;
      for (let y = cy - r; y <= cy + r; y++) {
        if (y < 0 || y >= H) continue;
        const edge = y === cy - r || y === cy + r;
        for (let x = cx - r; x <= cx + r; x += edge ? 1 : 2 * r) {
          if (x >= 0 && x < W) {
            const i = y * W + x;
            if (regions[i] === comp) {
              const dx = (x + 0.5) * TILE - px, dy = (y + 0.5) * TILE - py;
              const d = dx * dx + dy * dy;
              if (d < bestD || (d === bestD && i < best)) {
                bestD = d;
                best = i;
              }
            }
          }
          if (r === 0) break;
        }
      }
    }
    return best;
  }

  /**
   * Is the straight line from (x0, y0) to (x1, y1) clear, with `margin` world
   * units of clearance either side? Checks the centre line and both edges of
   * the band. Margins stay under half a tile, so no tile fits between them.
   */
  clearLine(x0, y0, x1, y1, margin) {
    if (!this.rayClear(x0, y0, x1, y1)) return false;
    if (margin > 0) {
      const dx = x1 - x0, dy = y1 - y0;
      const len = Math.sqrt(dx * dx + dy * dy);
      if (len < 1e-9) return true;
      const ox = (-dy / len) * margin, oy = (dx / len) * margin;
      if (!this.rayClear(x0 + ox, y0 + oy, x1 + ox, y1 + oy)) return false;
      if (!this.rayClear(x0 - ox, y0 - oy, x1 - ox, y1 - oy)) return false;
    }
    return true;
  }

  /** Every tile the segment crosses is passable (exact grid walk, no corner cutting). */
  rayClear(x0, y0, x1, y1) {
    let tx = Math.floor(x0 / TILE), ty = Math.floor(y0 / TILE);
    const ex = Math.floor(x1 / TILE), ey = Math.floor(y1 / TILE);
    if (!this.ok(tx, ty)) return false;
    const dx = x1 - x0, dy = y1 - y0;
    const sx = dx > 0 ? 1 : dx < 0 ? -1 : 0, sy = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    let tMaxX = sx ? ((sx > 0 ? (tx + 1) * TILE : tx * TILE) - x0) / dx : Infinity;
    let tMaxY = sy ? ((sy > 0 ? (ty + 1) * TILE : ty * TILE) - y0) / dy : Infinity;
    const tDX = sx ? TILE / Math.abs(dx) : Infinity, tDY = sy ? TILE / Math.abs(dy) : Infinity;
    let n = Math.abs(ex - tx) + Math.abs(ey - ty);
    while (n > 0) {
      if (tMaxX < tMaxY) {
        tx += sx;
        tMaxX += tDX;
        n--;
      } else if (tMaxY < tMaxX) {
        ty += sy;
        tMaxY += tDY;
        n--;
      } else {
        // Exactly through a corner: both side tiles must be open.
        if (!this.ok(tx + sx, ty) || !this.ok(tx, ty + sy)) return false;
        tx += sx;
        ty += sy;
        tMaxX += tDX;
        tMaxY += tDY;
        n -= 2;
      }
      if (!this.ok(tx, ty)) return false;
    }
    return true;
  }
}

/** One ClassGrid per movement class, keyed by class name. */
export function buildClassGrids(map) {
  const grids = {};
  for (const name of CLASS_NAMES) grids[name] = new ClassGrid(map, name);
  return grids;
}
