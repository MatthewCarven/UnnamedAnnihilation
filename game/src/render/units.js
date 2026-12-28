// Unit artwork, drawn as vectors in team colours. Each unit has two parts:
// `hull`, drawn in the unit's own frame, and `top` (turret, torso, launcher),
// drawn in the gun's frame, so it turns separately. In both, +x is forward, +y
// is to the right, and one unit of length is one world unit. r is the unit's
// radius from defs.js.
//
// `top` also gets a: { kick, phase, hot }. kick is 1 just after a shot and runs
// down to 0 (recoil); phase is the angle rotary barrels have turned to; hot is a
// rotary's heat, 0..1; arm is which of a giant's fired last. A giant's `hull` gets { stride },
// and one on tracks { run }: how far those have gone, in world units.

const OUTLINE = 'rgba(10,12,16,0.9)';
const TAU = Math.PI * 2;
const BUILDER = '#ffcf5a'; // the one colour every builder carries, whatever its team
const COPPER = '#e8a662';  // jammers' coils
const BEAM = '#fff3b0';    // what a beam rifle's lens looks like
const RIFT_LIT = '#b77cff'; // Isotope, in what runs on it

/** Shades of a team colour. */
export function teamPalette(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const mix = (t, k) => `rgb(${Math.round(r + (t - r) * k)},${Math.round(g + (t - g) * k)},${Math.round(b + (t - b) * k)})`;
  return { base: hex, light: mix(255, 0.45), pale: mix(255, 0.75), dark: mix(0, 0.4), deep: mix(0, 0.68), coil: COPPER, beam: BEAM, rift: RIFT_LIT };
}

/** Burnt-out colours, for wrecks: a hint of the team left in the metal. */
export function wreckPalette(hex) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (grey, k) => `rgb(${[n >> 16, (n >> 8) & 255, n & 255].map((c) => Math.round(grey + (c - grey) * k)).join(',')})`;
  return { base: mix(52, 0.12), light: mix(74, 0.1), pale: mix(80, 0.05), dark: mix(36, 0.1), deep: mix(22, 0.05), coil: '#4d443c', beam: '#57534a', rift: '#3d3646' };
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
  g.ellipse(x, y, rx, ry, 0, 0, TAU);
}

function fillStroke(g, fill, lw) {
  g.fillStyle = fill;
  g.fill();
  g.lineWidth = lw;
  g.strokeStyle = OUTLINE;
  g.stroke();
}

/** Gun-metal, going to a dull red glow as it heats up. */
function metal(hot, base = 64) {
  const k = Math.max(0, hot - 0.35) / 0.65;
  return `rgb(${Math.round(base + (255 - base) * k)},${Math.round(base + 6 + 40 * k)},${Math.round(base + 14 - 30 * k)})`;
}

/**
 * Rotary barrels seen from above, turned by `phase`: the ones on top are drawn
 * last and lighter, so the cluster rolls as it spins.
 */
export function barrels(g, x, y, len, w, n, phase, hot) {
  const list = [];
  for (let k = 0; k < n; k++) {
    const a = phase + (k / n) * TAU;
    list.push([Math.sin(a), Math.cos(a)]);
  }
  list.sort((a, b) => a[1] - b[1]);
  const bw = (w * 2.1) / n;
  for (const [side, up] of list) {
    if (up < -0.3) continue; // underneath
    g.fillStyle = metal(hot, 62 + Math.round(58 * up));
    g.fillRect(x, y + side * w * 0.72 - bw / 2, len, bw);
  }
  g.fillStyle = '#22262c';
  g.fillRect(x + len * 0.62, y - w, len * 0.1, w * 2);
}

const feet = (g, r, p, fx = -0.05, spread = 0.6) => {
  g.fillStyle = p.deep;
  for (const side of [-1, 1]) {
    ellipse(g, fx * r, side * spread * r, 0.36 * r, 0.2 * r);
    g.fill();
  }
};

/** Track units either side, with link marks. */
function tracks(g, r, p, len, half) {
  g.fillStyle = p.deep;
  for (const side of [-1, 1]) g.fillRect(-len * r, side > 0 ? half * r : -(half + 0.36) * r, 2 * len * r, 0.36 * r);
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.lineWidth = 0.6;
  g.beginPath();
  for (let k = -3; k <= 3; k++) {
    for (const side of [-1, 1]) {
      g.moveTo(k * 0.26 * r, side * half * r);
      g.lineTo(k * 0.26 * r, side * (half + 0.36) * r);
    }
  }
  g.stroke();
}

/** Three wheels a side. */
function wheels(g, r, p, xs, half) {
  g.fillStyle = p.deep;
  for (const fx of xs) for (const side of [-1, 1]) g.fillRect((fx - 0.15) * r, side * half * r - 0.12 * r, 0.3 * r, 0.24 * r);
}

/**
 * A giant's legs: two great feet either side of a pelvis, one going forward as the other goes back.
 * `stride` is how far it has walked, in radians: a full turn is a step with each foot.
 */
function legs(g, r, p, stride, wide) {
  const s = Math.sin(stride) * 0.4;
  for (const side of [-1, 1]) {
    const x = side * s * r, y = side * wide * r;
    g.lineWidth = 0.34 * r; // the shin, from the hip out to the foot
    g.lineCap = 'round';
    g.strokeStyle = OUTLINE;
    g.beginPath();
    g.moveTo(-0.05 * r, side * 0.3 * r);
    g.lineTo(x, y);
    g.stroke();
    g.lineWidth = 0.24 * r;
    g.strokeStyle = '#4a525d';
    g.stroke();
    poly(g, [x + 0.62 * r, y - 0.13 * r, x + 0.62 * r, y + 0.13 * r, x + 0.4 * r, y + 0.27 * r, x - 0.4 * r, y + 0.25 * r, x - 0.55 * r, y + 0.13 * r, x - 0.55 * r, y - 0.13 * r, x - 0.4 * r, y - 0.25 * r, x + 0.4 * r, y - 0.27 * r]);
    fillStroke(g, p.dark, 1.5);
    g.fillStyle = p.base; // the instep, and toes
    g.fillRect(x - 0.32 * r, y - 0.17 * r, 0.5 * r, 0.34 * r);
    g.strokeStyle = 'rgba(0,0,0,0.45)';
    g.lineWidth = 0.05 * r;
    g.beginPath();
    for (const o of [-0.08, 0.08]) {
      g.moveTo(x + 0.36 * r, y + o * r);
      g.lineTo(x + 0.6 * r, y + o * r);
    }
    g.stroke();
  }
  rrect(g, -0.4 * r, -0.44 * r, 0.8 * r, 0.88 * r, 0.2 * r);
  fillStroke(g, p.deep, 1.3);
}

