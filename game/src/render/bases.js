// Bases on the map: buildings finished and unfinished, the couplings between
// neighbours, builders' beams, and the overlays for placing and selecting. The
// artwork itself is in buildings.js. Reads the world, never changes it.
//
// v is the view: { x0, y0, x1, y1 } in world units, z device pixels per world
// unit, ox and oy the world's origin on the canvas in device pixels.

import { TILE } from '../sim/constants.js';
import { BUILDING_DEFS, NEIGHBOUR_RULES, UNIT_DEFS } from '../sim/defs.js';
import { RAD_PER_ANGLE } from '../sim/fmath.js';
import { siteHealth } from '../sim/construction.js';
import {
  ALLOY_COLOR, POWER_COLOR, BUILDING_SHAPES, buildingPalette, buildingWreckPalette, drawBuildingIcon, sprite,
} from './buildings.js';

const TAU = Math.PI * 2;
const GOOD = '#7dff9a', BAD = '#ff5b4d', RALLY = '#9fd0ff';
const RULES = Object.fromEntries(NEIGHBOUR_RULES.map((r) => [r.key, r]));
/** A rule's bonus is about Power or Alloy: that's the colour it's shown in. */
const ruleColor = (key) => (/power/i.test(RULES[key]?.label ?? key) ? POWER_COLOR : ALLOY_COLOR);

let palettes = [], wreckPalettes = [];
export function setTeams(colors) {
  palettes = colors.map(buildingPalette);
  wreckPalettes = colors.map(buildingWreckPalette);
}

const seen = (v, x, y, hw, hh) => x + hw > v.x0 && x - hw < v.x1 && y + hh > v.y0 && y - hh < v.y1;
const halves = (b) => [(b.w * TILE) / 2, (b.h * TILE) / 2];

/** How much of the health it should have by now a building still has, 0..1. */
export const soundness = (b) => Math.min(1, b.hp / siteHealth(BUILDING_DEFS[b.type], b.built));

// --- on the ground ---

