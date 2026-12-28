// The minimap: the whole map from the smallest terrain bake, the dark where nobody of the
// player's sees, wrecks, buildings, Rift vents in their holders' colours, unit dots, hollow ones for what's only on radar, the camera's view as a rectangle, and rings where something has just gone wrong.
// Its own canvas, in a corner of the page.

import { TILE } from '../sim/constants.js';
import { BUILDING_DEFS, MISSILE_DEFS } from '../sim/defs.js';
import { TEAM_COLORS } from './renderer.js';

const RING_MS = 1300;      // a warning's ring closes in on the place this often

export class Minimap {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.base = null;   // terrain, already scaled to the minimap's size
    this.map = null;
    this.cssW = 1;
    this.cssH = 1;
    this.dpr = 1;
  }

  /** Size in CSS pixels; the map's aspect ratio decides the height. */
  resize(cssSize) {
    this.dpr = window.devicePixelRatio || 1;
    const aspect = this.map ? this.map.worldH / this.map.worldW : 1;
    this.cssW = cssSize;
    this.cssH = Math.round(cssSize * aspect);
    this.canvas.style.width = `${this.cssW}px`;
    this.canvas.style.height = `${this.cssH}px`;
    this.canvas.width = Math.round(this.cssW * this.dpr);
    this.canvas.height = Math.round(this.cssH * this.dpr);
    if (this.terrain) this.bakeBase();
  }

  setTerrain(terrain, map) {
    this.terrain = terrain;
    this.map = map;
    this.resize(this.cssW > 1 ? this.cssW : 200);
  }

  bakeBase() {
    const src = this.terrain.mips[1].canvas;
    const c = document.createElement('canvas');
    c.width = this.canvas.width;
    c.height = this.canvas.height;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, c.width, c.height);
    this.base = c;
  }

  /** World position under a point on the minimap (CSS pixels from its top-left). */
  toWorld(sx, sy) {
    const m = this.map;
    return {
      x: Math.min(m.worldW, Math.max(0, (sx / this.cssW) * m.worldW)),
      y: Math.min(m.worldH, Math.max(0, (sy / this.cssH) * m.worldH)),
    };
  }

  /** Footprints, to scale but never too small to see, edged in black so they don't read as units. */
  drawBuildings(world, kx, ky, selected) {
    const g = this.ctx, d = Math.max(1, Math.round(this.dpr));
    const boxes = world.buildings.map((b) => {
      const least = (b.w * b.h > 1 ? 3 : 2) * d; // a wall is a line, not a row of blocks
      const w = Math.max(least, Math.round(b.w * TILE * kx)), h = Math.max(least, Math.round(b.h * TILE * ky));
      return { b, w, h, x: Math.round(b.x * kx - w / 2), y: Math.round(b.y * ky - h / 2) };
    });
    g.fillStyle = '#0b0e13';
    for (const s of boxes) g.fillRect(s.x - d, s.y - d, s.w + 2 * d, s.h + 2 * d);
    for (const s of boxes) {
      g.globalAlpha = s.b.built < 1 ? 0.55 : 1;
      g.fillStyle = selected?.has(s.b.id) ? '#ffffff' : TEAM_COLORS[s.b.team];
      g.fillRect(s.x, s.y, s.w, s.h);
    }
    g.globalAlpha = 1;
  }

  /** Domes: a faint disc each, in its side's colour, under the buildings. */
  drawDomes(world, kx, ky) {
    const g = this.ctx;
    for (const b of world.buildings) {
      if (!b.domed || b.built < 1) continue;
      const { radius: r } = BUILDING_DEFS[b.type].shield;
      g.beginPath();
      g.ellipse(b.x * kx, b.y * ky, r * kx, r * ky, 0, 0, Math.PI * 2);
      g.fillStyle = g.strokeStyle = TEAM_COLORS[b.team];
      g.globalAlpha = 0.2;
      g.fill();
      g.globalAlpha = 0.8;
      g.lineWidth = this.dpr;
      g.stroke();
      g.globalAlpha = 1;
    }
  }

  /** Rift vents: violet diamonds, edged in the colour of whoever holds them. */
  drawRifts(world, kx, ky) {
    const g = this.ctx, d = this.dpr;
    for (const r of world.rifts.list) {
      const x = r.x * kx, y = r.y * ky;
      for (const [s, style] of [[6.4, 'rgba(8,10,14,0.85)'], [5.2, r.holder >= 0 ? TEAM_COLORS[r.holder] : '#e6d8ff'], [2.8, '#a45cff']]) {
        g.fillStyle = style;
        g.beginPath();
        g.moveTo(x, y - s * d);
        g.lineTo(x + s * d, y);
        g.lineTo(x, y + s * d);
        g.lineTo(x - s * d, y);
        g.closePath();
        g.fill();
      }
    }
  }

  /** Wrecks: faint specks, there to be seen where they lie thick. */
  drawWrecks(world, kx, ky) {
    const g = this.ctx, d = Math.max(1, Math.round(this.dpr));
    g.fillStyle = 'rgba(16,13,12,0.6)';
    g.beginPath();
    for (const k of world.wrecks) {
      const w = Math.max(d, Math.round((k.w ?? 0) * TILE * kx)), h = Math.max(d, Math.round((k.h ?? 0) * TILE * ky));
      g.rect(Math.round(k.x * kx - w / 2), Math.round(k.y * ky - h / 2), w, h);
    }
    g.fill();
  }

  /**
   * Where there's trouble: a ring that closes in on the place again and again, round a mark that stays.
   * pings: [{ x, y, prime, age (ms) }]. calm: nothing moves, so the ring just stands there.
   */
  drawPings(pings, kx, ky, calm) {
    const g = this.ctx, d = this.dpr;
    for (const p of pings) {
      const x = p.x * kx, y = p.y * ky, k = calm ? 0.55 : (p.age % RING_MS) / RING_MS, colour = p.prime ? '#ff6a55' : '#ffc46b';
      g.beginPath();
      g.arc(x, y, (4 + 18 * (1 - k)) * d, 0, Math.PI * 2);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        g.moveTo(x + dx * 4 * d, y + dy * 4 * d);
        g.lineTo(x + dx * 8 * d, y + dy * 8 * d);
      }
      for (const [width, style] of [[4 * d, 'rgba(8,10,14,0.75)'], [2 * d, colour]]) {
        g.lineWidth = width;
        g.strokeStyle = style;
        g.stroke();
      }
    }
  }

  /** How far big guns, radars and jammers reach, and how near a gun can't: [{ x, y, range, minRange, colour }]. */
  drawReach(list, kx, ky) {
    const g = this.ctx;
    for (const colour of new Set(list.map((l) => l.colour))) {
      g.beginPath();
      for (const { x, y, range, minRange, colour: c } of list) {
        if (c !== colour) continue;
        for (const r of [range, minRange]) {
          if (!r) continue;
          g.moveTo((x + r) * kx, y * ky);
          g.ellipse(x * kx, y * ky, r * kx, r * ky, 0, 0, Math.PI * 2);
        }
      }
      for (const [width, style] of [[3 * this.dpr, 'rgba(8,10,14,0.5)'], [1.2 * this.dpr, colour ?? 'rgba(255,230,170,0.85)']]) {
        g.lineWidth = width;
        g.strokeStyle = style;
        g.stroke();
      }
    }
  }

  /** Somebody is there, says the radar, and no more. */
  drawBlips(blips, kx, ky, team) {
    const g = this.ctx, d = Math.max(1, Math.round(this.dpr)), s = 3 * d;
    for (const [grow, style] of [[d, 'rgba(8,10,14,0.8)'], [0, TEAM_COLORS[1 - team]]]) {
      g.strokeStyle = style;
      g.lineWidth = d + 2 * grow;
      g.beginPath();
      for (const b of blips) g.rect(Math.round(b.x * kx) - s / 2, Math.round(b.y * ky) - s / 2, s, s);
      g.stroke();
    }
  }

  /** Sunfalls: where each comes down, as wide as its blast, the way there, and how far along it is. */
  drawMissiles(world, kx, ky, team, held) {
    const g = this.ctx, d = this.dpr, { splash } = MISSILE_DEFS.sunfall;
    for (const m of world.missiles.list) {
      const colour = m.team === team ? '#ffc46b' : held?.has(m.id) ? '#8cffcd' : '#ff5b4d', x = m.x * kx, y = m.y * ky;
      g.strokeStyle = g.fillStyle = colour;
      g.lineWidth = d;
      g.setLineDash([3 * d, 3 * d]);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(m.to.x * kx, m.to.y * ky);
      g.stroke();
      g.setLineDash([]);
      g.beginPath();
      g.ellipse(m.to.x * kx, m.to.y * ky, splash * kx, splash * ky, 0, 0, Math.PI * 2);
      g.globalAlpha = 0.3;
      g.fill();
      g.globalAlpha = 1;
      g.lineWidth = 1.6 * d;
      g.stroke();
      for (const [r, style] of [[4, '#0b0e13'], [2.8, colour]]) {
        g.fillStyle = style;
        g.beginPath();
        g.arc(x, y, r * d, 0, Math.PI * 2);
        g.fill();
      }
    }
  }

  /** world, fog: as the renderer has them. pings, calm: see `drawPings`. reach: see `drawReach`. held: the Sunfalls our own Parasols will stop. */
  draw(world, cam, selected, { fog = null, team = 0, pings = [], calm = false, reach = [], held = null } = {}) {
    const g = this.ctx, W = this.canvas.width, H = this.canvas.height;
    if (!this.base || !world) return;
    const m = world.map, kx = W / m.worldW, ky = H / m.worldH;
    g.drawImage(this.base, 0, 0);

    this.drawWrecks(world, kx, ky);
    fog?.draw(g, W, H);
    this.drawDomes(world, kx, ky);
    this.drawBuildings(world, kx, ky, selected);
    this.drawRifts(world, kx, ky);
    if (world.blips?.length) this.drawBlips(world.blips, kx, ky, team);
    const dot = Math.max(2, Math.round(2 * this.dpr));
    for (let team = 0; team < TEAM_COLORS.length; team++) {
      g.fillStyle = TEAM_COLORS[team];
      for (const u of world.entities) {
        if (u.team !== team || selected?.has(u.id)) continue;
        const s = u.type === 'prime' ? dot + 2 : dot;
        g.fillRect(Math.round(u.x * kx - s / 2), Math.round(u.y * ky - s / 2), s, s);
      }
    }
    if (selected?.size) {
      g.fillStyle = '#ffffff';
      for (const u of world.entities) {
        if (!selected.has(u.id)) continue;
        const s = u.type === 'prime' ? dot + 2 : dot;
        g.fillRect(Math.round(u.x * kx - s / 2), Math.round(u.y * ky - s / 2), s, s);
      }
    }
    if (reach.length) this.drawReach(reach, kx, ky);
    if (world.missiles.list.length) this.drawMissiles(world, kx, ky, team, held);

    // The camera's view.
    const hw = cam.viewW / 2 / cam.zoom, hh = cam.viewH / 2 / cam.zoom;
    const x0 = Math.max(0, (cam.x - hw) * kx), y0 = Math.max(0, (cam.y - hh) * ky);
    const x1 = Math.min(W, (cam.x + hw) * kx), y1 = Math.min(H, (cam.y + hh) * ky);
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = Math.max(1, this.dpr);
    g.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.max(1, Math.round(x1 - x0) - 1), Math.max(1, Math.round(y1 - y0) - 1));
    this.drawPings(pings, kx, ky, calm);
  }
}
