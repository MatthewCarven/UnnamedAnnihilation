// Unit artwork, drawn as vectors in team colours. Each shape draws in the
// unit's own frame: +x is forward (the facing), +y is to its right, and one
// unit of length is one world unit. r is the unit's radius from defs.js.

const OUTLINE = 'rgba(10,12,16,0.9)';

/** Shades of a team colour. */
export function teamPalette(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const mix = (t, k) => `rgb(${Math.round(r + (t - r) * k)},${Math.round(g + (t - g) * k)},${Math.round(b + (t - b) * k)})`;
  return { base: hex, light: mix(255, 0.45), dark: mix(0, 0.4), deep: mix(0, 0.68) };
}

function poly(g, pts) {
  g.beginPath();
  g.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
  g.closePath();
}

function rrect(g, x, y, w, h, rad) {
  g.beginPath();
  g.roundRect(x, y, w, h, rad);
}

function ellipse(g, x, y, rx, ry) {
  g.beginPath();
  g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
}

function fillStroke(g, fill, lw) {
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = lw;
  g.strokeStyle = OUTLINE;
  g.stroke();
}

export const UNIT_SHAPES = {
  /** Prime: the commander. A broad six-sided walker with shoulder pods, a bright core and a twin emitter. */
  prime(g, r, p) {
    g.fillStyle = p.deep;
    for (const fx of [-0.5, 0.42]) for (const fy of [-0.8, 0.8]) {
      ellipse(g, fx * r, fy * r, 0.27 * r, 0.17 * r);
      g.fill();
    }
    for (const side of [-1, 1]) {
      rrect(g, -0.5 * r, side > 0 ? 0.42 * r : -0.78 * r, 0.86 * r, 0.36 * r, 0.12 * r);
      fillStroke(g, p.dark, 1.1);
    }
    const hex = [];
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      hex.push(Math.cos(a) * 0.7 * r, Math.sin(a) * 0.62 * r);
    }
    poly(g, hex);
    fillStroke(g, p.base, 1.4);
    g.fillStyle = p.deep;
    for (const side of [-1, 1]) g.fillRect(0.5 * r, side * 0.17 * r - 0.06 * r, 0.62 * r, 0.12 * r);
    g.fillStyle = p.light;
    poly(g, [0.42 * r, 0, 0.1 * r, 0.36 * r, -0.36 * r, 0.3 * r, -0.36 * r, -0.3 * r, 0.1 * r, -0.36 * r]);
    g.fill();
    ellipse(g, -0.04 * r, 0, 0.21 * r, 0.21 * r);
    g.fillStyle = '#f2fbff';
    g.fill();
    g.lineWidth = 0.09 * r;
    g.strokeStyle = p.base;
    g.stroke();
  },

  /** Trooper: a light two-footed bot. Pack on its back, round torso, visor, long rifle on the right. */
  trooper(g, r, p) {
    g.fillStyle = p.deep;
    for (const side of [-1, 1]) {
      ellipse(g, -0.05 * r, side * 0.6 * r, 0.36 * r, 0.2 * r);
      g.fill();
    }
    rrect(g, -0.92 * r, -0.42 * r, 0.5 * r, 0.84 * r, 0.12 * r);
    fillStroke(g, p.dark, 0.9);
    rrect(g, -0.1 * r, 0.3 * r, 1.45 * r, 0.26 * r, 0.08 * r);
    fillStroke(g, p.deep, 0.7);
    ellipse(g, -0.02 * r, 0, 0.56 * r, 0.62 * r);
    fillStroke(g, p.base, 1);
    poly(g, [0.52 * r, -0.3 * r, 0.52 * r, 0.3 * r, 0.22 * r, 0.22 * r, 0.22 * r, -0.22 * r]);
    g.fillStyle = p.light;
    g.fill();
  },

  /** Brawler: a light tank. Tracked hull, round turret, one short gun. */
  brawler(g, r, p) {
    g.fillStyle = p.deep;
    for (const side of [-1, 1]) g.fillRect(-0.92 * r, side > 0 ? 0.48 * r : -0.84 * r, 1.84 * r, 0.36 * r);
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.lineWidth = 0.6;
    g.beginPath();
    for (let k = -3; k <= 3; k++) {
      for (const side of [-1, 1]) {
        g.moveTo(k * 0.26 * r, side * 0.48 * r);
        g.lineTo(k * 0.26 * r, side * 0.84 * r);
      }
    }
    g.stroke();
    rrect(g, -0.82 * r, -0.56 * r, 1.6 * r, 1.12 * r, 0.18 * r);
    fillStroke(g, p.base, 1.2);
    g.fillStyle = p.dark;
    poly(g, [0.78 * r, -0.4 * r, 0.78 * r, 0.4 * r, 0.52 * r, 0.5 * r, 0.52 * r, -0.5 * r]);
    g.fill();
    g.fillStyle = p.deep;
    g.fillRect(0.2 * r, -0.08 * r, 1.02 * r, 0.16 * r);
    ellipse(g, -0.08 * r, 0, 0.38 * r, 0.38 * r);
    fillStroke(g, p.light, 1);
  },

  /** Skimmer: a fast scout buggy. Arrowhead body, four wheels, open cockpit. */
  skimmer(g, r, p) {
    g.fillStyle = p.deep;
    for (const fx of [-0.55, 0.42]) for (const side of [-1, 1]) {
      g.fillRect(fx * r - 0.16 * r, side * 0.6 * r - 0.1 * r, 0.32 * r, 0.2 * r);
    }
    poly(g, [1.05 * r, 0, 0.18 * r, 0.52 * r, -0.82 * r, 0.44 * r, -0.6 * r, 0, -0.82 * r, -0.44 * r, 0.18 * r, -0.52 * r]);
    fillStroke(g, p.base, 1.1);
    g.strokeStyle = p.dark;
    g.lineWidth = 0.12 * r;
    g.beginPath();
    g.moveTo(-0.7 * r, 0);
    g.lineTo(-0.2 * r, 0);
    g.stroke();
    ellipse(g, 0.12 * r, 0, 0.26 * r, 0.17 * r);
    g.fillStyle = p.light;
    g.fill();
  },
};

/**
 * Strategic icons for zoomed-out views: fixed size on screen, no facing.
 * Shapes echo the silhouettes: hexagon Prime, round bot, square tank,
 * arrowhead buggy. s is one CSS pixel in world units.
 */
export function drawIcon(g, type, x, y, s, p) {
  g.fillStyle = p.base;
  g.strokeStyle = OUTLINE;
  g.lineWidth = 1.2 * s;
  switch (type) {
    case 'prime': {
      const R = 6 * s;
      const pts = [];
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
        pts.push(x + Math.cos(a) * R, y + Math.sin(a) * R);
      }
      poly(g, pts);
      g.fill();
      g.stroke();
      g.fillStyle = '#f2fbff';
      ellipse(g, x, y, 2 * s, 2 * s);
      g.fill();
      return;
    }
    case 'trooper':
      ellipse(g, x, y, 2.9 * s, 2.9 * s);
      break;
    case 'brawler':
      g.beginPath();
      g.rect(x - 3 * s, y - 3 * s, 6 * s, 6 * s);
      break;
    default: // skimmer
      poly(g, [x, y - 3.8 * s, x + 3.3 * s, y + 2.6 * s, x - 3.3 * s, y + 2.6 * s]);
  }
  g.fill();
  g.stroke();
}
