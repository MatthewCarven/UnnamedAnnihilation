// Draws the world. Reads simulation state, never changes it.

import { TILE, TAU } from '../sim/constants.js';
import { hash2i } from '../sim/rng.js';

export const TEAM_COLORS = ['#3d8bff', '#ff7a2f'];

const MIP_PICK = 1.0;      // use a smaller terrain copy only while it still has a texel per screen pixel
const SPRITE_SCALE = 3;    // pixels per world unit in pre-drawn feature sprites
const ICON_ZOOM = 0.3;     // below this zoom, map features draw as fixed-size icons

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// A small deterministic random stream for decoration (looks only).
function decorRng(a, b) {
  let n = 0;
  return () => hash2i(a, b, 777 + n++) / 4294967296;
}

/** Alloy deposit: a scorched patch with a cluster of steel-grey shards. */
function depositSprite(d) {
  const R = 30, size = Math.ceil(R * 2 * SPRITE_SCALE);
  const c = makeCanvas(size, size), g = c.getContext('2d');
  g.setTransform(SPRITE_SCALE, 0, 0, SPRITE_SCALE, size / 2, size / 2);

  const patch = g.createRadialGradient(0, 0, 2, 0, 0, 26);
  patch.addColorStop(0, 'rgba(24,22,20,0.62)');
  patch.addColorStop(0.7, 'rgba(30,28,25,0.35)');
  patch.addColorStop(1, 'rgba(30,28,25,0)');
  g.fillStyle = patch;
  g.beginPath(); g.arc(0, 0, 26, 0, TAU); g.fill();

  g.strokeStyle = 'rgba(205,220,235,0.16)';
  g.lineWidth = 0.8;
  g.setLineDash([3, 2.5]);
  g.beginPath(); g.arc(0, 0, 19, 0, TAU); g.stroke();
  g.setLineDash([]);

  const rnd = decorRng(d.tx * 7 + 3, d.ty * 13 + 5);
  const n = 5 + Math.floor(rnd() * 3);
  for (let k = 0; k < n; k++) {
    const ang = rnd() * TAU, rad = 2 + rnd() * 11, s = 4 + rnd() * 4, rot = rnd() * Math.PI;
    const x = Math.cos(ang) * rad, y = Math.sin(ang) * rad;
    const pts = [[s, 0], [0, s * 0.5], [-s * 0.8, 0], [0, -s * 0.55]].map(([px, py]) => [
      x + px * Math.cos(rot) - py * Math.sin(rot),
      y + px * Math.sin(rot) + py * Math.cos(rot),
    ]);
    const poly = (off) => {
      g.beginPath();
      pts.forEach(([px, py], i) => (i ? g.lineTo(px + off, py + off) : g.moveTo(px + off, py + off)));
      g.closePath();
    };
    g.fillStyle = 'rgba(0,0,0,0.4)'; poly(1.4); g.fill();
    g.fillStyle = '#8796a3'; poly(0); g.fill();
    g.fillStyle = '#5a6670';
    g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); g.lineTo(pts[1][0], pts[1][1]); g.lineTo(pts[2][0], pts[2][1]); g.closePath(); g.fill();
    g.strokeStyle = '#dbe5ee'; g.lineWidth = 0.6;
    g.beginPath(); g.moveTo(pts[2][0], pts[2][1]); g.lineTo(pts[3][0], pts[3][1]); g.lineTo(pts[0][0], pts[0][1]); g.stroke();
  }
  return { canvas: c, R };
}