export const UNIT_SHAPES = {
  /** Prime: the commander. A broad six-sided walker with shoulder pods, a bright core and a twin emitter. */
  prime: {
    hull(g, r, p) {
      g.fillStyle = p.deep;
      for (const fx of [-0.5, 0.42]) for (const fy of [-0.8, 0.8]) {
        ellipse(g, fx * r, fy * r, 0.27 * r, 0.17 * r);
        g.fill();
      }
      const hex = [];
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * TAU;
        hex.push(Math.cos(a) * 0.7 * r, Math.sin(a) * 0.62 * r);
      }
      poly(g, hex);
      fillStroke(g, p.base, 1.4);
    },
    top(g, r, p, a) {
      for (const side of [-1, 1]) {
        rrect(g, -0.5 * r, side > 0 ? 0.42 * r : -0.78 * r, 0.86 * r, 0.36 * r, 0.12 * r);
        fillStroke(g, p.dark, 1.1);
      }
      g.fillStyle = p.deep;
      const x = (0.5 - 0.16 * a.kick) * r;
      for (const side of [-1, 1]) g.fillRect(x, side * 0.17 * r - 0.06 * r, 0.72 * r, 0.12 * r);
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
  },

  /**
   * Builder Bot: no gun. A spool of wire on its back, a yellow visor, and two arms
   * holding a welding tip out in front between them.
   */
  builderBot: {
    hull(g, r, p) { feet(g, r, p, -0.06, 0.56); },
    top(g, r, p) {
      rrect(g, -1.0 * r, -0.5 * r, 0.46 * r, 1.0 * r, 0.1 * r);
      fillStroke(g, p.dark, 0.9);
      g.fillStyle = BUILDER;
      g.fillRect(-0.92 * r, -0.2 * r, 0.3 * r, 0.4 * r);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const [width, colour] of [[0.34 * r, OUTLINE], [0.2 * r, p.light]]) {
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.beginPath();
        for (const side of [-1, 1]) {
          g.moveTo(0.02 * r, side * 0.62 * r);
          g.lineTo(0.62 * r, side * 0.66 * r);
          g.lineTo(1.02 * r, side * 0.2 * r);
        }
        g.stroke();
      }
      rrect(g, -0.56 * r, -0.62 * r, 0.86 * r, 1.24 * r, 0.24 * r);
      fillStroke(g, p.base, 1);
      g.fillStyle = BUILDER;
      g.fillRect(0.02 * r, -0.34 * r, 0.18 * r, 0.68 * r);
      ellipse(g, 1.06 * r, 0, 0.2 * r, 0.2 * r);
      fillStroke(g, '#f2fbff', 0.6);
    },
  },

  /**
   * Builder Rover: no gun. Six fat wheels out on a narrow waist, two drums of
   * stock at the back, and a jointed boom that swings round to the work.
   */
  builderRover: {
    hull(g, r, p) {
      g.fillStyle = p.deep;
      for (const fx of [-0.72, 0, 0.72]) for (const side of [-1, 1]) {
        rrect(g, (fx - 0.24) * r, side * 0.72 * r - 0.17 * r, 0.48 * r, 0.34 * r, 0.1 * r);
        g.fill();
        g.fillRect((fx - 0.06) * r, side > 0 ? 0.3 * r : -0.6 * r, 0.12 * r, 0.3 * r);
      }
      poly(g, [1.0 * r, -0.26 * r, 1.0 * r, 0.26 * r, 0.6 * r, 0.5 * r, 0.1 * r, 0.36 * r, -0.4 * r, 0.52 * r, -0.98 * r, 0.52 * r,
        -0.98 * r, -0.52 * r, -0.4 * r, -0.52 * r, 0.1 * r, -0.36 * r, 0.6 * r, -0.5 * r]);
      fillStroke(g, p.base, 1.2);
      g.fillStyle = BUILDER;
      g.fillRect(0.74 * r, -0.26 * r, 0.12 * r, 0.52 * r);
      for (const side of [-1, 1]) {
        ellipse(g, -0.74 * r, side * 0.25 * r, 0.19 * r, 0.19 * r);
        fillStroke(g, '#8e99a5', 0.7);
      }
    },
    top(g, r, p) {
      g.fillStyle = p.deep; // counterweight
      g.fillRect(-0.5 * r, -0.24 * r, 0.34 * r, 0.48 * r);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const [width, colour] of [[0.32 * r, OUTLINE], [0.19 * r, BUILDER]]) {
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(0.62 * r, 0.24 * r);
        g.lineTo(1.16 * r, 0);
        g.stroke();
      }
      ellipse(g, 0.62 * r, 0.24 * r, 0.13 * r, 0.13 * r);
      fillStroke(g, p.dark, 0.6);
      ellipse(g, 0, 0, 0.3 * r, 0.3 * r);
      fillStroke(g, p.light, 0.9);
      ellipse(g, 1.2 * r, 0, 0.17 * r, 0.17 * r);
      fillStroke(g, '#f2fbff', 0.6);
    },
  },

  /**
   * Advanced Builder Bot: a Builder Bot grown up. Broad and eight-sided, two spools on its
   * back, and four arms, the outer pair holding a yellow frame round the welding tip.
   */
  advancedBot: {
    hull(g, r, p) { feet(g, r, p, -0.08, 0.66); },
    top(g, r, p) {
      for (const side of [-1, 1]) {
        ellipse(g, -0.74 * r, side * 0.36 * r, 0.3 * r, 0.3 * r);
        fillStroke(g, BUILDER, 0.9);
        ellipse(g, -0.74 * r, side * 0.36 * r, 0.12 * r, 0.12 * r);
        fillStroke(g, p.deep, 0.5);
      }
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const [out, mid, tip, width, colour] of [[0.7, 0.86, 0.52, 0.34, OUTLINE], [0.7, 0.86, 0.52, 0.19, p.light], [0.32, 0.38, 0.12, 0.28, OUTLINE], [0.32, 0.38, 0.12, 0.14, '#c3ccd6']]) {
        g.lineWidth = width * r;
        g.strokeStyle = colour;
        g.beginPath();
        for (const side of [-1, 1]) {
          g.moveTo(0.1 * r, side * out * r);
          g.lineTo(0.7 * r, side * mid * r);
          g.lineTo(1.12 * r, side * tip * r);
        }
        g.stroke();
      }
      rrect(g, 1.02 * r, -0.56 * r, 0.16 * r, 1.12 * r, 0.05 * r);
      fillStroke(g, BUILDER, 0.7);
      poly(g, [0.42 * r, -0.36 * r, 0.42 * r, 0.36 * r, 0.12 * r, 0.7 * r, -0.4 * r, 0.7 * r, -0.62 * r, 0.4 * r, -0.62 * r, -0.4 * r, -0.4 * r, -0.7 * r, 0.12 * r, -0.7 * r]);
      fillStroke(g, p.base, 1.1);
      g.fillStyle = BUILDER;
      g.fillRect(0.14 * r, -0.36 * r, 0.18 * r, 0.72 * r);
      g.fillStyle = p.dark;
      g.fillRect(-0.34 * r, -0.3 * r, 0.26 * r, 0.6 * r);
      ellipse(g, 1.24 * r, 0, 0.17 * r, 0.17 * r);
      fillStroke(g, '#f2fbff', 0.6);
    },
  },

  /**
   * Advanced Builder Rover: eight wheels under a long flat bed with a slab of stock on it, and
   * two booms that come together over the nose like a crab's claws.
   */
  advancedRover: {
    hull(g, r, p) {
      g.fillStyle = p.deep;
      for (const fx of [-0.8, -0.28, 0.24, 0.76]) for (const side of [-1, 1]) {
        rrect(g, (fx - 0.2) * r, side * 0.66 * r - 0.16 * r, 0.4 * r, 0.32 * r, 0.08 * r);
        g.fill();
      }
      poly(g, [1.02 * r, -0.4 * r, 1.02 * r, 0.4 * r, 0.8 * r, 0.58 * r, -1.02 * r, 0.58 * r, -1.02 * r, -0.58 * r, 0.8 * r, -0.58 * r]);
      fillStroke(g, p.base, 1.2);
      g.fillStyle = BUILDER;
      for (const x of [0.62, 0.82]) g.fillRect(x * r, -0.46 * r, 0.09 * r, 0.92 * r);
      rrect(g, -0.94 * r, -0.44 * r, 0.52 * r, 0.88 * r, 0.05 * r);
      fillStroke(g, '#8e99a5', 0.8);
      g.fillStyle = 'rgba(20,24,30,0.4)';
      for (const x of [-0.78, -0.62]) g.fillRect(x * r, -0.4 * r, 0.05 * r, 0.8 * r);
    },
    top(g, r, p) {
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const [width, colour] of [[0.3 * r, OUTLINE], [0.17 * r, BUILDER]]) {
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.beginPath();
        for (const side of [-1, 1]) {
          g.moveTo(-0.06 * r, side * 0.2 * r);
          g.lineTo(0.6 * r, side * 0.5 * r);
          g.lineTo(1.18 * r, side * 0.1 * r);
        }
        g.stroke();
      }
      for (const side of [-1, 1]) {
        ellipse(g, 0.6 * r, side * 0.5 * r, 0.12 * r, 0.12 * r);
        fillStroke(g, p.dark, 0.6);
      }
      rrect(g, -0.34 * r, -0.36 * r, 0.6 * r, 0.72 * r, 0.12 * r);
      fillStroke(g, p.light, 1);
      ellipse(g, -0.04 * r, 0, 0.16 * r, 0.16 * r);
      fillStroke(g, p.dark, 0.6);
      ellipse(g, 1.24 * r, 0, 0.17 * r, 0.17 * r);
      fillStroke(g, '#f2fbff', 0.6);
    },
  },

  /** Trooper: a light two-footed bot. Pack on its back, round torso, visor, long rifle on the right. */
  trooper: {
    hull(g, r, p) { feet(g, r, p); },
    top(g, r, p, a) {
      rrect(g, -0.92 * r, -0.42 * r, 0.5 * r, 0.84 * r, 0.12 * r);
      fillStroke(g, p.dark, 0.9);
      rrect(g, (-0.1 - 0.18 * a.kick) * r, 0.3 * r, 1.45 * r, 0.26 * r, 0.08 * r);
      fillStroke(g, p.deep, 0.7);
      ellipse(g, -0.02 * r, 0, 0.56 * r, 0.62 * r);
      fillStroke(g, p.base, 1);
      poly(g, [0.52 * r, -0.3 * r, 0.52 * r, 0.3 * r, 0.22 * r, 0.22 * r, 0.22 * r, -0.22 * r]);
      g.fillStyle = p.light;
      g.fill();
    },
  },

  /** Chatter: a stockier bot with a round ammunition drum on its back and a short barrel cluster at the hip. */
  chatter: {
    hull(g, r, p) { feet(g, r, p, -0.08, 0.68); },
    top(g, r, p, a) {
      ellipse(g, -0.62 * r, 0, 0.4 * r, 0.46 * r);
      fillStroke(g, p.deep, 0.9);
      ellipse(g, -0.62 * r, 0, 0.16 * r, 0.18 * r);
      g.fillStyle = p.light;
      g.fill();
      barrels(g, 0.3 * r, 0.36 * r, 0.95 * r, 0.24 * r, 5, a.phase, a.hot);
      rrect(g, -0.42 * r, -0.66 * r, 0.86 * r, 1.32 * r, 0.3 * r);
      fillStroke(g, p.base, 1);
      rrect(g, 0.12 * r, 0.14 * r, 0.4 * r, 0.44 * r, 0.08 * r);
      fillStroke(g, p.dark, 0.7);
      g.fillStyle = p.light;
      g.fillRect(0.2 * r, -0.44 * r, 0.16 * r, 0.44 * r);
    },
  },

  /** Stovepipe: a narrow bot under a wide yoke, with a boxy launch rack at each end of it. */
  stovepipe: {
    hull(g, r, p) { feet(g, r, p, -0.05, 0.42); },
    top(g, r, p, a) {
      g.fillStyle = p.deep;
      g.fillRect(-0.24 * r, -0.72 * r, 0.3 * r, 1.44 * r);
      for (const side of [-1, 1]) {
        const back = side > 0 ? a.kick : 0;
        rrect(g, (-0.72 - 0.12 * back) * r, side * 0.72 * r - 0.25 * r, 1.36 * r, 0.5 * r, 0.06 * r);
        fillStroke(g, p.dark, 0.9);
        g.fillStyle = '#15181d';
        for (const k of [-1, 1]) g.fillRect((0.5 - 0.12 * back) * r, side * 0.72 * r + k * 0.12 * r - 0.07 * r, 0.16 * r, 0.14 * r);
      }
      ellipse(g, -0.06 * r, 0, 0.46 * r, 0.42 * r);
      fillStroke(g, p.base, 1);
      ellipse(g, 0.2 * r, 0, 0.13 * r, 0.2 * r);
      g.fillStyle = p.light;
      g.fill();
    },
  },

  /** Gadfly: a fast scout buggy. Arrowhead body, four wheels, a light gun on a ring. */
  gadfly: {
    hull(g, r, p) {
      g.fillStyle = p.deep;
      for (const fx of [-0.55, 0.42]) for (const side of [-1, 1]) {
        g.fillRect(fx * r - 0.16 * r, side * 0.6 * r - 0.1 * r, 0.32 * r, 0.2 * r);
      }
      poly(g, [1.05 * r, 0, 0.18 * r, 0.52 * r, -0.82 * r, 0.44 * r, -0.6 * r, 0, -0.82 * r, -0.44 * r, 0.18 * r, -0.52 * r]);
      fillStroke(g, p.base, 1.1);
      ellipse(g, 0.42 * r, 0, 0.2 * r, 0.14 * r);
      g.fillStyle = p.light;
      g.fill();
    },
    top(g, r, p, a) {
      g.fillStyle = '#2b3038';
      g.fillRect((0.05 - 0.12 * a.kick) * r, -0.07 * r, 0.78 * r, 0.14 * r);
      ellipse(g, -0.12 * r, 0, 0.22 * r, 0.22 * r);
      fillStroke(g, p.dark, 0.8);
    },
  },

  /** Anvil: a light tank. Tracked hull, round turret, one short gun. */
  anvil: {
    hull(g, r, p) {
      tracks(g, r, p, 0.92, 0.48);
      rrect(g, -0.82 * r, -0.56 * r, 1.6 * r, 1.12 * r, 0.18 * r);
      fillStroke(g, p.base, 1.2);
      g.fillStyle = p.dark;
      poly(g, [0.78 * r, -0.4 * r, 0.78 * r, 0.4 * r, 0.52 * r, 0.5 * r, 0.52 * r, -0.5 * r]);
      g.fill();
    },
    top(g, r, p, a) {
      g.fillStyle = p.deep;
      g.fillRect((0.24 - 0.2 * a.kick) * r, -0.1 * r, 1.08 * r, 0.2 * r);
      g.fillRect((1.12 - 0.2 * a.kick) * r, -0.15 * r, 0.2 * r, 0.3 * r);
      ellipse(g, -0.06 * r, 0, 0.42 * r, 0.42 * r);
      fillStroke(g, p.light, 1);
      ellipse(g, -0.16 * r, -0.14 * r, 0.12 * r, 0.12 * r);
      g.fillStyle = p.dark;
      g.fill();
    },
  },

  /** Riveter: the Anvil's hull with a cut-off nose, a slab-sided turret, and a fat barrel cluster in place of the gun. */
  riveter: {
    hull(g, r, p) {
      tracks(g, r, p, 0.92, 0.5);
      poly(g, [0.86 * r, -0.26 * r, 0.86 * r, 0.26 * r, 0.56 * r, 0.58 * r, -0.86 * r, 0.58 * r, -0.86 * r, -0.58 * r, 0.56 * r, -0.58 * r]);
      fillStroke(g, p.base, 1.2);
      g.fillStyle = p.dark;
      for (let k = 0; k < 3; k++) g.fillRect((-0.8 + k * 0.13) * r, -0.36 * r, 0.06 * r, 0.72 * r);
    },
    top(g, r, p, a) {
      barrels(g, 0.32 * r, 0, 0.98 * r, 0.27 * r, 6, a.phase, a.hot);
      poly(g, [0.42 * r, -0.3 * r, 0.42 * r, 0.3 * r, 0.1 * r, 0.48 * r, -0.5 * r, 0.36 * r, -0.5 * r, -0.36 * r, 0.1 * r, -0.48 * r]);
      fillStroke(g, p.light, 1);
      rrect(g, -0.42 * r, -0.24 * r, 0.34 * r, 0.48 * r, 0.06 * r);
      fillStroke(g, p.dark, 0.7);
    },
  },

  /** Slab: a heavy tank. Low, wide and flat-sided, skirts over its tracks, the turret set well back behind one long gun with a block at the muzzle. */
  slab: {
    hull(g, r, p) {
      tracks(g, r, p, 1.0, 0.56);
      poly(g, [1.02 * r, -0.44 * r, 1.02 * r, 0.44 * r, 0.7 * r, 0.7 * r, -0.98 * r, 0.7 * r, -0.98 * r, -0.7 * r, 0.7 * r, -0.7 * r]);
      fillStroke(g, p.base, 1.4);
      g.fillStyle = p.dark;
      for (const side of [-1, 1]) { // skirt plates
        for (let k = 0; k < 4; k++) g.fillRect((-0.9 + k * 0.41) * r, side > 0 ? 0.53 * r : -0.66 * r, 0.35 * r, 0.13 * r);
      }
      poly(g, [0.98 * r, -0.36 * r, 0.98 * r, 0.36 * r, 0.76 * r, 0.44 * r, 0.76 * r, -0.44 * r]);
      g.fillStyle = p.light;
      g.fill();
      g.fillStyle = p.deep; // engine louvres
      for (let k = 0; k < 3; k++) g.fillRect((-0.92 + k * 0.1) * r, -0.34 * r, 0.05 * r, 0.68 * r);
    },
    top(g, r, p, a) {
      const x = (0.2 - 0.26 * a.kick) * r;
      rrect(g, x, -0.13 * r, 1.36 * r, 0.26 * r, 0.03 * r);
      fillStroke(g, '#3c444f', 0.9);
      rrect(g, x + 1.22 * r, -0.22 * r, 0.28 * r, 0.44 * r, 0.05 * r);
      fillStroke(g, p.deep, 0.9);
      poly(g, [0.42 * r, -0.26 * r, 0.42 * r, 0.26 * r, 0.16 * r, 0.5 * r, -0.62 * r, 0.46 * r, -0.74 * r, 0.24 * r, -0.74 * r, -0.24 * r, -0.62 * r, -0.46 * r, 0.16 * r, -0.5 * r]);
      fillStroke(g, p.light, 1.2);
      rrect(g, -0.52 * r, -0.28 * r, 0.42 * r, 0.56 * r, 0.05 * r);
      fillStroke(g, p.dark, 0.8);
      ellipse(g, 0.06 * r, 0.26 * r, 0.1 * r, 0.1 * r);
      g.fillStyle = p.deep;
      g.fill();
    },
  },

  /** Millstone: the Slab's hull with its corners cut, and on it a great round grooved turret like the stone it's called after, with a barrel cluster as thick as a drum. */
  millstone: {
    hull(g, r, p) {
      tracks(g, r, p, 1.0, 0.58);
      poly(g, [1.0 * r, -0.3 * r, 1.0 * r, 0.3 * r, 0.62 * r, 0.72 * r, -0.72 * r, 0.72 * r, -1.0 * r, 0.44 * r, -1.0 * r, -0.44 * r, -0.72 * r, -0.72 * r, 0.62 * r, -0.72 * r]);
      fillStroke(g, p.base, 1.4);
      g.fillStyle = p.light;
      poly(g, [0.94 * r, -0.24 * r, 0.94 * r, 0.24 * r, 0.8 * r, 0.38 * r, 0.8 * r, -0.38 * r]);
      g.fill();
      g.fillStyle = p.dark;
      for (const side of [-1, 1]) g.fillRect(-0.6 * r, side > 0 ? 0.56 * r : -0.68 * r, 1.1 * r, 0.12 * r);
    },
    top(g, r, p, a) {
      barrels(g, 0.34 * r, 0, 1.08 * r, 0.33 * r, 7, a.phase, a.hot);
      rrect(g, 0.24 * r, -0.42 * r, 0.3 * r, 0.84 * r, 0.08 * r);
      fillStroke(g, p.dark, 0.9);
      ellipse(g, -0.16 * r, 0, 0.6 * r, 0.6 * r);
      fillStroke(g, p.light, 1.2);
      g.strokeStyle = p.dark; // grooves, cut slantwise like a millstone's
      g.lineWidth = 0.07 * r;
      g.beginPath();
      for (let k = 0; k < 8; k++) {
        const b = (k / 8) * TAU, c = b + 0.55;
        g.moveTo(-0.16 * r + Math.cos(b) * 0.24 * r, Math.sin(b) * 0.24 * r);
        g.lineTo(-0.16 * r + Math.cos(c) * 0.52 * r, Math.sin(c) * 0.52 * r);
      }
      g.stroke();
      ellipse(g, -0.16 * r, 0, 0.19 * r, 0.19 * r);
      fillStroke(g, p.deep, 0.8);
    },
  },

  /** Highball: an artillery truck. Cab in front, open bed behind, one long tube over the lot. */
  highball: {
    hull(g, r, p) {
      wheels(g, r, p, [-0.72, -0.3, 0.62], 0.56);
      rrect(g, -1.02 * r, -0.46 * r, 1.42 * r, 0.92 * r, 0.08 * r);
      fillStroke(g, p.dark, 1.1);
      rrect(g, 0.44 * r, -0.5 * r, 0.56 * r, 1.0 * r, 0.16 * r);
      fillStroke(g, p.base, 1.1);
      g.fillStyle = p.light;
      g.fillRect(0.76 * r, -0.36 * r, 0.12 * r, 0.72 * r);
    },
    top(g, r, p, a) {
      ellipse(g, -0.3 * r, 0, 0.42 * r, 0.42 * r);
      fillStroke(g, p.base, 1);
      const x = (-0.72 - 0.3 * a.kick) * r;
      rrect(g, x, -0.15 * r, 1.86 * r, 0.3 * r, 0.05 * r);
      fillStroke(g, '#4a525d', 0.9);
      g.fillStyle = '#262b32';
      g.fillRect(x + 1.62 * r, -0.2 * r, 0.24 * r, 0.4 * r);
      g.fillStyle = p.light;
      g.fillRect(x + 0.1 * r, -0.24 * r, 0.3 * r, 0.48 * r);
    },
  },

  /** Drumroll: a long eight-wheeled carrier with a big upright drum of mortar tubes that turns as it fires. */
  drumroll: {
    hull(g, r, p) {
      wheels(g, r, p, [-0.78, -0.36, 0.2, 0.64], 0.6);
      poly(g, [1.0 * r, -0.3 * r, 1.0 * r, 0.3 * r, 0.72 * r, 0.52 * r, -1.0 * r, 0.52 * r, -1.0 * r, -0.52 * r, 0.72 * r, -0.52 * r]);
      fillStroke(g, p.base, 1.1);
      g.fillStyle = p.light;
      g.fillRect(0.72 * r, -0.26 * r, 0.12 * r, 0.52 * r);
    },
    top(g, r, p, a) {
      poly(g, [0.5 * r, -0.2 * r, 0.5 * r, 0.2 * r, -0.1 * r, 0.62 * r, -0.72 * r, 0.42 * r, -0.72 * r, -0.42 * r, -0.1 * r, -0.62 * r]);
      fillStroke(g, p.dark, 1);
      ellipse(g, -0.12 * r, 0, 0.5 * r, 0.5 * r);
      fillStroke(g, '#3b424c', 1);
      for (let k = 0; k < 6; k++) {
        const b = a.phase + (k / 6) * TAU;
        ellipse(g, -0.12 * r + Math.cos(b) * 0.31 * r, Math.sin(b) * 0.31 * r, 0.12 * r, 0.12 * r);
        g.fillStyle = metal(a.hot, 14);
        g.fill();
      }
      ellipse(g, -0.12 * r, 0, 0.1 * r, 0.1 * r);
      g.fillStyle = p.light;
      g.fill();
    },
  },

  /**
   * Needle: a sniper. Thin from front to back and square in the shoulders, on long narrow feet set
   * one ahead of the other, with both arms out along a beam rifle that's longer than the bot is wide.
   */
  needle: {
    hull(g, r, p) {
      g.fillStyle = p.deep;
      for (const side of [-1, 1]) {
        ellipse(g, (-0.06 - 0.28 * side) * r, side * 0.5 * r, 0.44 * r, 0.16 * r);
        g.fill();
      }
    },
    top(g, r, p, a) {
      for (const side of [-1, 1]) { // two cells on its back
        rrect(g, -1.04 * r, side * 0.21 * r - 0.16 * r, 0.56 * r, 0.32 * r, 0.1 * r);
        fillStroke(g, p.dark, 0.8);
        g.fillStyle = p.beam;
        g.fillRect(-0.94 * r, side * 0.21 * r - 0.06 * r, 0.26 * r, 0.12 * r);
      }
      const x = -0.16 * a.kick * r;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const [width, colour] of [[0.29 * r, OUTLINE], [0.18 * r, p.light]]) { // the left arm well out along the rifle, the right one at the trigger
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.beginPath();
        g.moveTo(-0.22 * r, -0.46 * r);
        g.lineTo(0.34 * r, -0.4 * r);
        g.lineTo(x + 0.7 * r, -0.04 * r);
        g.moveTo(-0.22 * r, 0.46 * r);
        g.lineTo(0.16 * r, 0.4 * r);
        g.lineTo(x + 0.28 * r, 0.04 * r);
        g.stroke();
      }
      poly(g, [0.08 * r, -0.18 * r, 0.08 * r, 0.18 * r, -0.04 * r, 0.62 * r, -0.42 * r, 0.58 * r, -0.6 * r, 0.18 * r, -0.6 * r, -0.18 * r, -0.42 * r, -0.58 * r, -0.04 * r, -0.62 * r]);
      fillStroke(g, p.base, 0.9);
      rrect(g, x - 0.3 * r, -0.105 * r, 1.8 * r, 0.21 * r, 0.03 * r);
      fillStroke(g, p.pale, 0.55);
      rrect(g, x - 0.62 * r, -0.15 * r, 0.46 * r, 0.3 * r, 0.06 * r);
      fillStroke(g, p.light, 0.55);
      g.fillStyle = p.deep; // rings along it
      for (const k of [0.98, 1.18]) g.fillRect(x + k * r, -0.19 * r, 0.08 * r, 0.38 * r);
      ellipse(g, x + 1.46 * r, 0, 0.13 * r, 0.2 * r);
      fillStroke(g, p.beam, 0.55);
      ellipse(g, -0.16 * r, -0.33 * r, 0.16 * r, 0.16 * r); // its head, down beside the sight
      fillStroke(g, p.light, 0.55);
    },
  },

  /** Volley: a missile truck, on wheels in front and tracks behind. A cab in two halves, and over the rest a great crate on a turntable, its open end showing eight tubes in two rows. */
  volley: {
    hull(g, r, p) {
      g.fillStyle = p.deep;
      for (const side of [-1, 1]) g.fillRect(-1.02 * r, side > 0 ? 0.5 * r : -0.82 * r, 1.22 * r, 0.32 * r);
      g.strokeStyle = 'rgba(0,0,0,0.35)';
      g.lineWidth = 0.6;
      g.beginPath();
      for (let k = 0; k < 5; k++) {
        for (const side of [-1, 1]) {
          g.moveTo((-0.88 + k * 0.24) * r, side * 0.5 * r);
          g.lineTo((-0.88 + k * 0.24) * r, side * 0.82 * r);
        }
      }
      g.stroke();
      wheels(g, r, p, [0.7], 0.66);
      rrect(g, -1.06 * r, -0.54 * r, 1.7 * r, 1.08 * r, 0.06 * r);
      fillStroke(g, p.dark, 1.1);
      for (const side of [-1, 1]) { // the two halves of the cab
        poly(g, [0.5 * r, side * 0.1 * r, 1.06 * r, side * 0.1 * r, 1.06 * r, side * 0.44 * r, 0.9 * r, side * 0.58 * r, 0.5 * r, side * 0.58 * r]);
        fillStroke(g, p.base, 1);
        g.fillStyle = p.light;
        g.fillRect(0.84 * r, side > 0 ? 0.18 * r : -0.46 * r, 0.12 * r, 0.28 * r);
      }
    },
    top(g, r, p, a) {
      const x = -0.07 * a.kick * r;
      g.fillStyle = p.deep; // the arms that tip it up
      for (const side of [-1, 1]) g.fillRect(-0.5 * r, side * 0.72 * r - 0.09 * r, 0.7 * r, 0.18 * r);
      rrect(g, x - 0.84 * r, -0.7 * r, 1.46 * r, 1.4 * r, 0.08 * r);
      fillStroke(g, p.base, 1.2);
      g.fillStyle = p.dark; // its lid, ribbed over the tubes
      for (let k = -1; k <= 1; k++) g.fillRect(x - 0.76 * r, k * 0.33 * r - 0.035 * r, 0.72 * r, 0.07 * r);
      g.fillStyle = p.light;
      g.fillRect(x - 0.06 * r, -0.64 * r, 0.08 * r, 1.28 * r);
      g.fillStyle = '#15181d'; // the open end
      g.fillRect(x + 0.04 * r, -0.64 * r, 0.53 * r, 1.28 * r);
      for (const [fill, rx, ry] of [['#4a525d', 0.12, 0.15], [p.pale, 0.075, 0.095]]) { // eight tubes, and a nose in each
        g.fillStyle = fill;
        g.beginPath();
        for (const row of [0.17, 0.44]) {
          for (let k = 0; k < 4; k++) {
            const y = (k - 1.5) * 0.32 * r;
            g.moveTo(x + (row + rx) * r, y);
            g.ellipse(x + row * r, y, rx * r, ry * r, 0, 0, TAU);
          }
        }
        g.fill();
      }
    },
  },

  /**
   * Murk: a jammer, with no gun. A squat round-backed hull on four fat wheels, a copper coil lying
   * on top of it, and on the mast in the middle a dish out to one side and two whips to the other.
   * They'd go round with a.phase, if it ever had one.
   */
  murk: {
    hull(g, r, p) {
      g.fillStyle = p.deep;
      for (const fx of [-0.56, 0.56]) for (const side of [-1, 1]) {
        rrect(g, (fx - 0.27) * r, side * 0.74 * r - 0.19 * r, 0.54 * r, 0.38 * r, 0.1 * r);
        g.fill();
      }
      g.beginPath();
      g.moveTo(0.94 * r, -0.36 * r);
      g.lineTo(0.94 * r, 0.36 * r);
      g.lineTo(0.64 * r, 0.66 * r);
      g.lineTo(-0.36 * r, 0.66 * r);
      g.arc(-0.36 * r, 0, 0.66 * r, TAU / 4, -TAU / 4);
      g.lineTo(0.64 * r, -0.66 * r);
      g.closePath();
      fillStroke(g, p.base, 1.2);
      g.fillStyle = p.light;
      g.fillRect(0.76 * r, -0.32 * r, 0.1 * r, 0.64 * r);
    },
    top(g, r, p, a) {
      const cx = -0.2 * r;
      ellipse(g, cx, 0, 0.64 * r, 0.64 * r);
      fillStroke(g, p.deep, 1);
      g.lineWidth = 0.17 * r; // two thick turns of copper
      g.strokeStyle = p.coil;
      g.beginPath();
      for (const k of [0.27, 0.5]) {
        g.moveTo(cx + k * r, 0);
        g.arc(cx, 0, k * r, 0, TAU);
      }
      g.stroke();
      const b = a.phase - 0.62, c = Math.cos(b), s = Math.sin(b);
      const at = (u, v) => [cx + (c * u - s * v) * r, (s * u + c * v) * r];
      g.lineCap = 'round';
      for (const [width, colour] of [[0.2, OUTLINE], [0.09, p.pale]]) {
        g.lineWidth = width * r;
        g.strokeStyle = colour;
        g.beginPath();
        for (const [u, v] of [[-0.74, -0.34], [-0.74, 0.34], [0.5, 0]]) {
          g.moveTo(cx, 0);
          g.lineTo(...at(u, v));
        }
        g.stroke();
      }
      g.beginPath(); // the dish: its bowl, the hollow of it, and the stub it listens with
      g.ellipse(...at(0.6, 0), 0.24 * r, 0.5 * r, b, 0, TAU);
      fillStroke(g, p.pale, 0.9);
      g.beginPath();
      g.ellipse(...at(0.65, 0), 0.15 * r, 0.38 * r, b, 0, TAU);
      g.fillStyle = p.dark;
      g.fill();
      g.beginPath();
      g.arc(...at(0.8, 0), 0.1 * r, 0, TAU);
      fillStroke(g, p.coil, 0.6);
      ellipse(g, cx, 0, 0.18 * r, 0.18 * r);
      fillStroke(g, p.light, 0.8);
    },
  },

  /**
   * Steeplejack: a giant, half a building on two legs. It carries its own chimney up its back, with
   * rungs beside it, a violet heart in its chest, and a cannon as long as a tank for each arm.
   * a.arm: which of them fired last, -1 the left or 1 the right.
   */
  steeplejack: {
    hull(g, r, p, a) { legs(g, r, p, a?.stride ?? 0.7, 0.5); },
    top(g, r, p, a) {
      for (const side of [-1, 1]) {
        const y = side * r, back = (a.arm ?? 1) === side ? 0.24 * a.kick : 0;
        rrect(g, (0.3 - back) * r, y - 0.12 * r, 1.1 * r, 0.24 * r, 0.03 * r);
        fillStroke(g, '#3c444f', 1.1);
        rrect(g, (1.24 - back) * r, y - 0.2 * r, 0.26 * r, 0.4 * r, 0.05 * r);
        fillStroke(g, p.deep, 1.1);
        rrect(g, (0.34 - back * 0.4) * r, y - 0.2 * r, 0.34 * r, 0.4 * r, 0.06 * r);
        fillStroke(g, '#8e99a5', 1);
      }
      rrect(g, -0.34 * r, -0.96 * r, 0.5 * r, 1.92 * r, 0.12 * r); // the yoke from shoulder to shoulder
      fillStroke(g, p.dark, 1.4);
      for (const side of [-1, 1]) {
        poly(g, [0.44 * r, side * 0.82 * r, 0.44 * r, side * 1.18 * r, 0.2 * r, side * 1.3 * r, -0.44 * r, side * 1.3 * r, -0.56 * r, side * 1.14 * r, -0.56 * r, side * 0.78 * r, -0.3 * r, side * 0.7 * r, 0.24 * r, side * 0.7 * r]);
        fillStroke(g, p.base, 1.4);
        g.fillStyle = p.light;
        g.fillRect(-0.4 * r, side * r - 0.06 * r, 0.66 * r, 0.12 * r);
      }
      poly(g, [0.52 * r, -0.2 * r, 0.52 * r, 0.2 * r, 0.3 * r, 0.52 * r, -0.44 * r, 0.56 * r, -0.72 * r, 0.36 * r, -0.72 * r, -0.36 * r, -0.44 * r, -0.56 * r, 0.3 * r, -0.52 * r]);
      fillStroke(g, p.base, 1.6);
      poly(g, [0.46 * r, -0.16 * r, 0.46 * r, 0.16 * r, 0.28 * r, 0.36 * r, 0.04 * r, 0.36 * r, 0.04 * r, -0.36 * r, 0.28 * r, -0.36 * r]);
      fillStroke(g, p.light, 1);
      ellipse(g, 0.22 * r, 0, 0.14 * r, 0.14 * r);
      fillStroke(g, p.rift, 1);
      ellipse(g, 0.22 * r, 0, 0.06 * r, 0.06 * r);
      g.fillStyle = '#ffffff';
      g.fill();
      g.strokeStyle = p.deep; // rungs up its back
      g.lineWidth = 0.05 * r;
      g.beginPath();
      for (let k = 0; k < 4; k++) {
        g.moveTo((-0.06 - k * 0.12) * r, 0.36 * r);
        g.lineTo((-0.06 - k * 0.12) * r, 0.52 * r);
      }
      g.stroke();
      ellipse(g, -0.44 * r, -0.06 * r, 0.32 * r, 0.32 * r); // the chimney
      fillStroke(g, '#8e99a5', 1.3);
      ellipse(g, -0.44 * r, -0.06 * r, 0.22 * r, 0.22 * r);
      fillStroke(g, '#14171b', 0.8);
    },
  },

  /** Carousel: the same giant under a striped canopy that goes round as its guns spin, and a barrel cluster as thick as a tree for each arm. */
  carousel: {
    hull(g, r, p, a) { legs(g, r, p, a?.stride ?? 0.7, 0.5); },
    top(g, r, p, a) {
      for (const side of [-1, 1]) {
        const y = side * 0.97 * r;
        barrels(g, 0.34 * r, y, 1.12 * r, 0.24 * r, 7, side * a.phase, a.hot);
        rrect(g, 0.98 * r, y - 0.29 * r, 0.16 * r, 0.58 * r, 0.05 * r); // the band that holds them together
        fillStroke(g, p.dark, 1);
        rrect(g, 0.2 * r, y - 0.31 * r, 0.32 * r, 0.62 * r, 0.09 * r);
        fillStroke(g, p.dark, 1.2);
        ellipse(g, -0.12 * r, y, 0.4 * r, 0.36 * r);
        fillStroke(g, p.base, 1.4);
        ellipse(g, -0.12 * r, y, 0.17 * r, 0.15 * r);
        fillStroke(g, p.deep, 0.9);
      }
      const cx = -0.1 * r, R = 0.68 * r, turn = a.phase * 0.12;
      ellipse(g, cx, 0, R, R);
      fillStroke(g, p.light, 1.6);
      g.fillStyle = p.base;
      for (let k = 0; k < 7; k++) {
        const b = turn + (k / 7) * TAU;
        g.beginPath();
        g.moveTo(cx, 0);
        g.arc(cx, 0, R * 0.93, b, b + TAU / 14);
        g.closePath();
        g.fill();
      }
      g.strokeStyle = p.dark;
      g.lineWidth = 0.08 * r;
      g.beginPath();
      g.arc(cx, 0, R * 0.92, 0, TAU);
      g.stroke();
      ellipse(g, cx, 0, 0.2 * r, 0.2 * r);
      fillStroke(g, p.rift, 1.1);
      ellipse(g, cx, 0, 0.08 * r, 0.08 * r);
      g.fillStyle = '#ffffff';
      g.fill();
    },
  },

  /**
   * Groundswell: a gun as long as a street on a deck slung between four sets of tracks, each of them
   * as big as a tank. Over the nose three waves, one behind the other.
   */
  groundswell: {
    hull(g, r, p, a) {
      const LINK = 0.17, on = (((a?.run ?? 0) / r) % LINK + LINK) % LINK;
      g.fillStyle = '#4a525d'; // the axles
      for (const x of [-0.6, 0.6]) g.fillRect((x - 0.1) * r, -0.8 * r, 0.2 * r, 1.6 * r);
      for (const x of [-0.6, 0.6]) {
        for (const side of [-1, 1]) {
          const y = side * 0.72;
          rrect(g, (x - 0.45) * r, (y - 0.23) * r, 0.9 * r, 0.46 * r, 0.1 * r);
          fillStroke(g, p.deep, 1.4);
          g.strokeStyle = 'rgba(190,200,212,0.34)'; // links, going round
          g.lineWidth = 0.045 * r;
          g.beginPath();
          for (let k = x - 0.41 + (LINK - on); k < x + 0.42; k += LINK) {
            g.moveTo(k * r, (y - 0.2) * r);
            g.lineTo(k * r, (y + 0.2) * r);
          }
          g.stroke();
          rrect(g, (x - 0.32) * r, (y - 0.1) * r, 0.64 * r, 0.2 * r, 0.05 * r);
          fillStroke(g, p.dark, 1);
          g.fillStyle = p.light;
          g.fillRect((x - 0.2) * r, (y - 0.03) * r, 0.4 * r, 0.06 * r);
        }
      }
      poly(g, [1.06 * r, -0.3 * r, 1.06 * r, 0.3 * r, 0.86 * r, 0.47 * r, -0.92 * r, 0.47 * r, -1.08 * r, 0.32 * r, -1.08 * r, -0.32 * r, -0.92 * r, -0.47 * r, 0.86 * r, -0.47 * r]);
      fillStroke(g, p.base, 1.6);
      g.strokeStyle = p.light;
      g.lineWidth = 0.07 * r;
      g.lineCap = 'round';
      g.beginPath();
      for (const x of [0.62, 0.77, 0.92]) {
        g.moveTo((x - 0.1) * r, -0.3 * r);
        g.quadraticCurveTo((x + 0.12) * r, 0, (x - 0.1) * r, 0.3 * r);
      }
      g.stroke();
      g.fillStyle = p.deep; // engine louvres
      for (let k = 0; k < 3; k++) g.fillRect((-1 + k * 0.1) * r, -0.28 * r, 0.05 * r, 0.56 * r);
    },
    top(g, r, p, a) {
      const back = 0.3 * a.kick;
      ellipse(g, -0.1 * r, 0, 0.5 * r, 0.5 * r);
      fillStroke(g, p.dark, 1.3);
      for (const side of [-1, 1]) {
        rrect(g, -0.62 * r, (side * 0.27 - 0.075) * r, 0.98 * r, 0.15 * r, 0.04 * r);
        fillStroke(g, '#515a65', 1);
      }
      rrect(g, (0.1 - back) * r, -0.15 * r, 0.96 * r, 0.3 * r, 0.03 * r);
      fillStroke(g, '#3c444f', 1.2);
      rrect(g, (0.98 - back) * r, -0.11 * r, 0.7 * r, 0.22 * r, 0.03 * r);
      fillStroke(g, '#4a525d', 1.1);
      rrect(g, (1.6 - back) * r, -0.17 * r, 0.2 * r, 0.34 * r, 0.04 * r);
      fillStroke(g, p.deep, 1.1);
      g.fillStyle = 'rgba(255,255,255,0.2)';
      g.fillRect((0.16 - back) * r, -0.1 * r, 1.4 * r, 0.05 * r);
      rrect(g, (-0.82 - back * 0.6) * r, -0.2 * r, 0.52 * r, 0.4 * r, 0.06 * r); // the breech
      fillStroke(g, '#8e99a5', 1.2);
      poly(g, [0.34 * r, -0.46 * r, 0.34 * r, -0.19 * r, -0.14 * r, -0.19 * r, -0.14 * r, 0.19 * r, 0.34 * r, 0.19 * r, 0.34 * r, 0.46 * r, 0.1 * r, 0.6 * r, -0.44 * r, 0.52 * r, -0.44 * r, -0.52 * r, 0.1 * r, -0.6 * r]);
      fillStroke(g, p.light, 1.4);
      for (const side of [-1, 1]) {
        ellipse(g, -0.14 * r, side * 0.37 * r, 0.1 * r, 0.1 * r);
        fillStroke(g, p.rift, 1);
      }
    },
  },
};

