// The picture of the map on the start page: terrain, deposits, vents, and where each side
// starts. Making one takes 50 to 250 ms, so a worker does it, and only ever the last one
// asked for; where there are no module workers it's done here, once the typing has paused.

import { mapPicture } from './mapPaint.js';
import { UNIT_SHAPES, teamPalette } from './units.js';
import { TEAM_COLORS } from './renderer.js';
import { UNIT_DEFS } from '../sim/defs.js';

const PAUSE_MS = 180;      // how long nothing must change before it's worth starting
const NAMES = ['YOU', 'THEM'];
const TAU = Math.PI * 2;

export class MapPicture {
  /** onReady(picture): a new one is up. See mapPaint.js for what's in it. */
  constructor(canvas, onReady = () => {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onReady = onReady;
    this.wanted = null;    // { seed, size, px }
    this.busy = false;     // a worker is on one
    this.shown = '';       // which one is up
    this.timer = 0;
    try {
      this.worker = new Worker(new URL('./mapWorker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e) => this.done(e.data);
      this.worker.onerror = () => this.manage();
    } catch {
      this.worker = null;
    }
  }

  /** No worker after all: from now on do it here. */
  manage() {
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;
    this.start();
  }

  /** Ask for the map of a seed (a number) and size (tiles a side). soon: more typing may be on its way. */
  show(seed, size, soon = false) {
    const px = Math.round(this.canvas.clientWidth * Math.max(1, window.devicePixelRatio || 1)) || 168;
    this.wanted = { seed, size, px };
    if (this.keyOf(this.wanted) === this.shown) {
      this.canvas.classList.remove('stale');
      return;
    }
    this.canvas.classList.add('stale');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.start(), soon ? PAUSE_MS : 0);
  }

  keyOf({ seed, size, px }) {
    return `${seed} ${size} ${px}`;
  }

  start() {
    if (this.busy || !this.wanted || this.keyOf(this.wanted) === this.shown) return;
    this.doing = this.keyOf(this.wanted);
    if (!this.worker) {
      this.done(mapPicture(this.wanted));
      return;
    }
    this.busy = true;
    this.worker.postMessage(this.wanted);
  }

  done(made) {
    this.busy = false;
    if (this.doing !== this.keyOf(this.wanted)) { // it has changed since: that one is no use now
      this.start();
      return;
    }
    this.shown = this.doing;
    this.draw(made);
    this.canvas.classList.remove('stale');
    this.onReady(made);
  }

  draw(m) {
    const { canvas, ctx: g } = this, k = m.px / m.worldW, d = m.px / Math.max(1, canvas.clientWidth || m.px);
    canvas.width = canvas.height = m.px;
    g.putImageData(new ImageData(m.pixels, m.px, m.px), 0, 0);
    g.lineWidth = d;
    g.strokeStyle = 'rgba(0,0,0,0.65)';
    const dots = (list, r, fill) => {
      g.fillStyle = fill;
      for (const p of list) {
        g.beginPath();
        g.arc(p.x * k, p.y * k, r * d, 0, TAU);
        g.fill();
        g.stroke();
      }
    };
    dots(m.deposits, 1.7, '#d5dfe8');
    dots(m.vents, 2.4, '#ff8a3d');
    dots(m.rifts, 2.4, '#b77cff');
    m.starts.forEach((s, team) => this.drawStart(s.x * k, s.y * k, d, team));
  }

  /** A Prime where that side starts, looking at the middle, and whose it is. */
  drawStart(x, y, d, team) {
    const g = this.ctx, { width } = this.canvas, r = 11 * d, p = teamPalette(TEAM_COLORS[team]);
    g.fillStyle = 'rgba(6,9,14,0.55)';
    g.beginPath();
    g.arc(x, y, r * 1.25, 0, TAU);
    g.fill();
    g.strokeStyle = p.light;
    g.lineWidth = 1.2 * d;
    g.stroke();
    g.save();
    g.translate(x, y);
    g.rotate(Math.atan2(width / 2 - y, width / 2 - x));
    g.scale(r / UNIT_DEFS.prime.radius, r / UNIT_DEFS.prime.radius);
    UNIT_SHAPES.prime.hull(g, UNIT_DEFS.prime.radius, p);
    UNIT_SHAPES.prime.top(g, UNIT_DEFS.prime.radius, p, { kick: 0, phase: 0, hot: 0 });
    g.restore();
    g.font = `700 ${10 * d}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const ty = y + r * 1.25 + 7 * d; // under it: starts are never at the very edge
    g.lineWidth = 3 * d;
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(6,9,14,0.85)';
    g.strokeText(NAMES[team], x, ty);
    g.fillStyle = '#ffffff';
    g.fillText(NAMES[team], x, ty);
  }
}