/** The strip a factory's bots come out on: paint on the ground, so people don't plan over it. */
function exitStrip(ctx, x, y, w, h, colour, alpha) {
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.6;
  ctx.setLineDash([7, 6]);
  ctx.strokeRect(x + 3, y + 1, w - 6, h - 4);
  ctx.setLineDash([]);
  ctx.lineWidth = 3;
  ctx.lineJoin = 'miter';
  ctx.beginPath();
  for (let k = 0; k < 2; k++) {
    const cy = y + h * (0.24 + 0.36 * k);
    ctx.moveTo(x + w / 2 - 13, cy);
    ctx.lineTo(x + w / 2, cy + 9);
    ctx.lineTo(x + w / 2 + 13, cy);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

export function drawExitStrips(ctx, world, v) {
  for (const b of world.buildings) {
    const exit = BUILDING_DEFS[b.type].exit;
    if (!exit) continue;
    const x = (b.tx + exit.dx) * TILE, y = (b.ty + exit.dy) * TILE, w = exit.w * TILE, h = exit.h * TILE;
    if (seen(v, x + w / 2, y + h / 2, w / 2, h / 2)) exitStrip(ctx, x, y, w, h, '#ffffff', 0.17);
  }
}

/** Rubble of one building, from world.wrecks. */
export function drawRubble(ctx, k, z) {
  const w = k.w * TILE, h = k.h * TILE;
  const s = sprite(k.type, wreckPalettes[k.team], w, h, z, `${k.built < 0.4 ? 'scrap' : 'wreck'}${k.id % 3}`);
  ctx.drawImage(s.canvas, k.x - s.w / 2, k.y - s.h / 2, s.w, s.h);
}

// --- the buildings themselves ---

/**
 * One under construction: a slab with the team's corner marks, the building faint
 * on it, and the finished part growing from the bottom edge up to a bright seam.
 */
function drawSite(ctx, b, def, p, s, w, h, busy, now) {
  const L = b.x - w / 2, T = b.y - h / 2;
  ctx.fillStyle = 'rgba(52,56,60,0.82)';
  ctx.fillRect(L + 1.2, T + 1.2, w - 2.4, h - 2.4);
  ctx.globalAlpha = 0.2;
  ctx.drawImage(s.canvas, b.x - s.w / 2, b.y - s.h / 2, s.w, s.h);
  ctx.globalAlpha = 1;
  const seam = T + h * (1 - b.built);
  const cut = (seam - (b.y - s.h / 2)) / s.h; // how far down the sprite the seam is
  if (b.built > 0.005) {
    const sy = Math.round(cut * s.canvas.height), sh = s.canvas.height - sy;
    ctx.drawImage(s.canvas, 0, sy, s.canvas.width, sh, b.x - s.w / 2, seam, s.w, (sh / s.canvas.height) * s.h);
  }
  const m = Math.min(w, h) * 0.2;
  ctx.strokeStyle = p.light;
  ctx.lineWidth = 2;
  ctx.lineJoin = 'miter';
  ctx.beginPath();
  for (const [cx, cy, dx, dy] of [[L + 2, T + 2, 1, 1], [L + w - 2, T + 2, -1, 1], [L + w - 2, T + h - 2, -1, -1], [L + 2, T + h - 2, 1, -1]]) {
    ctx.moveTo(cx + dx * m, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + dy * m);
  }
  ctx.stroke();
  const glow = busy ? 0.75 + 0.25 * Math.sin(now / 90) : 0.3;
  ctx.globalAlpha = 0.35 * glow;
  ctx.fillStyle = p.light;
  ctx.fillRect(L + 1, seam - 4, w - 2, 8);
  ctx.globalAlpha = glow;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(L + 1, seam - 0.9, w - 2, 1.8);
  ctx.globalAlpha = 1;
}

/** A small clamp across the shared edge wherever one neighbour is helping another. */
function drawCouplings(ctx, world, v) {
  const lines = {};
  const shells = [];
  for (const b of world.buildings) {
    if (!b.links?.length || !seen(v, b.x, b.y, 90, 90)) continue;
    for (const l of b.links) {
      const o = world.byId.get(l.id);
      if (!o) continue;
      // The middle of the edge they share.
      const x0 = Math.max(b.tx, o.tx), x1 = Math.min(b.tx + b.w, o.tx + o.w);
      const y0 = Math.max(b.ty, o.ty), y1 = Math.min(b.ty + b.h, o.ty + o.h);
      const x = ((x0 + x1) / 2) * TILE, y = ((y0 + y1) / 2) * TILE;
      const across = x1 > x0; // sharing a top or bottom edge: the clamp runs up and down
      const a = across ? 3.5 : 6.5, c = across ? 6.5 : 3.5;
      shells.push(x - a, y - c, a * 2, c * 2);
      (lines[ruleColor(l.rule)] ??= []).push(x - a + 1.7, y - c + 1.7, (a - 1.7) * 2, (c - 1.7) * 2);
    }
  }
  const fill = (list, colour) => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    for (let i = 0; i < list.length; i += 4) ctx.rect(list[i], list[i + 1], list[i + 2], list[i + 3]);
    ctx.fill();
  };
  fill(shells, '#15181d');
  for (const colour in lines) fill(lines[colour], colour);
}

/**
 * Every building in view. icons: zoomed too far out for detail. fx draws the
 * soot of damage. Returns nothing; bars and overlays come later, over the units.
 */
export function drawBuildings(ctx, world, v, now, { icons, dpr, fx, selected, hover, team }) {
  const px = dpr / v.z;
  const list = world.buildings.filter((b) => seen(v, b.x, b.y, (b.w * TILE) / 2 + 20, (b.h * TILE) / 2 + 20));
  if (icons) {
    for (const b of list) {
      const p = palettes[b.team];
      ctx.globalAlpha = b.built < 1 ? 0.55 : 1;
      drawBuildingIcon(ctx, b.type, b.x, b.y, b.w * TILE, b.h * TILE, px, p);
    }
    ctx.globalAlpha = 1;
  } else {
    const busySites = new Set();
    for (const u of world.entities) if (u.building) busySites.add(u.building);
    const a = {};
    for (const b of list) {
      const def = BUILDING_DEFS[b.type], p = palettes[b.team], w = b.w * TILE, h = b.h * TILE;
      const s = sprite(b.type, p, w, h, v.z);
      if (b.built < 1) {
        drawSite(ctx, b, def, p, s, w, h, busySites.has(b.id), now);
      } else {
        ctx.drawImage(s.canvas, b.x - s.w / 2, b.y - s.h / 2, s.w, s.h);
        const econ = world.econ?.[b.team], making = b.queue?.[0];
        a.t = now + b.id * 977; // so they don't all turn in step
        a.fill = def.role === 'battery' ? share(econ?.power, econ?.powerMax) : share(econ?.alloy, econ?.alloyMax);
        a.unit = making;
        a.radius = making ? UNIT_DEFS[making].radius : 0;
        a.progress = b.progress ?? 0;
        a.work = def.builds?.length ? !!b.working : true;
        ctx.setTransform(v.z, 0, 0, v.z, v.ox + b.x * v.z, v.oy + b.y * v.z);
        BUILDING_SHAPES[b.type].live(ctx, p, a);
        ctx.setTransform(v.z, 0, 0, v.z, v.ox, v.oy);
        ctx.globalAlpha = 1;
      }
      const hurt = 1 - soundness(b);
      if (hurt > 0.15) fx.drawSoot(ctx, b, w, h, hurt);
    }
    drawCouplings(ctx, world, v);
  }
  for (const b of list) {
    if (selected?.has(b.id)) corners(ctx, b, GOOD, px, 2.4 * px);
    else if (hover === b.id) corners(ctx, b, b.team === team ? '#ffffff' : BAD, px, 2.4 * px);
  }
}

const share = (have, room) => (room > 0 ? have / room : 0);

/** Corner brackets round a footprint: selected, or under the pointer. */
function corners(ctx, b, colour, px, width) {
  const [hw, hh] = halves(b), g = Math.max(3, 3 * px), m = Math.min(hw, hh) * 0.55;
  ctx.lineJoin = 'miter';
  ctx.beginPath();
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const x = b.x + sx * (hw + g), y = b.y + sy * (hh + g);
    ctx.moveTo(x - sx * m, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y - sy * m);
  }
  for (const [w, c] of [[width * 1.9, 'rgba(0,0,0,0.5)'], [width, colour]]) {
    ctx.lineWidth = w;
    ctx.strokeStyle = c;
    ctx.stroke();
  }
}