/**
 * Where a gun's marks go, in radii in the gun's own frame: how far along the foremost
 * one is (x) and how far apart they are (gap), the middle of the barrel (y) and half how
 * thick it is (w), and how far it kicks back (kick). A Stovepipe's go on its right rack.
 */
const BANDS = {
  prime: { x: 1.02, gap: 0.24, y: 0, w: 0.3, kick: 0.16 },
  trooper: { x: 1.12, gap: 0.3, y: 0.43, w: 0.15, kick: 0.18 },
  chatter: { x: 1.02, gap: 0.27, y: 0.36, w: 0.26, kick: 0 },
  stovepipe: { x: 0.4, gap: 0.34, y: 0.72, w: 0.27, kick: 0.12 },
  gadfly: { x: 0.7, gap: 0.26, y: 0, w: 0.1, kick: 0.12 },
  anvil: { x: 0.98, gap: 0.24, y: 0, w: 0.12, kick: 0.2 },
  riveter: { x: 1.14, gap: 0.24, y: 0, w: 0.28, kick: 0 },
  highball: { x: 0.78, gap: 0.26, y: 0, w: 0.16, kick: 0.3 },
  drumroll: { x: 0.72, gap: 0.24, y: 0, w: 0.3, kick: 0 },
  slab: { x: 1.16, gap: 0.22, y: 0, w: 0.14, kick: 0.26 },
  millstone: { x: 1.26, gap: 0.22, y: 0, w: 0.34, kick: 0 },
  needle: { x: 1.4, gap: 0.24, y: 0, w: 0.1, kick: 0.16 },
  volley: { x: -0.1, gap: 0.24, y: 0, w: 0.62, kick: 0.07 }, // straps round the crate
  steeplejack: { x: 1.16, gap: 0.18, y: 1, w: 0.13, kick: 0 },
  carousel: { x: 0.94, gap: 0.18, y: 0.97, w: 0.2, kick: 0 },
  groundswell: { x: 1.4, gap: 0.18, y: 0, w: 0.12, kick: 0.3 },
};

