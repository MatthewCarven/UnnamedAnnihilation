// Camera: a centre point in world units and a zoom (screen pixels per world unit).
// Screen coordinates here are CSS pixels; the renderer applies devicePixelRatio.

export class Camera {
  constructor() {
    this.x = 0;
    this.y = 0;
    this.zoom = 0.6;
    this.maxZoom = 1.6;
    this.viewW = 1;
    this.viewH = 1;
    this.worldW = 1;
    this.worldH = 1;
  }

  setView(w, h) {
    this.viewW = Math.max(1, w);
    this.viewH = Math.max(1, h);
    this.clamp();
  }

  setWorld(w, h) {
    this.worldW = w;
    this.worldH = h;
    this.clamp();
  }

  /** Zoomed out far enough to see the whole map, with a little margin. */
  get minZoom() {
    return Math.min(this.viewW / this.worldW, this.viewH / this.worldH) * 0.92;
  }

  screenToWorld(sx, sy) {
    return { x: this.x + (sx - this.viewW / 2) / this.zoom, y: this.y + (sy - this.viewH / 2) / this.zoom };
  }

  worldToScreen(wx, wy) {
    return { x: (wx - this.x) * this.zoom + this.viewW / 2, y: (wy - this.y) * this.zoom + this.viewH / 2 };
  }

  /** Zoom by `factor`, keeping the world point under (sx, sy) where it is. */
  zoomAt(sx, sy, factor) {
    const before = this.screenToWorld(sx, sy);
    this.zoom *= factor;
    this.clamp();
    const after = this.screenToWorld(sx, sy);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
    this.clamp();
  }

  centreOn(wx, wy) {
    this.x = wx;
    this.y = wy;
    this.clamp();
  }

  clamp() {
    this.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, this.zoom));
    const halfW = this.viewW / 2 / this.zoom, halfH = this.viewH / 2 / this.zoom;
    this.x = halfW * 2 >= this.worldW ? this.worldW / 2 : Math.min(this.worldW - halfW, Math.max(halfW, this.x));
    this.y = halfH * 2 >= this.worldH ? this.worldH / 2 : Math.min(this.worldH - halfH, Math.max(halfH, this.y));
  }
}
