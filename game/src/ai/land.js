// The lie of the land as one side sees it: how far everything is from home and from the
// enemy's start, the road between them, which deposits it can get at, and what ground can be
// built on. Worked out once, when the game starts, as if nothing had been built.

import { TILE, SEA_LEVEL } from '../sim/constants.js';
import { BUILD_SLOPE, CLASS_NAMES } from '../sim/defs.js';
import { ClassGrid } from '../sim/grid.js';
import { FlowField, STEP_COST } from '../sim/flowfield.js';

const BUILD_REACH = 90;   // a builder this close to a site's edge can work on it, with a little to spare
const ELBOW_ROOM = 13;    // open tiles of the 25 round a place where an army can stand about
const MOST = ['bot', 'vehicle']; // where these can go is what counts. Giants get nearly everywhere, but they don't build, and there's seldom one about

export class Land {
  constructor(world, team) {
    const { map } = world;
    this.map = map;
    this.W = map.W;
    this.H = map.H;
    this.home = map.starts[team] ?? { x: map.worldW / 2, y: map.worldH / 2 };
    this.away = map.starts.find((_, t) => t !== team) ?? this.home;
    // The sides are each other's mirror image. Whoever looks through places in order goes the other
    // way round if this is set, so that both sides break ties the same way.
    this.turned = this.home.y > this.away.y || (this.home.y === this.away.y && this.home.x > this.away.x);

    this.ways = {};       // by movement class: distances from home and from the enemy's start
    this.linked = {};     // by movement class: can it get from one to the other?
    for (const cls of CLASS_NAMES) {
      const grid = new ClassGrid(map, cls);
      const home = new FlowField(grid, nearestOpen(grid, this.home)), away = new FlowField(grid, nearestOpen(grid, this.away));
      this.ways[cls] = { grid, home, away };
      this.linked[cls] = home.goal >= 0 && away.reachable(home.goal);
    }
    const cls = this.linked.vehicle ? 'vehicle' : 'bot';
    this.road = this.linked[cls] ? this.walk(this.ways[cls].away, this.ways[cls].home.goal).map((i) => this.middle(i)) : [this.home];
    /** Which way the enemy comes from: a unit vector. */
    const ahead = this.road.length > 1 ? this.road[Math.min(12, this.road.length - 1)] : this.away;
    const fx = ahead.x - this.home.x, fy = ahead.y - this.home.y, len = Math.sqrt(fx * fx + fy * fy) || 1;
    this.front = { x: fx / len, y: fy / len };

    const place = (p, i) => ({ p, i, ...this.reachOf(p) });
    const nearest = (a, b) => a.home - b.home || a.i - b.i;
    this.deposits = map.deposits.map(place).filter((d) => d.by.length).sort(nearest);
    this.vents = map.vents.map(place).filter((d) => d.by.length).sort(nearest);
    this.markGround();
  }

  middle(i) {
    return { x: ((i % this.W) + 0.5) * TILE, y: (Math.floor(i / this.W) + 0.5) * TILE };
  }

  tileAt(x, y) {
    const tx = Math.min(this.W - 1, Math.max(0, Math.floor(x / TILE))), ty = Math.min(this.H - 1, Math.max(0, Math.floor(y / TILE)));
    return ty * this.W + tx;
  }

  /** How far a deposit or vent is by the way from both ends, and which sorts of builder can work on it from home. */
  reachOf(p) {
    let home = Infinity, away = Infinity;
    const by = [];
    for (const cls of MOST) {
      const { home: h, away: a } = this.ways[cls];
      let best = Infinity;
      for (let ty = Math.max(0, p.ty - 4); ty <= Math.min(this.H - 1, p.ty + 4); ty++) {
        for (let tx = Math.max(0, p.tx - 4); tx <= Math.min(this.W - 1, p.tx + 4); tx++) {
          const dx = Math.max(0, Math.abs(tx - p.tx) - 1) * TILE, dy = Math.max(0, Math.abs(ty - p.ty) - 1) * TILE;
          if (dx * dx + dy * dy > BUILD_REACH * BUILD_REACH) continue;
          const i = ty * this.W + tx;
          if (h.reachable(i)) best = Math.min(best, lengthOf(h, i));
          if (a.reachable(i)) away = Math.min(away, lengthOf(a, i));
        }
      }
      if (best < Infinity) by.push(cls);
      home = Math.min(home, best);
    }
    return { home, away, by };
  }

  /** How far the way is from home to a place (or from the enemy's start), for whoever gets there quickest; Infinity if nobody does. */
  distance(x, y, end = 'home') {
    const i = this.tileAt(x, y);
    let best = Infinity;
    for (const cls of MOST) {
      const f = this.ways[cls][end];
      if (f.reachable(i)) best = Math.min(best, lengthOf(f, i));
    }
    return best;
  }