/**
 * Marks: clamps cut from wrecks and bolted round the gun, one for each. Drawn in the
 * gun's frame, over `top`. px is a screen pixel in world units: they stay big enough to
 * count for as long as that leaves something of the unit to see.
 */
export function drawMarks(g, type, r, n, kick, px) {
  const b = BANDS[type];
  if (!b) return;
  const least = Math.min(px, r / 7);
  const thick = Math.max(0.14 * r, 1.7 * least), gap = Math.max(b.gap * r, thick + 1.4 * least), half = Math.max((b.w + 0.1) * r, 2.6 * least), rim = Math.max(0.05 * r, 0.8 * least);
  const x = (b.x - b.kick * kick) * r - thick / 2, y = b.y * r;
  g.fillStyle = OUTLINE;
  for (let k = 0; k < n; k++) g.fillRect(x - k * gap - rim, y - half - rim, thick + 2 * rim, 2 * (half + rim));
  g.fillStyle = '#f3eeff';
  for (let k = 0; k < n; k++) g.fillRect(x - k * gap, y - half, thick, 2 * half);
  if (r < 7 * px) return; // too small for more than that
  g.fillStyle = '#8f7fc4'; // the far side in shade, and a bolt
  for (let k = 0; k < n; k++) {
    g.fillRect(x - k * gap, y + half * 0.45, thick, half * 0.55);
    g.fillRect(x - k * gap + thick * 0.25, y - half - 0.09 * r, thick * 0.5, 0.09 * r);
  }
}

