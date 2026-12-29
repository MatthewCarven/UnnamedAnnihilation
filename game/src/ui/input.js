// Keyboard and mouse. Input moves the camera itself; everything that touches
// units goes out through the handlers (selection is UI state, orders become
// commands), so this file never changes the world.
//   WASD / arrows / screen edge: pan (Shift: faster)
//   mouse wheel, + and -: zoom
//   middle-drag: pan
//   left click / drag: select;  right click: order (Shift: queue)
//   minimap: left click or drag moves the view, right click orders
//   while an order is armed (attack-move, Surge Shot, a building to place): left
//   click places it, on the map or the minimap; right click calls it off
//   while what's armed is drawn (a line of Barricades, a circle round wrecks): press,
//   drag, release; right click or Esc on the way calls that one off
//   panels: what they cover, they keep (see `shield`)
//   while a page is open over the game (`away`): nothing but onKey, and that only to ask what a key means there

const EDGE = 8;          // pixels from the window edge that scroll the view
const PAN_SPEED = 900;   // screen pixels per second
export const DRAG_PX = 5; // a left press that travels further than this is a drag: a box, or a circle
const DOUBLE_MS = 350;   // second click within this time and distance is a double-click
const DOUBLE_PX = 8;

/** Keep getting this pointer's events while a button is held, even off the element. */
function capture(el, e) {
  try {
    el.setPointerCapture(e.pointerId);
  } catch {
    // The pointer is already gone (released, or synthetic): nothing to capture.
  }
}

/** Clicks and the wheel on a panel stop there: no menu, no page zoom, no text selected, no focus taken. */
export function shield(el) {
  for (const type of ['contextmenu', 'mousedown', 'dragstart']) el.addEventListener(type, (e) => e.preventDefault());
  el.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
}