  /** 0 at home, 1 at the enemy's start, along the way. Off every way: by straight lines. */
  share(x, y) {
    let h = this.distance(x, y), a = this.distance(x, y, 'away');
    if (h === Infinity || a === Infinity) {
      h = apart(this.home, { x, y });
      a = apart(this.away, { x, y });
    }
    return h / (h + a || 1);
  }

  /** The tiles from one to where a field leads, both included. */
  walk(field, from) {
    const tiles = [];
    for (let i = from; i >= 0 && field.reachable(i); i = field.next(i)) tiles.push(i);
    return tiles;
  }

  /**
   * Places to stop on the way from one point to another, `every` so many tiles, the last at the
   * goal itself. It follows the ways home (or to the enemy's start, if that is shorter) from
   * both until they meet: not always the best way, but it costs next to nothing.
   */
  route(cls, from, to, every) {
    let best = null;
    for (const end of ['home', 'away']) {
      const field = this.ways[cls][end];
      const there = this.walk(field, this.tileAt(to.x, to.y)), at = new Map(there.map((i, k) => [i, k]));
      const here = this.walk(field, this.tileAt(from.x, from.y)), meet = here.findIndex((i) => at.has(i));
      if (meet < 0) continue;
      const path = [...here.slice(0, meet), ...there.slice(0, at.get(here[meet]) + 1).reverse()];
      if (!best || path.length < best.length) best = path;
    }
    const goal = { x: to.x, y: to.y };
    // Twice as far as the crow flies: the army's own path will do better.
    if (!best || best.length * TILE > 2 * apart(from, to) + 20 * TILE) return [goal];
    const stops = [];
    for (let k = every; k < best.length - every / 2; k += every) stops.push(this.middle(best[k]));
    return [...stops, goal];
  }

  /** A place on the road this many tiles from home where there is room for a crowd. */
  onRoad(tiles) {
    const { grid } = this.ways.vehicle, want = Math.min(this.road.length - 1, Math.max(0, Math.round(tiles)));
    let best = this.road[want], most = -1;
    for (const step of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
      const p = this.road[want + step];
      if (!p) continue;
      const tx = Math.floor(p.x / TILE), ty = Math.floor(p.y / TILE);
      let open = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (grid.ok(tx + dx, ty + dy)) open++;
      if (open <= most) continue;
      most = open;
      best = p;
      if (open >= ELBOW_ROOM + 9) break;
    }
    return best;
  }

  /** Which tiles are any good for ordinary buildings: not wet or steep, and not needed to dig on a deposit or tap a vent. */
  markGround() {
    const { map, W, H } = this;
    this.good = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) this.good[i] = map.heights[i] >= SEA_LEVEL && map.slope[i] <= BUILD_SLOPE ? 1 : 0;
    const keep = (p, r) => {
      for (let y = Math.max(0, Math.floor(p.ty) - r); y <= Math.min(H - 1, Math.ceil(p.ty) + r); y++) {
        for (let x = Math.max(0, Math.floor(p.tx) - r); x <= Math.min(W - 1, Math.ceil(p.tx) + r); x++) this.good[y * W + x] = 0;
      }
    };
    for (const p of map.deposits) keep(p, 2);
    for (const p of map.vents) keep(p, 3);
    for (const p of map.rifts) keep(p, 1);
    // And the middle of the base, and the road out of it.
    keep({ tx: this.home.x / TILE - 0.5, ty: this.home.y / TILE - 0.5 }, 2);
    for (const p of this.road.slice(0, 24)) keep({ tx: p.x / TILE - 0.5, ty: p.y / TILE - 0.5 }, 1);
  }
}

export const apart = (a, b) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

const lengthOf = (field, i) => field.dist[i] * (TILE / STEP_COST);

/** The passable tile nearest a point, looking further and further out; -1 if there is none at all. */
export function nearestOpen(grid, { x, y }) {
  const cx = Math.min(grid.W - 1, Math.max(0, Math.floor(x / TILE))), cy = Math.min(grid.H - 1, Math.max(0, Math.floor(y / TILE)));
  for (let r = 0; r <= Math.max(grid.W, grid.H); r++) {
    let best = -1, bestD = Infinity;
    for (let ty = cy - r; ty <= cy + r; ty++) {
      for (let tx = cx - r; tx <= cx + r; tx += r === 0 || ty === cy - r || ty === cy + r ? 1 : 2 * r) {
        const d = (tx - cx) * (tx - cx) + (ty - cy) * (ty - cy);
        if (grid.ok(tx, ty) && d < bestD) {
          bestD = d;
          best = ty * grid.W + tx;
        }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}
