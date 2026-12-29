// Draws the world. Reads simulation state, never changes it.

import { TILE, TAU, TICK_RATE } from '../sim/constants.js';
import { hash2i } from '../sim/rng.js';
import { BUILDING_DEFS, GIANT, RIFT, UNIT_DEFS } from '../sim/defs.js';
import { angleDiff, RAD_PER_ANGLE } from '../sim/fmath.js';
import { UNIT_SHAPES, drawIcon, drawMarks, teamPalette } from './units.js';
import { POWER_COLOR } from './buildings.js';
import { Effects } from './effects.js';
import { Fog } from './fog.js';
import * as bases from './bases.js';
import { drawLandings, drawLaunchAim, drawMissiles, drawOrdered } from './missiles.js';
import { drawDomes } from './domes.js';
import * as wrecks from './wrecks.js';

export const TEAM_COLORS = ['#3d8bff', '#ff7a2f'];
bases.setTeams(TEAM_COLORS);
wrecks.setTeams(TEAM_COLORS);
const PALETTES = TEAM_COLORS.map(teamPalette);
const SELECT_COLOR = '#7dff9a';
const FOE_COLOR = '#ff5b4d';
// Order lines and markers, by kind of order.
const ORDER_COLORS = {
  move: '#7dff9a', attackMove: '#ffc46b', attack: FOE_COLOR, surge: '#6bf0c8', build: '#e8f1ff', help: '#e8f1ff', rally: '#9fd0ff', bombard: '#ffb45c', launch: '#ffc46b', far: '#b8c4d2',
  answer: '#ff9d6b', return: '#9fb0a4', // of their own accord: off to deal with whoever shot, and back again
  ...bases.TASK_COLORS,
};
const NONE = new Set();
const HOLD_COLOR = '#ffe27a';
const GUNS_SHORT = '#ff8be0';  // guns short of Power: not the red of a building stall (as in style.css)
const SIGHT = 'rgba(170,215,255,0.4)';
const RING_LIMIT = 8;      // draw weapon ranges for selections up to this size
const MARKER_MS = 650;     // how long an order marker shows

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
    this.effects = new Effects();
    this.fog = new Fog();
  }

  resize(cssW, cssH) {
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(cssW * this.dpr));
    this.canvas.height = Math.max(1, Math.round(cssH * this.dpr));
  }

  setTerrain(terrain, map) {
    this.terrain = terrain;
    this.effects.reset();
    this.fog.reset(map);
    wrecks.reset();
    this.decor = {
      deposits: map.deposits.map((d) => ({ x: d.x, y: d.y, ...depositSprite(d) })),
      rifts: map.rifts.map((r, i) => ({ x: r.x, y: r.y, phase: i * 1.7, cracks: riftCracks(r) })),
      vents: map.vents.map((v, i) => ({ x: v.x, y: v.y, phase: i * 0.37 })),
    };
  }

  /**
   * world: the world itself, or as one side knows it (`world.known`), when what that side can't see is dark,
   * and what it only has on radar gets a mark.
   * ui (optional): { selected: Set of unit or building ids, markers: [{ x, y, t, queue, kind, id }],
   * box: { x0, y0, x1, y1 } in CSS pixels, or null, hover: { id, kind } of what's under the
   * pointer and what a right-click would do there ('attack', 'far', 'build', 'repair' or 'assist'), or null,
   * armed: the order waiting for a click, or null, ghost: the building being placed, or null, line:
   * the Barricades being drawn, or null, plans: build orders to show, team: whose,
   * wreck: the one under the pointer and what to say about it, or null, circle: the one being
   * drawn round some, or null (see wrecks.js for both), panel: { left, bottom } of the panel
   * in the corner, in CSS pixels, or null: labels keep out from under it, coming: Map of unit id ->
   * its orders once the commands waiting for the next tick are in, or null, guns: (turret) => what
   * it has been told to shoot, counting those too, held: Set of the Sunfalls that the player's Parasols will stop,
   * launch: where the next one would go, while that waits for a click, or null, sent: where those will land that wait for the next tick, [{ x, y }] (missiles.js) }.
   */
  draw(world, cam, alpha, timeMs, ui = null) {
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
    const view = { x0: -ox / z, y0: -oy / z, x1: (W - ox) / z, y1: (H - oy) / z, z, ox, oy, panel: ui?.panel };
    if (this.showGrid && cam.zoom > 0.3) this.drawGrid(map, view);
    const fx = this.effects, now = Effects.clock(world, alpha); // the game's time: everything out there stands still when it does
    this.drawFeatures(world, view, now);
    const icons = z < ICON_ZOOM * this.dpr;
    fx.drawGround(ctx, view, now);
    if (!icons) bases.drawExitStrips(ctx, world, view);
    wrecks.drawWrecks(ctx, world, view, this.dpr, icons, ui?.circle);
    this.fog.update(world.fog ?? null, world.tick, timeMs);
    bases.drawBuildings(ctx, world, view, alpha, now, { icons, dpr: this.dpr, fx, selected: ui?.selected, hover: ui?.hover, team: ui?.team });
    this.fog.draw(ctx, map.worldW, map.worldH);
    if (ui?.plans?.length) bases.drawPlans(ctx, ui.plans, view, ui.team, this.dpr);
    this.drawUnits(world, view, alpha, now, ui);
    bases.drawBeams(ctx, world, view, alpha, now, this.dpr);
    drawDomes(ctx, world, view, now, fx, PALETTES, this.dpr, ui?.team, icons);
    fx.drawWreckSmoke(ctx, view, world, now);
    fx.drawDamageSmoke(ctx, view, world, now);
    fx.drawShots(ctx, view, world, alpha, PALETTES, this.dpr);
    drawMissiles(ctx, world, view, alpha, now, PALETTES, this.dpr);
    fx.drawAir(ctx, view, now, this.dpr);
    if (world.blips?.length) this.drawBlips(world.blips, view, ui);
    if (cam.zoom >= ICON_ZOOM * 0.6) this.drawBars(world, view, alpha, now, ui?.selected, ui?.team);
    if (world.missiles.list.length) drawLandings(ctx, world, view, now, this.dpr, ui?.team, ui?.held ?? NONE);
    wrecks.drawAreas(ctx, world, view, ui?.selected, this.dpr, ui?.coming);
    if (ui?.hover) bases.drawHoverTag(ctx, world, view, ui.hover, this.dpr);
    if (ui?.circle) wrecks.drawCircle(ctx, view, ui.circle, this.dpr);
    else if (ui?.wreck) wrecks.drawPointed(ctx, view, ui.wreck, this.dpr);
    if (ui?.guns) bases.drawFireOrders(ctx, world, view, ui.selected, ui.guns, ORDER_COLORS, this.dpr);
    if (ui?.line) bases.drawLine(ctx, view, ui.line, ui.team, this.dpr);
    else if (ui?.ghost) bases.drawGhost(ctx, world, view, ui.ghost, ui.team, timeMs, this.dpr);
    else bases.drawSelectedLinks(ctx, world, view, ui?.selected, timeMs, this.dpr);
    if (ui?.line ?? ui?.ghost) wrecks.drawClearing(ctx, view, ui.line ?? ui.ghost, this.dpr);
    if (ui?.sent?.length) drawOrdered(ctx, view, ui.sent, this.dpr);
    if (ui?.launch) drawLaunchAim(ctx, view, ui.launch, this.dpr);
    if (ui?.markers) this.drawMarkers(ui.markers, world, view, timeMs);
    if (this.hoverTile >= 0) {
      const tx = this.hoverTile % map.W, ty = (this.hoverTile / map.W) | 0;
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1.5 / z;
      ctx.strokeRect(tx * TILE, ty * TILE, TILE, TILE);
    }
    ctx.strokeStyle = 'rgba(0,0,0,0.7)';
    ctx.lineWidth = 3 / z;
    ctx.strokeRect(0, 0, map.worldW, map.worldH);

    if (ui?.box) {
      const d = this.dpr, b = ui.box;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const x = Math.min(b.x0, b.x1) * d, y = Math.min(b.y0, b.y1) * d;
      const w = Math.abs(b.x1 - b.x0) * d, h = Math.abs(b.y1 - b.y0) * d;
      ctx.fillStyle = 'rgba(125,255,154,0.08)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = SELECT_COLOR;
      ctx.lineWidth = Math.max(1, d);
      ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w), Math.round(h));
    }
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

  drawFeatures(world, v, t) {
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
      this.drawHolds(world, visible, px, t, false);
      icon(this.decor.rifts, 5 * d, '#b77cff', 'diamond');
      return;
    }
    this.drawHolds(world, visible, 1 / v.z, t, true);

    for (const d of this.decor.deposits) {
      if (!visible(d.x, d.y, d.R)) continue;
      ctx.drawImage(d.canvas, d.x - d.R, d.y - d.R, d.R * 2, d.R * 2);
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const r of this.decor.rifts) {
      if (!visible(r.x, r.y, 60) || world.plots.at(Math.floor(r.x / TILE), Math.floor(r.y / TILE))) continue; // a Tap has the glow now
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
      if (!visible(g.x, g.y, 70) || world.plots.at(Math.floor(g.x / TILE), Math.floor(g.y / TILE))) continue; // a Tap has the steam now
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

  /**
   * The circle round each Rift vent, in its holder's colour, or violet dashes if it's nobody's. While somebody is
   * taking it, a band in his colour runs round it; with both sides there it blinks. px: a device pixel in world units.
   */
  drawHolds(world, visible, px, t, near) {
    const ctx = this.ctx, R = RIFT.radius, w = this.dpr * px;
    for (const r of world.rifts.list) {
      if (!visible(r.x, r.y, R + 10)) continue;
      const colour = r.holder >= 0 ? PALETTES[r.holder].base : '#b77cff', trouble = r.crowded || (!r.quiet && r.holder >= 0);
      if (near && r.holder >= 0) {
        ctx.globalAlpha = 0.07;
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.arc(r.x, r.y, R, 0, TAU);
        ctx.fill();
      }
      ctx.lineCap = 'butt';
      ctx.setLineDash(r.holder >= 0 ? [] : [14, 12]);
      ctx.beginPath();
      ctx.arc(r.x, r.y, R, 0, TAU);
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = '#0a0c10';
      ctx.lineWidth = Math.max(4.5, 3 * w);
      ctx.stroke();
      ctx.globalAlpha = trouble && Math.sin(t / 130) > 0 ? 0.35 : 0.85;
      ctx.strokeStyle = colour;
      ctx.lineWidth = Math.max(2.4, 1.5 * w);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      if (r.by < 0) continue;
      ctx.strokeStyle = PALETTES[r.by].light;
      ctx.lineWidth = Math.max(7, 4 * w);
      ctx.beginPath();
      ctx.arc(r.x, r.y, R - Math.max(8, 5 * w), -TAU / 4, -TAU / 4 + (TAU * r.progress) / (RIFT.time * TICK_RATE));
      ctx.stroke();
    }
  }

  /** Units, with selection rings and waypoint lines under them. Positions and facings interpolate between ticks. */
  drawUnits(world, v, alpha, now, ui) {
    const ctx = this.ctx, z = v.z, px = 1 / z; // px: one device pixel in world units
    const selected = ui?.selected, fx = this.effects;
    const icons = z < ICON_ZOOM * this.dpr;
    const pad = icons ? 10 * px : 60;
    const ordersOf = (u) => ui?.coming?.get(u.id) ?? u.orders;
    const shown = [];
    for (const u of world.entities) {
      const x = u.prevX + (u.x - u.prevX) * alpha, y = u.prevY + (u.y - u.prevY) * alpha;
      if (x + pad < v.x0 || x - pad > v.x1 || y + pad < v.y0 || y - pad > v.y1) {
        if (!(selected?.has(u.id) && ordersOf(u).length)) continue; // off screen, but its waypoint line may not be
      }
      shown.push({ u, x, y });
    }
    const tall = (s) => UNIT_DEFS[s.u.type].radius > GIANT;
    if (shown.some(tall)) shown.sort((a, b) => tall(a) - tall(b)); // giants over everybody else

    if (selected?.size) {
      // Waypoint lines: from each selected unit through its queued stops, coloured by kind of order.
      ctx.lineWidth = 1.4 * px;
      ctx.setLineDash([6 * px, 5 * px]);
      const legs = {};
      for (const { u, x, y } of shown) {
        if (!selected.has(u.id)) continue;
        let fromX = x, fromY = y;
        for (const o of ordersOf(u)) {
          (legs[o.kind] ??= []).push(fromX, fromY, o.x, o.y);
          fromX = o.x;
          fromY = o.y;
        }
      }
      for (const kind in legs) {
        const l = legs[kind];
        ctx.strokeStyle = ORDER_COLORS[kind];
        ctx.globalAlpha = 0.45;
        ctx.beginPath();
        for (let i = 0; i < l.length; i += 4) {
          ctx.moveTo(l[i], l[i + 1]);
          ctx.lineTo(l[i + 2], l[i + 3]);
        }
        ctx.stroke();
        ctx.fillStyle = ORDER_COLORS[kind];
        ctx.globalAlpha = 0.75;
        ctx.beginPath();
        for (let i = 0; i < l.length; i += 4) {
          ctx.moveTo(l[i + 2] + 2.5 * px, l[i + 3]);
          ctx.arc(l[i + 2], l[i + 3], 2.5 * px, 0, TAU);
        }
        ctx.fill();
      }
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      this.drawRanges(shown, selected, px, ui?.armed, !!world.fog);
      if (selected.size <= RING_LIMIT) bases.drawReaches(ctx, world, selected, this.dpr * px);
      // Rings.
      ctx.strokeStyle = SELECT_COLOR;
      ctx.lineWidth = 1.5 * px;
      ctx.beginPath();
      for (const { u, x, y } of shown) {
        if (!selected.has(u.id)) continue;
        const R = icons ? (u.type === 'prime' ? 9 : 6) * this.dpr * px : UNIT_DEFS[u.type].radius * 1.2 + 2.5;
        ctx.moveTo(x + R, y);
        ctx.arc(x, y, R, 0, TAU);
      }
      ctx.stroke();
    }

    if (ui?.hover) {
      const h = shown.find((s) => s.u.id === ui.hover.id);
      if (h) {
        ctx.strokeStyle = ORDER_COLORS[ui.hover.kind];
        ctx.lineWidth = 1.8 * this.dpr * px;
        ctx.beginPath();
        ctx.arc(h.x, h.y, icons ? 8 * this.dpr * px : UNIT_DEFS[h.u.type].radius * 1.2 + 3, 0, TAU);
        ctx.stroke();
      }
    }

    if (icons) {
      // Prime last, so it stays on top of its squad.
      for (const { u, x, y } of shown) if (u.type !== 'prime') drawIcon(ctx, u.type, x, y, this.dpr * px, PALETTES[u.team]);
      for (const { u, x, y } of shown) if (u.type === 'prime') drawIcon(ctx, u.type, x, y, this.dpr * px, PALETTES[u.team]);
      return;
    }

    ctx.fillStyle = 'rgba(0,0,0,0.22)'; // soft shadows
    ctx.beginPath();
    for (const { u, x, y } of shown) {
      const r = UNIT_DEFS[u.type].radius, off = r > GIANT ? (UNIT_DEFS[u.type].cls === 'walker' ? 11 : 5) : 2; // from higher up it falls further off
      ctx.moveTo(x + off + r * 0.9, y + off + 1);
      ctx.arc(x + off, y + off + 1, r * 0.9, 0, TAU);
    }
    ctx.fill();
    const gun = { kick: 0, phase: 0, hot: 0, arm: 1 }, gait = { stride: 0, run: 0 }, off = world.econ.map((e) => e.blackout > 0);
    for (const { u, x, y } of shown) {
      const def = UNIT_DEFS[u.type], shape = UNIT_SHAPES[u.type], p = PALETTES[u.team];
      const turn = (from, to) => {
        const a = (from + angleDiff(from, to) * alpha) * RAD_PER_ANGLE; // shortest way round
        const c = Math.cos(a) * z, s = Math.sin(a) * z;
        ctx.setTransform(c, s, -s, c, v.ox + x * z, v.oy + y * z);
      };
      turn(u.prevAngle, u.angle);
      gait.stride = fx.strideOf(u.id, alpha);
      gait.run = fx.runOf(u.id, alpha);
      shape.hull(ctx, def.radius, p, gait);
      turn(u.prevTurret, u.turret);
      gun.kick = !def.weapon || def.weapon.rotary ? 0 : fx.recoil(u.id, now, def.weapon.reload);
      gun.phase = def.jams ? (off[u.team] ? 0 : now / 700 + u.id) : fx.barrelPhase(u.id, alpha); // a Murk's dish turns while it has Power
      gun.hot = u.heat;
      gun.arm = fx.arm.get(u.id) ?? 1;
      shape.top(ctx, def.radius, p, gun);
      if (u.marks) drawMarks(ctx, u.type, def.radius, u.marks, gun.kick, this.dpr * px);
    }
    ctx.setTransform(z, 0, 0, z, v.ox, v.oy);
  }

  /** On radar and nothing more: somebody is there. Hollow, as there's no telling who. */
  drawBlips(blips, v, ui) {
    const ctx = this.ctx, d = this.dpr / v.z, colour = PALETTES[1 - (ui?.team ?? 0)].light;
    ctx.lineJoin = 'round';
    for (const { id, x, y } of blips) {
      if (x < v.x0 - 20 * d || x > v.x1 + 20 * d || y < v.y0 - 20 * d || y > v.y1 + 20 * d) continue;
      const on = ui?.hover?.id === id, r = (on ? 9 : 6.5) * d;
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r, y);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r, y);
      ctx.closePath();
      ctx.fillStyle = 'rgba(8,10,14,0.45)';
      ctx.fill();
      for (const [width, style] of [[3.8 * d, 'rgba(8,10,14,0.75)'], [1.8 * d, on ? ORDER_COLORS[ui.hover.kind] ?? colour : colour]]) {
        ctx.lineWidth = width;
        ctx.strokeStyle = style;
        ctx.stroke();
      }
    }
  }

  /**
   * How far the selected units shoot, if there aren't too many. The Surge Shot's own range while it's being aimed.
   * In the fog, also how far those see that can shoot further than that, and how far a Murk hides its own.
   */
  drawRanges(shown, selected, px, armed, fog) {
    if (selected.size > RING_LIMIT && armed !== 'surge') return;
    const ctx = this.ctx;
    const rings = (colour, wanted, pick) => {
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1.2 * this.dpr * px;
      ctx.beginPath();
      for (const { u, x, y } of shown) {
        if (!wanted(u)) continue;
        for (const r of pick(UNIT_DEFS[u.type])) {
          if (!r) continue;
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, TAU);
        }
      }
      ctx.stroke();
    };
    if (armed === 'surge') rings('rgba(107,240,200,0.55)', (u) => u.team === 0, (d) => [d.special?.range]);
    else {
      const on = (u) => selected.has(u.id);
      rings('rgba(255,255,255,0.16)', on, (d) => (d.weapon ? [d.weapon.range, d.weapon.minRange] : []));
      if (!fog) return;
      rings(bases.JAM_COLOR, on, (d) => [d.jams]);
      ctx.setLineDash([4 * this.dpr * px, 6 * this.dpr * px]);
      rings(SIGHT, on, (d) => (d.weapon?.range > d.sight ? [d.sight] : []));
      ctx.setLineDash([]);
    }
  }

  /**
   * Bars over units: health when hurt or selected; under it heat on rotaries
   * (with a tick for how far they've spun up), and the Prime's Surge Shot. Round a
   * unit stripping a wreck, how far it has got. Signs for the player's own: guns
   * going short of Power or holding their fire, Synthesizers switched off, and units told to hold.
   */
  drawBars(world, v, alpha, now, selected, team) {
    const ctx = this.ctx, px = 1 / v.z, d = this.dpr * px;
    const h = 3 * d;
    const back = [], bars = {};
    const bar = (colour, x, y, w, share, height) => {
      back.push(x - d, y - d, w + 2 * d, height + 2 * d);
      if (share > 0) (bars[colour] ??= []).push(x, y, w * share, height);
    };
    const heatBar = (x, x0, top, w) => {
      bar(x.vent > 0 ? (Math.floor(now / 160) % 2 ? '#ff4a36' : '#ffd9d0') : x.heat > 0.75 ? '#ff7a3a' : '#d99a4a', x0, top, w, x.heat, 2 * d);
      if (x.spin > 0.01) (bars['#9fe8ff'] ??= []).push(x0 + w * x.spin - d, top - d, 2 * d, 4 * d);
    };
    const flat = [], quiet = [], held = [], strips = []; // where to put the signs
    bases.buildingBars(world, v, d, selected, bar, heatBar);
    const off = team !== undefined && world.econ[team].blackout > 0; // no Power for radars and jammers
    for (const b of world.buildings) {
      const { weapon: gun, upkeep } = BUILDING_DEFS[b.type];
      if (b.team === team && (b.holdFire || b.off)) quiet.push(b.x - (b.w * TILE) / 2 + 3 * d, b.y - (b.h * TILE) / 2 + 3 * d);
      if (b.team === team && ((gun && bases.starved(world, b, gun)) || (off && upkeep && b.built >= 1))) flat.push(b.x + (b.w * TILE) / 2 - 3 * d, b.y - (b.h * TILE) / 2 + 3 * d); // its own corner: above it may be a neighbour
    }
    for (const u of world.entities) {
      const def = UNIT_DEFS[u.type], on = selected?.has(u.id), mine = u.team === team;
      const rot = def.weapon?.rotary, warm = rot && (u.heat > 0.01 || u.spin > 0.01), charging = def.special && u.charge > 0;
      const stripping = u.task === 'salvage', dead = mine && off && def.upkeep > 0;
      if (!on && u.hp >= def.hp && !warm && !charging && !stripping && !dead && !(mine && u.hold)) continue;
      const x = u.prevX + (u.x - u.prevX) * alpha, y = u.prevY + (u.y - u.prevY) * alpha;
      if (x < v.x0 - 40 || x > v.x1 + 40 || y < v.y0 - 40 || y > v.y1 + 40) continue;
      if (stripping) strips.push(x, y, def.radius * 1.35 + 4 * d, u.strip);
      if (mine && u.hold) held.push(x, y, def.radius * 1.15 + 1.5 * d);
      if (dead || (mine && bases.starved(world, u, def.weapon, def.special))) flat.push(x, y - def.radius * 1.25 - 21 * d);
      const w = Math.max(def.radius * 2.1, 14 * d), x0 = x - w / 2;
      let top = y - def.radius * 1.25 - 5 * d - h;
      if (on || u.hp < def.hp) {
        const share = u.hp / def.hp;
        bar(share > 0.6 ? '#6fe07f' : share > 0.3 ? '#f2c14e' : '#f0563f', x0, top, w, share, h);
      }
      top += h + 2 * d;
      if (rot && (on || warm)) heatBar(u, x0, top, w);
      else if (def.special && (on || charging)) {
        const ready = 1 - u.charge / def.special.cooldownT;
        bar(ready >= 1 ? '#6bf0c8' : '#3c8f7a', x0, top, w, ready, 2 * d);
      }
    }
    const fill = (list, colour) => {
      ctx.fillStyle = colour;
      ctx.beginPath();
      for (let i = 0; i < list.length; i += 4) ctx.rect(list[i], list[i + 1], list[i + 2], list[i + 3]);
      ctx.fill();
    };
    fill(back, 'rgba(8,10,14,0.75)');
    for (const colour in bars) fill(bars[colour], colour);
    this.drawStrips(strips, d);
    this.drawHeld(held, d);
    this.drawQuiet(quiet, d);
    if (Math.floor(now / 300) % 3) this.drawFlat(flat, d); // on two beats, off one
  }

  /** Stripping a wreck: a ring that fills, clockwise from the top. */
  drawStrips(list, d) {
    const ctx = this.ctx;
    for (const [width, colour] of [[5 * d, 'rgba(8,10,14,0.75)'], [2.6 * d, bases.TASK_COLORS.salvage]]) {
      if (!list.length) return;
      ctx.lineWidth = width;
      ctx.strokeStyle = colour;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      for (let i = 0; i < list.length; i += 4) {
        const x = list[i], y = list[i + 1], r = list[i + 2], whole = colour[0] === 'r';
        ctx.moveTo(x, y - r);
        ctx.arc(x, y, r, -TAU / 4, -TAU / 4 + TAU * (whole ? 1 : Math.min(1, list[i + 3])));
      }
      ctx.stroke();
    }
  }

  /** Told to stop and hold: a staple at each lower corner, pinning them down. */
  drawHeld(list, d) {
    if (!list.length) return;
    const ctx = this.ctx;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';
    ctx.beginPath();
    for (let i = 0; i < list.length; i += 3) {
      const x = list[i], y = list[i + 1], r = list[i + 2], m = Math.max(3.4 * d, r * 0.42);
      for (const s of [-1, 1]) {
        ctx.moveTo(x + s * r, y + r - m);
        ctx.lineTo(x + s * r, y + r);
        ctx.lineTo(x + s * (r - m), y + r);
      }
    }
    for (const [width, colour] of [[3.6 * d, 'rgba(8,10,14,0.7)'], [1.7 * d, HOLD_COLOR]]) {
      ctx.lineWidth = width;
      ctx.strokeStyle = colour;
      ctx.stroke();
    }
  }

  /** Turrets told to hold their fire: two bars on a dark disc, as on a pause button. `d` is a CSS pixel. */
  drawQuiet(list, d) {
    if (!list.length) return;
    const ctx = this.ctx;
    ctx.beginPath();
    for (let i = 0; i < list.length; i += 2) {
      ctx.moveTo(list[i] + 8 * d, list[i + 1]);
      ctx.arc(list[i], list[i + 1], 8 * d, 0, TAU);
    }
    ctx.fillStyle = 'rgba(8,10,14,0.85)';
    ctx.fill();
    ctx.lineWidth = 1.4 * d;
    ctx.strokeStyle = HOLD_COLOR;
    ctx.stroke();
    ctx.beginPath();
    for (let i = 0; i < list.length; i += 2) for (const s of [-3.1, 0.9]) ctx.rect(list[i] + s * d, list[i + 1] - 3.6 * d, 2.2 * d, 7.2 * d);
    ctx.fillStyle = HOLD_COLOR;
    ctx.fill();
  }

  /** Guns short of Power: a spark on a dark disc, struck through. `d` is a CSS pixel. */
  drawFlat(list, d) {
    if (!list.length) return;
    const ctx = this.ctx, each = (draw) => {
      ctx.beginPath();
      for (let i = 0; i < list.length; i += 2) draw(list[i], list[i + 1]);
    };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    each((x, y) => {
      ctx.moveTo(x + 8 * d, y);
      ctx.arc(x, y, 8 * d, 0, TAU);
    });
    ctx.fillStyle = 'rgba(30,8,34,0.92)';
    ctx.fill();
    ctx.lineWidth = 1.5 * d;
    ctx.strokeStyle = GUNS_SHORT;
    ctx.stroke();
    each((x, y) => {
      ctx.moveTo(x + 1.8 * d, y - 5 * d);
      ctx.lineTo(x - 2.6 * d, y + 0.6 * d);
      ctx.lineTo(x + 2.4 * d, y - 0.4 * d);
      ctx.lineTo(x - 1.8 * d, y + 5 * d);
    });
    ctx.lineWidth = 1.7 * d;
    ctx.strokeStyle = POWER_COLOR;
    ctx.stroke();
    each((x, y) => {
      ctx.moveTo(x - 5 * d, y - 5 * d);
      ctx.lineTo(x + 5 * d, y + 5 * d);
    });
    ctx.lineWidth = 1.9 * d;
    ctx.strokeStyle = GUNS_SHORT;
    ctx.stroke();
  }

  /** Where an order landed: a ring that closes in and fades. On a unit, it follows the unit. */
  drawMarkers(markers, world, v, timeMs) {
    const ctx = this.ctx, px = 1 / v.z;
    for (const m of markers) {
      const k = (timeMs - m.t) / MARKER_MS;
      if (k < 0 || k >= 1) continue;
      ctx.globalAlpha = 1 - k * k;
      const on = m.id ? world.byId.get(m.id) : null;
      const x = on ? on.x : m.x, y = on ? on.y : m.y;
      ctx.strokeStyle = m.queue && m.kind === 'move' ? '#ffe27a' : ORDER_COLORS[m.kind] ?? SELECT_COLOR;
      ctx.lineWidth = 2 * this.dpr * px;
      ctx.beginPath();
      ctx.arc(x, y, m.r ? m.r * (1 - 0.06 * k) : (6 + 16 * (1 - k)) * this.dpr * px, 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 2 * this.dpr * px, 0, TAU);
      ctx.fillStyle = ctx.strokeStyle;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