export class Input {
  /**
   * handlers: { onKey(e), onSave(held): Ctrl+S, true if there's a game to save, onSelect(sx, sy, shift, double), onSelectBox(box, shift),
   *             onOrder({ x, y } in world units, queue, screen point or null),
   *             armed(): is an order waiting for a click?, onPlace(same as onOrder),
   *             onDisarm(), onGesture(): any click or key, minimap, away(): is a page open over the game?,
   *             drawn(): is what's armed drawn, by dragging?, onDrawStart({ x, y }),
   *             onDrawEnd({ x, y }, queue, screen point), onDrawCancel() }
   */
  constructor(canvas, camera, handlers) {
    this.canvas = canvas;
    this.camera = camera;
    this.h = handlers;
    this.keys = new Set();
    this.mouse = { x: -1, y: -1, inside: false };
    this.drag = null;     // middle-button pan
    this.press = null;    // left button held: where it went down
    this.drawing = false; // left button held, drawing what's armed
    this.box = null;      // { x0, y0, x1, y1 } while drawing a selection box, CSS pixels
    this.lastClick = { t: -1e9, x: 0, y: 0 };

    addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's' && handlers.onSave(e.repeat)) e.preventDefault(); // the game, not the page
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'F1') e.preventDefault(); // ours, not the browser's help
      handlers.onGesture();
      if (handlers.away()) {
        if (!e.repeat || e.code.startsWith('Arrow')) handlers.onKey(e);
        return;
      }
      // Tab as well: there's nothing in a game for it to go to, so it would leave the page, and the keys with it.
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F3', 'Space', 'Tab'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
      if (!e.repeat) handlers.onKey(e);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.letGo());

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
      if (this.press) {
        const dx = e.offsetX - this.press.x, dy = e.offsetY - this.press.y;
        if (this.box || dx * dx + dy * dy > DRAG_PX * DRAG_PX) {
          this.box = { x0: this.press.x, y0: this.press.y, x1: e.offsetX, y1: e.offsetY };
        }
      }
    });
    addEventListener('pointerdown', () => handlers.onGesture(), true);
    canvas.addEventListener('pointerdown', (e) => {
      const at = { x: e.offsetX, y: e.offsetY };
      this.mouse = { ...at, inside: true }; // a tap can arrive with no move before it
      if (e.button === 0 && handlers.drawn()) {
        this.drawing = true;
        capture(canvas, e);
        handlers.onDrawStart(camera.screenToWorld(at.x, at.y));
      } else if (handlers.armed() && e.button === 0) {
        handlers.onPlace(camera.screenToWorld(at.x, at.y), e.shiftKey, at);
      } else if (handlers.armed() && e.button === 2) {
        handlers.onDisarm();
      } else if (e.button === 1) {
        e.preventDefault();
        this.drag = { x: e.clientX, y: e.clientY };
        capture(canvas, e);
      } else if (e.button === 0) {
        this.press = { x: e.offsetX, y: e.offsetY };
        this.box = null;
        capture(canvas, e);
      } else if (e.button === 2) {
        handlers.onOrder(camera.screenToWorld(at.x, at.y), e.shiftKey, at);
      }
    });
    canvas.addEventListener('pointerup', (e) => {
      if (e.button === 1) this.drag = null;
      if (e.button === 0) this.release(e);
    });
    // A second button pressed or let go while another is held comes only as a mouse event.
    canvas.addEventListener('mouseup', (e) => { if (e.button === 0) this.release(e); });
    canvas.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault(); // no autoscroll
      if (e.button === 2) this.dropDrawing();
    });
    canvas.addEventListener('pointercancel', () => {
      this.press = null;
      this.box = null;
      this.drag = null;
      this.dropDrawing();
    });
    canvas.addEventListener('pointerleave', () => { this.mouse.inside = false; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      camera.zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * unit * 0.0015));
    }, { passive: false });

    const mm = handlers.minimap;
    if (mm) {
      const mc = mm.canvas;
      let dragging = false;
      const look = (e) => {
        const p = mm.toWorld(e.offsetX, e.offsetY);
        camera.centreOn(p.x, p.y);
      };
      mc.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (handlers.armed() && (e.button === 0 || e.button === 2)) {
          if (e.button === 0) handlers.onPlace(mm.toWorld(e.offsetX, e.offsetY), e.shiftKey, null);
          else handlers.onDisarm();
        } else if (e.button === 0) {
          dragging = true;
          capture(mc, e);
          look(e);
        } else if (e.button === 2) {
          handlers.onOrder(mm.toWorld(e.offsetX, e.offsetY), e.shiftKey, null);
        }
      });
      mc.addEventListener('pointermove', (e) => { if (dragging) look(e); });
      mc.addEventListener('pointerup', (e) => { if (e.button === 0) dragging = false; });
      mc.addEventListener('pointercancel', () => { dragging = false; });
      mc.addEventListener('contextmenu', (e) => e.preventDefault());
      mc.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
    }
  }

  /** Forget every key and button held: the window has lost the keyboard, or a page has it. */
  letGo() {
    this.keys.clear();
    this.mouse.inside = false;
    this.drag = null;
    this.press = null;
    this.box = null;
    this.dropDrawing();
  }

  /** The left button has come up: a drawing, a box or a click is done. */
  release(e) {
    const h = this.h;
    if (this.drawing) {
      this.drawing = false;
      this.mouse.x = e.offsetX;
      this.mouse.y = e.offsetY;
      h.onDrawEnd(this.camera.screenToWorld(e.offsetX, e.offsetY), e.shiftKey, { x: e.offsetX, y: e.offsetY });
    }
    if (!this.press) return;
    if (this.box) {
      h.onSelectBox({ ...this.box, x1: e.offsetX, y1: e.offsetY }, e.shiftKey);
    } else {
      const now = performance.now(), last = this.lastClick;
      const near = Math.abs(e.offsetX - last.x) <= DOUBLE_PX && Math.abs(e.offsetY - last.y) <= DOUBLE_PX;
      const double = near && now - last.t < DOUBLE_MS;
      h.onSelect(e.offsetX, e.offsetY, e.shiftKey, double);
      this.lastClick = double ? { t: -1e9, x: 0, y: 0 } : { t: now, x: e.offsetX, y: e.offsetY };
    }
    this.press = null;
    this.box = null;
  }

  /** Call off what's being drawn. Letting go of the button then does nothing. */
  dropDrawing() {
    if (!this.drawing) return false;
    this.drawing = false;
    this.h.onDrawCancel();
    return true;
  }

  get shift() {
    return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  update(dt) {
    const k = this.keys, cam = this.camera;
    let dx = 0, dy = 0;
    if (k.has('KeyA') || k.has('ArrowLeft')) dx -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) dx += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) dy -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) dy += 1;
    if (this.mouse.inside && !this.drag && !this.box && !this.drawing && document.hasFocus()) {
      if (this.mouse.x < EDGE) dx -= 1;
      if (this.mouse.x > cam.viewW - EDGE) dx += 1;
      if (this.mouse.y < EDGE) dy -= 1;
      if (this.mouse.y > cam.viewH - EDGE) dy += 1;
    }
    if (dx || dy) {
      const len = Math.sqrt(dx * dx + dy * dy);
      const speed = (PAN_SPEED * (this.shift ? 2.2 : 1)) / cam.zoom;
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
