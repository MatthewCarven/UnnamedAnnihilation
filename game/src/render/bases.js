// Bases on the map: buildings finished and unfinished, the couplings between
// neighbours, guns' turning tops, builders' beams, and the overlays for placing and
// selecting. The
// artwork itself is in buildings.js. Reads the world, never changes it.
//
// v is the view: { x0, y0, x1, y1 } in world units, z device pixels per world
// unit, ox and oy the world's origin on the canvas in device pixels.

import { TILE } from '../sim/constants.js';
import { BUILDING_DEFS, NEIGHBOUR_RULES, RECLAIM_RATE, UNIT_DEFS } from '../sim/defs.js';
import { RAD_PER_ANGLE, angleDiff } from '../sim/fmath.js';
import { siteHealth } from '../sim/construction.js';
import {
  ALLOY_COLOR, POWER_COLOR, BUILDING_SHAPES, buildingPalette, drawBuildingIcon, sprite,
} from './buildings.js';

const TAU = Math.PI * 2;
const GOOD = '#7dff9a', BAD = '#ff5b4d', RALLY = '#9fd0ff';
/** What a builder is doing, or would do, for something: the colour it's shown in. */
export const TASK_COLORS = { build: '#e8f1ff', repair: '#74f09a', assist: '#ffd98a', reclaim: '#c6ee5a', salvage: '#cdb6ff' };
const TASK_WORDS = { build: 'Help build', repair: 'Repair', assist: 'Help make units', far: 'Out of range' };
const FAR = '#b8c4d2';
const RANGE = 'rgba(255,255,255,0.3)';
/** Rings: how far a radar reaches, how far a jammer, and how far a dome. */
export const RADAR_COLOR = 'rgba(127,212,255,0.75)', JAM_COLOR = 'rgba(208,168,255,0.75)', DOME_COLOR = 'rgba(168,236,255,0.8)', COVER_COLOR = 'rgba(140,255,205,0.75)';
const WALL_SKIN = [['rgba(10,12,16,0.9)', 16.6, 0], ['#515a65', 14, 0], ['rgba(255,255,255,0.2)', 2.4, -4.6], ['rgba(0,0,0,0.22)', 2.6, 4.8]];
const RULES = Object.fromEntries(NEIGHBOUR_RULES.map((r) => [r.key, r]));
/** A rule's bonus is about Power or Alloy: that's the colour it's shown in. */
const ruleColor = (key) => (/power/i.test(RULES[key]?.label ?? key) ? POWER_COLOR : ALLOY_COLOR);

