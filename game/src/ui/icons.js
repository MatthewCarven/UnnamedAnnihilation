// Small pictures for the panels, drawn with the same code as the ones on the map.

import { TILE } from '../sim/constants.js';
import { BUILDING_DEFS, GIANT, MISSILE_DEFS, UNIT_DEFS } from '../sim/defs.js';
import { ALLOY_COLOR, ISOTOPE_COLOR, POWER_COLOR, buildingPalette, buildingPicture } from '../render/buildings.js';
import { missilePicture } from '../render/missiles.js';
import { UNIT_SHAPES, teamPalette } from '../render/units.js';

const WIND_COLOR = '#a9dcee';
const dpr = () => Math.max(1, window.devicePixelRatio || 1);

function canvas(css) {
  const c = document.createElement('canvas');
  c.width = c.height = Math.round(css * dpr());
  c.style.width = c.style.height = `${css}px`;
  return c;
}

/**
 * Alloy: two stacked ingots. Power: a spark between two plates. Isotope: a split crystal
 * with a light in it. Wind: two gusts curling over. Gun: a barrel on a ring. `css` is its size in CSS pixels.
 */
export function resourceIcon(key, css) {
  const c = canvas(css), g = c.getContext('2d'), k = c.width / 14;
  g.setTransform(k, 0, 0, k, 0, 0);
  g.lineJoin = 'round';
  if (key === 'alloy') {
    g.fillStyle = ALLOY_COLOR;
    for (const [x, y] of [[0.8, 7.6], [3.4, 1.6]]) {
      g.beginPath();
      g.moveTo(x + 2, y);
      g.lineTo(x + 9.6, y);
      g.lineTo(x + 7.8, y + 4.8);
      g.lineTo(x, y + 4.8);
      g.closePath();
      g.fill();
    }
    g.fillStyle = 'rgba(20,28,38,0.35)';
    g.fillRect(1.5, 10.9, 7.3, 1.5);
    g.fillRect(4.1, 4.9, 7.3, 1.5);
  } else if (key === 'isotope') {
    for (const [dx, pts] of [[-0.6, [6.6, 0.6, 2.2, 6.2, 6.6, 13.4]], [0.6, [7.4, 0.6, 11.8, 7.8, 7.4, 13.4]]]) {
      g.fillStyle = dx < 0 ? ISOTOPE_COLOR : '#8a4fe0';
      g.beginPath();
      g.moveTo(pts[0] + dx, pts[1]);
      g.lineTo(pts[2] + dx, pts[3]);
      g.lineTo(pts[4] + dx, pts[5]);
      g.closePath();
      g.fill();
    }
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(7, 7, 1.5, 0, Math.PI * 2);
    g.fill();
  } else if (key === 'wind') {
    g.strokeStyle = WIND_COLOR;
    g.lineWidth = 1.7;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(1, 5.4);
    g.lineTo(9, 5.4);
    g.arc(9, 3.4, 2, Math.PI / 2, -Math.PI * 0.75, true);
    g.moveTo(1, 8.8);
    g.lineTo(10.6, 8.8);
    g.arc(10.6, 10.6, 1.8, -Math.PI / 2, Math.PI * 0.75);
    g.stroke();
  } else if (key === 'gun') {
    g.fillStyle = '#f0e6d2';
    g.fillRect(6, 5.6, 7.6, 2.8);
    g.beginPath();
    g.arc(4.8, 7, 3.9, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#10141a';
    g.beginPath();
    g.arc(4.8, 7, 1.6, 0, Math.PI * 2);
    g.fill();
  } else {
    g.fillStyle = POWER_COLOR;
    g.fillRect(1.2, 1, 11.6, 2);
    g.fillRect(1.2, 11, 11.6, 2);
    g.strokeStyle = POWER_COLOR;
    g.lineWidth = 1.9;
    g.beginPath();
    g.moveTo(9, 3);
    g.lineTo(5, 6.6);
    g.lineTo(9, 7.4);
    g.lineTo(5, 11);
    g.stroke();
  }
  return c;
}

/** A building, a unit or a missile, `css` CSS pixels square, in a team's colours. */
export function typePicture(type, color, css) {
  const c = canvas(css), g = c.getContext('2d');
  const b = BUILDING_DEFS[type];
  if (b) {
    g.drawImage(buildingPicture(type, buildingPalette(color), b.w * TILE, b.h * TILE, c.width), 0, 0);
    return c;
  }
  if (MISSILE_DEFS[type]) {
    missilePicture(g, type, teamPalette(color), c.width);
    return c;
  }
  const r = UNIT_DEFS[type].radius, giant = r > GIANT, scale = c.width / (r * (giant ? 3.7 : 3.1)), p = teamPalette(color); // their arms stick out
  g.setTransform(scale, 0, 0, scale, c.width * (giant ? 0.42 : 0.45), c.height * 0.56);
  g.rotate(-0.65);
  UNIT_SHAPES[type].hull(g, r, p);
  UNIT_SHAPES[type].top(g, r, p, { kick: 0, phase: 0.4, hot: 0 });
  return c;
}
