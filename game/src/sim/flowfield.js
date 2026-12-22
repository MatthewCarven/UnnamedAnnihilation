// Flow fields: Dijkstra outward from a goal tile over one class's passable
// tiles. Every reachable tile gets its cost to the goal and the direction of
// its next step. All units of a class in one order share a field, and fields
// are cached by (class, goal tile), so repeat orders to one spot are free.
//
// When a building changes the grid a field goes stale. It is redone in place
// (build), so orders holding it needn't be told.
//
// Costs are small integers (10 for a straight step, 14 for a diagonal, plus
// WALL_COST for entering a tile beside something impassable), so the queue is
// a ring of buckets, one per cost value (Dial's algorithm): no heap needed.

import { DIR_X, DIR_Y } from './grid.js';

export const STEP_COST = 10;        // cost units per tile, straight
const DIAG_COST = 14;
const WALL_COST = 6;
const BUCKETS = 32;                 // a power of two above the largest step cost (20)
export const UNREACHABLE = 0x7fffffff;
const CACHE_SIZE = 32;

// Queue storage, shared by every field build (they never overlap).
let poolTile = new Int32Array(1024);
let poolNext = new Int32Array(1024);
const bucketHead = new Int32Array(BUCKETS);

export class FlowField {
  constructor(grid, goal) {
    const N = grid.W * grid.H;
    this.grid = grid;
    this.cls = grid.name;
    this.goal = goal;
    this.W = grid.W;
    this.dist = new Int32Array(N);
    this.dir = new Int8Array(N); // direction of the next step, -1 at the goal or unreachable
    this.build();
  }

  /** Has the grid changed since this was worked out? */
  stale() {
    return this.version !== this.grid.version;
  }

  build() {
    const { grid, goal, W } = this;
    const N = W * grid.H;
    this.version = grid.version;
    this.dist.fill(UNREACHABLE);
    this.dir.fill(-1);
    if (goal < 0 || !grid.passable[goal]) return;

    // Each tile is queued at most once per improvement, at most 8 times.
    if (poolTile.length < N * 8 + 1) {
      poolTile = new Int32Array(N * 8 + 1);
      poolNext = new Int32Array(N * 8 + 1);
    }
    const dist = this.dist, dir = this.dir, steps = grid.steps, nearWall = grid.nearWall;
    const offs = DIR_X.map((dx, d) => DIR_Y[d] * W + dx);
    const stepCost = DIR_X.map((_, d) => (d & 1 ? DIAG_COST : STEP_COST));
    bucketHead.fill(-1);
    let used = 0, queued = 0;
    const push = (cost, tile) => {
      const b = cost & (BUCKETS - 1);
      poolTile[used] = tile;
      poolNext[used] = bucketHead[b];
      bucketHead[b] = used++;
      queued++;
    };

    dist[goal] = 0;
    push(0, goal);
    // Bucket `cost & 31` holds exactly the entries of this cost: everything
    // cheaper is done, and nothing queued is more than 20 dearer.
    for (let cost = 0; queued > 0; cost++) {
      const b = cost & (BUCKETS - 1);
      while (bucketHead[b] >= 0) {
        const e = bucketHead[b];
        bucketHead[b] = poolNext[e];
        queued--;
        const u = poolTile[e];
        if (dist[u] !== cost) continue; // superseded by a cheaper entry
        const enter = cost + (nearWall[u] ? WALL_COST : 0); // cost of stepping onto u
        // A unit at v steps to u. Steps are symmetric (a diagonal needs the
        // same two side tiles either way), so u's step mask says which v can.
        const mask = steps[u];
        for (let d = 0; d < 8; d++) {
          if (!((mask >> d) & 1)) continue;
          const v = u + offs[d];
          const nd = enter + stepCost[d];
          if (nd < dist[v]) {
            dist[v] = nd;
            dir[v] = (d + 4) & 7; // from v back towards u
            push(nd, v);
          }
        }
      }
    }
  }

  reachable(tile) {
    return tile >= 0 && this.dist[tile] !== UNREACHABLE;
  }

  /** The tile one step along the field from `tile`, or -1. */
  next(tile) {
    const d = this.dir[tile];
    if (d < 0) return -1;
    return tile + DIR_Y[d] * this.W + DIR_X[d];
  }
}

/** Small LRU cache of flow fields. Orders keep their own reference, so an evicted field lives on while in use. */
export class FieldCache {
  constructor(grids) {
    this.grids = grids;
    this.map = new Map();
    this.built = 0; // fields computed (for stats)
  }

  get(cls, goal) {
    const key = `${cls}|${goal}`;
    let f = this.map.get(key);
    if (f) {
      this.map.delete(key);
      this.map.set(key, f);
      if (f.stale()) this.redo(f);
      return f;
    }
    f = new FlowField(this.grids[cls], goal);
    this.built++;
    this.map.set(key, f);
    if (this.map.size > CACHE_SIZE) this.map.delete(this.map.keys().next().value);
    return f;
  }

  /** Would get() have this one to hand, without working it out? */
  ready(cls, goal) {
    const f = this.map.get(`${cls}|${goal}`);
    return !!f && !f.stale();
  }

  redo(field) {
    field.build();
    this.built++;
  }
}
