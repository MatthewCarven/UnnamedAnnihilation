// Bell Jars' domes: a bubble over everything under it, in its side's colour, with light running round
// its rim. The weaker it gets the thinner it looks, and it flares where and when it's hit (effects.js
// does the sparks). One that's down leaves a faint broken circle, for its owner, where it will be.

import { TAU } from '../sim/constants.js';
import { BUILDING_DEFS } from '../sim/defs.js';

const FLARE_MS = 260;        // how long a hit lights it all up
const OPEN_MS = 700;         // and how long it takes to spread, once it's there
const SIZE = 256;            // of the bubble's picture, in pixels

const pictures = new Map();  // team colour -> canvas

/** The bubble: next to nothing in the middle, thicker towards the rim, with the light on it from the top left. */
function bubble(p) {
  let c = pictures.get(p.base);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d'), R = SIZE / 2;
  const [r, gr, b] = [1, 3, 5].map((k) => parseInt(p.base.slice(k, k + 2), 16));
  const tint = (white, a) => `rgba(${[r, gr, b].map((v) => Math.round(v + (255 - v) * white)).join(',')},${a})`;
  const fill = (grad, stops) => {
    for (const [at, colour] of stops) grad.addColorStop(at, colour);
    g.fillStyle = grad;
    g.beginPath();
    g.arc(R, R, R, 0, TAU);
    g.fill();
  };
  fill(g.createRadialGradient(R, R, 0, R, R, R), [[0, tint(0.6, 0.03)], [0.6, tint(0.5, 0.06)], [0.86, tint(0.4, 0.16)], [0.97, tint(0.55, 0.36)], [1, tint(0.8, 0.5)]]);
  fill(g.createRadialGradient(R * 0.62, R * 0.52, 0, R * 0.62, R * 0.52, R * 0.62), [[0, 'rgba(255,255,255,0.2)'], [0.35, 'rgba(255,255,255,0.07)'], [1, 'rgba(255,255,255,0)']]);
  pictures.set(p.base, c);
  return c;
}

/** v: the view, as in bases.js. team: whose screen it is. icons: zoomed out so far that everything is a sign. */
export function drawDomes(ctx, world, v, now, fx, palettes, dpr, team, icons) {
  const px = dpr / v.z;
  for (const b of world.buildings) {
    const { shield } = BUILDING_DEFS[b.type];
    if (!shield || b.built < 1) continue;
    const { radius: R, strength } = shield, { x, y } = b;
    if (x + R < v.x0 || x - R > v.x1 || y + R < v.y0 || y - R > v.y1) continue;
    const p = palettes[b.team];
    if (!b.domed) {
      if (b.team !== team) continue;
      ctx.globalAlpha = 0.3;
      ctx.strokeStyle = p.light;
      ctx.lineWidth = 1.3 * px;
      ctx.setLineDash([5 * px, 9 * px]);
      ctx.beginPath();
      ctx.arc(x, y, R, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      continue;
    }
    const full = b.shield / strength, hit = now - (fx.struck.get(b.id) ?? -1e9), flare = hit >= 0 && hit < FLARE_MS ? 1 - hit / FLARE_MS : 0;
    const since = now - (fx.opened.get(b.id) ?? -1e9), open = since < OPEN_MS ? 1 - (1 - Math.max(0, since) / OPEN_MS) ** 3 : 1, r = R * open;
    ctx.globalAlpha = Math.min(1, (icons ? 0.35 : 0.45) + 0.4 * full + 0.3 * flare);
    ctx.drawImage(bubble(p), x - r, y - r, r * 2, r * 2);
    ctx.globalAlpha = 0.55 + 0.35 * full;
    ctx.strokeStyle = p.light;
    ctx.lineWidth = Math.max(2, 1.4 * px);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.stroke();
    if (!icons) { // light running round the rim: as much of it as there is strength
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = 0.5 + 0.4 * flare;
      ctx.lineWidth = Math.max(2.4, 1.6 * px);
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let k = 0; k < 3; k++) {
        const at = now / 5200 + b.id + (k / 3) * TAU, long = 0.12 + 0.75 * full;
        ctx.moveTo(x + Math.cos(at) * r, y + Math.sin(at) * r);
        ctx.arc(x, y, r, at, at + long);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  ctx.globalAlpha = 1;
}