/** From each builder at work, a beam that sweeps along the seam it's adding to. */
export function drawBeams(ctx, world, v, alpha, now, dpr) {
  const px = dpr / v.z;
  let any = false;
  for (const u of world.entities) {
    const b = u.building ? world.byId.get(u.building) : null;
    if (!b || !b.w || !seen(v, (u.x + b.x) / 2, (u.y + b.y) / 2, 260, 260)) continue;
    if (!any) {
      any = true;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
    }
    const [hw, hh] = halves(b), p = palettes[u.team], t = now + u.id * 531;
    const reach = UNIT_DEFS[u.type].radius * 0.95, a = u.turret * RAD_PER_ANGLE;
    const x0 = u.prevX + (u.x - u.prevX) * alpha + Math.cos(a) * reach, y0 = u.prevY + (u.y - u.prevY) * alpha + Math.sin(a) * reach;
    const y1 = b.y + hh - Math.min(1, b.built) * hh * 2;
    const at = [Math.sin(t / 310), Math.sin(t / 310 + 2.4)].map((k) => b.x + k * hw * 0.86);
    ctx.globalAlpha = 0.13;
    ctx.fillStyle = p.light;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(b.x - hw * 0.9, y1);
    ctx.lineTo(b.x + hw * 0.9, y1);
    ctx.closePath();
    ctx.fill();
    for (const x1 of at) {
      const line = (width, colour, strength) => {
        ctx.globalAlpha = strength;
        ctx.lineWidth = width;
        ctx.strokeStyle = colour;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      };
      line(Math.max(3.4, 3 * px), p.base, 0.55);
      line(Math.max(1.1, px), '#ffffff', 0.8 + 0.2 * Math.sin(t / 40));
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = '#ffd98a';
      ctx.lineWidth = Math.max(1, px);
      ctx.beginPath();
      for (let k = 0; k < 4; k++) { // sparks, each on its own short loop
        const f = (t / 260 + k * 0.27) % 1, dir = k * 1.9 + Math.floor(t / 260 + k * 0.27) * 2.4;
        const d = 3 + 13 * f, c = Math.cos(dir), q = Math.sin(dir);
        ctx.moveTo(x1 + c * d, y1 + q * d);
        ctx.lineTo(x1 + c * (d + 3.5 * (1 - f)), y1 + q * (d + 3.5 * (1 - f)));
      }
      ctx.stroke();
      ctx.fillStyle = '#fff6df';
      ctx.beginPath();
      ctx.arc(x1, y1, 2.2, 0, TAU);
      ctx.fill();
    }
  }
  if (any) ctx.restore();
}

