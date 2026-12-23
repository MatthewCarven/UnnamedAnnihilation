// The moment between the end of a game and its result: words across the view, and the view
// goes to the Prime that fell, so nobody has to ask what happened.

import { calm } from './pages.js';
import { outcome } from './gamePages.js';

const LASTS = 95;          // ticks from the end to the result: long enough to see it happen
const GLIDE_MS = 700;

const VERDICTS = {
  win: { prime: 'Their Prime has fallen', resigned: 'They have given up' },
  loss: { prime: 'Your Prime has fallen', resigned: 'You have given up' },
  draw: { prime: 'Both Primes have fallen', resigned: 'Both sides have given up' },
};

export class Ending {
  /** banner: where the words go. onEnd(): it's over. onResult(how): time for the result, 'win', 'loss' or 'draw'. */
  constructor({ camera, banner, onEnd, onResult }) {
    Object.assign(this, { camera, banner, onEnd, onResult });
    this.reset();
  }

  reset() {
    this.begun = false;
    this.shown = false;        // has the result been up?
    this.glide = null;
    this.banner.hidden = true;
  }

  /** After every tick. */
  step(world) {
    const { over } = world;
    if (!over || this.shown) return;
    const how = outcome(over);
    if (!this.begun) {
      this.begun = true;
      this.banner.textContent = VERDICTS[how][over.why];
      this.banner.hidden = false;
      const fell = world.events.filter((e) => e.type === 'death' && e.unit === 'prime' && over.beaten.includes(e.team)).sort((a, b) => a.team - b.team)[0];
      if (fell && !this.nearMiddle(fell)) this.glide = { x0: this.camera.x, y0: this.camera.y, x: fell.x, y: fell.y, t: 0 };
      this.onEnd();
    }
    if (world.tick < over.tick + LASTS) return;
    this.shown = true;
    this.banner.hidden = true;
    this.onResult(how);
  }

  /** Is a place well inside the view? */
  nearMiddle({ x, y }) {
    const { camera } = this, p = camera.worldToScreen(x, y);
    return Math.abs(p.x / camera.viewW - 0.5) < 0.35 && Math.abs(p.y / camera.viewH - 0.5) < 0.32;
  }

  /** Every frame, dt ms after the last: carry the view over to where the Prime fell. */
  frame(dt) {
    const g = this.glide;
    if (!g) return;
    g.t = calm() ? 1 : Math.min(1, g.t + dt / GLIDE_MS);
    const k = g.t * g.t * (3 - 2 * g.t);
    this.camera.centreOn(g.x0 + (g.x - g.x0) * k, g.y0 + (g.y - g.y0) * k);
    if (g.t >= 1) this.glide = null;
  }
}
