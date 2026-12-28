// Sunfalls in the air, the interceptors that go up to meet them, and where one is going to come down: a ring as
// wide as its blast, with a second one closing in on it as the time runs out, and the seconds left. Everybody sees those,
// so they're drawn over the fog. The smoke they leave is in effects.js, the bang too.
//
// Also what goes with the pointer while a launch waits for its click.

import { TAU, TICK_RATE } from '../sim/constants.js';
import { MISSILE_DEFS } from '../sim/defs.js';
import { groundZ } from '../sim/map.js';
import { tag } from './bases.js';

const LIFT = 0.42, FLAT_Z = 24;          // as for shells (effects.js)
const LONG = 30, WIDE = 7.5;             // half a Sunfall, world units
const FOE = '#ff5b4d', OWN = '#ffc46b', HELD = '#8cffcd';
const { splash: R } = MISSILE_DEFS.sunfall;

/** How far up the screen something is drawn that's so high above the ground there. */
export const liftOf = (map, x, y, z) => Math.max(0, z - groundZ(map, x, y) - FLAT_Z) * LIFT;

export const secondsLeft = (world, m) => Math.max(0, Math.ceil((m.lands - world.tick) / TICK_RATE));

/** Where they'll come down. held: the ids of the player's own Parasols' business. */
export function drawLandings(ctx, world, v, now, dpr, team, held) {
  const px = dpr / v.z, taken = [];
  for (const m of world.missiles.list) {
    const { x, y } = m.to, mine = m.team === team, safe = held.has(m.id), colour = mine ? OWN : safe ? HELD : FOE;
    const left = Math.max(0, m.lands - world.tick) / TICK_RATE, k = Math.min(1, left / ((m.lands - m.at) / TICK_RATE)), beat = 0.5 + 0.5 * Math.sin((now / 1000) * TAU * (left < 5 ? 2.5 : 1.1));
    if (x + R * 1.4 < v.x0 || x - R * 1.4 > v.x1 || y + R * 1.4 < v.y0 || y - R * 1.4 > v.y1) continue;
    ctx.strokeStyle = ctx.fillStyle = colour;
    ctx.globalAlpha = safe ? 0.05 : 0.07 + 0.07 * beat;
    ctx.beginPath();
    ctx.arc(x, y, R, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = safe ? 0.6 : 0.65 + 0.35 * beat;
    ctx.lineWidth = Math.max(4, 2.6 * px);
    ctx.setLineDash([R * 0.13, R * 0.05]);
    ctx.lineDashOffset = -now / 40;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
    ctx.globalAlpha = 0.8;
    ctx.lineWidth = Math.max(2, 1.4 * px);
    ctx.beginPath(); // the one that closes in
    ctx.arc(x, y, Math.max(6, R * k), 0, TAU);
    for (let q = 0; q < 4; q++) {
      const c = Math.cos((q / 4) * TAU), s = Math.sin((q / 4) * TAU);
      ctx.moveTo(x + c * 16, y + s * 16);
      ctx.lineTo(x + c * 54, y + s * 54);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    tag(ctx, v, dpr, x, y - 26 * px, `${mine ? 'Your Sunfall' : 'Sunfall'}: ${secondsLeft(world, m)} s${safe ? ', and your Parasol has it' : ''}`, colour, taken);
  }
  ctx.globalAlpha = 1;
}

/** The missiles themselves: shadows on the ground, and the body where it is above that, pointing the way it goes on the screen. */
export function drawMissiles(ctx, world, v, alpha, now, palettes, dpr) {
  const { list, guards } = world.missiles, { map } = world;
  if (!list.length && !guards.length) return;
  const at = (m) => {
    const mix = (a, b) => a + (b - a) * alpha, x = mix(m.prevX, m.x), y = mix(m.prevY, m.y), up = liftOf(map, x, y, mix(m.prevZ, m.z));
    const was = liftOf(map, m.prevX, m.prevY, m.prevZ), is = liftOf(map, m.x, m.y, m.z), dx = m.x - m.prevX, dy = m.y - is - (m.prevY - was);
    return { x, y, up, turn: Math.abs(dx) + Math.abs(dy) > 1e-3 ? Math.atan2(dy, dx) : -TAU / 4 };
  };
  const least = (9 * dpr) / v.z; // however far out, there's something to see
  for (const [set, size] of [[list, 1], [guards, 0.42]]) {
    for (const m of set) {
      const { x, y, up, turn } = at(m), s = Math.max(size * (1 + up * 0.0006), (least * (size === 1 ? 1 : 0.6)) / LONG);
      if (x < v.x0 - 80 || x > v.x1 + 80 || y < v.y0 - 80 || y - up > v.y1 + 80) continue;
      ctx.fillStyle = 'rgba(0,0,0,0.3)';
      ctx.beginPath();
      ctx.ellipse(x, y, LONG * 0.55 * s, WIDE * 1.2 * s, turn, 0, TAU);
      ctx.fill();
      ctx.save();
      ctx.translate(x, y - up);
      ctx.rotate(turn);
      ctx.scale(s, s);
      if (size === 1) sunfall(ctx, palettes[m.team], now);
      else interceptor(ctx, palettes[m.team], now);
      ctx.restore();
    }
  }
}

function flame(ctx, now, x, long, wide) {
  const f = 0.85 + 0.15 * Math.sin(now / 23);
  for (const [k, colour] of [[1, 'rgba(255,120,40,0.75)'], [0.66, 'rgba(255,214,120,0.95)'], [0.34, '#ffffff']]) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.moveTo(x, -wide * (0.4 + 0.6 * k));
    ctx.quadraticCurveTo(x - long * k * f * 0.5, -wide * k, x - long * k * f, 0);
    ctx.quadraticCurveTo(x - long * k * f * 0.5, wide * k, x, wide * (0.4 + 0.6 * k));
    ctx.fill();
  }
}

function sunfall(ctx, p, now) {
  flame(ctx, now, -LONG, 44, 6.5);
  ctx.lineWidth = 1.3;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(10,12,16,0.9)';
  const part = (fill, draw) => {
    ctx.beginPath();
    draw();
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.stroke();
  };
  for (const q of [-1, 1]) {
    part(p.dark, () => {
      ctx.moveTo(-14, q * WIDE);
      ctx.lineTo(-26, q * 16);
      ctx.lineTo(-33, q * 16);
      ctx.lineTo(-30, q * WIDE * 0.8);
    });
  }
  part('#e9e4d6', () => {
    ctx.moveTo(-LONG, -WIDE * 0.8);
    ctx.lineTo(-22, -WIDE);
    ctx.lineTo(12, -WIDE);
    ctx.quadraticCurveTo(26, -WIDE * 0.8, 34, 0);
    ctx.quadraticCurveTo(26, WIDE * 0.8, 12, WIDE);
    ctx.lineTo(-22, WIDE);
    ctx.lineTo(-LONG, WIDE * 0.8);
  });
  ctx.fillStyle = p.base;
  ctx.fillRect(-19, -WIDE, 8, WIDE * 2);
  ctx.fillRect(9, -WIDE, 4, WIDE * 2);
  ctx.fillStyle = '#ff9d3c';
  ctx.beginPath();
  ctx.arc(-1, 0, 3.8, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.fillRect(-20, -WIDE * 0.72, 42, 2);
}

function interceptor(ctx, p, now) {
  flame(ctx, now, -LONG * 0.8, 60, 8);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(10,12,16,0.9)';
  ctx.beginPath();
  ctx.moveTo(-LONG * 0.8, -5);
  ctx.lineTo(16, -5);
  ctx.lineTo(32, 0);
  ctx.lineTo(16, 5);
  ctx.lineTo(-LONG * 0.8, 5);
  ctx.closePath();
  ctx.fillStyle = p.light;
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#8fe2ff';
  ctx.fillRect(8, -5, 7, 10);
}

/** One for the panel, on a canvas `px` pixels square. */
export function missilePicture(g, type, p, px) {
  const k = px / 92;
  g.setTransform(k, 0, 0, k, px * 0.47, px * 0.53);
  g.rotate(-TAU / 8);
  (type === 'sunfall' ? sunfall : interceptor)(g, p, 0);
}

/** Launches ordered while the game is paused: they go when it does. spots: [{ x, y }]. */
export function drawOrdered(ctx, v, spots, dpr) {
  const px = dpr / v.z, taken = [];
  for (const { x, y } of spots) {
    ctx.strokeStyle = OWN;
    ctx.lineWidth = 2 * px;
    ctx.setLineDash([R * 0.13, R * 0.05]);
    ctx.beginPath();
    ctx.arc(x, y, R, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    tag(ctx, v, dpr, x, y - 30 * px, 'A Sunfall lands here', OWN, taken);
  }
}

/** While a launch waits for its click: the blast round the pointer, and how near the silos it can't go. aim: { x, y, ok, why, secs, silos, least }. */
export function drawLaunchAim(ctx, v, aim, dpr) {
  const px = dpr / v.z, { x, y } = aim, colour = aim.ok ? OWN : FOE;
  ctx.strokeStyle = 'rgba(255,120,100,0.5)';
  ctx.lineWidth = 1.4 * px;
  ctx.setLineDash([6 * px, 6 * px]);
  ctx.beginPath();
  for (const b of aim.silos) {
    ctx.moveTo(b.x + aim.least, b.y);
    ctx.arc(b.x, b.y, aim.least, 0, TAU);
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = ctx.fillStyle = colour;
  ctx.globalAlpha = 0.1;
  ctx.beginPath();
  ctx.arc(x, y, R, 0, TAU);
  ctx.fill();
  ctx.globalAlpha = 0.9;
  ctx.lineWidth = 2.2 * px;
  ctx.stroke();
  ctx.lineWidth = 1.2 * px;
  ctx.globalAlpha = 0.5;
  ctx.beginPath();
  ctx.arc(x, y, R / 2, 0, TAU);
  ctx.stroke();
  ctx.globalAlpha = 1;
  tag(ctx, v, dpr, x, y - 30 * px, aim.ok ? `${Math.round(aim.secs)} s in the air` : aim.why, colour, []);
}