/** Rift vent crack: a few jagged branches from the centre. */
function riftCracks(r) {
  const rnd = decorRng(Math.round(r.tx * 2) + 11, Math.round(r.ty * 2) + 17);
  const branches = [];
  const nb = 3 + Math.floor(rnd() * 2);
  for (let b = 0; b < nb; b++) {
    let ang = (b / nb) * TAU + rnd() * 0.8;
    let x = 0, y = 0;
    const pts = [[0, 0]];
    for (let s = 0; s < 4; s++) {
      ang += (rnd() - 0.5) * 0.9;
      const len = 5 + rnd() * 6;
      x += Math.cos(ang) * len;
      y += Math.sin(ang) * len;
      pts.push([x, y]);
    }
    branches.push(pts);
  }
  return branches;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.dpr = 1;
    this.terrain = null;
    this.decor = null;
    this.showGrid = false;
    this.hoverTile = -1;   // tile index to outline (debug), or -1
  }

  resize(cssW, cssH) {
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(cssW * this.dpr));
    this.canvas.height = Math.max(1, Math.round(cssH * this.dpr));
  }

  setTerrain(terrain, map) {
    this.terrain = terrain;
    this.decor = {
      deposits: map.deposits.map((d) => ({ x: d.x, y: d.y, ...depositSprite(d) })),
      rifts: map.rifts.map((r, i) => ({ x: r.x, y: r.y, phase: i * 1.7, cracks: riftCracks(r) })),
      vents: map.vents.map((v, i) => ({ x: v.x, y: v.y, phase: i * 0.37 })),
    };
  }

  draw(world, cam, alpha, timeMs) {
    const ctx = this.ctx, W = this.canvas.width, H = this.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#080b10';
    ctx.fillRect(0, 0, W, H);
    if (!this.terrain || !world) return;

    const map = world.map;
    const z = cam.zoom * this.dpr;               // device pixels per world unit
    const ox = W / 2 - cam.x * z, oy = H / 2 - cam.y * z;
    this.drawTerrain(map, z, ox, oy, W, H);

    ctx.setTransform(z, 0, 0, z, ox, oy);
    const view = { x0: -ox / z, y0: -oy / z, x1: (W - ox) / z, y1: (H - oy) / z, z };
    if (this.showGrid && cam.zoom > 0.3) this.drawGrid(map, view);
    this.drawFeatures(view, timeMs);
    this.drawEntities(world, view, alpha);
    if (this.hoverTile >= 0) {
      const tx = this.hoverTile % map.W, ty = (this.hoverTile / map.W) | 0;
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1.5 / z;
      ctx.strokeRect(tx * TILE, ty * TILE, TILE, TILE);
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 3 / z;
    ctx.strokeRect(0, 0, map.worldW, map.worldH);
  }

  drawTerrain(map, z, ox, oy, W, H) {
    const ctx = this.ctx, t = this.terrain;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    const R = Math.round;

    let mip = null;
    for (const m of t.mips) if (m.scale >= z * MIP_PICK) mip = m; // coarsest that's still sharp enough
    if (mip) {
      const x0 = R(ox), y0 = R(oy), x1 = R(ox + map.worldW * z), y1 = R(oy + map.worldH * z);
      ctx.drawImage(mip.canvas, x0, y0, x1 - x0, y1 - y0);
      return;
    }
    // Full-resolution chunks. Edges are rounded to whole device pixels so
    // neighbouring chunks meet exactly, with no hairline seams.
    for (const c of t.chunks) {
      const x0 = R(ox + c.x * z), x1 = R(ox + (c.x + c.w) * z);
      if (x1 <= 0 || x0 >= W) continue;
      const y0 = R(oy + c.y * z), y1 = R(oy + (c.y + c.h) * z);
      if (y1 <= 0 || y0 >= H) continue;
      ctx.drawImage(c.canvas, x0, y0, x1 - x0, y1 - y0);
    }
  }

  drawGrid(map, v) {
    const ctx = this.ctx;
    const tx0 = Math.max(0, Math.floor(v.x0 / TILE)), tx1 = Math.min(map.W, Math.ceil(v.x1 / TILE));
    const ty0 = Math.max(0, Math.floor(v.y0 / TILE)), ty1 = Math.min(map.H, Math.ceil(v.y1 / TILE));
    ctx.strokeStyle = 'rgba(0,0,0,0.16)';
    ctx.lineWidth = 1 / v.z;
    ctx.beginPath();
    for (let x = tx0; x <= tx1; x++) { ctx.moveTo(x * TILE, ty0 * TILE); ctx.lineTo(x * TILE, ty1 * TILE); }
    for (let y = ty0; y <= ty1; y++) { ctx.moveTo(tx0 * TILE, y * TILE); ctx.lineTo(tx1 * TILE, y * TILE); }
    ctx.stroke();
  }

  drawFeatures(v, t) {
    const ctx = this.ctx;
    const visible = (x, y, r) => x + r > v.x0 && x - r < v.x1 && y + r > v.y0 && y - r < v.y1;

    // Zoomed far out, real-size features would be specks: draw fixed-size icons.
    if (v.z < ICON_ZOOM * this.dpr) {
      const px = 1 / v.z; // one device pixel, in world units
      const icon = (list, r, fill, shape) => {
        ctx.fillStyle = fill;
        ctx.strokeStyle = 'rgba(0,0,0,0.65)';
        ctx.lineWidth = 1.2 * px;
        for (const f of list) {
          if (!visible(f.x, f.y, r * px)) continue;
          ctx.beginPath();
          if (shape === 'diamond') {
            ctx.moveTo(f.x, f.y - r * px); ctx.lineTo(f.x + r * px, f.y);
            ctx.lineTo(f.x, f.y + r * px); ctx.lineTo(f.x - r * px, f.y); ctx.closePath();
          } else {
            ctx.arc(f.x, f.y, r * px, 0, TAU);
          }
          ctx.fill();
          ctx.stroke();
        }
      };
      const d = this.dpr;
      icon(this.decor.deposits, 2.6 * d, '#c9d4de', 'circle');
      icon(this.decor.vents, 3.4 * d, '#ff8a3d', 'circle');
      icon(this.decor.rifts, 5 * d, '#b77cff', 'diamond');
      return;
    }

    for (const d of this.decor.deposits) {
      if (!visible(d.x, d.y, d.R)) continue;
      ctx.drawImage(d.canvas, d.x - d.R, d.y - d.R, d.R * 2, d.R * 2);
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const r of this.decor.rifts) {
      if (!visible(r.x, r.y, 60)) continue;
      const pulse = 0.75 + 0.25 * Math.sin(t / 650 + r.phase);
      const glow = ctx.createRadialGradient(r.x, r.y, 0, r.x, r.y, 58);
      glow.addColorStop(0, `rgba(185,125,255,${0.5 * pulse})`);
      glow.addColorStop(0.45, `rgba(140,80,240,${0.18 * pulse})`);
      glow.addColorStop(1, 'rgba(120,60,220,0)');
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(r.x, r.y, 58, 0, TAU); ctx.fill();
      for (const [width, style] of [[5, `rgba(150,90,255,${0.55 * pulse})`], [1.6, 'rgba(240,225,255,0.95)']]) {
        ctx.strokeStyle = style;
        ctx.lineWidth = width;
        ctx.beginPath();
        for (const pts of r.cracks) pts.forEach(([x, y], i) => (i ? ctx.lineTo(r.x + x, r.y + y) : ctx.moveTo(r.x + x, r.y + y)));
        ctx.stroke();
      }
      ctx.fillStyle = '#f5ecff';
      ctx.beginPath(); ctx.arc(r.x, r.y, 3.5, 0, TAU); ctx.fill();
    }

    for (const g of this.decor.vents) {
      if (!visible(g.x, g.y, 70)) continue;
      ctx.fillStyle = '#2b2420';
      ctx.beginPath(); ctx.arc(g.x, g.y, 15, 0, TAU); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.45)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = `rgba(255,125,45,${0.5 + 0.2 * Math.sin(t / 420 + g.phase * 10)})`;
      ctx.beginPath(); ctx.arc(g.x, g.y, 8, 0, TAU); ctx.fill();
      for (let k = 0; k < 5; k++) {
        const p = (t / 2600 + k / 5 + g.phase) % 1;
        const a = 0.26 * (1 - p) * Math.min(1, p * 6);
        ctx.fillStyle = `rgba(222,222,216,${a})`;
        ctx.beginPath();
        ctx.arc(g.x + Math.sin(p * 5 + k) * 6, g.y - p * 48, 6 + p * 16, 0, TAU);
        ctx.fill();
      }
    }
  }

  drawEntities(world, v, alpha) {
    const ctx = this.ctx;
    for (const e of world.entities) {
      const x = e.prevX + (e.x - e.prevX) * alpha, y = e.prevY + (e.y - e.prevY) * alpha;
      if (x + 60 < v.x0 || x - 60 > v.x1 || y + 60 < v.y0 || y - 60 > v.y1) continue;
      if (e.kind === 'beacon') this.drawBeacon(e, x, y, alpha, v.z);
    }
  }

  drawBeacon(e, x, y, alpha, z) {
    const ctx = this.ctx, col = TEAM_COLORS[e.team];
    const a = e.prevAngle + (e.angle - e.prevAngle) * alpha;
    const k = Math.max(1, (16 * this.dpr) / (48 * z)); // keep at least ~16 px across when zoomed out
    const R = 48 * k, s = k;
    ctx.globalAlpha = 0.22;
    ctx.fillStyle = col;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, R - 2 * s, a - 0.8, a); ctx.closePath(); ctx.fill();
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(2, 1.5 / z);
    ctx.beginPath(); ctx.arc(x, y, R, 0, TAU); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * (R - 2 * s), y + Math.sin(a) * (R - 2 * s)); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = col;
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 2 * s;
    ctx.beginPath(); ctx.moveTo(x, y - 11 * s); ctx.lineTo(x + 9 * s, y); ctx.lineTo(x, y + 11 * s); ctx.lineTo(x - 9 * s, y); ctx.closePath();
    ctx.fill(); ctx.stroke();
  }
}