let palettes = [];
export function setTeams(colors) {
  palettes = colors.map(buildingPalette);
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

/**
 * Solid wall between Barricades of one side that touch, corners included: a unit
 * can't slip through those either, and it has to look that way. Under the blocks.
 */
function drawWalls(ctx, world, list, px) {
  const walls = [[], []];
  for (const b of list) {
    if (BUILDING_DEFS[b.type].role !== 'wall' || b.built < 1) continue;
    for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [-1, 1]]) { // half the ways round: each pair once
      const o = world.byId.get(world.plots.at(b.tx + dx, b.ty + dy));
      if (o && o.team === b.team && o.built >= 1 && BUILDING_DEFS[o.type].role === 'wall') (walls[b.team] ??= []).push(b, o);
    }
  }
  ctx.lineCap = 'butt';
  for (const pairs of walls) {
    if (!pairs?.length) continue;
    for (const [colour, width, off] of WALL_SKIN) {
      if (off && px > 1.6) continue; // too small to see
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (let i = 0; i < pairs.length; i += 2) {
        const a = pairs[i], b = pairs[i + 1], len = Math.hypot(b.x - a.x, b.y - a.y);
        let nx = (a.y - b.y) / len, ny = (b.x - a.x) / len; // across the wall, away from the light
        if (nx + ny < -1e-9 || (Math.abs(nx + ny) < 1e-9 && ny < 0)) {
          nx = -nx;
          ny = -ny;
        }
        ctx.moveTo(a.x + nx * off, a.y + ny * off);
        ctx.lineTo(b.x + nx * off, b.y + ny * off);
      }
      ctx.stroke();
    }
  }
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
export function drawBuildings(ctx, world, v, alpha, now, { icons, dpr, fx, selected, hover, team }) {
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
    const a = {}, gun = { kick: 0, phase: 0, hot: 0 };
    drawWalls(ctx, world, list, px);
    for (const b of list) {
      const def = BUILDING_DEFS[b.type], p = palettes[b.team], w = b.w * TILE, h = b.h * TILE;
      const s = sprite(b.type, p, w, h, v.z, b.built < 1 ? 'whole' : 'body');
      if (b.built < 1) {
        drawSite(ctx, b, def, p, s, w, h, busySites.has(b.id), now);
      } else {
        ctx.drawImage(s.canvas, b.x - s.w / 2, b.y - s.h / 2, s.w, s.h);
        const econ = world.econ?.[b.team], making = b.queue?.[0];
        a.t = now + b.id * 977; // so they don't all turn in step
        a.fill = def.role === 'battery' ? share(econ?.power, econ?.powerMax) : share(econ?.alloy, econ?.alloyMax);
        a.unit = making;
        a.radius = UNIT_DEFS[making]?.radius ?? 0; // or it's a missile
        a.stock = b.stock ?? 0;
        a.progress = b.progress ?? 0;
        a.work = def.builds?.length || def.loads ? !!b.working : def.role === 'tap' ? paying(world, b) : def.turns ? !b.off && econ?.synthOut > 0 : true;
        a.fills = def.stores.isotope ? [a.fill, share(econ?.power, econ?.powerMax), share(econ?.isotope, econ?.isotopeMax)] : null;
        a.turn = def.wind ? fx.rotor(b.id, alpha) : 0;
        a.charge = def.shield ? b.shield / def.shield.strength : loaded(b, def.weapon);
        a.domed = !!b.domed;
        a.on = !(econ?.blackout > 0); // is there Power for a radar?
        ctx.setTransform(v.z, 0, 0, v.z, v.ox + b.x * v.z, v.oy + b.y * v.z);
        BUILDING_SHAPES[b.type].live(ctx, p, a);
        if (def.weapon) {
          const from = b.prevTurret ?? 0, at = (from + angleDiff(from, b.turret ?? 0) * alpha) * RAD_PER_ANGLE;
          const c = Math.cos(at) * v.z, q = Math.sin(at) * v.z;
          ctx.setTransform(c, q, -q, c, v.ox + b.x * v.z, v.oy + b.y * v.z);
          gun.kick = def.weapon.rotary ? 0 : fx.recoil(b.id, now, def.weapon.reload);
          gun.phase = fx.barrelPhase(b.id, alpha);
          gun.hot = b.heat ?? 0;
          BUILDING_SHAPES[b.type].top(ctx, p, gun);
        }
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
    else if (hover?.id === b.id) corners(ctx, b, hover.kind === 'far' ? FAR : TASK_COLORS[hover.kind] ?? BAD, px, 2.4 * px);
  }
}

/** How nearly a gun is loaded, 0..1. Rotaries and things that aren't guns always are. */
export const loaded = (x, weapon) => (weapon && !weapon.rotary ? 1 - Math.max(0, Math.min(1, (x.cool ?? 0) / weapon.reloadT)) : 1);

/** Is a gun, on legs, wheels or concrete, going without some of the Power it's asking for? */
export function starved(world, x, weapon, special = null) {
  if ((world.econ[x.team].gunShare ?? 1) > 0.995 || (x.built ?? 1) < 1) return false;
  if (special?.power && x.charge > 0) return true;
  return !!weapon?.power && (weapon.rotary ? x.spin > 0.05 && !x.vent : x.cool > 0);
}

const share = (have, room) => (room > 0 ? have / room : 0);

/** Is an Isotope Tap getting anything? Only while its side holds the vent, with nobody else about. */
const paying = (world, b) => {
  const under = world.plots.sourceUnder(BUILDING_DEFS[b.type], b.tx, b.ty), r = under && world.rifts.at(under);
  return !!r && r.holder === b.team && r.quiet;
};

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

/**
 * From each builder at work, a beam. Building: a fan that sweeps along the seam it's
 * adding to. Repairing: one soft green thread, with crosses rising off the damage.
 * Helping a factory: beads running down a thin line into it. Reclaiming: the wreck
 * in crumbs, sucked up a funnel to the builder. Salvaging: sparks where it's cut.
 */
export function drawBeams(ctx, world, v, alpha, now, dpr) {
  const px = dpr / v.z;
  const pace = [], crowd = new Map(); // wreck id -> how many are reclaiming it
  let any = false;
  for (const u of world.entities) if (u.wreck && u.task === 'reclaim') crowd.set(u.wreck, (crowd.get(u.wreck) ?? 0) + 1);
  for (const u of world.entities) {
    const k = u.wreck ? world.wreck(u.wreck) : null; // wreck ids are a count of their own
    const b = k ?? (u.building ? world.byId.get(u.building) : null);
    if (!b || !seen(v, (u.x + b.x) / 2, (u.y + b.y) / 2, 260, 260)) continue;
    if (!any) {
      any = true;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
    }
    const t = now + u.id * 531, reach = UNIT_DEFS[u.type].radius * (TIP[u.type] ?? 0.95), a = u.turret * RAD_PER_ANGLE;
    const from = {
      x: u.prevX + (u.x - u.prevX) * alpha + Math.cos(a) * reach,
      y: u.prevY + (u.y - u.prevY) * alpha + Math.sin(a) * reach,
    };
    if (k && u.task === 'salvage') stripSparks(ctx, from, k, t, px);
    else if (k) reclaimBeam(ctx, from, k, t, px, held(u, pace[u.team] ??= reclaimPace(world, u.team)), 1.5 / ((crowd.get(k.id) ?? 1) + 0.5));
    else if (u.task === 'repair') repairBeam(ctx, from, b, alpha, t, px);
    else if (u.task === 'assist') assistBeam(ctx, from, b, t, px);
    else if (b.kind === 'building') buildBeam(ctx, from, b, palettes[u.team], t, px);
  }
  if (any) ctx.restore();
}

/** How far out builders hold their tool, in radii. */
const TIP = { builderBot: 1.06, builderRover: 1.2, advancedBot: 1.24, advancedRover: 1.24 };

function stroke(ctx, x0, y0, x1, y1, width, colour, strength) {
  ctx.globalAlpha = strength;
  ctx.lineWidth = width;
  ctx.strokeStyle = colour;
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

function buildBeam(ctx, { x: x0, y: y0 }, b, p, t, px) {
  const [hw, hh] = halves(b);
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
    stroke(ctx, x0, y0, x1, y1, Math.max(3.4, 3 * px), p.base, 0.55);
    stroke(ctx, x0, y0, x1, y1, Math.max(1.1, px), '#ffffff', 0.8 + 0.2 * Math.sin(t / 40));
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

function repairBeam(ctx, from, b, alpha, t, px) {
  // On a unit, which may be moving, or somewhere about the building.
  const [hw, hh] = b.kind === 'building' ? halves(b) : [UNIT_DEFS[b.type].radius, UNIT_DEFS[b.type].radius];
  const bx = b.kind === 'unit' ? b.prevX + (b.x - b.prevX) * alpha : b.x, by = b.kind === 'unit' ? b.prevY + (b.y - b.prevY) * alpha : b.y;
  const x1 = bx + Math.sin(t / 530) * hw * 0.55, y1 = by + Math.sin(t / 410 + 1) * hh * 0.5;
  stroke(ctx, from.x, from.y, x1, y1, Math.max(5, 4 * px), '#1f8f55', 0.4 + 0.15 * Math.sin(t / 150));
  stroke(ctx, from.x, from.y, x1, y1, Math.max(1.3, px), '#c9ffdc', 0.85);
  ctx.strokeStyle = TASK_COLORS.repair;
  ctx.lineWidth = Math.max(1.8, 1.5 * px);
  for (let k = 0; k < 3; k++) {
    const f = (t / 1100 + k / 3) % 1, n = Math.floor(t / 1100 + k / 3);
    const x = bx + Math.sin(n * 2.4 + k * 2.1) * hw * 0.75, y = by + hh * 0.3 - f * (hh + 14), r = Math.max(2.6, 2.4 * px);
    ctx.globalAlpha = Math.min(1, 4 * f) * (1 - f);
    ctx.beginPath();
    ctx.moveTo(x - r, y);
    ctx.lineTo(x + r, y);
    ctx.moveTo(x, y - r);
    ctx.lineTo(x, y + r);
    ctx.stroke();
  }
}

function assistBeam(ctx, from, b, t, px) {
  const to = { x: b.x, y: b.y + (b.h > 3 ? -8 : 8) }; // the middle of the bay
  stroke(ctx, from.x, from.y, to.x, to.y, Math.max(1.2, px), '#b98c33', b.working ? 0.55 : 0.25);
  if (!b.working) return; // standing by
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.hypot(dx, dy) || 1, gap = 26;
  ctx.globalAlpha = 0.95;
  ctx.fillStyle = TASK_COLORS.assist;
  ctx.beginPath();
  for (let d = (t / 11) % gap; d < len; d += gap) {
    const x = from.x + (dx * d) / len, y = from.y + (dy * d) / len, r = Math.max(2.1, 1.8 * px);
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, TAU);
  }
  ctx.fill();
}

/**
 * How fast a side's reclaiming goes, 0 to 1 of full speed: with a full store, only as
 * fast as room comes. Builders clearing a site don't wait for that (see `held`).
 */
export function reclaimPace(world, team) {
  const e = world.econ[team];
  if (e.alloy < e.alloyMax - 0.5) return 1;
  let want = 0;
  for (const u of world.entities) if (u.team === team && u.task === 'reclaim') want += RECLAIM_RATE * UNIT_DEFS[u.type].workRate;
  return want ? Math.min(1, e.reclaimIn / want) : 1;
}

/** Is a builder standing by a wreck for want of room in the store? */
export const held = (u, pace) => pace < 0.5 && u.task === 'reclaim' && u.orders[0]?.kind === 'reclaim';

/** Crumbs of the wreck, breaking off all over it and speeding up as they near the builder. */
function reclaimBeam(ctx, from, k, t, px, waiting, share) {
  const [hw, hh] = k.kind === 'building' ? halves(k) : [UNIT_DEFS[k.type].radius, UNIT_DEFS[k.type].radius];
  const dx = k.x - from.x, dy = k.y - from.y, len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len, wide = Math.min(hw, hh) * 0.8;
  ctx.globalAlpha = share * (waiting ? 0.07 : 0.16 + 0.04 * Math.sin(t / 130));
  ctx.fillStyle = TASK_COLORS.reclaim;
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(k.x + nx * wide, k.y + ny * wide);
  ctx.lineTo(k.x - nx * wide, k.y - ny * wide);
  ctx.closePath();
  ctx.fill();
  if (waiting) return; // the store is full: standing by
  const n = 3 + Math.round((2 + (hw * hh) / 260) * share), pace = 420 + len * 5;
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const at = t / pace + i / n, f = at % 1, go = f * f, seed = Math.floor(at) * 7 + i * 3;
    const x0 = k.x + Math.sin(seed * 2.3) * hw * 0.75, y0 = k.y + Math.sin(seed * 3.7 + 1) * hh * 0.75;
    const x = x0 + (from.x - x0) * go, y = y0 + (from.y - y0) * go, s = Math.max(1.9 - 0.9 * f, 1.3 * px), a = seed + t / 160;
    const c = Math.cos(a) * s, q = Math.sin(a) * s;
    ctx.moveTo(x + c, y + q);
    ctx.lineTo(x - q, y + c);
    ctx.lineTo(x - c, y - q);
    ctx.lineTo(x + q, y - c);
    ctx.closePath();
  }
  ctx.fill();
  ctx.globalAlpha = 0.8;
  ctx.fillStyle = '#fbffe6';
  ctx.beginPath();
  ctx.arc(from.x, from.y, Math.max(1.8, 1.4 * px) * (1 + 0.25 * Math.sin(t / 60)), 0, TAU);
  ctx.fill();
}

/** A fighting unit cutting what it wants out of a wreck: short bright sparks, now here, now there. */
function stripSparks(ctx, from, k, t, px) {
  const r = k.kind === 'building' ? Math.min(...halves(k)) * 0.7 : UNIT_DEFS[k.type].radius * 0.7;
  const n = Math.floor(t / 420), x = k.x + Math.sin(n * 2.1) * r, y = k.y + Math.sin(n * 3.4 + 1) * r;
  ctx.globalAlpha = 0.9;
  ctx.strokeStyle = TASK_COLORS.salvage;
  ctx.lineWidth = Math.max(1.3, 1.2 * px);
  ctx.beginPath();
  for (let i = 0; i < 5; i++) {
    const at = t / 230 + i * 0.23, f = at % 1, dir = i * 1.9 + Math.floor(at) * 2.4, c = Math.cos(dir), q = Math.sin(dir), d = 2 + 11 * f;
    ctx.moveTo(x + c * d, y + q * d);
    ctx.lineTo(x + c * (d + 4 * (1 - f)), y + q * (d + 4 * (1 - f)));
  }
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x, y, Math.max(1.6, 1.4 * px) * (0.8 + 0.4 * Math.sin(t / 37)), 0, TAU);
  ctx.fill();
}