/** Health when hurt or selected; how far along, for a site or whatever a factory is making. */
export function buildingBars(world, v, d, selected, bar) {
  for (const b of world.buildings) {
    const on = selected?.has(b.id), whole = soundness(b), site = b.built < 1, making = !site && b.queue?.length > 0;
    if (!on && whole > 0.995 && !site && !making) continue;
    const [hw, hh] = halves(b);
    if (!seen(v, b.x, b.y, hw + 20, hh + 30)) continue;
    const w = Math.max(hw * 1.5, 16 * d), x = b.x - w / 2;
    let y = b.y - hh - 6 * d;
    const row = (colour, k, h) => {
      bar(colour, x, y - h, w, k, h);
      y -= h + 2 * d;
    };
    if (site) row(world.econ && stalled(world, b.team) ? '#c98a4a' : '#e8f1ff', b.built, 3 * d);
    if (making) row(b.working ? '#ffd98a' : '#8b7a55', b.progress ?? 0, 3 * d);
    if (on || whole <= 0.995) row(whole > 0.6 ? '#6fe07f' : whole > 0.3 ? '#f2c14e' : '#f0563f', whole, 3 * d);
  }
}

function stalled(world, team) {
  const e = world.econ[team];
  return e.alloyShare < 0.999 || e.powerShare < 0.999;
}

// --- overlays: placing, links, rally points ---

