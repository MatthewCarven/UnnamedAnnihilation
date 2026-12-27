// The dark over whatever the player's side can't see. One dot for each tile, a little blurred,
// stretched over the map, and never changing all at once: it draws back from where somebody
// has just come to look, and closes in again behind them. With the fog off there's nothing to draw.

const EASE_MS = 170;           // how quickly it follows
const DARK = 0.6;              // how much of the light it takes, where nobody sees at all
const COLOR = [5, 9, 17];
const MOST = 250;              // of 255: as dark as a tile gets before it's stretched

export class Fog {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.reset(null);
  }

  reset(map) {
    this.W = map?.W ?? 1;
    this.H = map?.H ?? 1;
    this.canvas.width = this.W;
    this.canvas.height = this.H;
    const n = this.W * this.H;
    this.shade = new Float32Array(n);      // as drawn, 0 (lit) to MOST
    this.goal = new Float32Array(n);       // where that's going
    this.rows = new Float32Array(n);       // half way through the blur
    this.image = this.ctx.createImageData(this.W, this.H);
    for (let i = 0; i < n; i++) this.image.data.set(COLOR, i * 4);
    this.tick = -1;                        // when the goal was last worked out
    this.last = -1;                        // when it was last drawn, in ms
    this.settled = true;
    this.any = false;                      // is any of it dark?
  }

  /** seen: how many of the player's see each tile, or null for no fog. timeMs: the real time, so it moves as smoothly at any speed. */
  update(seen, tick, timeMs) {
    if (tick !== this.tick || !seen !== !this.lit) {
      this.tick = tick;
      this.lit = seen;
      this.aim(seen);
    }
    const dt = this.last < 0 ? 1e9 : Math.max(0, timeMs - this.last);
    this.last = timeMs;
    if (this.settled || !dt) return;
    const k = 1 - Math.exp(-dt / EASE_MS), { shade, goal } = this, { data } = this.image;
    let still = true, any = false;
    for (let i = 0; i < shade.length; i++) {
      const off = goal[i] - shade[i];
      if (off !== 0) {
        if (off < 1.5 && off > -1.5) shade[i] = goal[i];
        else {
          shade[i] += off * k;
          still = false;
        }
        data[i * 4 + 3] = shade[i];
      }
      if (shade[i] > 0) any = true;
    }
    this.settled = still;
    this.any = any;
    this.ctx.putImageData(this.image, 0, 0);
  }

  /** Where the dark should be: nobody looking there, evened out with the tiles next to it (1, 2, 1 along, then the same down). */
  aim(seen) {
    const { W, H, rows, goal } = this;
    this.settled = false;
    if (!seen) {
      goal.fill(0);
      return;
    }
    const dark = (i) => (seen[i] ? 0 : 1);
    for (let y = 0; y < H; y++) {
      const o = y * W;
      for (let x = 0; x < W; x++) rows[o + x] = dark(o + x) * 2 + dark(o + Math.max(0, x - 1)) + dark(o + Math.min(W - 1, x + 1));
    }
    for (let y = 0; y < H; y++) {
      const o = y * W, up = Math.max(0, y - 1) * W, down = Math.min(H - 1, y + 1) * W;
      for (let x = 0; x < W; x++) goal[o + x] = ((rows[o + x] * 2 + rows[up + x] + rows[down + x]) / 16) * MOST;
    }
  }

  /** Over a map w by h in whatever units the context is in. */
  draw(ctx, w, h) {
    if (!this.any) return;
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = DARK;
    ctx.drawImage(this.canvas, 0, 0, w, h);
    ctx.globalAlpha = 1;
  }
}
