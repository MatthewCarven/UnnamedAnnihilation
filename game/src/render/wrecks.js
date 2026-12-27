// Wrecks and rubble on the map, and the overlays for taking them apart: the circle
// being drawn round some, the one under the pointer, the ones a building would clear.
// Reads the world, never changes it.
//
// A long game leaves hundreds, so they're baked twice over. First hull and turret,
// apart, since each lies at its own angle, for every type, team and stage of being
// reclaimed; then the whole lot of them, where they lie, on pieces of the map. As in
// bases.js, v is the view and sizes in px are screen pixels in world units.

import { TILE } from '../sim/constants.js';
import { BUILDING_DEFS, UNIT_DEFS, UNIT_TYPES } from '../sim/defs.js';
import { RAD_PER_ANGLE } from '../sim/fmath.js';
import { hash2i } from '../sim/rng.js';
import { TASK_COLORS, tag } from './bases.js';
import { buildingWreckPalette, sprite } from './buildings.js';
import { UNIT_SHAPES, wreckPalette } from './units.js';

const TAU = Math.PI * 2;
const NO_USE = '#ff9a8e';
const STAGES = 6;              // steps a wreck goes down in as it's reclaimed
const REACH = 1.6;             // how far from a unit's middle its artwork goes, in radii
const DIM = 0.3;               // for wrecks that don't count, while choosing among them
const REPAINT = 200;           // those that do are painted again at full strength, up to this many; past that the rings must do
const COLD = { kick: 0, phase: 0, hot: 0 };
const TYPE_NO = Object.fromEntries(UNIT_TYPES.map((t, i) => [t, i]));

let palettes = [], rubblePalettes = [];
export function setTeams(colors) {
  palettes = colors.map(wreckPalette);
  rubblePalettes = colors.map(buildingWreckPalette);
}

/** How much of a wreck there is to draw: STAGES when it's whole, 1 when there's hardly any left. */
const stageOf = (k) => (k.full > 0 ? Math.min(STAGES, Math.max(1, Math.ceil((k.alloy / k.full) * STAGES))) : STAGES);

// --- baking ---

const baked = [];              // by scale, then by part: see `part`

const rnd = (n, m) => hash2i(n, m, 6131) / 4294967296;