/** Health when hurt or selected; how far along, for a site or whatever a factory is making; a rotary gun's heat; how strong a dome is. */
export function buildingBars(world, v, d, selected, bar, heatBar) {
  for (const b of world.buildings) {
    const on = selected?.has(b.id), whole = soundness(b), site = b.built < 1, making = !site && b.queue?.length > 0;
    const rotary = !site && BUILDING_DEFS[b.type].weapon?.rotary && (on || b.heat > 0.01 || b.spin > 0.01);
    const { shield } = BUILDING_DEFS[b.type], dome = shield && !site && (on || b.shield < shield.strength);
    if (!on && whole > 0.995 && !site && !making && !rotary && !dome) continue;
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
    if (dome) row(b.domed ? '#8fe2ff' : '#d9b04a', b.shield / shield.strength, 3 * d);
    if (rotary) {
      heatBar(b, x, y - 2 * d, w);
      y -= 4 * d;
    }
    if (on || whole <= 0.995) row(whole > 0.6 ? '#6fe07f' : whole > 0.3 ? '#f2c14e' : '#f0563f', whole, 3 * d);
  }
}

function stalled(world, team) {
  const e = world.econ[team];
  return e.alloyShare < 0.999 || e.powerShare < 0.999;
}

/** How far selected guns, radars, jammers, domes and Parasols reach. */
export function drawReaches(ctx, world, selected, px) {
  const list = world.buildings.filter((b) => selected.has(b.id));
  const guns = list.filter((b) => BUILDING_DEFS[b.type].weapon);
  if (guns.length) rangeRings(ctx, guns.map((b) => [b.x, b.y, BUILDING_DEFS[b.type].weapon]), RANGE, px);
  watchRings(ctx, list, 1.3 * px);
}

