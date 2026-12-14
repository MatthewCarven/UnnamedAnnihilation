// Keyboard and mouse. M0 only moves the camera; selection and orders come in M1.
//   WASD / arrows / screen edge: pan (Shift: faster)
//   mouse wheel, + and -: zoom
//   middle-drag: pan

const EDGE = 8;          // pixels from the window edge that scroll the view
const PAN_SPEED = 900;   // screen pixels per second

export class Input {
  constructor(canvas, camera, onKey) {
    this.canvas = canvas;
    this.camera = camera;
    this.keys = new Set();
    this.mouse = { x: -1, y: -1, inside: false };
    this.drag = null;

    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F3', 'Space'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
      if (!e.repeat) onKey(e);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => {
      this.keys.clear();
      this.mouse.inside = false;
      this.drag = null;
    });

    canvas.addEventListener('pointermove', (e) => {
      this.mouse.x = e.offsetX;
      this.mouse.y = e.offsetY;
      this.mouse.inside = true;
      if (this.drag) {
        camera.x -= (e.clientX - this.drag.x) / camera.zoom;
        camera.y -= (e.clientY - this.drag.y) / camera.zoom;
        this.drag = { x: e.clientX, y: e.clientY };
        camera.clamp();
      }
    });
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        this.drag = { x: e.clientX, y: e.clientY };
        canvas.setPointerCapture(e.pointerId);
      }
    });
    canvas.addEventListener('pointerup', (e) => {
      if (e.button === 1) this.drag = null;
    });
    canvas.addEventListener('pointerleave', () => { this.mouse.inside = false; });
    canvas.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }); // no autoscroll
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      camera.zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * unit * 0.0015));
    }, { passive: false });
  }

  update(dt) {
    const k = this.keys, cam = this.camera;
    let dx = 0, dy = 0;
    if (k.has('KeyA') || k.has('ArrowLeft')) dx -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) dx += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) dy -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) dy += 1;
    if (this.mouse.inside && !this.drag && document.hasFocus()) {
      if (this.mouse.x < EDGE) dx -= 1;
      if (this.mouse.x > cam.viewW - EDGE) dx += 1;
      if (this.mouse.y < EDGE) dy -= 1;
      if (this.mouse.y > cam.viewH - EDGE) dy += 1;
    }
    if (dx || dy) {
      const len = Math.sqrt(dx * dx + dy * dy);
      const speed = (PAN_SPEED * (k.has('ShiftLeft') || k.has('ShiftRight') ? 2.2 : 1)) / cam.zoom;
      cam.x += (dx / len) * speed * dt;
      cam.y += (dy / len) * speed * dt;
      cam.clamp();
    }
    let zoom = 0;
    if (k.has('Equal') || k.has('NumpadAdd')) zoom += 1;
    if (k.has('Minus') || k.has('NumpadSubtract')) zoom -= 1;
    if (zoom) cam.zoomAt(cam.viewW / 2, cam.viewH / 2, Math.exp(zoom * 1.6 * dt));
  }
}