function jagged(g, x, y, r, seed) {
  g.beginPath();
  for (let n = 0; n < 9; n++) {
    const a = (n / 9) * TAU, d = r * (0.72 + 0.5 * rnd(seed, n));
    g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  g.closePath();
}

/** Bites out of what's been drawn, from the rim inwards. gone is how much of it has been taken, 0 to 1. */
function gnaw(g, r, gone, seed) {
  for (let i = 0; i < 9; i++) {
    const t = gone - i * 0.055;
    if (t <= 0) break;
    const a = seed * 1.7 + i * 2.4, d = r * (1.12 - 0.42 * gone);
    jagged(g, Math.cos(a) * d, Math.sin(a) * d, r * (0.2 + 0.66 * t), seed * 31 + i);
    g.globalCompositeOperation = 'destination-out';
    g.fill();
    g.globalCompositeOperation = 'source-atop'; // the cut edge is bright metal
    g.lineWidth = 1.3;
    g.strokeStyle = 'rgba(214,220,226,0.5)';
    g.stroke();
  }
  g.globalCompositeOperation = 'source-over';
}

/** What stays on the ground where some of a wreck has gone: a stain and a few chips. */
function litter(g, r, gone, p, seed) {
  g.globalCompositeOperation = 'destination-over';
  for (let i = 0; i < 7; i++) {
    const a = rnd(seed, i + 40) * TAU, d = r * 0.95 * Math.sqrt(rnd(seed, i + 50)), s = r * (0.07 + 0.08 * rnd(seed, i + 60));
    jagged(g, Math.cos(a) * d, Math.sin(a) * d, s, seed + i);
    g.fillStyle = [p.light, p.pale, p.dark][i % 3];
    g.fill();
  }
  const stain = g.createRadialGradient(0, 0, r * 0.1, 0, 0, r * 1.15);
  stain.addColorStop(0, `rgba(18,16,15,${0.3 + 0.25 * gone})`);
  stain.addColorStop(1, 'rgba(18,16,15,0)');
  g.fillStyle = stain;
  g.fillRect(-r * 1.2, -r * 1.2, r * 2.4, r * 2.4);
  g.globalCompositeOperation = 'source-over';
}

/** One part of a unit's wreck, ready to be drawn turned: { canvas, half }, half its width in world units. */
function part(table, step, top, type, team, stage) {
  const no = ((TYPE_NO[type] * 8 + stage) * 4 + team) * 2 + top;
  if (table[no]) return table[no];
  const r = UNIT_DEFS[type].radius * 0.94, half = r * REACH, scale = 2 ** (step / 2);
  const c = document.createElement('canvas'), g = c.getContext('2d'), p = palettes[team];
  c.width = c.height = Math.ceil(half * 2 * scale);
  g.setTransform(scale, 0, 0, scale, c.width / 2, c.height / 2);
  UNIT_SHAPES[type][top ? 'top' : 'hull'](g, r, p, COLD);
  if (UNIT_DEFS[type].builds) { // a builder's yellow and white aren't its team's, so no palette burns them
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = 'rgba(38,34,31,0.62)';
    g.fillRect(-half, -half, half * 2, half * 2);
    g.globalCompositeOperation = 'source-over';
  }
  const gone = 1 - stage / STAGES, seed = TYPE_NO[type] * 2 + top + 1;
  if (gone > 0) gnaw(g, r, top ? Math.min(1, gone * 1.5) : gone, seed);
  if (gone > 0 && !top) litter(g, r, gone, p, seed);
  return (table[no] = { canvas: c, half: c.width / scale / 2 });
}

/** One wreck, for a canvas with z pixels to a world unit and the world's origin at (ox, oy). Leaves the transform changed. */
function paint(ctx, k, z, ox, oy) {
  const stage = stageOf(k);
  if (k.kind === 'building') {
    const s = sprite(k.type, rubblePalettes[k.team], k.w * TILE, k.h * TILE, z, `rubble${k.id % 3}:${Math.round((k.built < 0.4 ? 30 : 100) * stage / STAGES)}`);
    ctx.setTransform(z, 0, 0, z, ox, oy);
    ctx.drawImage(s.canvas, k.x - s.w / 2, k.y - s.h / 2, s.w, s.h);
    return;
  }
  // A step finer than they'll be shown at: they get turned, which blurs them a little.
  const step = Math.max(-2, Math.min(5, stepFor(z) + 1)), table = (baked[step + 2] ??= []);
  const skew = ((k.id * 7919) % 100) / 100 - 0.5; // the turret has slipped off its ring
  let s = part(table, step, 0, k.type, k.team, stage), a = k.angle * RAD_PER_ANGLE, c = Math.cos(a) * z, q = Math.sin(a) * z;
  ctx.setTransform(c, q, -q, c, ox + k.x * z, oy + k.y * z);
  ctx.drawImage(s.canvas, -s.half, -s.half, s.half * 2, s.half * 2);
  if (stage < 3) return; // the turret is the first to go
  const off = skew * UNIT_DEFS[k.type].radius * 0.47;
  s = part(table, step, 1, k.type, k.team, stage);
  a = k.turret * RAD_PER_ANGLE + skew * 1.3;
  c = Math.cos(a) * z;
  q = Math.sin(a) * z;
  ctx.setTransform(c, q, -q, c, ox + (k.x + off) * z, oy + (k.y + off * 0.6) * z);
  ctx.drawImage(s.canvas, -s.half, -s.half, s.half * 2, s.half * 2);
}

// --- the layer ---
//
// Even baked, a thousand wrecks are two thousand pictures to put down. But they lie
// still, so they're put down once, on square pieces of the map, and a piece is done
// again only when something on it has changed: a wreck new, gone, or a stage lower.

const PIECE = 512;             // world units a side
const KEEP = 90;               // pieces kept; a screenful is 40 at most
const BAKE_MS = 5;             // a frame. Zooming makes them all due at once: the rest wait a frame or two, as they were

const pieces = new Map();      // by place: { canvas, step, sum, used }
let sums = new Int32Array(64), frame = 0;

/** Forget the lot: a new map. */
export function reset() {
  pieces.clear();
}

/** Scales go up in half octaves, as for buildings (see `sprite`): the one to bake at, to be drawn at z. */
const stepFor = (z) => Math.max(-2, Math.min(4, Math.ceil(2 * Math.log2(z) - 0.02)));

function bakePiece(world, at, col, row, step) {
  const c = (at.canvas ??= document.createElement('canvas')), size = Math.round(PIECE * 2 ** (step / 2)), z = size / PIECE;
  c.width = c.height = size; // clears it too
  const g = c.getContext('2d'), x0 = col * PIECE, y0 = row * PIECE;
  const area = { x0, y0, x1: x0 + PIECE, y1: y0 + PIECE };
  for (const rubble of [true, false]) { // rubble lies under the rest
    for (const k of world.wrecks) if ((k.kind === 'building') === rubble && inView(k, area)) paint(g, k, z, -x0 * z, -y0 * z);
  }
}

function drawLayer(ctx, world, v) {
  const { z, ox, oy } = v, step = stepFor(z), { worldW, worldH } = world.map;
  const col0 = Math.max(0, Math.floor(v.x0 / PIECE)), col1 = Math.min(Math.ceil(worldW / PIECE) - 1, Math.floor(v.x1 / PIECE));
  const row0 = Math.max(0, Math.floor(v.y0 / PIECE)), row1 = Math.min(Math.ceil(worldH / PIECE) - 1, Math.floor(v.y1 / PIECE));
  const cols = col1 - col0 + 1, rows = row1 - row0 + 1;
  if (cols <= 0 || rows <= 0) return;
  if (sums.length < cols * rows) sums = new Int32Array(cols * rows);
  sums.fill(0);
  // What lies on each piece, as a number that changes when any of it does.
  for (const k of world.wrecks) {
    const [hw, hh] = reach(k), mark = k.id * 8 + stageOf(k);
    const c1 = Math.min(col1, Math.floor((k.x + hw) / PIECE)), r1 = Math.min(row1, Math.floor((k.y + hh) / PIECE));
    for (let r = Math.max(row0, Math.floor((k.y - hh) / PIECE)); r <= r1; r++) {
      for (let c = Math.max(col0, Math.floor((k.x - hw) / PIECE)); c <= c1; c++) {
        const i = (r - row0) * cols + c - col0;
        sums[i] = (Math.imul(sums[i] ^ mark, 0x01000193) + 1) | 0;
      }
    }
  }
  const until = performance.now() + BAKE_MS;
  frame++;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const R = Math.round; // whole pixels, so no seams show between pieces
  for (let r = row0; r <= row1; r++) {
    for (let c = col0; c <= col1; c++) {
      const sum = sums[(r - row0) * cols + c - col0], key = r * 4096 + c;
      if (!sum) continue;
      let at = pieces.get(key);
      if (!at) pieces.set(key, (at = { canvas: null, step: NaN, sum: 0, used: 0 }));
      if ((at.step !== step || at.sum !== sum) && (!at.canvas || performance.now() < until)) {
        bakePiece(world, at, c, r, step);
        at.step = step;
        at.sum = sum;
      }
      at.used = frame;
      const x = R(ox + c * PIECE * z), y = R(oy + r * PIECE * z);
      ctx.drawImage(at.canvas, x, y, R(ox + (c + 1) * PIECE * z) - x, R(oy + (r + 1) * PIECE * z) - y);
    }
  }
  if (pieces.size > KEEP) for (const [key, at] of pieces) if (at.used !== frame) pieces.delete(key);
}

// --- on the ground ---

/** How far a wreck's artwork goes either side of its middle, and above and below it. */
const reach = (k) => (k.kind === 'building' ? [k.w * TILE * 0.5 + 18, k.h * TILE * 0.5 + 18] : UNIT_REACH);
const UNIT_REACH = [24, 24];

function inView(k, v) {
  const [hw, hh] = reach(k);
  return k.x + hw > v.x0 && k.x - hw < v.x1 && k.y + hh > v.y0 && k.y - hh < v.y1;
}

/**
 * Every wreck in view: rubble under the rest. choosing: { good: Set of ids, kind } while the
 * player is picking some, so those stand out and the others fade; or null.
 */
export function drawWrecks(ctx, world, v, dpr, icons, choosing) {
  if (!world.wrecks.length) return;
  const px = dpr / v.z, good = choosing?.good;
  if (icons) {
    const s = 1.5 * px, picked = [];
    ctx.fillStyle = `rgba(28,27,27,${good ? 0.5 : 0.85})`;
    ctx.beginPath();
    for (const k of world.wrecks) {
      if (!inView(k, v)) continue;
      const r = k.kind === 'building' ? Math.max(s, k.h * TILE * 0.36) : s;
      if (good?.has(k.id)) picked.push(k.x, k.y, Math.max(r, 2 * px));
      else ctx.rect(k.x - r, k.y - r, r * 2, r * 2);
    }
    ctx.fill();
    if (picked.length) spots(ctx, picked, 'rgba(8,11,16,0.85)', px);
    if (picked.length) spots(ctx, picked, TASK_COLORS[choosing.kind], 0);
    return;
  }
  const list = good?.size ? world.wrecks.filter((k) => good.has(k.id) && inView(k, v)) : [], many = list.length > REPAINT;
  if (good) ctx.globalAlpha = many ? 0.75 : DIM;
  drawLayer(ctx, world, v);
  ctx.globalAlpha = 1;
  ctx.setTransform(v.z, 0, 0, v.z, v.ox, v.oy);
  if (!list.length) return;
  list.sort((a, b) => (b.kind === 'building') - (a.kind === 'building'));
  outline(ctx, list, TASK_COLORS[choosing.kind], px, !many);
  if (many) return;
  for (const k of list) paint(ctx, k, v.z, v.ox, v.oy);
  ctx.setTransform(v.z, 0, 0, v.z, v.ox, v.oy);
}

function spots(ctx, list, colour, grow) {
  ctx.fillStyle = colour;
  ctx.beginPath();
  for (let i = 0; i < list.length; i += 3) {
    const r = list[i + 2] + grow;
    ctx.rect(list[i] - r, list[i + 1] - r, r * 2, r * 2);
  }
  ctx.fill();
}

/** A line round each of these, the shape of what it was; filled, for a glow under them. */
function outline(ctx, list, colour, px, filled) {
  ctx.beginPath();
  for (const k of list) {
    if (k.kind === 'building') {
      const w = k.w * TILE, h = k.h * TILE;
      ctx.roundRect(k.x - w / 2, k.y - h / 2, w, h, 5);
    } else {
      const r = Math.max(UNIT_DEFS[k.type].radius * 1.2, 5 * px);
      ctx.moveTo(k.x + r, k.y);
      ctx.arc(k.x, k.y, r, 0, TAU);
    }
  }
  if (filled) {
    ctx.fillStyle = `${colour}55`;
    ctx.fill();
  }
  for (const [width, c] of filled ? [[1.5, colour]] : [[4.2, 'rgba(8,11,16,0.75)'], [2, colour]]) {
    ctx.lineWidth = width * px;
    ctx.strokeStyle = c;
    ctx.stroke();
  }
}

// --- overlays ---

/** How far up from its middle to write over a wreck. */
const above = (k, px) => (k.kind === 'building' ? (k.h * TILE) / 2 : UNIT_DEFS[k.type].radius) + 22 * px;

/** Would a tag at this height be under the bar at the top of the screen? Then it goes below what it's about. */
const underBar = (v, y, dpr) => v.oy + y * v.z < 108 * dpr;

/** The wreck under the pointer: { k, lines, kind }, with what there is to say about it; kind '' when there's nothing to be done with it. */
export function drawPointed(ctx, v, { k, lines, kind }, dpr) {
  const px = dpr / v.z, colour = TASK_COLORS[kind] ?? NO_USE;
  outline(ctx, [k], colour, px, false);
  const up = above(k, px) + 9 * px * (lines.length - 1);
  tag(ctx, v, dpr, k.x, k.y + (underBar(v, k.y - up, dpr) ? up : -up), lines, colour, []);
}

/** The circle being drawn: { kind, area: { x, y, r }, to: { x, y } (the pointer), text, good }. */
export function drawCircle(ctx, v, { kind, area, to, text, good }, dpr) {
  const px = dpr / v.z, colour = TASK_COLORS[kind];
  ctx.beginPath();
  ctx.arc(area.x, area.y, area.r, 0, TAU);
  ctx.fillStyle = `${colour}14`;
  ctx.fill();
  for (const [width, c] of [[4.5, 'rgba(8,11,16,0.55)'], [2, colour]]) {
    ctx.lineWidth = width * px;
    ctx.strokeStyle = c;
    ctx.stroke();
  }
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.arc(area.x, area.y, 2.6 * px, 0, TAU);
  ctx.fill();
  tag(ctx, v, dpr, to.x, to.y + (underBar(v, to.y - 24 * px, dpr) ? 34 : -24) * px, text, good.size ? colour : NO_USE, []);
}

/** The circles the selected units have been given. coming: orders still on their way in (Map of unit id -> orders), or null. */
export function drawAreas(ctx, world, v, selected, dpr, coming = null) {
  if (!selected?.size) return;
  const px = dpr / v.z, seen = new Set(); // forty units may share one
  for (const u of world.entities) {
    if (!selected.has(u.id)) continue;
    for (const { kind, area } of coming?.get(u.id) ?? u.orders) {
      if (!area) continue;
      const key = `${kind} ${area.x} ${area.y} ${area.r}`;
      if (seen.has(key)) continue;
      seen.add(key);
      ctx.strokeStyle = TASK_COLORS[kind];
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 1.5 * px;
      ctx.setLineDash([9 * px, 7 * px]);
      ctx.beginPath();
      ctx.arc(area.x, area.y, area.r, 0, TAU);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
}

/** The wrecks in the way of what's being placed, a ghost or a line of Barricades, and what's to be said about them (or about what else goes), below it. */
export function drawClearing(ctx, v, plan, dpr) {
  if (!plan.clearing) return;
  const px = dpr / v.z, def = BUILDING_DEFS[plan.type], end = plan.tiles[plan.tiles.length - 1], { tx, ty } = plan.tx === undefined ? end : plan;
  outline(ctx, plan.wrecks, TASK_COLORS.reclaim, px, false);
  tag(ctx, v, dpr, (tx + def.w / 2) * TILE, (ty + def.h) * TILE + 16 * px, plan.clearing, TASK_COLORS.reclaim, []);
}