/** Rings for radars, jammers, domes and Parasols among these: anything with a type and a place. */
function watchRings(ctx, list, px) {
  for (const [far, colour] of [[(d) => d.radar, RADAR_COLOR], [(d) => d.jams, JAM_COLOR], [(d) => d.shield?.radius, DOME_COLOR], [(d) => d.loads?.covers, COVER_COLOR]]) {
    const on = list.filter((b) => far(BUILDING_DEFS[b.type]));
    if (on.length) rangeRings(ctx, on.map((b) => [b.x, b.y, { range: far(BUILDING_DEFS[b.type]) }]), colour, px);
  }
}

function rangeRings(ctx, list, colour, px) {
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.3 * px;
  ctx.beginPath();
  for (const [x, y, wp] of list) {
    for (const r of [wp.range, wp.minRange]) {
      if (!r) continue;
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, TAU);
    }
  }
  ctx.stroke();
}

/** What selected turrets have been told to shoot: a line to it, and a sight on it; round a spot on the ground, as wide as the blast. told: (turret) => its order, or null. */
export function drawFireOrders(ctx, world, v, selected, told, colours, dpr) {
  const px = dpr / v.z, seenAt = new Set();
  for (const b of world.buildings) {
    const wp = selected?.has(b.id) && BUILDING_DEFS[b.type].weapon, order = wp && told(b);
    if (!order) continue;
    const foe = order.target ? world.byId.get(order.target) : null, { x, y } = foe ?? order;
    ctx.strokeStyle = colours[foe ? 'attack' : 'bombard'];
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1.5 * px;
    ctx.setLineDash([6 * px, 5 * px]);
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.setLineDash([]);
    const spot = `${x} ${y}`;
    if (seenAt.has(spot)) continue; // one sight will do for a whole battery
    seenAt.add(spot);
    const half = foe ? (foe.kind === 'building' ? Math.max(...halves(foe)) : UNIT_DEFS[foe.type].radius) + 5 * px : wp.splash, r = Math.max(half, 11 * px);
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 1.8 * px;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.moveTo(x + dx * (r - 5 * px), y + dy * (r - 5 * px));
      ctx.lineTo(x + dx * (r + 6 * px), y + dy * (r + 6 * px));
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** Say what a right-click would do, over whatever the pointer is on. */
export function drawHoverTag(ctx, world, v, hover, dpr) {
  const o = TASK_WORDS[hover.kind] && world.byId.get(hover.id);
  if (!o) return;
  const up = o.kind === 'building' ? (o.h * TILE) / 2 : UNIT_DEFS[o.type].radius;
  tag(ctx, v, dpr, o.x, o.y - up - (34 * dpr) / v.z, TASK_WORDS[hover.kind], TASK_COLORS[hover.kind] ?? FAR, []);
}

// --- overlays: placing, links, rally points ---

/** Text (or a list of lines) on a dark tag, in screen pixels, shuffled up or down until it's clear of the others in `taken`, and to the left of the panel (`v.panel`). */
export function tag(ctx, v, dpr, x, y, text, colour, taken) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = `600 ${Math.round(12 * dpr)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = Array.isArray(text) ? text : [text], row = 16 * dpr;
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 12 * dpr, h = 2 * dpr + row * lines.length;
  const H = ctx.canvas.height;
  let cy = Math.min(H - h / 2 - 9 * dpr, Math.max(h / 2 + 9 * dpr, v.oy + y * v.z));
  const W = v.panel && cy - h / 2 < v.panel.bottom * dpr ? v.panel.left * dpr : ctx.canvas.width;
  const cx = Math.min(W - w / 2 - 4, Math.max(w / 2 + 4, v.ox + x * v.z));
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
  lines.forEach((l, i) => ctx.fillText(l, cx, cy + (i - (lines.length - 1) / 2) * row + 0.5 * dpr));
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
    const s = sprite(o.building, palettes[team], w, h, v.z, 'whole');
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

/** One tile of something being placed, green or red. */
function tile(ctx, x, y, fine, px) {
  ctx.fillStyle = fine ? 'rgba(90,255,140,0.24)' : 'rgba(255,60,45,0.5)';
  ctx.fillRect(x + 1, y + 1, TILE - 2, TILE - 2);
  ctx.strokeStyle = fine ? 'rgba(125,255,154,0.65)' : 'rgba(255,120,105,0.95)';
  ctx.lineWidth = 1.2 * px;
  ctx.strokeRect(x + 1.5, y + 1.5, TILE - 3, TILE - 3);
  if (fine) return;
  ctx.beginPath(); // crossed out as well, for anyone who can't tell red from green
  ctx.moveTo(x + 9, y + 9);
  ctx.lineTo(x + TILE - 9, y + TILE - 9);
  ctx.moveTo(x + TILE - 9, y + 9);
  ctx.lineTo(x + 9, y + TILE - 9);
  ctx.stroke();
}

/** A line of Barricades being drawn: { type, tiles: [{ tx, ty, ok }], good, text }, as ui/placing.js works it out. */
export function drawLine(ctx, v, line, team, dpr) {
  const px = dpr / v.z, s = sprite(line.type, palettes[team], TILE, TILE, v.z, 'whole');
  for (const t of line.tiles) {
    const x = t.tx * TILE, y = t.ty * TILE;
    if (!seen(v, x, y, TILE, TILE)) continue;
    ctx.globalAlpha = t.ok ? 0.75 : 0.35;
    ctx.drawImage(s.canvas, x + TILE / 2 - s.w / 2, y + TILE / 2 - s.h / 2, s.w, s.h);
    ctx.globalAlpha = 1;
    tile(ctx, x, y, t.ok, px);
  }
  const end = line.tiles[line.tiles.length - 1];
  tag(ctx, v, dpr, (end.tx + 0.5) * TILE, end.ty * TILE - 16 * px, line.text, line.good ? GOOD : '#ff9a8e', []);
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
  if (def.weapon) {
    // Its own reach, over the reach of the guns already there, to show what's covered.
    const mine = world.buildings.filter((b) => b.team === team && BUILDING_DEFS[b.type].weapon);
    rangeRings(ctx, mine.map((b) => [b.x, b.y, BUILDING_DEFS[b.type].weapon]), 'rgba(255,255,255,0.14)', px);
    ctx.fillStyle = 'rgba(255,255,255,0.045)';
    ctx.beginPath();
    ctx.arc(me.x, me.y, def.weapon.range, 0, TAU);
    ctx.fill();
    rangeRings(ctx, [[me.x, me.y, def.weapon]], ghost.ok ? 'rgba(190,255,205,0.7)' : 'rgba(255,160,145,0.6)', 1.3 * px);
  }
  if (def.radar || def.jams || def.shield || def.loads?.covers) {
    const others = world.buildings.filter((b) => b.team === team && BUILDING_DEFS[b.type].role === def.role);
    ctx.globalAlpha = 0.35;
    watchRings(ctx, others, px);
    ctx.globalAlpha = 1;
    watchRings(ctx, [{ type: ghost.type, x: me.x, y: me.y }], 1.5 * px);
  }
  const s = sprite(ghost.type, palettes[team], w, h, v.z, 'whole');
  ctx.globalAlpha = 0.62;
  ctx.drawImage(s.canvas, me.x - s.w / 2, me.y - s.h / 2, s.w, s.h);
  ctx.globalAlpha = 1;
  for (let k = 0; k < ghost.tiles.length; k++) tile(ctx, L + (k % def.w) * TILE, T + Math.floor(k / def.w) * TILE, ghost.tiles[k], px);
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