/**
 * Strategic icons for zoomed-out views: fixed size on screen, no facing.
 * Shapes echo the silhouettes: hexagon Prime, round bots, a plus for the
 * rocket bot, square tanks, arrowhead buggy, wide bars for artillery. A dark
 * middle marks the rotary version, a yellow one a builder. Heavy tanks are square with
 * the corners cut and bigger than the light ones; so are Advanced Builders, next to the
 * plain ones. The Needle is a thin upright sliver, the Volley a crate with two rows of tubes,
 * the Murk a dome with a white middle. Giants are an H, arms and all, bigger than anything else, and
 * the Groundswell a bar as wide as that, on four feet. s is one CSS pixel in world units.
 */
export function drawIcon(g, type, x, y, s, p) {
  g.fillStyle = p.base;
  g.strokeStyle = OUTLINE;
  g.lineWidth = 1.2 * s;
  let middle = null;
  switch (type) {
    case 'prime': {
      const R = 6 * s;
      const pts = [];
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * TAU + Math.PI / 6;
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
    case 'chatter':
      middle = '#10141a'; // falls through
    case 'trooper':
      ellipse(g, x, y, 2.9 * s, 2.9 * s);
      break;
    case 'builderBot':
      middle = BUILDER;
      ellipse(g, x, y, 3.3 * s, 3.3 * s);
      break;
    case 'stovepipe': {
      const a = 1.2 * s, b = 3.4 * s;
      poly(g, [x - a, y - b, x + a, y - b, x + a, y - a, x + b, y - a, x + b, y + a, x + a, y + a,
        x + a, y + b, x - a, y + b, x - a, y + a, x - b, y + a, x - b, y - a, x - a, y - a]);
      break;
    }
    case 'advancedBot':
      middle = BUILDER;
      ellipse(g, x, y, 4.4 * s, 4.4 * s);
      break;
    case 'advancedRover':
      middle = BUILDER;
      g.beginPath();
      g.rect(x - 4.3 * s, y - 4.3 * s, 8.6 * s, 8.6 * s);
      break;
    case 'millstone':
      middle = '#10141a'; // falls through
    case 'slab': {
      const a = 4.6 * s, c = 2.5 * s;
      poly(g, [x - c, y - a, x + c, y - a, x + a, y - c, x + a, y + c, x + c, y + a, x - c, y + a, x - a, y + c, x - a, y - c]);
      break;
    }
    case 'riveter':
      middle = '#10141a'; // falls through
    case 'anvil':
      g.beginPath();
      g.rect(x - 3 * s, y - 3 * s, 6 * s, 6 * s);
      break;
    case 'builderRover':
      middle = BUILDER;
      g.beginPath();
      g.rect(x - 3.4 * s, y - 3.4 * s, 6.8 * s, 6.8 * s);
      break;
    case 'drumroll':
      middle = '#10141a'; // falls through
    case 'highball':
      g.beginPath();
      g.rect(x - 4.6 * s, y - 2.2 * s, 9.2 * s, 4.4 * s);
      break;
    case 'needle': {
      const a = 2.3 * s, b = 6.2 * s;
      poly(g, [x, y - b, x + a, y, x, y + b, x - a, y]);
      break;
    }
    case 'volley':
      g.beginPath();
      g.rect(x - 4.6 * s, y - 3.6 * s, 9.2 * s, 7.2 * s);
      break;
    case 'murk':
      middle = '#ffffff';
      g.beginPath();
      g.arc(x, y + 0.6 * s, 4.4 * s, Math.PI, TAU);
      g.lineTo(x + 4.4 * s, y + 3.2 * s);
      g.lineTo(x - 4.4 * s, y + 3.2 * s);
      g.closePath();
      break;
    case 'steeplejack':
    case 'carousel': {
      const a = 7.2 * s, b = 3.6 * s, c = 2.4 * s, d = 6.4 * s;
      poly(g, [x - a, y - d, x - b, y - d, x - b, y - c, x + b, y - c, x + b, y - d, x + a, y - d, x + a, y + d, x + b, y + d, x + b, y + c, x - b, y + c, x - b, y + d, x - a, y + d]);
      g.fill();
      g.stroke();
      ellipse(g, x, y, 3.4 * s, 3.4 * s);
      middle = type === 'carousel' ? '#10141a' : p.rift;
      break;
    }
    case 'groundswell': {
      const a = 8.4 * s, b = 2.2 * s, c = 5 * s, d = 2.8 * s;
      poly(g, [x - a, y - c, x - b, y - c, x - b, y - d, x + b, y - d, x + b, y - c, x + a, y - c, x + a, y + c, x + b, y + c, x + b, y + d, x - b, y + d, x - b, y + c, x - a, y + c]);
      middle = p.rift;
      break;
    }
    default: // gadfly
      poly(g, [x, y - 3.8 * s, x + 3.3 * s, y + 2.6 * s, x - 3.3 * s, y + 2.6 * s]);
  }
  g.fill();
  g.stroke();
  if (type === 'volley') {
    g.fillStyle = '#10141a';
    for (const row of [-1.9, 0.5]) for (let k = -1; k <= 1; k++) g.fillRect(x + (k * 2.6 - 0.8) * s, y + row * s, 1.6 * s, 1.5 * s);
  }
  if (middle) {
    const R = (middle === BUILDER ? 1.7 : 1.3) * (type.startsWith('advanced') ? 1.4 : type === 'millstone' ? 1.5 : type === 'carousel' || type === 'steeplejack' || type === 'groundswell' ? 1.6 : 1) * s;
    g.fillStyle = middle;
    ellipse(g, x, y, R, R);
    g.fill();
  }
}