/** Text on a dark tag, in screen pixels, shuffled up or down until it's clear of the others in `taken`. */
function tag(ctx, v, dpr, x, y, text, colour, taken) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = `600 ${Math.round(12 * dpr)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(text).width + 12 * dpr, h = 18 * dpr;
  const W = ctx.canvas.width, H = ctx.canvas.height;
  const cx = Math.min(W - w / 2 - 4, Math.max(w / 2 + 4, v.ox + x * v.z));
  let cy = Math.min(H - h, Math.max(h, v.oy + y * v.z));
  const clash = (at) => taken.some((t) => Math.abs(t.x - cx) < (t.w + w) / 2 && Math.abs(t.y - at) < (t.h + h) / 2);
  for (const k of [0, -1, 1, -2, 2, -3, 3, -4, 4]) {
    if (clash(cy + k * (h + 2 * dpr))) continue;
    cy += k * (h + 2 * dpr);
    break;
  }
  taken.push({ x: cx, y: cy, w, h });
  ctx.fillStyle = 'rgba(8,11,16,0.86)';
  ctx.beginPath();
  ctx.roundRect(cx - w / 2, cy - h / 2, w, h, 4 * dpr);
  ctx.fill();
  ctx.lineWidth = dpr;
  ctx.strokeStyle = colour;
  ctx.globalAlpha = 0.55;
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = colour;
  ctx.fillText(text, cx, cy + 0.5 * dpr);
  ctx.setTransform(v.z, 0, 0, v.z, v.ox, v.oy);
}

/** From the building that helps to the one it helps, with an arrowhead at the far end. */
function helpLine(ctx, from, to, colour, px, now) {
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
  const line = (width, c, dash) => {
    ctx.setLineDash(dash);
    ctx.lineDashOffset = -now / 45 * px;
    ctx.strokeStyle = c;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x - ux * 7 * px, to.y - uy * 7 * px);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  ctx.lineCap = 'round';
  line(5 * px, 'rgba(8,11,16,0.6)', []);
  line(2.4 * px, colour, [7 * px, 5 * px]);
  ctx.fillStyle = colour;
  ctx.strokeStyle = 'rgba(8,11,16,0.8)';
  ctx.lineWidth = 1.2 * px;
  ctx.beginPath();
  ctx.moveTo(to.x, to.y);
  ctx.lineTo(to.x - (ux * 12 - uy * 6) * px, to.y - (uy * 12 + ux * 6) * px);
  ctx.lineTo(to.x - (ux * 12 + uy * 6) * px, to.y - (uy * 12 - ux * 6) * px);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
  ctx.beginPath();
  ctx.arc(from.x, from.y, 3.2 * px, 0, TAU);
  ctx.stroke();
  ctx.fill();
}

/** What a rule gives, in words: "10% less Power". */
export const ruleText = (key, step = RULES[key]?.step ?? 0) => `${+(step * 100).toFixed(1)}% ${RULES[key]?.label ?? ''}`;

/** Where a line from one building to another should end: just inside, on the near side. */
function justInside(b, from) {
  const hw = Math.max(4, (b.w * TILE) / 2 - 13), hh = Math.max(4, (b.h * TILE) / 2 - 13);
  return { x: Math.min(b.x + hw, Math.max(b.x - hw, from.x)), y: Math.min(b.y + hh, Math.max(b.y - hh, from.y)) };
}

/** Links as [{ giver, taker, at, rule, step }]: a line for each, and the amount written over `at`. */
function drawHelp(ctx, v, links, now, dpr, taken) {
  const px = dpr / v.z;
  for (const l of links) helpLine(ctx, l.giver, justInside(l.taker, l.giver), ruleColor(l.rule), px, now);
  for (const l of links) tag(ctx, v, dpr, l.at.x, l.at.y - 13 * px, ruleText(l.rule, l.step), ruleColor(l.rule), taken);
}

/** The selected buildings' links, both ways, and factories' rally points. */
export function drawSelectedLinks(ctx, world, v, selected, now, dpr) {
  if (!selected?.size) return;
  const px = dpr / v.z, links = [], flags = [];
  for (const b of world.buildings) {
    const on = selected.has(b.id);
    if (on && b.rally && BUILDING_DEFS[b.type].builds?.length) flags.push(b);
    for (const l of b.links ?? []) {
      const giver = world.byId.get(l.id);
      if (giver && (on || selected.has(l.id))) links.push({ giver, taker: b, at: on ? giver : b, rule: l.rule });
    }
  }
  for (const b of flags) {
    const [, hh] = halves(b), { x, y } = b.rally;
    ctx.strokeStyle = RALLY;
    ctx.globalAlpha = 0.6;
    ctx.lineWidth = 1.5 * px;
    ctx.setLineDash([6 * px, 5 * px]);
    ctx.beginPath();
    ctx.moveTo(b.x, b.y + hh);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2 * px; // a pennant on a short pole
    ctx.strokeStyle = '#e8f1ff';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y - 20 * px);
    ctx.stroke();
    ctx.fillStyle = RALLY;
    ctx.beginPath();
    ctx.moveTo(x + px, y - 20 * px);
    ctx.lineTo(x + 14 * px, y - 15.5 * px);
    ctx.lineTo(x + px, y - 11 * px);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(x, y, 4 * px, 2.2 * px, 0, 0, TAU);
    ctx.stroke();
  }
  drawHelp(ctx, v, links, now, dpr, []);
}

/** Buildings ordered but not begun: faint outlines, so a queue of them can be seen and planned round. */
export function drawPlans(ctx, plans, v, team, dpr) {
  const px = dpr / v.z;
  for (const o of plans) {
    const def = BUILDING_DEFS[o.building], w = def.w * TILE, h = def.h * TILE;
    const x = o.tx * TILE + w / 2, y = o.ty * TILE + h / 2;
    if (!seen(v, x, y, w, h)) continue;
    const s = sprite(o.building, palettes[team], w, h, v.z);
    ctx.globalAlpha = 0.34;
    ctx.drawImage(s.canvas, x - s.w / 2, y - s.h / 2, s.w, s.h);
    ctx.globalAlpha = 0.7;
    ctx.strokeStyle = palettes[team].light;
    ctx.lineWidth = 1.4 * px;
    ctx.setLineDash([5 * px, 4 * px]);
    ctx.strokeRect(x - w / 2 + 1, y - h / 2 + 1, w - 2, h - 2);
    ctx.setLineDash([]);
  }
  ctx.globalAlpha = 1;
}

/**
 * The building waiting to be placed: { type, tx, ty, ok, why, tiles, strip, links }, as
 * ui/placing.js works it out. links are world.neighbourPreview's.
 */
export function drawGhost(ctx, world, v, ghost, team, now, dpr) {
  const px = dpr / v.z, def = BUILDING_DEFS[ghost.type];
  const w = def.w * TILE, h = def.h * TILE, L = ghost.tx * TILE, T = ghost.ty * TILE;
  const me = { x: L + w / 2, y: T + h / 2, w: def.w, h: def.h };
  // The grid nearby, so it's clear what it will line up with.
  ctx.strokeStyle = 'rgba(255,255,255,0.13)';
  ctx.lineWidth = px;
  ctx.beginPath();
  for (let k = -3; k <= def.w + 3; k++) { ctx.moveTo(L + k * TILE, T - 3 * TILE); ctx.lineTo(L + k * TILE, T + h + 3 * TILE); }
  for (let k = -3; k <= def.h + 3; k++) { ctx.moveTo(L - 3 * TILE, T + k * TILE); ctx.lineTo(L + w + 3 * TILE, T + k * TILE); }
  ctx.stroke();

  if (def.exit) {
    const e = def.exit, x0 = L + e.dx * TILE, y0 = T + e.dy * TILE;
    const shut = ghost.strip.some((clear) => !clear);
    ghost.strip.forEach((clear, k) => {
      if (clear) return;
      ctx.fillStyle = 'rgba(255,60,45,0.42)';
      ctx.fillRect(x0 + (k % e.w) * TILE + 1, y0 + Math.floor(k / e.w) * TILE + 1, TILE - 2, TILE - 2);
    });
    exitStrip(ctx, x0, y0, e.w * TILE, e.h * TILE, shut ? BAD : GOOD, 0.6);
  }
  const s = sprite(ghost.type, palettes[team], w, h, v.z);
  ctx.globalAlpha = 0.62;
  ctx.drawImage(s.canvas, me.x - s.w / 2, me.y - s.h / 2, s.w, s.h);
  ctx.globalAlpha = 1;
  for (let k = 0; k < ghost.tiles.length; k++) {
    const x = L + (k % def.w) * TILE, y = T + Math.floor(k / def.w) * TILE, fine = ghost.tiles[k];
    ctx.fillStyle = fine ? 'rgba(90,255,140,0.24)' : 'rgba(255,60,45,0.5)';
    ctx.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);
    ctx.strokeStyle = fine ? 'rgba(125,255,154,0.65)' : 'rgba(255,120,105,0.95)';
    ctx.lineWidth = 1.2 * px;
    ctx.strokeRect(x + 1.5, y + 1.5, TILE - 3, TILE - 3);
    if (!fine) { // crossed out as well, for anyone who can't tell red from green
      ctx.beginPath();
      ctx.moveTo(x + 9, y + 9);
      ctx.lineTo(x + TILE - 9, y + TILE - 9);
      ctx.moveTo(x + TILE - 9, y + 9);
      ctx.lineTo(x + 9, y + TILE - 9);
      ctx.stroke();
    }
  }
  ctx.strokeStyle = ghost.ok ? GOOD : BAD;
  ctx.lineWidth = 2 * px;
  ctx.strokeRect(L, T, w, h);

  const taken = [];
  if (ghost.why) tag(ctx, v, dpr, me.x, T - 14 * px, ghost.why, '#ff9a8e', taken);
  if (!ghost.ok) return;
  const links = [];
  for (const l of ghost.links) {
    const o = world.byId.get(l.id);
    if (o) links.push({ giver: l.from === 'new' ? me : o, taker: l.to === 'new' ? me : o, at: o, rule: l.rule, step: l.step });
  }
  drawHelp(ctx, v, links, now, dpr, taken);
}
