// Building artwork, drawn as vectors in team colours like the units'. Buildings
// never turn, so x runs right and y runs down from the middle of the footprint,
// one unit to a world unit, light from the top left.
//
// Each type has:
//   shadow(s)      its solid parts, as s(path, height): they cast the shadow
//   body(g, p)     everything that never moves. Baked once per type, palette and
//                  scale (see `sprite`), so it can afford detail
//   live(g, p, a)  what moves, drawn every frame, so it's kept to a few strokes.
//                  a: { t, fill, work, turn, charge, on, unit, radius, progress }: t is
//                  simulation time in ms, fill how full the side's store is (0..1),
//                  work whether it's busy, turn how far a wind rotor has gone round,
//                  charge how nearly a gun is loaded, or how strong a dome is (0..1), domed
//                  whether that is up, stock how many missiles are ready and room how many there can be, on whether a radar or
//                  jammer has its Power (if it isn't given, it has); fills how full
//                  the stores for Alloy, Power and Isotope are, for a Vault; the rest is
//                  what a factory is making
//   top(g, p, a)   guns: the part that turns, drawn like a unit's `top` in the gun's
//                  own frame (+x forward), with the same { kick, phase, hot }
//
// Told apart at a glance: the Extractor is an X with a turning screw in a pit,
// the Solar Array two dark striped wings, the Silo a round drum with a gauge, the
// Battery a small block of yellow cells, the Bot Yard a big horseshoe, the Motor
// Yard a square with a round turntable in it, the Wind Turbine three curved vanes
// going round a mast, the Geothermal Tap a glowing dome between two long drums, the
// Pulse Tower a slim ringed barrel on an eight-sided plinth, the Spinner Post a fat
// barrel cluster in a ring of armour, the Barricade a studded block. Tech level 2 is bigger and
// busier: the Deep Extractor a square derrick over two screws, the Fusion Plant a ring of coils
// round a bright heart, the Heavy Motor Yard a long hall split by an open bay with a crane over
// it, the Limelight a hooded lamp, the Turnstile a cluster behind a cross of armour, and the two
// big guns turntables a whole yard across, one with a single huge barrel and one with six.
// The Radar Mast is a lattice with one dish going round on it, the Long-range Radar a round
// railway with an antenna nearly as wide as its ground, the Jammer Tower five fins over a copper
// spiral with static coming off it, and the Advanced Bot Yard a horseshoe with a big fan in each wing.
// All that's about Isotope has some violet in it: the Tap is three claws on a glowing vent, the
// Synthesizer a figure of eight with light running round it, yellow on one side and violet on the
// other, the Vault a strongroom door with three gauges, and the Crucible a foundry six tiles across,
// with a pot of the stuff at the head of a bay that a giant fits in. The two guns that reach across the
// map stand on turntables four tiles wide with a violet ring in them: the Skybreaker's one barrel is longer
// than that and held up by stays, the Skywheel has seven and a great wheel lying behind them that goes
// round. The Bell Jar is a glass bell on a round foot, with a light in it. The Sunfall Silo is a round hatch
// in a sun of twelve rays, with the missile's nose in it once there is one; the Parasol an open umbrella of eight
// panels, with the noses of its two interceptors through the top.

import { TILE } from '../sim/constants.js';
import { BUILDING_DEFS } from '../sim/defs.js';
import { hash2i } from '../sim/rng.js';
import { UNIT_SHAPES, barrels, teamPalette, wreckPalette } from './units.js';

const TAU = Math.PI * 2;
const OUTLINE = 'rgba(10,12,16,0.9)';
const PAD = 18;                // room round a sprite for its shadow, world units
export const POWER_COLOR = '#ffd34d';
export const ALLOY_COLOR = '#c4d2de';
export const ISOTOPE_COLOR = '#b77cff';
const SWEEP_LIT = '#d6f5ff';   // a radar's lamp, and
const STATIC = '#f4f7ff';      // what a jammer gives off, and
const COIL_LIT = '#ffbd78';    // its copper with Power in it
export const AT_REST = Object.freeze({ kick: 0, phase: 0.4, hot: 0 });

/** A team's colours plus the plain materials every building shares. */
export function buildingPalette(hex) {
  return {
    ...teamPalette(hex),
    pad: '#454a4e', padEdge: '#5d6468', floor: '#23272d',
    steel: '#8e99a5', steelLight: '#c3ccd6', steelDark: '#515a65', iron: '#2f353d',
    glass: '#1b2148', glassLight: '#38478c', glassLine: 'rgba(150,176,255,0.55)', shine: 'rgba(255,255,255,0.26)',
    hazard: '#d9a833', pit: '#0c0e11', shard: '#aebbc7', lit: '#ffe6a8',
  };
}

/** The same building, burnt out. */
export function buildingWreckPalette(hex) {
  return {
    ...wreckPalette(hex),
    pad: '#4a4846', padEdge: '#5c5956', floor: '#262524',
    steel: '#6a6967', steelLight: '#7d7b78', steelDark: '#454443', iron: '#2a2928',
    glass: '#17181d', glassLight: '#22242c', glassLine: 'rgba(120,120,130,0.25)', shine: 'rgba(255,255,255,0.04)',
    hazard: '#4a4234', pit: '#0a0a0a', shard: '#4c5054', lit: '#232323',
  };
}

// --- drawing helpers ---

function poly(...pts) {
  const p = new Path2D();
  p.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) p.lineTo(pts[i], pts[i + 1]);
  p.closePath();
  return p;
}

function rect(x, y, w, h, r = 0) {
  const p = new Path2D();
  if (r) p.roundRect(x, y, w, h, r);
  else p.rect(x, y, w, h);
  return p;
}

function disc(x, y, r) {
  const p = new Path2D();
  p.arc(x, y, r, 0, TAU);
  return p;
}

/** A square with its corners cut off. */
const cut = (half, c) => poly(-half + c, -half, half - c, -half, half, -half + c, half, half - c, half - c, half, -half + c, half, -half, half - c, -half, -half + c);

/** A solid part: filled, lit along its top-left edges, shaded along the others, outlined. */
function solid(g, path, fill, { edge = 1.6, line = 1.2, lit = 0.3 } = {}) {
  g.fillStyle = fill;
  g.fill(path);
  g.save();
  g.clip(path);
  g.lineJoin = 'miter';
  g.lineWidth = edge * 2;
  g.translate(edge * 0.5, edge * 0.5);
  g.strokeStyle = `rgba(255,255,255,${lit})`;
  g.stroke(path);
  g.translate(-edge, -edge);
  g.strokeStyle = 'rgba(0,0,0,0.34)';
  g.stroke(path);
  g.restore();
  if (line) {
    g.lineWidth = line;
    g.lineJoin = 'round';
    g.strokeStyle = OUTLINE;
    g.stroke(path);
  }
}

/** The concrete a building stands on. A gap is left at the edge, so neighbours show a seam. */
function slab(g, p, w, h, r = 3) {
  const s = rect(-w / 2 + 1.2, -h / 2 + 1.2, w - 2.4, h - 2.4, r);
  g.fillStyle = p.pad;
  g.fill(s);
  g.lineWidth = 1;
  g.strokeStyle = p.padEdge;
  g.stroke(s);
}

// --- the buildings ---

export const BUILDING_SHAPES = {
  /** Extractor: four legs from the corners to a collar over the pit, and a screw turning in it. */
  extractor: {
    shadow(s) {
      s(disc(0, 0, 21), 11);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) s(poly(x * 29, y * 17, x * 29, y * 29, x * 17, y * 29, x * 6, y * 14, x * 14, y * 6), 7);
    },
    body(g, p) {
      const base = cut(30.5, 11);
      g.fillStyle = p.pad;
      g.fill(base);
      g.lineWidth = 1;
      g.strokeStyle = p.padEdge;
      g.stroke(base);
      // Spoil round the pit.
      g.fillStyle = p.shard;
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * TAU + (hash2i(k, 3, 5) % 100) / 300, d = 23 + (hash2i(k, 4, 5) % 60) / 10, r = 0.9 + (hash2i(k, 5, 5) % 10) / 9;
        g.fillRect(Math.cos(a) * d - r, Math.sin(a) * d - r, r * 2, r * 2);
      }
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        solid(g, poly(x * 26, y * 19, x * 19, y * 26, x * 7, y * 14, x * 14, y * 7), p.steelDark, { edge: 1 });
        solid(g, poly(x * 30, y * 17, x * 30, y * 30, x * 17, y * 30, x * 15, y * 22, x * 22, y * 15), p.base, { edge: 1.8 });
        g.fillStyle = p.light;
        g.fill(disc(x * 24.5, y * 24.5, 2.1));
      }
      solid(g, disc(0, 0, 21), p.base, { edge: 2.2, line: 1.4 });
      const pit = g.createRadialGradient(-2, -3, 2, 0, 0, 15.5);
      pit.addColorStop(0, p.iron);
      pit.addColorStop(1, p.pit);
      g.fillStyle = pit;
      g.fill(disc(0, 0, 15.5));
      g.lineWidth = 1.4;
      g.strokeStyle = OUTLINE;
      g.stroke(disc(0, 0, 15.5));
    },
    live(g, p, a) {
      const turn = a.work ? a.t / 520 : 0.4;
      g.lineCap = 'round';
      for (const [width, colour] of [[5.4, OUTLINE], [3.6, p.steelLight]]) {
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.beginPath();
        for (let k = 0; k < 3; k++) {
          const b = turn + (k / 3) * TAU;
          g.moveTo(Math.cos(b) * 3, Math.sin(b) * 3);
          g.quadraticCurveTo(Math.cos(b + 0.25) * 9, Math.sin(b + 0.25) * 9, Math.cos(b + 0.95) * 12.5, Math.sin(b + 0.95) * 12.5);
        }
        g.stroke();
      }
      g.fillStyle = p.light;
      g.beginPath();
      g.arc(0, 0, 4.4, 0, TAU);
      g.fill();
      g.lineWidth = 1.1;
      g.strokeStyle = OUTLINE;
      g.stroke();
    },
  },

  /** Solar Array: two wings of dark glass either side of a spine. */
  solar: {
    shadow(s) {
      s(rect(-30, -29, 60, 58, 2), 6);
    },
    body(g, p) {
      slab(g, p, 64, 64);
      for (const side of [-1, 1]) {
        const x0 = side < 0 ? -30 : 4.5, w = 25.5, y0 = -29, h = 58;
        solid(g, rect(x0, y0, w, h, 2), p.base, { edge: 1.4 });
        const inX = x0 + 2.6, inW = w - 5.2, rows = 4, gap = 1.8, rh = (h - 5.2 - gap * (rows - 1)) / rows;
        for (let k = 0; k < rows; k++) {
          const y = y0 + 2.6 + k * (rh + gap);
          const sky = g.createLinearGradient(inX, y, inX + inW * 0.5, y + rh);
          sky.addColorStop(0, p.glassLight);
          sky.addColorStop(1, p.glass);
          g.fillStyle = sky;
          g.fillRect(inX, y, inW, rh);
          g.strokeStyle = p.glassLine;
          g.lineWidth = 0.7;
          g.beginPath();
          for (const f of [1 / 3, 2 / 3]) {
            g.moveTo(inX + inW * f, y);
            g.lineTo(inX + inW * f, y + rh);
          }
          g.moveTo(inX, y + rh / 2);
          g.lineTo(inX + inW, y + rh / 2);
          g.stroke();
        }
        // One streak of sky across each wing.
        g.save();
        g.clip(rect(inX, y0 + 2.6, inW, h - 5.2));
        g.fillStyle = p.shine;
        g.fill(poly(inX - 4, y0 + 26, inX + inW + 4, y0 + 2, inX + inW + 4, y0 + 10, inX - 4, y0 + 34));
        g.fill(poly(inX - 4, y0 + 38, inX + inW + 4, y0 + 14, inX + inW + 4, y0 + 17, inX - 4, y0 + 41));
        g.restore();
      }
      solid(g, rect(-4.5, -30, 9, 60, 2), p.dark, { edge: 1.2 });
      solid(g, disc(0, 0, 8), p.steelDark, { edge: 1.4 });
    },
    live(g, p, a) {
      const glow = a.work ? 0.75 + 0.25 * Math.sin(a.t / 700) : 0.25;
      g.globalAlpha *= glow;
      g.fillStyle = POWER_COLOR;
      g.beginPath();
      g.arc(0, 0, 4.6, 0, TAU);
      g.fill();
    },
  },

  /** Alloy Silo: one great ribbed drum. The gauge on its lid is how full the side's store is. */
  silo: {
    shadow(s) {
      s(disc(0, 0, 27), 15);
      s(rect(16, 18, 14, 12), 5);
    },
    body(g, p) {
      slab(g, p, 64, 64);
      g.fillStyle = p.dark; // corner plates
      for (const [x, y] of [[-1, -1], [1, -1], [-1, 1]]) g.fill(poly(x * 29, y * 29, x * 13, y * 29, x * 29, y * 13));
      solid(g, rect(15, 17, 14, 12, 1.5), p.steelDark, { edge: 1.1 });
      g.fillStyle = p.hazard;
      g.fillRect(18.5, 24, 7, 2.4);
      solid(g, disc(0, 0, 27), p.base, { edge: 2.4, line: 1.5 });
      solid(g, disc(0, 0, 21.5), p.steel, { edge: 1.6, line: 1 });
      g.strokeStyle = 'rgba(20,24,30,0.4)';
      g.lineWidth = 1.1;
      g.beginPath();
      for (let k = 0; k < 12; k++) {
        const a = ((k + 0.5) / 12) * TAU;
        g.moveTo(Math.cos(a) * 9, Math.sin(a) * 9);
        g.lineTo(Math.cos(a) * 21, Math.sin(a) * 21);
      }
      g.stroke();
      g.lineWidth = 4.6; // the gauge's track
      g.strokeStyle = p.iron;
      g.beginPath();
      g.arc(0, 0, 14.5, 0.75 * Math.PI, 2.25 * Math.PI);
      g.stroke();
      solid(g, disc(0, 0, 7.5), p.steelDark, { edge: 1.3, line: 1 });
      g.fillStyle = p.light;
      g.fill(poly(0, -4.2, 4.2, 0, 0, 4.2, -4.2, 0));
    },
    live(g, p, a) {
      if (a.fill <= 0.01) return;
      g.lineCap = 'butt';
      g.lineWidth = 3;
      g.strokeStyle = '#f4f9ff';
      g.beginPath();
      g.arc(0, 0, 14.5, 0.75 * Math.PI, (0.75 + 1.5 * Math.min(1, a.fill)) * Math.PI);
      g.stroke();
    },
  },

  /** Battery: a small block with three cells that fill as the side's store does. */
  battery: {
    shadow(s) {
      s(rect(-13.5, -13.5, 27, 27, 3), 8);
    },
    body(g, p) {
      slab(g, p, 32, 32, 2);
      for (const side of [-1, 1]) solid(g, rect(side * 7 - 3, -15, 6, 5, 1), p.steelLight, { edge: 0.8, line: 0.8 });
      solid(g, rect(-13.5, -12.5, 27, 26, 3), p.base, { edge: 1.7 });
      const well = rect(-10.5, -9.3, 21, 19.8, 1.5);
      g.fillStyle = p.pit;
      g.fill(well);
      g.fillStyle = p.iron;
      for (let k = 0; k < 3; k++) g.fillRect(-9 + k * 6.4, -7.8, 5.2, 16.8);
    },
    live(g, p, a) {
      // Bottom up, brightest when full; never quite dark, so it reads as a battery.
      const h = 16.8 * Math.max(0.12, Math.min(1, a.fill));
      g.fillStyle = POWER_COLOR;
      g.beginPath();
      for (let k = 0; k < 3; k++) g.rect(-9 + k * 6.4, 9 - h, 5.2, h);
      g.fill();
      g.fillStyle = 'rgba(255,255,255,0.5)';
      g.beginPath();
      for (let k = 0; k < 3; k++) g.rect(-9 + k * 6.4, 9 - h, 1.5, h);
      g.fill();
    },
  },

  /** Bot Yard: a horseshoe of roof round an assembly bay that opens south, onto the exit strip. */
  botYard: {
    shadow(s) {
      s(YARD_ROOF, 14);
    },
    body(g, p) {
      slab(g, p, 128, 96, 4);
      // The bay: dark floor, hazard edging, arrows the way out.
      g.fillStyle = p.floor;
      g.fillRect(-26, -14, 52, 61);
      g.save();
      g.beginPath();
      g.rect(-26, -14, 4.5, 61);
      g.rect(21.5, -14, 4.5, 61);
      g.clip();
      g.fillStyle = p.hazard;
      for (let y = -24; y < 56; y += 9) {
        g.fill(poly(-27, y + 6, -21, y, -21, y + 4.5, -27, y + 10.5));
        g.fill(poly(27, y + 6, 21, y, 21, y + 4.5, 27, y + 10.5));
      }
      g.restore();
      g.strokeStyle = 'rgba(255,255,255,0.16)';
      g.lineWidth = 2.6;
      g.lineJoin = 'miter';
      for (const y of [29, 38]) {
        g.beginPath();
        g.moveTo(-9, y);
        g.lineTo(0, y + 6);
        g.lineTo(9, y);
        g.stroke();
      }
      g.fillStyle = p.iron; // the plate a bot is put together on
      g.fill(rect(-15, -7, 30, 30, 4));
      g.lineWidth = 1;
      g.strokeStyle = p.steelDark;
      g.stroke(rect(-15, -7, 30, 30, 4));

      solid(g, YARD_ROOF, p.dark, { edge: 2.4, line: 1.6 });
      for (const side of [-1, 1]) {
        solid(g, rect(side < 0 ? -56 : 31, -9, 25, 47, 2), p.base, { edge: 1.6, line: 0.8 });
        solid(g, rect(side < 0 ? -34 : 27, 34, 7, 9, 1), p.light, { edge: 1, line: 0.9 }); // door posts
      }
      solid(g, poly(-51, -39, 51, -39, 56, -33, 56, -17, -56, -17, -56, -33), p.base, { edge: 1.6, line: 0.8 });
      // Left wing: two fan wells. Right wing: a bank of louvres and a tank.
      for (const y of [2, 25]) {
        solid(g, disc(-43.5, y, 9.5), p.steelDark, { edge: 1.2, line: 0.9 });
        g.fillStyle = p.pit;
        g.fill(disc(-43.5, y, 7));
      }
      for (let k = 0; k < 5; k++) solid(g, rect(34.5, -4 + k * 5.2, 18, 3.4, 0.6), p.steelDark, { edge: 0.6, line: 0.6 });
      solid(g, rect(34.5, 25, 18, 9, 4.5), p.steel, { edge: 1.2, line: 0.8 });
      // Skylights over the back of the bay.
      for (let k = -1; k <= 1; k++) solid(g, rect(k * 30 - 11, -33.5, 22, 11, 1), p.iron, { edge: 0.8, line: 0.8, lit: 0.12 });
    },
    live(g, p, a) {
      if (a.unit) {
        // The bot takes shape from the feet up, under a gantry that runs to and fro.
        const shape = UNIT_SHAPES[a.unit], r = a.radius;
        g.save();
        g.translate(0, 8);
        g.rotate(Math.PI / 2);
        g.globalAlpha *= 0.35 + 0.65 * a.progress;
        shape.hull(g, r, p);
        if (a.progress > 0.35) shape.top(g, r, p, { kick: 0, phase: 0, hot: 0 });
        g.restore();
      }
      const busy = a.unit && a.work;
      const y = 8 + (busy ? 11 * Math.sin(a.t / 480) : -14);
      g.fillStyle = OUTLINE;
      g.fillRect(-26, y - 3.2, 52, 6.4);
      g.fillStyle = p.steel;
      g.fillRect(-26, y - 2, 52, 4);
      const x = busy ? 9 * Math.sin(a.t / 173) : -14;
      g.fillStyle = p.light;
      g.fillRect(x - 3.5, y - 4, 7, 8);
      if (busy) {
        const flick = 0.55 + 0.45 * Math.sin(a.t / 31);
        g.fillStyle = `rgba(255,244,205,${flick})`;
        g.beginPath();
        g.arc(x, y + 5.5, 2.6, 0, TAU);
        g.fill();
        g.fillStyle = `rgba(255,214,120,${0.55 + 0.2 * Math.sin(a.t / 260)})`;
        for (let k = -1; k <= 1; k++) g.fillRect(k * 30 - 9.5, -32, 19, 8);
      }
      g.strokeStyle = p.steelLight;
      g.lineWidth = 2.2;
      g.beginPath();
      const turn = busy ? a.t / 130 : 0.5;
      for (const fy of [2, 25]) {
        for (let k = 0; k < 2; k++) {
          const b = turn + k * Math.PI / 2;
          g.moveTo(-43.5 - Math.cos(b) * 6, fy - Math.sin(b) * 6);
          g.lineTo(-43.5 + Math.cos(b) * 6, fy + Math.sin(b) * 6);
        }
      }
      g.stroke();
    },
  },

  /**
   * Motor Yard: a square hall with a round well in the roof. The vehicle is put
   * together on a turntable in the well, and drives out down a ramp to the south.
   */
  motorYard: {
    shadow(s) {
      s(HALL_ROOF, 15);
    },
    body(g, p) {
      slab(g, p, 128, 128, 4);
      // The well and the ramp.
      g.fillStyle = p.floor;
      g.fill(disc(0, -8, 36));
      g.fillRect(-27, 0, 54, 63);
      g.fillStyle = 'rgba(255,255,255,0.05)'; // the ramp climbs towards the edge
      for (let k = 0; k < 4; k++) g.fillRect(-27, 32 + k * 8, 54, 31 - k * 8);
      g.save();
      g.beginPath();
      g.rect(-26, 24, 4.5, 39);
      g.rect(21.5, 24, 4.5, 39);
      g.clip();
      g.fillStyle = p.hazard;
      for (let y = 14; y < 72; y += 9) {
        g.fill(poly(-27, y + 6, -21, y, -21, y + 4.5, -27, y + 10.5));
        g.fill(poly(27, y + 6, 21, y, 21, y + 4.5, 27, y + 10.5));
      }
      g.restore();
      g.strokeStyle = 'rgba(255,255,255,0.16)';
      g.lineWidth = 2.6;
      g.lineJoin = 'miter';
      for (const y of [41, 50]) {
        g.beginPath();
        g.moveTo(-9, y);
        g.lineTo(0, y + 6);
        g.lineTo(9, y);
        g.stroke();
      }
      solid(g, disc(0, -8, 27), p.iron, { edge: 1.4, line: 1.2, lit: 0.14 });
      g.lineWidth = 1;
      g.strokeStyle = p.steelDark;
      g.stroke(disc(0, -8, 22));

      solid(g, HALL_ROOF, p.dark, { edge: 2.4, line: 1.6 });
      // Roof plates follow the well round: two shoulders at the back, a long one down each side.
      for (const x of [-1, 1]) {
        solid(g, poly(x * 5, -57, x * 46, -57, x * 57, -46, x * 57, -30, x * 41, -27, x * 27, -42, x * 5, -48), p.base, { edge: 1.6, line: 0.8 });
        solid(g, rect(x < 0 ? -57 : 43.5, -21, 13.5, 32, 1.5), p.base, { edge: 1.4, line: 0.8 });
        solid(g, rect(x < 0 ? -57 : 32, 17, 25, 41, 2), p.base, { edge: 1.6, line: 0.8 });
        solid(g, rect(x < 0 ? -33 : 27, 51, 6, 9, 1), p.light, { edge: 1, line: 0.9 }); // door posts
      }
      // Left: a rack of spare track. Right: three fuel drums. Back: skylights.
      for (let k = 0; k < 4; k++) solid(g, rect(-53.5, 22 + k * 8.2, 18, 5.6, 2.2), p.iron, { edge: 0.7, line: 0.7, lit: 0.18 });
      for (const [x, y] of [[40, 27], [50, 27], [45, 36]]) solid(g, disc(x, y, 4.7), p.steel, { edge: 1, line: 0.8 });
      solid(g, rect(36, 45, 17, 9, 1), p.steelDark, { edge: 0.9, line: 0.7 });
      for (const x of [-1, 1]) solid(g, poly(x * 11, -54, x * 43, -54, x * 47, -50, x * 28, -46, x * 11, -51), p.iron, { edge: 0.7, line: 0.7, lit: 0.12 });
    },
    live(g, p, a) {
      const busy = a.unit && a.work;
      const turn = busy ? 0.5 * Math.sin(a.t / 1900) : 0;
      g.save();
      g.translate(0, -8);
      g.rotate(turn);
      g.strokeStyle = p.steelDark;
      g.lineWidth = 1.6;
      g.beginPath();
      for (let k = 0; k < 8; k++) {
        const b = (k / 8) * TAU;
        g.moveTo(Math.cos(b) * 22, Math.sin(b) * 22);
        g.lineTo(Math.cos(b) * 26, Math.sin(b) * 26);
      }
      g.stroke();
      if (a.unit) {
        const shape = UNIT_SHAPES[a.unit], r = a.radius;
        g.rotate(Math.PI / 2);
        g.globalAlpha *= 0.35 + 0.65 * a.progress;
        shape.hull(g, r, p);
        if (a.progress > 0.35) shape.top(g, r, p, AT_REST);
      }
      g.restore();
      // An arm from each side, folded back when there's nothing to do.
      g.lineCap = 'round';
      g.lineJoin = 'round';
      const tips = [];
      for (const [width, colour] of [[5, OUTLINE], [3, p.steelLight]]) {
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.beginPath();
        for (const x of [-1, 1]) {
          const reach = busy ? 9 + 4 * Math.sin(a.t / 410 + x) : 25, y = busy ? -8 + 9 * Math.sin(a.t / 730 + x * 1.3) : -24;
          g.moveTo(x * 34, -10);
          g.lineTo(x * (reach + 11), busy ? y - 9 : -19);
          g.lineTo(x * reach, y);
          if (busy && tips.length < 2) tips.push([x * reach, y]);
        }
        g.stroke();
      }
      g.fillStyle = p.light;
      g.beginPath();
      for (const x of [-1, 1]) {
        g.moveTo(x * 34 + 4, -10);
        g.arc(x * 34, -10, 4, 0, TAU);
      }
      g.fill();
      if (!busy) return;
      g.fillStyle = `rgba(255,244,205,${0.55 + 0.45 * Math.sin(a.t / 31)})`;
      g.beginPath();
      for (const [x, y] of tips) {
        g.moveTo(x + 2.6, y);
        g.arc(x, y, 2.6, 0, TAU);
      }
      g.fill();
      g.fillStyle = `rgba(255,214,120,${0.55 + 0.2 * Math.sin(a.t / 260)})`;
      for (const x of [-1, 1]) {
        g.beginPath();
        g.moveTo(x * 13, -53);
        g.lineTo(x * 42, -53);
        g.lineTo(x * 29, -47.5);
        g.lineTo(x * 13, -51.5);
        g.fill();
      }
    },
  },

  /** Wind Turbine: a mast on three legs, and three curved vanes standing round it that turn with the wind. */
  wind: {
    shadow(s) {
      s(disc(0, 0, 7), 16);
      for (const b of LEGS) s(poly(Math.cos(b - 0.3) * 5, Math.sin(b - 0.3) * 5, Math.cos(b) * 27, Math.sin(b) * 27, Math.cos(b + 0.3) * 5, Math.sin(b + 0.3) * 5), 5);
    },
    body(g, p) {
      slab(g, p, 64, 64);
      g.strokeStyle = p.padEdge;
      g.lineWidth = 1;
      g.stroke(disc(0, 0, 26));
      solid(g, rect(17, 18, 12, 11, 1.5), p.dark, { edge: 1.1 }); // the box the Power leaves by
      g.fillStyle = p.hazard;
      g.fillRect(20, 24.5, 6, 2.2);
      for (const b of LEGS) {
        const c = Math.cos(b), q = Math.sin(b);
        solid(g, poly(c * 6 - q * 3.4, q * 6 + c * 3.4, c * 23 - q * 1.8, q * 23 + c * 1.8, c * 23 + q * 1.8, q * 23 - c * 1.8, c * 6 + q * 3.4, q * 6 - c * 3.4), p.steelDark, { edge: 0.9, line: 0.9 });
        solid(g, disc(c * 24.5, q * 24.5, 4.4), p.base, { edge: 1.1, line: 0.9 });
      }
      solid(g, disc(0, 0, 9), p.base, { edge: 1.8 });
    },
    live(g, p, a) {
      const vanes = (dx, dy, width, colour) => {
        g.strokeStyle = colour;
        g.lineWidth = width;
        g.beginPath();
        for (let k = 0; k < 3; k++) {
          const b = a.turn + (k / 3) * TAU; // each vane leads with its outer end
          g.moveTo(dx + Math.cos(b + 0.62) * 27, dy + Math.sin(b + 0.62) * 27);
          g.quadraticCurveTo(dx + Math.cos(b + 0.1) * 27, dy + Math.sin(b + 0.1) * 27, dx + Math.cos(b - 0.5) * 19, dy + Math.sin(b - 0.5) * 19);
        }
        g.stroke();
      };
      const struts = (width, colour) => {
        g.strokeStyle = colour;
        g.lineWidth = width;
        g.beginPath();
        for (let k = 0; k < 3; k++) {
          const b = a.turn + (k / 3) * TAU + 0.08;
          g.moveTo(0, 0);
          g.lineTo(Math.cos(b) * 23.5, Math.sin(b) * 23.5);
        }
        g.stroke();
      };
      g.lineCap = 'round';
      vanes(8, 10, 5, 'rgba(0,0,0,0.2)'); // its shadow, well below it
      struts(3.6, OUTLINE);
      struts(1.9, p.steelLight);
      vanes(0, 0, 6.6, OUTLINE);
      vanes(0, 0, 4.4, '#e6edf4');
      vanes(-0.5, -0.5, 1.4, p.base);
      g.fillStyle = p.light;
      g.beginPath();
      g.arc(0, 0, 4.4, 0, TAU);
      g.fill();
      g.lineWidth = 1.1;
      g.strokeStyle = OUTLINE;
      g.stroke();
    },
  },

  /** Geothermal Tap: a dome clamped over the vent, glowing at the seams, between two long turbine drums. */
  geo: {
    shadow(s) {
      s(disc(0, 4, 25), 13);
      for (const x of [-1, 1]) s(rect(x < 0 ? -45 : 28, -36, 17, 78, 8.5), 9);
      for (const x of [-9, 9]) s(disc(x, -36, 7), 15);
    },
    body(g, p) {
      slab(g, p, 96, 96, 5);
      g.fillStyle = 'rgba(0,0,0,0.2)';
      g.fill(disc(0, 4, 31));
      // Pipes from the dome to the drums.
      for (const x of [-1, 1]) for (const y of [-13, 21]) {
        solid(g, rect(x < 0 ? -34 : 14, y - 4.5, 20, 9, 1), p.steel, { edge: 1.4, line: 0.9 });
        solid(g, rect(x < 0 ? -28 : 24, y - 6, 4, 12, 1), p.steelDark, { edge: 0.8, line: 0.7 });
      }
      for (const x of [-1, 1]) {
        const L = x < 0 ? -45 : 28;
        solid(g, rect(L, -36, 17, 78, 8.5), p.base, { edge: 2.4, line: 1.3 });
        for (const y of [-22, 2, 26]) solid(g, rect(L - 1, y, 19, 5, 1), p.steelDark, { edge: 0.9, line: 0.7 });
        g.fillStyle = 'rgba(255,255,255,0.2)';
        g.fill(rect(L + 4, -30, 2.6, 66, 1.3));
      }
      // Two short stacks at the back, where the steam goes.
      solid(g, rect(-19, -44, 38, 15, 3), p.dark, { edge: 1.3, line: 1 });
      for (const x of [-9, 9]) {
        solid(g, disc(x, -36.5, 7), p.steel, { edge: 1.4, line: 1 });
        g.fillStyle = p.pit;
        g.fill(disc(x, -36.5, 4.4));
      }
      solid(g, disc(0, 4, 25), p.base, { edge: 2.6, line: 1.5 });
      solid(g, disc(0, 4, 20), p.steelDark, { edge: 1.6, line: 1 });
      g.fillStyle = p.pit; // three curved slots, lit from below when it's running
      g.fill(emberSlots());
      solid(g, disc(0, 4, 8.5), p.base, { edge: 1.6, line: 1 });
      g.fillStyle = p.light;
      g.fill(poly(0, -0.6, 4.6, 4, 0, 8.6, -4.6, 4));
    },
    live(g, p, a) {
      const glow = a.work ? 0.78 + 0.22 * Math.sin(a.t / 520) : 0.2;
      g.globalAlpha *= glow;
      g.fillStyle = '#ff8a3d';
      g.fill(emberSlots());
      g.globalAlpha /= glow;
      if (!a.work) return;
      const strength = g.globalAlpha;
      g.fillStyle = '#e9edf0';
      for (const x of [-9, 9]) {
        for (let k = 0; k < 4; k++) {
          const f = (a.t / 2300 + k / 4 + (x > 0 ? 0.13 : 0)) % 1;
          g.globalAlpha = strength * 0.34 * (1 - f) * Math.min(1, f * 7);
          g.beginPath();
          g.arc(x + f * 15 + Math.sin(f * 6 + x) * 2, -37 - f * 34, 3.5 + f * 10, 0, TAU);
          g.fill();
        }
      }
      g.globalAlpha = strength;
    },
  },

  /** Pulse Tower: eight-sided plinth with a cell on four of its sides that light as it loads; a slim ringed barrel on top. */
  pulseTower: {
    shadow(s) {
      s(cut(27, 10), 10);
      s(disc(0, 0, 13), 17);
    },
    body(g, p) {
      slab(g, p, 64, 64);
      solid(g, cut(27, 10), p.base, { edge: 2.2, line: 1.4 });
      solid(g, cut(20.5, 8), p.dark, { edge: 1.3, line: 0.9 });
      for (const [x, y, w, h] of CELLS) {
        g.fillStyle = p.pit;
        g.fill(rect(x - w / 2 - 1.2, y - h / 2 - 1.2, w + 2.4, h + 2.4, 1.6));
      }
      solid(g, disc(0, 0, 14.5), p.steelDark, { edge: 1.6, line: 1.1 });
      g.lineWidth = 1;
      g.strokeStyle = 'rgba(0,0,0,0.35)';
      g.stroke(disc(0, 0, 11.5));
    },
    live(g, p, a) {
      // One cell after another, clockwise from the top.
      const lit = Math.max(0, Math.min(1, a.charge)) * CELLS.length;
      CELLS.forEach(([x, y, w, h], k) => {
        const f = Math.max(0, Math.min(1, lit - k));
        g.fillStyle = f >= 1 ? POWER_COLOR : `rgba(255,211,77,${0.12 + 0.5 * f})`;
        g.fillRect(x - w / 2, y - h / 2, w, h);
      });
    },
    top(g, p, a) {
      const back = -2.6 * a.kick;
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.beginPath();
      g.arc(2, 2.6, 11, 0, TAU);
      g.fill();
      // Cooling fins, the barrel with three rings on it, then the housing.
      g.fillStyle = OUTLINE;
      g.fillRect(-15.6, -7.6, 9, 15.2);
      g.fillStyle = p.steelLight;
      for (let k = -2; k <= 2; k++) g.fillRect(-14.6, k * 2.9 - 0.9, 8, 1.8);
      g.beginPath();
      g.moveTo(4 + back, -4.4);
      g.lineTo(20 + back, -2);
      g.lineTo(20 + back, 2);
      g.lineTo(4 + back, 4.4);
      g.closePath();
      g.fillStyle = p.steelDark;
      g.fill();
      g.lineWidth = 1.1;
      g.strokeStyle = OUTLINE;
      g.stroke();
      for (const [x, h] of [[9.4, 5.4], [13.2, 4.6], [17, 3.8]]) {
        g.fillStyle = OUTLINE;
        g.fillRect(x + back - 0.6, -h - 0.6, 3, h * 2 + 1.2);
        g.fillStyle = p.light;
        g.fillRect(x + back, -h, 1.8, h * 2);
      }
      g.beginPath();
      g.moveTo(8, -5.2);
      g.lineTo(8, 5.2);
      g.lineTo(2, 9.4);
      g.lineTo(-6, 9.4);
      g.lineTo(-9.4, 5);
      g.lineTo(-9.4, -5);
      g.lineTo(-6, -9.4);
      g.lineTo(2, -9.4);
      g.closePath();
      g.fillStyle = p.base;
      g.fill();
      g.stroke();
      g.beginPath();
      g.arc(-1, 0, 4.2, 0, TAU);
      g.fillStyle = '#fff4c8';
      g.fill();
      g.stroke();
      g.beginPath();
      g.arc(21 + back, 0, 1.9, 0, TAU);
      g.fill();
    },
  },

  /** Spinner Post: a round nest of armour plates, and in it a slab-sided turret with a fat barrel cluster and a drum either side. */
  spinnerPost: {
    shadow(s) {
      s(disc(0, 0, 27), 9);
      s(disc(0, 0, 13), 16);
    },
    body(g, p) {
      slab(g, p, 64, 64);
      for (let k = 0; k < 6; k++) { // six plates with a gap between each
        const b = (k / 6) * TAU + 0.09, e = b + TAU / 6 - 0.18, plate = new Path2D();
        plate.arc(0, 0, 28, b, e);
        plate.arc(0, 0, 18.5, e, b, true);
        plate.closePath();
        solid(g, plate, k % 2 ? p.base : p.dark, { edge: 1.7, line: 1.1 });
      }
      solid(g, disc(0, 0, 16.5), p.iron, { edge: 1.4, line: 1.1, lit: 0.16 });
      g.lineWidth = 1.2;
      g.strokeStyle = p.steelDark;
      g.stroke(disc(0, 0, 12.5));
    },
    live() {},
    top(g, p, a) {
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.beginPath();
      g.arc(2, 2.6, 13, 0, TAU);
      g.fill();
      barrels(g, 5, 0, 17, 4.6, 6, a.phase, a.hot);
      g.lineWidth = 1.1;
      g.strokeStyle = OUTLINE;
      for (const side of [-1, 1]) { // ammunition drums
        g.beginPath();
        g.arc(-3, side * 10.4, 5, 0, TAU);
        g.fillStyle = p.steel;
        g.fill();
        g.stroke();
        g.beginPath();
        g.arc(-3, side * 10.4, 1.8, 0, TAU);
        g.fillStyle = p.iron;
        g.fill();
      }
      g.beginPath();
      g.moveTo(9, -6);
      g.lineTo(9, 6);
      g.lineTo(-7, 8);
      g.lineTo(-13, 4.6);
      g.lineTo(-13, -4.6);
      g.lineTo(-7, -8);
      g.closePath();
      g.fillStyle = p.light;
      g.fill();
      g.stroke();
      g.fillStyle = p.dark;
      g.fillRect(-9, -3.4, 7, 6.8);
      g.fillStyle = p.deep;
      g.fillRect(3.4, -4.6, 2, 9.2);
    },
  },

  /** Deep Extractor: a square derrick on four braced feet, hazard-striped, with two screws turning against each other in a pit that glows. */
  deepExtractor: {
    shadow(s) {
      s(cut(24, 6), 18);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) s(rect(x * 24 - 6.5, y * 24 - 6.5, 13, 13, 2), 8);
    },
    body(g, p) {
      const base = cut(30.8, 4);
      g.fillStyle = p.pad;
      g.fill(base);
      g.lineWidth = 1;
      g.strokeStyle = p.padEdge;
      g.stroke(base);
      g.fillStyle = p.hazard; // stripes along the edges, between the feet
      for (let k = 0; k < 4; k++) {
        g.save();
        g.rotate((k * Math.PI) / 2);
        g.beginPath();
        g.rect(-16, -30, 32, 4.6);
        g.clip();
        for (let x = -22; x < 20; x += 8) g.fill(poly(x, -25, x + 4, -25, x + 9, -31, x + 5, -31));
        g.restore();
      }
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        solid(g, rect(x * 24 - 6.5, y * 24 - 6.5, 13, 13, 2), p.base, { edge: 1.6 });
        g.fillStyle = p.light;
        g.fill(disc(x * 24, y * 24, 2.6));
      }
      solid(g, cut(24, 6), p.base, { edge: 2.4, line: 1.5 });
      solid(g, cut(19, 5), p.steelDark, { edge: 1.5, line: 1 });
      const pit = g.createRadialGradient(0, 0, 1, 0, 0, 16);
      pit.addColorStop(0, p.hazard);
      pit.addColorStop(0.35, '#4a3a22');
      pit.addColorStop(1, p.pit);
      g.fillStyle = pit;
      g.fill(disc(0, 0, 15.6));
      g.lineWidth = 1.4;
      g.strokeStyle = OUTLINE;
      g.stroke(disc(0, 0, 15.6));
    },
    live(g, p, a) {
      const turn = a.work ? a.t / 430 : 0.4;
      g.lineCap = 'round';
      for (const [from, to, dir, width, colour, back] of [[8.5, 13.4, -1, 5.2, p.steelDark, p.steel], [2.5, 8, 1, 4.6, p.steelLight, '#ffffff']]) {
        for (const [w, c] of [[width, OUTLINE], [width - 1.8, colour], [0.9, back]]) {
          g.lineWidth = w;
          g.strokeStyle = c;
          g.beginPath();
          for (let k = 0; k < 4; k++) {
            const b = dir * turn + (k / 4) * TAU;
            g.moveTo(Math.cos(b) * from, Math.sin(b) * from);
            g.lineTo(Math.cos(b + dir * 0.55) * to, Math.sin(b + dir * 0.55) * to);
          }
          g.stroke();
        }
      }
      g.fillStyle = p.light;
      g.beginPath();
      g.arc(0, 0, 3.6, 0, TAU);
      g.fill();
      g.lineWidth = 1.1;
      g.strokeStyle = OUTLINE;
      g.stroke();
    },
  },

  /** Fusion Plant: a heavy ring clasped by eight coils, on four buttresses, with light going round in it and a white heart. */
  fusionPlant: {
    shadow(s) {
      s(disc(0, 0, 41), 14);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) s(poly(x * 45, y * 26, x * 45, y * 45, x * 26, y * 45, x * 18, y * 26, x * 26, y * 18), 10);
    },
    body(g, p) {
      slab(g, p, 96, 96, 6);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        solid(g, poly(x * 45, y * 26, x * 45, y * 45, x * 26, y * 45, x * 18, y * 26, x * 26, y * 18), p.dark, { edge: 2, line: 1.2 });
        solid(g, rect(x * 38 - 4.5, y * 38 - 4.5, 9, 9, 1.5), p.steel, { edge: 1.1, line: 0.8 });
      }
      solid(g, disc(0, 0, 41), p.base, { edge: 3, line: 1.6 });
      solid(g, disc(0, 0, 34), p.steelDark, { edge: 1.6, line: 1 });
      g.lineWidth = 9; // the channel the light runs in
      g.strokeStyle = p.pit;
      g.stroke(disc(0, 0, 27));
      for (let k = 0; k < 8; k++) {
        g.save();
        g.rotate(((k + 0.5) / 8) * TAU);
        solid(g, rect(18, -5.5, 24, 11, 2.5), k % 2 ? p.base : p.steel, { edge: 1.5, line: 1 });
        g.fillStyle = 'rgba(20,24,30,0.4)';
        for (const x of [22, 27, 32]) g.fillRect(x, -5, 1.6, 10);
        g.fillStyle = p.light;
        g.fillRect(37.5, -3.4, 2.4, 6.8);
        g.restore();
      }
      solid(g, disc(0, 0, 18.5), p.steelDark, { edge: 1.8, line: 1.2 });
      g.fillStyle = p.pit;
      g.fill(disc(0, 0, 13.5));
    },
    live(g, p, a) {
      const beat = a.work ? 0.8 + 0.2 * Math.sin(a.t / 380) : 0.2, strength = g.globalAlpha;
      g.globalAlpha = strength * beat;
      g.fillStyle = POWER_COLOR;
      g.beginPath();
      g.arc(0, 0, 12.5, 0, TAU);
      g.fill();
      g.fillStyle = '#fffdf0';
      g.beginPath();
      g.arc(0, 0, 7.5 + 1.5 * beat, 0, TAU);
      g.fill();
      if (a.work) {
        // Light going round in the gaps between the coils.
        g.lineCap = 'round';
        g.lineWidth = 4.6;
        g.strokeStyle = POWER_COLOR;
        for (let k = 0; k < 8; k++) {
          const f = (k / 8 + a.t / 1500) % 1;
          g.globalAlpha = strength * (0.35 + 0.65 * (1 - Math.abs(((f * 2) % 1) - 0.5) * 2));
          g.beginPath();
          g.arc(0, 0, 27, (k / 8) * TAU - 0.17, (k / 8) * TAU + 0.17);
          g.stroke();
        }
      }
      g.globalAlpha = strength;
    },
  },

  /** Heavy Motor Yard: two long halls with an open bay between them, tank-wide, a crane on rails across it, and the way out to the south. */
  heavyYard: {
    shadow(s) {
      s(HEAVY_ROOF, 17);
    },
    body(g, p) {
      slab(g, p, 160, 128, 5);
      g.fillStyle = p.floor;
      g.fillRect(-33, -46, 66, 109);
      g.fillStyle = 'rgba(255,255,255,0.05)';
      for (let k = 0; k < 4; k++) g.fillRect(-33, 32 + k * 8, 66, 31 - k * 8);
      g.save();
      g.beginPath();
      g.rect(-32, 14, 5, 49);
      g.rect(27, 14, 5, 49);
      g.clip();
      g.fillStyle = p.hazard;
      for (let y = 4; y < 74; y += 10) {
        g.fill(poly(-33, y + 7, -26, y, -26, y + 5, -33, y + 12));
        g.fill(poly(33, y + 7, 26, y, 26, y + 5, 33, y + 12));
      }
      g.restore();
      g.strokeStyle = 'rgba(255,255,255,0.16)';
      g.lineWidth = 3;
      g.lineJoin = 'miter';
      for (const y of [38, 49]) {
        g.beginPath();
        g.moveTo(-12, y);
        g.lineTo(0, y + 8);
        g.lineTo(12, y);
        g.stroke();
      }
      solid(g, cut(24, 7), p.iron, { edge: 1.4, line: 1.2, lit: 0.14 }); // the bed a vehicle is put together on
      g.lineWidth = 1.6;
      g.strokeStyle = p.steelDark;
      for (const x of [-15, 15]) g.stroke(rect(x - 2.5, -40, 5, 62));

      solid(g, HEAVY_ROOF, p.dark, { edge: 2.6, line: 1.7 });
      solid(g, poly(-58, -61, 58, -61, 66, -54, 33, -49, -33, -49, -66, -54), p.base, { edge: 1.7, line: 0.8 });
      for (const x of [-1, 1]) {
        // Each hall: a ridge down the middle, three bays of roof, and a tower at the door.
        for (let k = 0; k < 3; k++) {
          const y = -46 + k * 30;
          solid(g, poly(x * 74, y, x * 57, y, x * 57, y + 27, x * 74, y + 27), p.base, { edge: 1.5, line: 0.8 });
          solid(g, poly(x * 55, y, x * 40, y, x * 40, y + 27, x * 55, y + 27), k === 1 ? p.steelDark : p.base, { edge: 1.4, line: 0.8 });
        }
        for (let k = 0; k < 4; k++) solid(g, rect(Math.min(x * 53, x * 42), -13 + k * 6, 11, 3.6, 0.8), p.iron, { edge: 0.6, line: 0.6, lit: 0.16 });
        solid(g, rect(x < 0 ? -74 : 38, 46, 36, 14, 2), p.dark, { edge: 1.6, line: 0.9 });
        solid(g, rect(x < 0 ? -44 : 34, 48, 10, 12, 1.2), p.light, { edge: 1.2, line: 0.9 }); // door posts
        g.fillStyle = p.hazard;
        g.fillRect(x < 0 ? -70 : 50, 51, 20, 3);
      }
      for (const [x, y] of [[-65.5, -32], [-65.5, -2], [65.5, -32], [65.5, -2]]) { // stacks
        solid(g, disc(x, y, 5.4), p.steel, { edge: 1.2, line: 0.9 });
        g.fillStyle = p.pit;
        g.fill(disc(x, y, 3));
      }
    },
    live(g, p, a) {
      const busy = a.unit && a.work;
      if (a.unit) {
        const shape = UNIT_SHAPES[a.unit], r = a.radius * 1.25; // it's a big bay
        g.save();
        g.translate(0, -2);
        g.rotate(Math.PI / 2);
        g.globalAlpha *= 0.35 + 0.65 * a.progress;
        shape.hull(g, r, p);
        if (a.progress > 0.35) shape.top(g, r, p, AT_REST);
        g.restore();
      }
      // The crane: a beam on rails, and a trolley on the beam.
      const y = busy ? -4 + 17 * Math.sin(a.t / 1100) : -36, x = busy ? 16 * Math.sin(a.t / 390) : 0;
      g.fillStyle = OUTLINE;
      g.fillRect(-37, y - 5.5, 74, 11);
      g.fillStyle = p.steel;
      g.fillRect(-36, y - 4.3, 72, 3.2);
      g.fillRect(-36, y + 1.1, 72, 3.2);
      g.fillStyle = p.hazard;
      g.fillRect(-36, y - 4.3, 5, 8.6);
      g.fillRect(31, y - 4.3, 5, 8.6);
      g.fillStyle = OUTLINE;
      g.fillRect(x - 7, y - 7, 14, 14);
      g.fillStyle = p.light;
      g.fillRect(x - 5.8, y - 5.8, 11.6, 11.6);
      if (!busy) return;
      g.fillStyle = `rgba(255,244,205,${0.55 + 0.45 * Math.sin(a.t / 31)})`;
      g.beginPath();
      for (const dx of [-3, 3]) {
        g.moveTo(x + dx + 2.6, y + 9);
        g.arc(x + dx, y + 9, 2.6, 0, TAU);
      }
      g.fill();
      g.fillStyle = `rgba(255,214,120,${0.5 + 0.2 * Math.sin(a.t / 260)})`; // lit windows
      for (const side of [-1, 1]) for (let k = 0; k < 4; k++) g.fillRect(side < 0 ? -52 : 43, -12 + k * 6, 9, 1.6);
    },
  },

  /** Limelight: a lamp for a stage, near enough. A round drum of a plinth with fins, and on it a hooded barrel with a great lens in the front that brightens as it loads. */
  limelight: {
    shadow(s) {
      s(disc(0, 0, 26), 12);
      s(disc(0, 0, 14), 23);
    },
    body(g, p) {
      slab(g, p, 64, 64);
      for (let k = 0; k < 8; k++) { // cooling fins all round
        g.save();
        g.rotate((k / 8) * TAU);
        solid(g, rect(19, -3.6, 11, 7.2, 1.2), k % 2 ? p.steelDark : p.dark, { edge: 1.2, line: 1 });
        g.restore();
      }
      solid(g, disc(0, 0, 24), p.base, { edge: 2.4, line: 1.5 });
      solid(g, disc(0, 0, 18.5), p.steelDark, { edge: 1.5, line: 1 });
      g.lineWidth = 1.4;
      g.strokeStyle = 'rgba(0,0,0,0.4)';
      g.stroke(disc(0, 0, 14.5));
    },
    live(g, p, a) {
      // A ring that fills as it loads, clockwise from the top.
      g.lineCap = 'butt';
      g.lineWidth = 2.8;
      g.strokeStyle = 'rgba(255,211,77,0.2)';
      g.beginPath();
      g.arc(0, 0, 21.2, 0, TAU);
      g.stroke();
      const k = Math.max(0, Math.min(1, a.charge));
      if (k < 0.01) return;
      g.strokeStyle = POWER_COLOR;
      g.beginPath();
      g.arc(0, 0, 21.2, -TAU / 4, -TAU / 4 + TAU * k);
      g.stroke();
    },
    top(g, p, a) {
      const back = -2 * a.kick;
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.beginPath();
      g.arc(2.6, 3.4, 13, 0, TAU);
      g.fill();
      g.lineWidth = 1.2;
      g.strokeStyle = OUTLINE;
      const plate = (pts, fill) => {
        g.beginPath();
        g.moveTo(pts[0], pts[1]);
        for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
        g.closePath();
        g.fillStyle = fill;
        g.fill();
        g.stroke();
      };
      g.fillStyle = p.steelLight; // the capacitor bank it carries behind
      for (let k = -1; k <= 1; k++) {
        g.beginPath();
        g.roundRect(-19 + back * 0.4, k * 6 - 2.4, 9, 4.8, 1.6);
        g.fill();
        g.stroke();
      }
      plate([6 + back, -6, 20 + back, -11, 24 + back, -11, 24 + back, 11, 20 + back, 11, 6 + back, 6], p.dark); // the hood
      plate([10, -8, 10, 8, 2, 11.5, -8, 10, -13, 5, -13, -5, -8, -10, 2, -11.5], p.base);
      plate([4, -5, 4, 5, -6, 5.6, -6, -5.6], p.light);
      g.beginPath(); // the lens
      g.ellipse(23.4 + back, 0, 3.2, 9, 0, 0, TAU);
      g.fillStyle = '#fffbe0';
      g.fill();
      g.stroke();
      g.fillStyle = 'rgba(255,211,77,0.55)';
      g.fillRect(21.6 + back, -3, 3.4, 6);
    },
  },

  /** Turnstile: four broad arms of armour in a cross, turning it into a gate nobody gets through, and behind them a turret with the thickest barrel cluster a tower can carry. */
  turnstile: {
    shadow(s) {
      s(rect(-29, -13, 58, 26, 3), 11);
      s(rect(-13, -29, 26, 58, 3), 11);
      s(disc(0, 0, 15), 19);
    },
    body(g, p) {
      slab(g, p, 64, 64);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) solid(g, poly(x * 28, y * 16, x * 28, y * 28, x * 16, y * 28), p.steelDark, { edge: 1.1, line: 0.9 });
      for (let k = 0; k < 4; k++) {
        g.save();
        g.rotate((k * Math.PI) / 2);
        solid(g, poly(12, -13, 26, -13, 29.5, -9, 29.5, 9, 26, 13, 12, 13), k % 2 ? p.base : p.dark, { edge: 2, line: 1.3 });
        g.fillStyle = p.light;
        g.fillRect(25, -6, 2, 12);
        g.fillStyle = 'rgba(0,0,0,0.3)';
        for (const y of [-8.5, 6.5]) g.fillRect(16, y, 8, 2);
        g.restore();
      }
      solid(g, disc(0, 0, 18), p.iron, { edge: 1.6, line: 1.2, lit: 0.18 });
      g.lineWidth = 1.2;
      g.strokeStyle = p.steelDark;
      g.stroke(disc(0, 0, 14.5));
    },
    live() {},
    top(g, p, a) {
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.beginPath();
      g.arc(2.4, 3.2, 14.5, 0, TAU);
      g.fill();
      barrels(g, 5, 0, 22, 6.6, 8, a.phase, a.hot);
      g.lineWidth = 1.2;
      g.strokeStyle = OUTLINE;
      for (const side of [-1, 1]) { // a shield either side of the barrels, and a drum behind each
        g.beginPath();
        g.moveTo(14, side * 7.6);
        g.lineTo(17, side * 12);
        g.lineTo(2, side * 14.5);
        g.lineTo(-2, side * 9);
        g.closePath();
        g.fillStyle = p.base;
        g.fill();
        g.stroke();
        g.beginPath();
        g.arc(-9, side * 9.4, 5.6, 0, TAU);
        g.fillStyle = p.steel;
        g.fill();
        g.stroke();
        g.beginPath();
        g.arc(-9, side * 9.4, 2, 0, TAU);
        g.fillStyle = p.iron;
        g.fill();
      }
      g.beginPath();
      g.moveTo(10, -7);
      g.lineTo(10, 7);
      g.lineTo(-10, 6.4);
      g.lineTo(-16, 3.4);
      g.lineTo(-16, -3.4);
      g.lineTo(-10, -6.4);
      g.closePath();
      g.fillStyle = p.light;
      g.fill();
      g.stroke();
      g.fillStyle = p.dark;
      g.fillRect(-11, -3, 9, 6);
      g.fillStyle = p.deep;
      g.fillRect(4.6, -5.4, 2.4, 10.8);
    },
  },

  /** Longreach: one enormous barrel on a turntable as wide as a yard. The rim lights up, tick by tick, as the next shell's Power goes in. */
  longreach: {
    shadow(s) {
      s(disc(0, 0, 42), 10);
      s(disc(0, 0, 20), 26);
    },
    body(g, p) {
      slab(g, p, 96, 96, 6);
      bigGunBase(g, p);
    },
    live(g, p, a) {
      bigGunRim(g, a.charge);
    },
    top(g, p, a) {
      const back = -13 * a.kick;
      g.fillStyle = 'rgba(0,0,0,0.3)'; // the barrel's shadow, well below it
      g.fillRect(4 + back, 1, 54, 11);
      g.lineWidth = 1.4;
      g.strokeStyle = OUTLINE;
      const box = (x, y, w, h, fill, r = 1.5) => {
        g.beginPath();
        g.roundRect(x, y, w, h, r);
        g.fillStyle = fill;
        g.fill();
        g.stroke();
      };
      for (const side of [-1, 1]) box(-26, side * 12 - 3.4, 40, 6.8, p.steelDark); // recoil cylinders
      box(2 + back, -6.4, 32, 12.8, p.steelDark);
      box(30 + back, -4.8, 26, 9.6, '#4a525d');
      box(53 + back, -7, 7, 14, p.dark, 2);
      g.fillStyle = 'rgba(255,255,255,0.22)';
      g.fillRect(6 + back, -4.4, 46, 2);
      g.fillStyle = p.light; // bands
      for (const x of [12, 21]) g.fillRect(x + back, -6.4, 3, 12.8);
      box(-30 + back * 0.6, -9.5, 24, 19, p.steel, 3); // the breech
      g.beginPath(); // the house it swings in
      g.moveTo(12, -15);
      g.lineTo(12, -8);
      g.lineTo(-8, -8);
      g.lineTo(-8, 8);
      g.lineTo(12, 8);
      g.lineTo(12, 15);
      g.lineTo(4, 21);
      g.lineTo(-22, 19);
      g.lineTo(-22, -19);
      g.lineTo(4, -21);
      g.closePath();
      g.fillStyle = p.base;
      g.fill();
      g.stroke();
      g.fillStyle = p.light;
      for (const side of [-1, 1]) g.fillRect(-15, side * 14 - 2, 16, 4);
      g.fillStyle = p.hazard;
      g.fillRect(-27 + back * 0.6, -4, 3, 8);
    },
  },

  /** Downpour: the same turntable, and on it six barrels in a drum that rolls, fed from a magazine as big as a Battery. */
  downpour: {
    shadow(s) {
      s(disc(0, 0, 42), 10);
      s(disc(0, 0, 23), 26);
    },
    body(g, p) {
      slab(g, p, 96, 96, 6);
      bigGunBase(g, p);
      g.fillStyle = p.hazard; // told from the Longreach's by its chevrons
      for (let k = 0; k < 4; k++) {
        g.save();
        g.rotate((k * Math.PI) / 2 + Math.PI / 4);
        for (const x of [27, 32]) g.fill(poly(x, -6, x + 3, -6, x + 7, 0, x + 3, 6, x, 6, x + 4, 0));
        g.restore();
      }
    },
    live(g) {
      bigGunRim(g, 0); // it takes Power as it turns, not by the shot
    },
    top(g, p, a) {
      g.fillStyle = 'rgba(0,0,0,0.3)';
      g.fillRect(4, -7, 48, 24);
      barrels(g, 6, 0, 46, 12.5, 6, a.phase, a.hot);
      g.lineWidth = 1.4;
      g.strokeStyle = OUTLINE;
      const box = (x, y, w, h, fill, r = 2) => {
        g.beginPath();
        g.roundRect(x, y, w, h, r);
        g.fillStyle = fill;
        g.fill();
        g.stroke();
      };
      box(20, -14.6, 5, 29.2, p.steelDark);
      box(4, -16, 8, 32, p.dark, 3);
      box(-34, -14, 22, 28, p.steel, 4); // the magazine
      g.fillStyle = 'rgba(20,24,30,0.42)';
      for (const y of [-9, -3, 3, 9]) g.fillRect(-32, y - 0.8, 18, 1.6);
      g.beginPath();
      g.moveTo(8, -20);
      g.lineTo(8, 20);
      g.lineTo(-4, 23);
      g.lineTo(-18, 17);
      g.lineTo(-18, -17);
      g.lineTo(-4, -23);
      g.closePath();
      g.fillStyle = p.base;
      g.fill();
      g.stroke();
      g.beginPath();
      g.arc(-4, 0, 9.5, 0, TAU);
      g.fillStyle = p.light;
      g.fill();
      g.stroke();
      g.save(); // a rotor that rolls with the drum
      g.translate(-4, 0);
      g.rotate(a.phase);
      g.fillStyle = p.deep;
      for (let k = 0; k < 6; k++) {
        const b = (k / 6) * TAU;
        g.beginPath();
        g.arc(Math.cos(b) * 5.6, Math.sin(b) * 5.6, 1.7, 0, TAU);
        g.fill();
      }
      g.restore();
    },
  },

  /** Skybreaker: a barrel longer than the ground it stands on, so that it has to be held straight by stays, with coils of Isotope down both sides of the breech. */
  skybreaker: {
    shadow(s) {
      s(disc(0, 0, 56), 12);
      s(disc(0, 0, 28), 34);
    },
    body(g, p) {
      slab(g, p, 128, 128, 8);
      bigGunBase(g, p, SKY);
      riftRing(g, p);
    },
    live(g, p, a) {
      bigGunRim(g, a.charge, SKY);
    },
    top(g, p, a) {
      const back = -17 * a.kick;
      g.fillStyle = 'rgba(0,0,0,0.3)';
      g.fillRect(6 + back, 3, 78, 15);
      g.lineWidth = 1.5;
      g.strokeStyle = OUTLINE;
      const box = (x, y, w, h, fill, r = 2) => {
        g.beginPath();
        g.roundRect(x, y, w, h, r);
        g.fillStyle = fill;
        g.fill();
        g.stroke();
      };
      for (const side of [-1, 1]) box(-38, side * 16.5 - 4.2, 56, 8.4, p.steelDark); // recoil cylinders
      box(4 + back, -8.6, 32, 17.2, p.steelDark);
      box(32 + back, -6.8, 28, 13.6, '#4a525d');
      box(56 + back, -5.2, 24, 10.4, '#3c444f');
      box(77 + back, -8.4, 8, 16.8, p.dark, 2);
      g.fillStyle = 'rgba(255,255,255,0.22)';
      g.fillRect(8 + back, -6, 68, 2.4);
      box(24 + back * 0.5, -23, 5, 46, p.steel); // the spreader, and the stays over it
      for (const [width, colour] of [[2.8, OUTLINE], [1.3, '#c3ccd6']]) {
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.beginPath();
        for (const side of [-1, 1]) {
          g.moveTo(-14, side * 22);
          g.lineTo(26.5 + back * 0.5, side * 21);
          g.lineTo(74 + back, side * 5);
        }
        g.stroke();
      }
      g.lineWidth = 1.5;
      g.strokeStyle = OUTLINE;
      box(-46 + back * 0.6, -13, 34, 26, p.steel, 4); // the breech
      g.beginPath(); // the house it swings in
      g.moveTo(16, -20);
      g.lineTo(16, -11);
      g.lineTo(-10, -11);
      g.lineTo(-10, 11);
      g.lineTo(16, 11);
      g.lineTo(16, 20);
      g.lineTo(5, 29);
      g.lineTo(-30, 26);
      g.lineTo(-30, -26);
      g.lineTo(5, -29);
      g.closePath();
      g.fillStyle = p.base;
      g.fill();
      g.stroke();
      for (const side of [-1, 1]) {
        g.fillStyle = p.dark;
        g.fillRect(-25, side * 19 - 4.4, 30, 8.8);
        for (const x of [-20, -10, 0]) {
          g.beginPath();
          g.arc(x, side * 19, 3.3, 0, TAU);
          g.fillStyle = p.rift;
          g.fill();
        }
      }
      g.fillStyle = p.light;
      g.fillRect(12 + back, -8.6, 4, 17.2);
      g.fillStyle = p.hazard;
      g.fillRect(-42 + back * 0.6, -6, 4, 12);
    },
  },

  /** Skywheel: seven of those barrels in a drum, and behind them a wheel as wide as a yard, lying flat, that brings the shells round in its cars. */
  skywheel: {
    shadow(s) {
      s(disc(0, 0, 56), 12);
      s(disc(0, 0, 32), 34);
    },
    body(g, p) {
      slab(g, p, 128, 128, 8);
      bigGunBase(g, p, SKY);
      riftRing(g, p);
      g.fillStyle = p.hazard;
      for (let k = 0; k < 4; k++) {
        g.save();
        g.rotate((k * Math.PI) / 2 + Math.PI / 4);
        for (const x of [36, 41]) g.fill(poly(x, -7, x + 3, -7, x + 7, 0, x + 3, 7, x, 7, x + 4, 0));
        g.restore();
      }
    },
    live(g) {
      bigGunRim(g, 0, SKY);
    },
    top(g, p, a) {
      g.fillStyle = 'rgba(0,0,0,0.3)';
      g.fillRect(6, -10, 72, 32);
      barrels(g, 8, 0, 72, 17, 7, a.phase, a.hot);
      g.lineWidth = 1.5;
      g.strokeStyle = OUTLINE;
      const box = (x, y, w, h, fill, r = 2) => {
        g.beginPath();
        g.roundRect(x, y, w, h, r);
        g.fillStyle = fill;
        g.fill();
        g.stroke();
      };
      box(66, -20, 6, 40, p.steelDark, 3);
      box(38, -20, 6, 40, p.steelDark, 3);
      box(12, -22, 11, 44, p.dark, 4);
      g.beginPath();
      g.moveTo(16, -26);
      g.lineTo(16, 26);
      g.lineTo(2, 31);
      g.lineTo(-40, 22);
      g.lineTo(-46, 10);
      g.lineTo(-46, -10);
      g.lineTo(-40, -22);
      g.lineTo(2, -31);
      g.closePath();
      g.fillStyle = p.base;
      g.fill();
      g.stroke();
      const cx = -15, R = 25, turn = a.phase * 0.3;
      g.beginPath();
      g.arc(cx, 0, R, 0, TAU);
      g.fillStyle = p.deep;
      g.fill();
      for (const [width, colour] of [[6.2, OUTLINE], [3.8, p.light]]) {
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.beginPath();
        g.arc(cx, 0, R - 2, 0, TAU);
        for (let k = 0; k < 4; k++) {
          const b = turn + (k / 8) * TAU, x = Math.cos(b) * (R - 3), y = Math.sin(b) * (R - 3);
          g.moveTo(cx - x, -y);
          g.lineTo(cx + x, y);
        }
        g.stroke();
      }
      g.lineWidth = 1.2;
      g.strokeStyle = OUTLINE;
      for (let k = 0; k < 8; k++) { // the cars
        const b = turn + ((k + 0.5) / 8) * TAU;
        g.beginPath();
        g.arc(cx + Math.cos(b) * (R - 2), Math.sin(b) * (R - 2), 4.4, 0, TAU);
        g.fillStyle = k % 2 ? p.rift : p.steelLight;
        g.fill();
        g.stroke();
      }
      g.beginPath();
      g.arc(cx, 0, 6, 0, TAU);
      g.fillStyle = p.rift;
      g.fill();
      g.stroke();
    },
  },

  /** Bell Jar: a glass bell with a knob on it, clamped to a round foot, and a light in it that's as bright as its dome is strong. Round the foot a gauge says how strong. */
  bellJar: {
    shadow(s) {
      s(disc(0, 0, 42), 8);
      s(disc(0, 0, 25), 34);
    },
    body(g, p) {
      slab(g, p, 96, 96, 6);
      solid(g, disc(0, 0, 43), p.base, { edge: 2.6, line: 1.6 });
      solid(g, disc(0, 0, 37.5), p.dark, { edge: 1.6, line: 1 });
      g.lineWidth = 5;
      g.strokeStyle = p.pit;
      g.stroke(disc(0, 0, 33.6));
      solid(g, disc(0, 0, 29.5), p.steelDark, { edge: 1.6, line: 1.1 });
      solid(g, disc(0, 0, 24.5), p.pit, { edge: 1, line: 1, lit: 0.1 });
      for (const b of LEGS) { // the clamps
        g.save();
        g.rotate(b);
        solid(g, poly(22, -5, 31, -6.5, 41, -6.5, 41, 6.5, 31, 6.5, 22, 5), p.steel, { edge: 1.2, line: 1 });
        solid(g, disc(35, 0, 2.6), p.steelLight, { edge: 0.7, line: 0.7 });
        g.restore();
      }
    },
    live(g, p, a) {
      const k = Math.max(0, Math.min(1, a.charge)), pulse = 0.85 + 0.15 * Math.sin(a.t / 480);
      g.lineCap = 'butt';
      g.lineWidth = 3;
      LEGS.forEach((b, n) => { // the gauge runs from clamp to clamp
        const f = Math.max(0, Math.min(1, k * 3 - n));
        if (f <= 0) return;
        g.strokeStyle = a.domed ? '#a8ecff' : POWER_COLOR;
        g.beginPath();
        g.arc(0, 0, 33.6, b + 0.26, b + 0.26 + (TAU / 3 - 0.52) * f);
        g.stroke();
      });
      if (k > 0) {
        const r = 9 + 13 * k, was = g.globalAlpha, grad = g.createRadialGradient(0, 0, 0, 0, 0, r);
        grad.addColorStop(0, 'rgba(255,255,255,0.95)');
        grad.addColorStop(0.35, a.domed ? 'rgba(168,236,255,0.8)' : 'rgba(255,211,77,0.6)');
        grad.addColorStop(1, a.domed ? 'rgba(150,95,255,0)' : 'rgba(255,160,40,0)');
        g.globalAlpha = was * pulse;
        g.fillStyle = grad;
        g.fill(disc(0, 0, r));
        g.globalAlpha = was;
      }
      g.fillStyle = 'rgba(190,232,255,0.13)'; // the glass, and the light on it
      g.fill(disc(0, 0, 24));
      g.lineWidth = 1.6;
      g.strokeStyle = 'rgba(222,244,255,0.75)';
      g.stroke(disc(0, 0, 24));
      g.lineCap = 'round';
      g.lineWidth = 2.6;
      g.strokeStyle = 'rgba(255,255,255,0.8)';
      g.beginPath();
      g.arc(0, 0, 18.5, Math.PI * 1.05, Math.PI * 1.45);
      g.stroke();
      g.lineWidth = 1.4;
      g.strokeStyle = 'rgba(255,255,255,0.4)';
      g.beginPath();
      g.arc(0, 0, 18.5, Math.PI * 0.12, Math.PI * 0.38);
      g.stroke();
      solid(g, disc(0, 0, 5.4), p.light, { edge: 1.2, line: 1.1 });
    },
  },

  /** Sunfall Silo: a hatch in two halves, sunk into a sun of twelve rays. It stands open while there's a missile in it, and three lamps say how many. */
  sunfallSilo: {
    shadow(s) {
      s(cut(58, 16), 8);
      s(disc(0, 0, 44), 14);
    },
    body(g, p) {
      slab(g, p, 128, 128, 8);
      solid(g, cut(58, 16), p.dark, { edge: 2.4, line: 1.4 });
      solid(g, cut(52.5, 14), p.steelDark, { edge: 1.4, line: 1 });
      const rays = new Path2D();
      for (let k = 0; k < 12; k++) {
        const b = (k / 12) * TAU, w = 0.115, far = k % 3 ? 48.5 : 54;
        rays.moveTo(Math.cos(b - w) * 38, Math.sin(b - w) * 38);
        rays.lineTo(Math.cos(b) * far, Math.sin(b) * far);
        rays.lineTo(Math.cos(b + w) * 38, Math.sin(b + w) * 38);
        rays.closePath();
      }
      solid(g, rays, p.hazard, { edge: 1, line: 1.1 });
      solid(g, disc(0, 0, 40.5), p.base, { edge: 2.8, line: 1.6 });
      g.lineWidth = 2.2;
      g.strokeStyle = p.rift;
      g.stroke(disc(0, 0, 34.6));
      solid(g, disc(0, 0, 32), p.iron, { edge: 1.4, line: 1.2, lit: 0.18 });
      g.fillStyle = p.pit;
      g.fill(disc(0, 0, 28.5));
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) solid(g, disc(x * 45, y * 45, 4.4), p.steel, { edge: 1, line: 0.9 });
      for (const b of LAMPS) solid(g, disc(Math.cos(b) * 34.6, Math.sin(b) * 34.6, 5), p.iron, { edge: 0.9, line: 1 });
    },
    live(g, p, a) {
      const stock = a.stock ?? 0, open = stock ? 1 : Math.max(0, (a.progress - 0.94) / 0.06), rises = stock ? 1 : a.progress;
      g.save();
      g.clip(disc(0, 0, 28.5));
      if (a.work && !stock) { // somebody is at it down there
        g.fillStyle = `rgba(255,190,90,${0.16 + 0.12 * Math.abs(Math.sin(a.t / 170))})`;
        g.fill(disc(0, 0, 28.5));
      }
      if (rises > 0) noseOf(g, p, 6 + 13.5 * rises);
      if (open < 1) {
        for (const side of [-1, 1]) {
          const off = side * 28 * open, half = new Path2D();
          half.arc(off, 0, 28.5, side > 0 ? -TAU / 4 : TAU / 4, side > 0 ? TAU / 4 : (TAU * 3) / 4);
          half.closePath();
          solid(g, half, p.steel, { edge: 1.8, line: 1.3 });
          g.fillStyle = p.hazard;
          for (const y of [-17, -5.5, 6]) g.fill(poly(off + side * 1, y, off + side * 6, y, off + side * 6, y + 5, off + side * 1, y + 10));
          g.fillStyle = p.base;
          g.fill(disc(off + side * 15.5, 0, 4.6));
        }
      }
      g.restore();
      LAMPS.forEach((b, k) => {
        const x = Math.cos(b) * 34.6, y = Math.sin(b) * 34.6, on = k < stock, next = k === stock && a.work;
        g.fillStyle = on ? '#ffd27a' : next ? `rgba(255,178,74,${0.25 + 0.55 * a.progress})` : 'rgba(255,190,90,0.12)';
        g.fill(disc(x, y, on ? 3.4 : 2.8));
        if (!on) return;
        g.fillStyle = '#ffffff';
        g.fill(disc(x, y, 1.4));
      });
    },
  },

  /** Parasol: an umbrella of eight panels, open, over two tubes whose noses come through the top when there's something in them. */
  parasol: {
    shadow(s) {
      s(canopy(43), 26);
      s(disc(0, 0, 13), 40);
    },
    body(g, p) {
      slab(g, p, 96, 96, 6);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) solid(g, rect(x * 37.5 - 6, y * 37.5 - 6, 12, 12, 2), p.steelDark, { edge: 1.4, line: 1 });
      const all = canopy(43);
      g.save();
      g.clip(all);
      for (let k = 0; k < 8; k++) {
        const b = (k / 8) * TAU, panel = new Path2D();
        panel.moveTo(0, 0);
        panel.arc(0, 0, 48, b, b + TAU / 8);
        panel.closePath();
        g.fillStyle = k % 2 ? p.pale : p.base;
        g.fill(panel);
        const light = Math.cos(b + TAU / 16 + (TAU * 3) / 8); // the light comes from the top left
        g.fillStyle = light > 0 ? `rgba(255,255,255,${0.16 * light})` : `rgba(0,0,0,${-0.34 * light})`;
        g.fill(panel);
      }
      g.restore();
      g.lineWidth = 1.5;
      g.lineJoin = 'round';
      g.strokeStyle = OUTLINE;
      g.stroke(all);
      g.lineCap = 'round';
      for (const [width, colour] of [[2.6, OUTLINE], [1.2, p.steelLight]]) {
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.beginPath();
        for (let k = 0; k < 8; k++) {
          const b = (k / 8) * TAU;
          g.moveTo(0, 0);
          g.lineTo(Math.cos(b) * 43.5, Math.sin(b) * 43.5);
        }
        g.stroke();
      }
      for (let k = 0; k < 8; k++) solid(g, disc(Math.cos((k / 8) * TAU) * 43.5, Math.sin((k / 8) * TAU) * 43.5, 2.3), p.steelLight, { edge: 0.6, line: 0.8 });
      solid(g, rect(-19, -11.5, 38, 23, 11.5), p.dark, { edge: 1.7, line: 1.3 });
      for (const x of [-9, 9]) solid(g, disc(x, 0, 7.8), p.pit, { edge: 0.9, line: 1.1, lit: 0.15 });
    },
    live(g, p, a) {
      const stock = a.stock ?? 0;
      [-9, 9].forEach((x, k) => {
        const f = k < stock ? 1 : k === stock ? a.progress : 0;
        if (f <= 0) return;
        g.save();
        g.translate(x, 0);
        g.beginPath();
        g.arc(0, 0, 2 + 4 * f, 0, TAU);
        g.fillStyle = f === 1 ? p.steelLight : p.steelDark;
        g.fill();
        if (f === 1) {
          g.lineWidth = 1;
          g.strokeStyle = OUTLINE;
          g.stroke();
          g.fillStyle = '#8fe2ff';
          g.fill(disc(0, 0, 2.6));
          g.fillStyle = 'rgba(255,255,255,0.8)';
          g.fill(disc(-1.4, -1.6, 1.3));
        }
        g.restore();
      });
      const b = a.t / 1500; // on the lookout
      g.lineCap = 'round';
      g.lineWidth = 2.2;
      g.strokeStyle = stock ? 'rgba(143,226,255,0.9)' : 'rgba(255,190,90,0.6)';
      g.beginPath();
      g.arc(0, 0, 26, b, b + 0.55);
      g.stroke();
    },
  },

  /** Barricade: one squat block with a stud in the team's colour. `drawWalls` joins up the ones that touch. */
  barricade: {
    shadow(s) {
      s(cut(13, 4), 9);
    },
    body(g, p) {
      solid(g, cut(13.4, 4), p.steelDark, { edge: 2.2, line: 1.4, lit: 0.36 });
      solid(g, cut(8.6, 2.6), p.base, { edge: 1.5, line: 0.9 });
      g.fillStyle = p.light;
      g.fill(disc(0, 0, 2.3));
    },
    live() {},
  },

  /** Radar Mast: a square lattice tower on four small feet, seen from above, and one curved dish going round on top of it. */
  radarMast: {
    shadow(s) {
      s(disc(0, 0, 9), 20);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        s(poly(x * 26, y * 21, x * 26, y * 26, x * 21, y * 26, x * 5, y * 8, x * 8, y * 5), 9);
        s(rect(x * 24 - 5, y * 24 - 5, 10, 10), 4);
      }
    },
    body(g, p) {
      slab(g, p, 64, 64);
      g.fillStyle = p.floor;
      g.fill(rect(-21, -21, 42, 42, 2));
      solid(g, rect(-9, 17, 18, 11, 1.5), p.base, { edge: 1.3, line: 1 }); // the hut its set is in
      g.fillStyle = p.hazard;
      g.fillRect(-6, 23.4, 12, 2);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) solid(g, rect(x * 24 - 5, y * 24 - 5, 10, 10, 1.5), p.base, { edge: 1.4, line: 1 });
      // The lattice: legs leaning in, a frame at each level, and braces from the corners to the middles of the next.
      const frame = new Path2D(), braces = new Path2D(), levels = [23, 15, 8];
      levels.forEach((h, k) => {
        if (k) frame.rect(-h, -h, h * 2, h * 2);
        const n = levels[k + 1];
        if (!n) return;
        for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          frame.moveTo(x * h, y * h);
          frame.lineTo(x * n, y * n);
          braces.moveTo(0, y * n);
          braces.lineTo(x * h, y * h);
          braces.lineTo(x * n, 0);
        }
      });
      g.lineJoin = 'round';
      g.lineCap = 'round';
      for (const [path, width, colour] of [[braces, 2.8, OUTLINE], [braces, 1.4, p.steelDark], [frame, 3.4, OUTLINE], [frame, 1.8, p.steel]]) {
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.stroke(path);
      }
      solid(g, disc(0, 0, 8), p.dark, { edge: 1.5 });
    },
    live(g, p, a) {
      const on = running(a), turn = on ? a.t / 880 : 0.6;
      if (on) sweep(g, turn, 31);
      g.save();
      g.translate(7, 9); // its shadow, well below it
      g.rotate(turn);
      g.fillStyle = 'rgba(0,0,0,0.22)';
      reflector(g, 8, 20, 8, 5.5);
      g.fill();
      g.restore();
      g.save();
      g.rotate(turn);
      g.lineCap = 'round';
      for (const [width, colour] of [[4, OUTLINE], [2.2, p.steelLight]]) { // the arm its horn is on
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.beginPath();
        g.moveTo(-7, 0);
        g.lineTo(17, 0);
        g.stroke();
      }
      reflector(g, 8, 20, 8, 5.5);
      g.fillStyle = on ? p.light : p.base;
      g.fill();
      g.lineWidth = 1.2;
      g.strokeStyle = OUTLINE;
      g.stroke();
      g.lineWidth = 1.8; // its inner face
      g.strokeStyle = on ? '#f2f7fb' : p.steel;
      g.beginPath();
      g.moveTo(8, -18.5);
      g.quadraticCurveTo(-7, 0, 8, 18.5);
      g.stroke();
      g.beginPath();
      g.arc(18, 0, 3.1, 0, TAU);
      g.fillStyle = on ? SWEEP_LIT : p.iron;
      g.fill();
      g.lineWidth = 1.1;
      g.strokeStyle = OUTLINE;
      g.stroke();
      g.restore();
    },
  },

  /** Long-range Radar: a round railway on an eight-sided deck, and going round on it a great curved lattice of an antenna, nearly as wide as the ground it stands on, with a boom out in front. */
  longRadar: {
    shadow(s) {
      s(cut(38, 14), 11);
      s(disc(0, 0, 13), 26);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) s(poly(x * 45, y * 26, x * 45, y * 45, x * 26, y * 45, x * 18, y * 26, x * 26, y * 18), 9);
    },
    body(g, p) {
      slab(g, p, 96, 96, 6);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        solid(g, poly(x * 45, y * 26, x * 45, y * 45, x * 26, y * 45, x * 18, y * 26, x * 26, y * 18), p.dark, { edge: 2, line: 1.2 });
        solid(g, rect(x * 38.5 - 4, y * 38.5 - 4, 8, 8, 1.5), p.steel, { edge: 1.1, line: 0.8 });
      }
      for (let k = 0; k < 4; k++) { // a cabin on each side, between the buttresses
        g.save();
        g.rotate((k * Math.PI) / 2);
        solid(g, rect(-15, -45.5, 30, 12, 1.5), k % 2 ? p.steelDark : p.base, { edge: 1.4, line: 1 });
        g.fillStyle = p.iron; // windows: the front and back cabins' are lit when it's going
        for (let n = 0; n < 4; n++) g.fillRect(-11.5 + n * 6.2, -43, 4.4, 3);
        g.restore();
      }
      solid(g, cut(38, 14), p.base, { edge: 2.8, line: 1.6 });
      solid(g, cut(33.5, 12), p.steelDark, { edge: 1.5, line: 1 });
      // The railway: sleepers, then two rails.
      g.strokeStyle = p.iron;
      g.lineWidth = 2.6;
      g.beginPath();
      for (let k = 0; k < 32; k++) {
        const b = (k / 32) * TAU;
        g.moveTo(Math.cos(b) * 21, Math.sin(b) * 21);
        g.lineTo(Math.cos(b) * 31, Math.sin(b) * 31);
      }
      g.stroke();
      for (const [width, colour] of [[2.8, OUTLINE], [1.4, p.steelLight]]) {
        g.lineWidth = width;
        g.strokeStyle = colour;
        for (const r of [23.5, 28.5]) g.stroke(disc(0, 0, r));
      }
      solid(g, disc(0, 0, 17), p.dark, { edge: 1.8, line: 1.2 });
      solid(g, disc(0, 0, 12.5), p.iron, { edge: 1.3, line: 1, lit: 0.16 });
    },
    live(g, p, a) {
      const on = running(a), turn = on ? a.t / 1500 : 0.6;
      if (on) {
        g.fillStyle = p.lit;
        g.beginPath();
        for (const y of [-43, 40]) for (let n = 0; n < 4; n++) g.rect(-11.5 + n * 6.2, y, 4.4, 3);
        g.fill();
        sweep(g, turn, 47);
      }
      g.save();
      g.translate(9, 11);
      g.rotate(turn);
      g.fillStyle = 'rgba(0,0,0,0.24)';
      reflector(g, 17, 40, 15, 9);
      g.fill();
      g.restore();
      g.save();
      g.rotate(turn);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const [width, colour] of [[5.4, OUTLINE], [3.2, p.steel]]) { // struts from the turntable out to the antenna, and the boom
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.beginPath();
        g.moveTo(9, -28);
        g.lineTo(-15, 0);
        g.lineTo(9, 28);
        g.moveTo(-22, 0);
        g.lineTo(34, 0);
        g.stroke();
      }
      g.lineWidth = 1.3;
      g.strokeStyle = OUTLINE;
      g.fillStyle = p.dark; // counterweight
      g.beginPath();
      g.roundRect(-31, -9, 13, 18, 2);
      g.fill();
      g.stroke();
      reflector(g, 17, 40, 15, 9);
      g.fillStyle = on ? p.light : p.base;
      g.fill();
      g.stroke();
      g.lineWidth = 1.5; // ribs
      g.strokeStyle = p.deep;
      g.beginPath();
      for (let k = -4; k <= 4; k++) {
        const f = k / 5, x = 17 - 15 * (1 - f * f);
        g.moveTo(x, f * 40);
        g.lineTo(x - 7.5 * (1 - 0.4 * f * f), f * 40);
      }
      g.stroke();
      g.lineWidth = 2.4;
      g.strokeStyle = on ? '#f2f7fb' : p.steel;
      g.beginPath();
      g.moveTo(17, -39);
      g.quadraticCurveTo(-12, 0, 17, 39);
      g.stroke();
      g.lineWidth = 1.2;
      g.strokeStyle = OUTLINE;
      g.fillStyle = p.base;
      g.beginPath();
      g.arc(-3, 0, 8, 0, TAU);
      g.fill();
      g.stroke();
      g.fillStyle = on ? SWEEP_LIT : p.iron; // the horn at the end of the boom
      g.beginPath();
      g.roundRect(31, -7, 6, 14, 2);
      g.fill();
      g.stroke();
      g.restore();
    },
  },

  /** Jammer Tower: a flat spiral of copper in a dark well, five tall fins leaning in over it, and a stack of plates in the middle. Broken rings of static spread from it. */
  jammerTower: {
    shadow(s) {
      s(disc(0, 0, 23), 7);
      s(disc(0, 0, 7), 28);
      for (let k = 0; k < 5; k++) s(turned(FIN, finAt(k)), 19);
    },
    body(g, p) {
      slab(g, p, 64, 64);
      for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) solid(g, poly(x * 28, y * 16, x * 28, y * 28, x * 16, y * 28), p.steelDark, { edge: 1.1, line: 0.9 });
      solid(g, disc(0, 0, 24), p.dark, { edge: 2.2, line: 1.4 });
      g.fillStyle = p.pit;
      g.fill(disc(0, 0, 20));
      g.lineCap = 'round';
      for (const [width, colour] of [[4.2, OUTLINE], [2.6, p.coil], [2.6, 'rgba(20,14,10,0.42)']]) { // dull, until there's Power in it
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.stroke(SPIRAL);
      }
      for (let k = 0; k < 5; k++) {
        solid(g, turned(FIN, finAt(k)), p.base, { edge: 1.7, line: 1.2 });
        const c = Math.cos(finAt(k)), q = Math.sin(finAt(k));
        g.fillStyle = p.light;
        g.fill(disc(c * 13.4, q * 13.4, 1.9));
      }
      solid(g, disc(0, 0, 7.6), p.steelDark, { edge: 1.4, line: 1.1 });
      solid(g, disc(0, 0, 5), p.steelLight, { edge: 1.1, line: 0.9 });
    },
    live(g, p, a) {
      const on = running(a);
      g.fillStyle = on ? '#ffffff' : p.iron;
      g.beginPath();
      g.arc(0, 0, 2.7, 0, TAU);
      g.fill();
      if (!on) return;
      const strength = g.globalAlpha;
      g.lineCap = 'butt';
      g.globalAlpha = strength * (0.8 + 0.2 * Math.sin(a.t / 170));
      g.lineWidth = 2.2;
      g.strokeStyle = COIL_LIT;
      g.stroke(SPIRAL_SEEN);
      g.strokeStyle = STATIC;
      for (let k = 0; k < 3; k++) { // rings, each in five pieces that don't keep still
        const f = (a.t / 2100 + k / 3) % 1, r = 19 + 34 * f, skew = Math.sin(a.t / 90 + k * 2.1) * 0.12 + k * 0.4;
        g.globalAlpha = strength * 0.85 * (1 - f) * Math.min(1, f * 5);
        g.lineWidth = 3 - 1.2 * f;
        g.beginPath();
        for (let n = 0; n < 5; n++) {
          const b = finAt(n) + skew + 0.16, e = b + 0.55 + 0.35 * Math.sin(a.t / 130 + n * 1.9 + k);
          g.moveTo(Math.cos(b) * r, Math.sin(b) * r);
          g.arc(0, 0, r, b, e);
        }
        g.stroke();
      }
      // A spark from the middle to one fin after another, in no order you could call.
      const beat = Math.floor(a.t / 110), n = hash2i(beat, 7, 11) % 7;
      if (n < 5) {
        const c = Math.cos(finAt(n)), q = Math.sin(finAt(n)), j = (hash2i(beat, 8, 11) % 50) / 10 - 2.5;
        g.globalAlpha = strength;
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(c * 5 - q * j, q * 5 + c * j);
        g.lineTo(c * 9 + q * j, q * 9 - c * j);
        g.lineTo(c * 13.4, q * 13.4);
        g.stroke();
      }
      g.globalAlpha = strength;
    },
  },

  /** Advanced Bot Yard: the Bot Yard's horseshoe with its shoulders cut away, broad enough for a fan as big as a turntable in each wing, a crane on rails over the bay, and the way out to the south. */
  advancedYard: {
    shadow(s) {
      s(ADVANCED_ROOF, 17);
    },
    body(g, p) {
      slab(g, p, 160, 96, 5);
      g.fillStyle = p.floor;
      g.fillRect(-33, -22, 66, 69);
      g.fillStyle = 'rgba(255,255,255,0.05)';
      for (let k = 0; k < 3; k++) g.fillRect(-33, 24 + k * 8, 66, 23 - k * 8);
      g.save();
      g.beginPath();
      g.rect(-32, 2, 5, 45);
      g.rect(27, 2, 5, 45);
      g.clip();
      g.fillStyle = p.hazard;
      for (let y = -8; y < 58; y += 10) {
        g.fill(poly(-33, y + 7, -26, y, -26, y + 5, -33, y + 12));
        g.fill(poly(33, y + 7, 26, y, 26, y + 5, 33, y + 12));
      }
      g.restore();
      g.strokeStyle = 'rgba(255,255,255,0.16)';
      g.lineWidth = 3;
      g.lineJoin = 'miter';
      for (const y of [28, 37]) {
        g.beginPath();
        g.moveTo(-11, y);
        g.lineTo(0, y + 7);
        g.lineTo(11, y);
        g.stroke();
      }
      g.save();
      g.translate(0, 4);
      solid(g, cut(19, 6), p.iron, { edge: 1.4, line: 1.2, lit: 0.14 }); // the plate a bot is put together on
      g.lineWidth = 1.4;
      g.strokeStyle = p.steelDark;
      g.stroke(cut(14, 4.5));
      g.restore();

      solid(g, ADVANCED_ROOF, p.dark, { edge: 2.6, line: 1.7 });
      solid(g, poly(-51, -42, 51, -42, 58, -35, 32, -25, -32, -25, -58, -35), p.base, { edge: 1.7, line: 0.8 });
      for (let k = 0; k < 4; k++) solid(g, rect(-37 + k * 19, -38.5, 17, 8.5, 1), p.iron, { edge: 0.8, line: 0.8, lit: 0.12 }); // skylights
      for (const x of [-1, 1]) {
        solid(g, poly(x * 60, -31, x * 74, -18, x * 74, 12, x * 37, 12, x * 37, -13, x * 35, -21), p.base, { edge: 1.7, line: 0.8 });
        solid(g, disc(x * 56, -6, 13.5), p.steelDark, { edge: 1.5, line: 1 });
        g.fillStyle = p.pit;
        g.fill(disc(x * 56, -6, 10.8));
        solid(g, poly(x * 74, 15, x * 56, 15, x * 56, 30, x * 74, 30), p.base, { edge: 1.4, line: 0.8 });
        solid(g, poly(x * 54, 15, x * 37, 15, x * 37, 30, x * 54, 30), p.steelDark, { edge: 1.4, line: 0.8 });
        for (let k = 0; k < 3; k++) solid(g, rect(x < 0 ? -52 : 39, 17 + k * 4.2, 13, 2.8, 0.6), p.iron, { edge: 0.5, line: 0.6, lit: 0.16 });
        solid(g, disc(x * 65, 22.5, 5), p.steel, { edge: 1.2, line: 0.9 }); // a stack
        g.fillStyle = p.pit;
        g.fill(disc(x * 65, 22.5, 2.8));
        solid(g, rect(x < 0 ? -75 : 36, 32.5, 39, 10.5, 2), p.dark, { edge: 1.5, line: 0.9 });
        solid(g, rect(x < 0 ? -43 : 33, 33, 10, 10.5, 1.2), p.light, { edge: 1.2, line: 0.9 }); // door posts
        g.fillStyle = p.hazard;
        g.fillRect(x < 0 ? -70 : 50, 36.5, 20, 3);
      }
    },
    live(g, p, a) {
      const busy = a.unit && a.work;
      if (a.unit) {
        const shape = UNIT_SHAPES[a.unit], r = a.radius * 1.45; // small things in a big bay
        g.save();
        g.translate(0, 4);
        g.rotate(Math.PI / 2);
        g.globalAlpha *= 0.35 + 0.65 * a.progress;
        shape.hull(g, r, p);
        if (a.progress > 0.35) shape.top(g, r, p, AT_REST);
        g.restore();
      }
      // The crane: the Heavy Motor Yard's, made lighter.
      const y = busy ? 3 + 13 * Math.sin(a.t / 900) : -15, x = busy ? 13 * Math.sin(a.t / 310) : 0;
      g.fillStyle = OUTLINE;
      g.fillRect(-35, y - 4.7, 70, 9.4);
      g.fillStyle = p.steel;
      g.fillRect(-34, y - 3.6, 68, 2.7);
      g.fillRect(-34, y + 0.9, 68, 2.7);
      g.fillStyle = p.hazard;
      g.fillRect(-34, y - 3.6, 5, 7.2);
      g.fillRect(29, y - 3.6, 5, 7.2);
      g.fillStyle = OUTLINE;
      g.fillRect(x - 5, y - 5.6, 10, 11.2);
      g.fillStyle = p.light;
      g.fillRect(x - 3.9, y - 4.5, 7.8, 9);
      g.strokeStyle = p.steelLight; // the fans
      g.lineWidth = 3;
      g.lineCap = 'butt';
      g.beginPath();
      const turn = busy ? a.t / 210 : 0.5;
      for (const side of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          const b = side * turn + (k * Math.PI) / 3;
          g.moveTo(side * 56 - Math.cos(b) * 9.6, -6 - Math.sin(b) * 9.6);
          g.lineTo(side * 56 + Math.cos(b) * 9.6, -6 + Math.sin(b) * 9.6);
        }
      }
      g.stroke();
      g.fillStyle = p.dark;
      g.beginPath();
      for (const side of [-1, 1]) {
        g.moveTo(side * 56 + 3, -6);
        g.arc(side * 56, -6, 3, 0, TAU);
      }
      g.fill();
      if (!busy) return;
      g.fillStyle = `rgba(255,244,205,${0.55 + 0.45 * Math.sin(a.t / 31)})`;
      g.beginPath();
      for (const dx of [-3.5, 3.5]) {
        g.moveTo(x + dx + 2.4, y + 7.5);
        g.arc(x + dx, y + 7.5, 2.4, 0, TAU);
      }
      g.fill();
      g.fillStyle = `rgba(255,214,120,${0.5 + 0.2 * Math.sin(a.t / 260)})`; // lit windows
      for (let k = 0; k < 4; k++) g.fillRect(-35.5 + k * 19, -37, 14, 5.5);
      for (const side of [-1, 1]) for (let k = 0; k < 3; k++) g.fillRect(side < 0 ? -51 : 40, 17.7 + k * 4.2, 11, 1.4);
    },
  },

  /** Isotope Tap: three claws, footed on concrete, that hold a collar down over a Rift vent. */
  isotopeTap: {
    shadow(s) {
      for (const b of LEGS) s(turned(CLAW, b), 14);
      s(disc(0, 0, 21), 17);
    },
    body(g, p) {
      const glow = g.createRadialGradient(0, 0, 14, 0, 0, 46);
      g.fillStyle = p.pad;
      g.fill(disc(0, 0, 46));
      glow.addColorStop(0, p.rift);
      glow.addColorStop(0.5, 'rgba(110,60,190,0.45)');
      glow.addColorStop(1, 'rgba(80,40,150,0)');
      g.fillStyle = p.pit;
      g.fill(disc(0, 0, 37));
      g.fillStyle = glow;
      g.fill(disc(0, 0, 37));
      g.lineWidth = 2.2;
      g.strokeStyle = p.padEdge;
      g.stroke(disc(0, 0, 45));
      g.strokeStyle = p.rift; // cracks in the ground, between the claws
      g.lineWidth = 1.5;
      g.lineCap = 'round';
      g.beginPath();
      for (let k = 0; k < 9; k++) {
        const b = LEGS[Math.floor(k / 3)] + TAU / 6 + ((k % 3) - 1) * 0.36, c = b + ((hash2i(k, 2, 9) % 100) / 100 - 0.5) * 0.4;
        g.moveTo(Math.cos(b) * 20, Math.sin(b) * 20);
        g.lineTo(Math.cos(c) * 27, Math.sin(c) * 27);
        g.lineTo(Math.cos(b) * (31 + (k % 3) * 1.6), Math.sin(b) * (31 + (k % 3) * 1.6));
      }
      g.stroke();
      for (const b of LEGS) {
        solid(g, turned(CLAW, b), p.base, { edge: 2.2, line: 1.5 });
        g.save();
        g.rotate(b);
        solid(g, rect(33, -12, 11, 24, 2.5), p.dark, { edge: 1.6, line: 1.1 });
        g.fillStyle = p.hazard;
        g.fillRect(40, -8, 2.2, 16);
        g.fillStyle = p.light;
        g.fillRect(23, -4.2, 7.5, 8.4);
        g.restore();
      }
      solid(g, disc(0, 0, 21), p.steel, { edge: 2.2, line: 1.4 });
      solid(g, disc(0, 0, 16.5), p.steelDark, { edge: 1.4, line: 1 });
      g.fillStyle = p.pit;
      g.fill(disc(0, 0, 13));
    },
    live(g, p, a) {
      const strength = g.globalAlpha, beat = a.work ? 0.82 + 0.18 * Math.sin(a.t / 420) : 0.22;
      g.globalAlpha = strength * beat;
      g.fillStyle = p.rift;
      g.beginPath();
      g.arc(0, 0, 12, 0, TAU);
      g.fill();
      if (a.work) { // what comes up goes round and out along the claws
        g.lineCap = 'round';
        g.strokeStyle = '#efe0ff';
        g.lineWidth = 2.4;
        g.beginPath();
        for (let k = 0; k < 3; k++) {
          const b = a.t / 640 + (k / 3) * TAU;
          g.moveTo(Math.cos(b) * 3, Math.sin(b) * 3);
          g.quadraticCurveTo(Math.cos(b + 0.5) * 8, Math.sin(b + 0.5) * 8, Math.cos(b + 1.25) * 10, Math.sin(b + 1.25) * 10);
        }
        g.stroke();
        g.fillStyle = '#efe0ff';
        const f = (a.t / 900) % 1;
        g.globalAlpha = strength * (1 - f);
        g.beginPath();
        for (const b of LEGS) {
          const x = Math.cos(b) * (15 + 16 * f), y = Math.sin(b) * (15 + 16 * f);
          g.moveTo(x + 2.6, y);
          g.arc(x, y, 2.6, 0, TAU);
        }
        g.fill();
      }
      g.globalAlpha = strength * (a.work ? 1 : 0.35);
      g.fillStyle = '#ffffff';
      g.beginPath();
      g.arc(0, 0, 3.4, 0, TAU);
      g.fill();
      g.globalAlpha = strength;
    },
  },

  /** Synthesizer: a figure of eight in a long housing. Light runs round it, yellow through the one loop and violet through the other. */
  synthesizer: {
    shadow(s) {
      s(SYNTH_HULL, 15);
    },
    body(g, p) {
      slab(g, p, 96, 96, 6);
      for (const y of [-1, 1]) for (const x of [-26, 0, 26]) solid(g, rect(x - 8, y > 0 ? 31 : -43, 16, 12, 2), x ? p.steelDark : p.dark, { edge: 1.3, line: 1 }); // feet
      solid(g, SYNTH_HULL, p.base, { edge: 2.6, line: 1.6 });
      for (const x of [-1, 1]) {
        solid(g, disc(x * 20.5, 0, 22), p.steelDark, { edge: 1.6, line: 1 });
        g.lineWidth = 7;
        g.strokeStyle = p.pit;
        g.stroke(disc(x * 17.5, 0, 14));
      }
      for (const x of [-1, 1]) {
        solid(g, disc(x * 17.5, 0, 7.5), x < 0 ? p.steel : p.dark, { edge: 1.4, line: 0.9 });
        g.fillStyle = x < 0 ? POWER_COLOR : p.rift;
        g.fill(disc(x * 17.5, 0, 3.6));
        for (let k = 0; k < 3; k++) { // clamps round the outside of each loop
          g.save();
          g.translate(x * 17.5, 0);
          g.rotate((x < 0 ? Math.PI : 0) + (k - 1) * 0.95);
          solid(g, rect(9.4, -3.4, 13, 6.8, 1.4), k === 1 ? p.light : p.steel, { edge: 1.1, line: 0.9 });
          g.restore();
        }
      }
      for (const y of [-1, 1]) solid(g, rect(-7, y > 0 ? 20 : -30, 14, 10, 1.5), p.iron, { edge: 1, line: 0.8, lit: 0.16 });
    },
    live(g, p, a) {
      if (!a.work) return;
      const strength = g.globalAlpha;
      for (let k = 0; k < 10; k++) {
        const f = (a.t / 1900 + k / 10) % 1, left = f < 0.5, b = left ? f * 2 * TAU : Math.PI - (f - 0.5) * 2 * TAU; // out of the middle, round, and back to it
        const x = (left ? -17.5 : 17.5) + Math.cos(b) * 14, y = Math.sin(b) * 14, far = Math.abs(x) / 31.5;
        if (far > 0.55 && Math.abs(y) < 13 && Math.abs(Math.sin(b)) < 0.93) continue; // under a clamp
        g.globalAlpha = strength * 0.9;
        g.fillStyle = left ? POWER_COLOR : p.rift;
        g.beginPath();
        g.arc(x, y, 3.1, 0, TAU);
        g.fill();
        g.fillStyle = '#ffffff';
        g.beginPath();
        g.arc(x, y, 1.3, 0, TAU);
        g.fill();
      }
      g.globalAlpha = strength;
    },
  },

  /** Vault: a strongroom from above, its door in the roof, and round the door three gauges for what's in store: Alloy, Power and Isotope. */
  vault: {
    shadow(s) {
      s(cut(44, 13), 13);
    },
    body(g, p) {
      slab(g, p, 96, 96, 4);
      solid(g, cut(44, 13), p.base, { edge: 3, line: 1.7 });
      solid(g, cut(37, 11), p.dark, { edge: 1.8, line: 1 });
      for (let k = 0; k < 4; k++) { // bolts at the corners
        g.save();
        g.rotate((k * Math.PI) / 2);
        solid(g, poly(39, -26, 39, -13, 32, -10, 32, -26), p.steel, { edge: 1, line: 0.8 });
        solid(g, poly(39, 26, 39, 13, 32, 10, 32, 26), p.steel, { edge: 1, line: 0.8 });
        g.restore();
      }
      solid(g, disc(0, 0, 30), p.steelDark, { edge: 1.8, line: 1.2 });
      g.lineCap = 'butt';
      g.lineWidth = 5.6;
      g.strokeStyle = p.pit;
      for (const b of LEGS) {
        g.beginPath();
        g.arc(0, 0, 25.2, b - 0.86, b + 0.86);
        g.stroke();
      }
      solid(g, disc(0, 0, 20.5), p.steel, { edge: 2, line: 1.2 });
      solid(g, disc(0, 0, 15), p.steelLight, { edge: 1.2, line: 0.8 });
      g.lineCap = 'round';
      for (const [width, colour] of [[4.6, OUTLINE], [2.8, p.base]]) { // the wheel that opens it
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.beginPath();
        for (let k = 0; k < 5; k++) {
          const b = (k / 5) * TAU - 0.3;
          g.moveTo(0, 0);
          g.lineTo(Math.cos(b) * 10.5, Math.sin(b) * 10.5);
        }
        g.stroke();
      }
      solid(g, disc(0, 0, 4.4), p.light, { edge: 1, line: 0.9 });
    },
    live(g, p, a) {
      g.lineCap = 'butt';
      g.lineWidth = 3.6;
      LEGS.forEach((b, k) => {
        const f = Math.max(0, Math.min(1, a.fills?.[k] ?? a.fill));
        if (f < 0.01) return;
        g.strokeStyle = [ALLOY_COLOR, POWER_COLOR, ISOTOPE_COLOR][k];
        g.beginPath();
        g.arc(0, 0, 25.2, b - 0.8, b - 0.8 + 1.6 * f);
        g.stroke();
      });
    },
  },

  /** Crucible: two halls and a head, round a bay that opens south. In the head stands the pot, and four arms reach into the bay from the sides. */
  crucible: {
    shadow(s) {
      s(CRUCIBLE_ROOF, 24);
    },
    body(g, p) {
      slab(g, p, 192, 160, 6);
      g.fillStyle = p.floor;
      g.fillRect(-43, -46, 86, 125);
      g.fillStyle = 'rgba(255,255,255,0.05)';
      for (let k = 0; k < 4; k++) g.fillRect(-43, 46 + k * 8, 86, 33 - k * 8);
      g.save();
      g.beginPath();
      g.rect(-41, 22, 6, 57);
      g.rect(35, 22, 6, 57);
      g.clip();
      g.fillStyle = p.hazard;
      for (let y = 10; y < 92; y += 12) {
        g.fill(poly(-42, y + 8, -34, y, -34, y + 6, -42, y + 14));
        g.fill(poly(42, y + 8, 34, y, 34, y + 6, 42, y + 14));
      }
      g.restore();
      g.strokeStyle = 'rgba(255,255,255,0.16)';
      g.lineWidth = 4;
      g.lineJoin = 'miter';
      for (const y of [52, 65]) {
        g.beginPath();
        g.moveTo(-16, y);
        g.lineTo(0, y + 10);
        g.lineTo(16, y);
        g.stroke();
      }
      g.save();
      g.translate(0, 12);
      solid(g, cut(33, 11), p.iron, { edge: 1.8, line: 1.4, lit: 0.14 }); // the bed a giant is put together on
      g.lineWidth = 2;
      g.strokeStyle = p.steelDark;
      g.stroke(cut(26, 9));
      g.restore();

      solid(g, CRUCIBLE_ROOF, p.dark, { edge: 3.2, line: 2 });
      for (const x of [-1, 1]) {
        solid(g, poly(x * 78, -73, x * 30, -73, x * 26, -60, x * 44, -36, x * 46, -30, x * 89, -30, x * 89, -62), p.base, { edge: 2.2, line: 1 });
        solid(g, rect(x < 0 ? -84 : 52, -66, 32, 9, 1.5), p.iron, { edge: 0.9, line: 0.8, lit: 0.14 }); // skylights
        // Down each hall: two tanks of Isotope between plates, then the tower at the door.
        for (let k = 0; k < 2; k++) {
          const y = -25 + k * 41;
          solid(g, rect(x < 0 ? -90 : 46, y, 44, 38, 3), k ? p.steelDark : p.base, { edge: 2, line: 1 });
          solid(g, disc(x * 68, y + 19, 14.5), p.steel, { edge: 1.8, line: 1.1 });
          g.fillStyle = p.pit;
          g.fill(disc(x * 68, y + 19, 10.5));
        }
        solid(g, rect(x < 0 ? -90 : 46, 57, 44, 19, 3), p.dark, { edge: 2, line: 1.1 });
        solid(g, rect(x < 0 ? -54 : 43, 58, 11, 18, 1.5), p.light, { edge: 1.4, line: 1 }); // door posts
        g.fillStyle = p.hazard;
        g.fillRect(x < 0 ? -84 : 60, 64, 24, 4);
      }
      solid(g, disc(0, -48, 28), p.base, { edge: 2.6, line: 1.7 }); // the pot, on its ring
      solid(g, disc(0, -48, 22.5), p.steelDark, { edge: 1.8, line: 1.1 });
      g.fillStyle = p.pit;
      g.fill(disc(0, -48, 18));
      solid(g, poly(-7, -27, 7, -27, 4.5, -15, -4.5, -15), p.steel, { edge: 1.2, line: 1 }); // its spout
      for (const x of [-1, 1]) solid(g, rect(x * 27 - 5, -54, 10, 12, 2), p.steel, { edge: 1.4, line: 1 }); // the trunnions it tips on
    },
    live(g, p, a) {
      const busy = a.unit && a.work, strength = g.globalAlpha, beat = 0.85 + 0.15 * Math.sin(a.t / 330);
      for (const x of [-68, 68]) for (const y of [-6, 35]) { // the tanks
        g.globalAlpha = strength * (busy ? 0.55 + 0.35 * Math.sin(a.t / 500 + y) : 0.4);
        g.fillStyle = p.rift;
        g.beginPath();
        g.arc(x, y, 8.8, 0, TAU);
        g.fill();
      }
      g.globalAlpha = strength * (busy ? beat : 0.45); // what's in the pot
      g.fillStyle = p.rift;
      g.beginPath();
      g.arc(0, -48, 17, 0, TAU);
      g.fill();
      g.fillStyle = '#f3e6ff';
      g.beginPath();
      if (busy) for (let k = 0; k < 3; k++) {
        const b = a.t / 800 + (k / 3) * TAU, x = Math.cos(b) * 7, y = -48 + Math.sin(b) * 7;
        g.moveTo(x + 5, y);
        g.arc(x, y, 5, 0, TAU);
      } else g.arc(0, -48, 6, 0, TAU);
      g.fill();
      if (busy) { // and it runs out of the spout
        g.lineCap = 'round';
        for (const [width, colour] of [[6, p.rift], [2.4, '#ffffff']]) {
          g.lineWidth = width + Math.sin(a.t / 70);
          g.strokeStyle = colour;
          g.beginPath();
          g.moveTo(0, -30);
          g.lineTo(0, -9);
          g.stroke();
        }
      }
      g.globalAlpha = strength;
      if (a.unit) {
        const shape = UNIT_SHAPES[a.unit];
        g.save();
        g.translate(0, 12);
        g.rotate(Math.PI / 2);
        g.globalAlpha = strength * (0.35 + 0.65 * a.progress);
        shape.hull(g, a.radius, p);
        if (a.progress > 0.35) shape.top(g, a.radius, p, AT_REST);
        g.restore();
      }
      // The arms, each working a spot of its own.
      const tips = [];
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const [width, colour] of [[7, OUTLINE], [4.6, p.hazard]]) {
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.beginPath();
        CRUCIBLE_ARMS.forEach(([x, y], k) => {
          const reach = busy ? 0.72 + 0.28 * Math.sin(a.t / (610 + 90 * k) + k * 2) : 0.2, side = Math.sign(x), tx = x - side * (8 + 24 * reach), ty = y + (busy ? 11 * Math.sin(a.t / (470 + 70 * k) + k) : 0);
          g.moveTo(x, y);
          g.lineTo(x - side * (4 + 10 * reach), y + (y < 10 ? 13 : -13) * (1.1 - reach * 0.6));
          g.lineTo(tx, ty);
          if (width < 6) tips.push(tx, ty);
        });
        g.stroke();
      }
      g.fillStyle = p.light;
      g.beginPath();
      for (const [x, y] of CRUCIBLE_ARMS) {
        g.moveTo(x + 5, y);
        g.arc(x, y, 5, 0, TAU);
      }
      g.fill();
      g.lineWidth = 1.2;
      g.strokeStyle = OUTLINE;
      g.stroke();
      if (!busy) return;
      g.fillStyle = `rgba(243,230,255,${0.55 + 0.45 * Math.sin(a.t / 31)})`;
      g.beginPath();
      for (let k = 0; k < tips.length; k += 2) {
        g.moveTo(tips[k] + 3.2, tips[k + 1]);
        g.arc(tips[k], tips[k + 1], 3.2, 0, TAU);
      }
      g.fill();
      g.fillStyle = `rgba(214,176,255,${0.5 + 0.2 * Math.sin(a.t / 260)})`; // lit skylights
      g.fillRect(-82, -64, 28, 5);
      g.fillRect(54, -64, 28, 5);
    },
  },
};

const SKY = 4 / 3; // the guns that reach across the map stand on the same, a size up

const LAMPS = [TAU / 4 - 0.42, TAU / 4, TAU / 4 + 0.42]; // a Sunfall Silo's

/** A Sunfall from in front: a white nose, a band in its side's colour, and a small sun. */
function noseOf(g, p, r) {
  solid(g, disc(0, 0, r), p.base, { edge: r * 0.12, line: 1.4 });
  solid(g, disc(0, 0, r * 0.72), '#e9e4d6', { edge: r * 0.1, line: 0.9 });
  g.fillStyle = '#ff9d3c';
  g.fill(disc(0, 0, r * 0.3));
  g.lineWidth = Math.max(0.8, r * 0.085);
  g.lineCap = 'round';
  g.strokeStyle = '#ff9d3c';
  g.beginPath();
  for (let k = 0; k < 8; k++) {
    const b = (k / 8) * TAU;
    g.moveTo(Math.cos(b) * r * 0.42, Math.sin(b) * r * 0.42);
    g.lineTo(Math.cos(b) * r * 0.57, Math.sin(b) * r * 0.57);
  }
  g.stroke();
}

/** An open umbrella's outline: eight points, and the cloth hanging in a little between them. */
function canopy(r) {
  const p = new Path2D();
  p.moveTo(r, 0);
  for (let k = 1; k <= 8; k++) {
    const b = (k / 8) * TAU, m = b - TAU / 16;
    p.quadraticCurveTo(Math.cos(m) * r * 0.86, Math.sin(m) * r * 0.86, Math.cos(b) * r, Math.sin(b) * r);
  }
  p.closePath();
  return p;
}

/** What the big guns stand on: a ring of armour with a toothed track in it, on four outriggers. */
function bigGunBase(g, p, size = 1) {
  g.save();
  g.scale(size, size);
  for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    solid(g, poly(x * 45, y * 30, x * 45, y * 45, x * 30, y * 45, x * 20, y * 30, x * 30, y * 20), p.dark, { edge: 1.8, line: 1.2 });
    solid(g, disc(x * 38.5, y * 38.5, 4), p.steel, { edge: 1, line: 0.8 });
  }
  solid(g, disc(0, 0, 42), p.base, { edge: 2.8, line: 1.6 });
  solid(g, disc(0, 0, 34.5), p.steelDark, { edge: 1.5, line: 1 });
  g.strokeStyle = p.iron;
  g.lineWidth = 3.4;
  g.setLineDash([3.1, 3.1]);
  g.stroke(disc(0, 0, 31));
  g.setLineDash([]);
  solid(g, disc(0, 0, 27.5), p.iron, { edge: 1.6, line: 1.1, lit: 0.16 });
  g.restore();
}

/** And a ring of Isotope between the lamps and the track. */
function riftRing(g, p) {
  g.lineWidth = 2.2;
  g.strokeStyle = p.rift;
  g.stroke(disc(0, 0, 46.6));
}

const RIM_TICKS = 24;
/** Lamps round a big gun's rim, lit as far as it's loaded. */
function bigGunRim(g, charge, size = 1) {
  const lit = Math.round(Math.max(0, Math.min(1, charge)) * RIM_TICKS), R = 38.2 * size;
  g.lineCap = 'butt';
  g.lineWidth = 3 * size;
  for (const [from, to, colour] of [[lit, RIM_TICKS, 'rgba(255,211,77,0.16)'], [0, lit, POWER_COLOR]]) {
    g.strokeStyle = colour;
    g.beginPath();
    for (let k = from; k < to; k++) {
      const b = -TAU / 4 + ((k + 0.2) / RIM_TICKS) * TAU, e = b + (0.6 / RIM_TICKS) * TAU;
      g.moveTo(Math.cos(b) * R, Math.sin(b) * R);
      g.arc(0, 0, R, b, e);
    }
    g.stroke();
  }
}

const LEGS = [-Math.PI / 2, Math.PI / 6, (Math.PI * 5) / 6];
/** The Pulse Tower's four cells: [x, y, w, h] about their middles. */
const CELLS = [[0, -17.5, 13, 3.6], [17.5, 0, 3.6, 13], [0, 17.5, 13, 3.6], [-17.5, 0, 3.6, 13]];

/** Is a radar or a jammer going? Not on a site or a plan, nor when its side is out of Power. */
const running = (a) => a.work && a.on !== false;

/** The light behind a radar's dish as it goes round: three slices, each fainter than the one before. */
function sweep(g, turn, r) {
  g.fillStyle = 'rgba(190,240,255,0.13)';
  for (let k = 1; k <= 3; k++) {
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, r, turn - 0.32 * k, turn);
    g.closePath();
    g.fill();
  }
}

/** The outline of a curved dish from above, facing +x: its tips at x and `half` either side, `deep` hollow, `thick` in the middle. */
function reflector(g, x, half, deep, thick) {
  g.beginPath();
  g.moveTo(x, -half);
  g.quadraticCurveTo(x - 2 * deep, 0, x, half);
  g.lineTo(x - thick * 0.6, half);
  g.quadraticCurveTo(x - 2 * deep - thick * 1.4, 0, x - thick * 0.6, -half);
  g.closePath();
}

/** The Jammer Tower's fins: one of them, pointing along +x, and where each of the five goes. */
const FIN = poly(30, -5.5, 30, 5.5, 22, 4.6, 11.5, 2.2, 11.5, -2.2, 22, -4.6);
const finAt = (k) => -TAU / 4 + (k / 5) * TAU;

/** A path turned about the middle. */
function turned(path, angle) {
  const p = new Path2D();
  p.addPath(path, new DOMMatrix().rotate((angle * 360) / TAU));
  return p;
}

/** The copper in the well under them: three turns, winding out. `seen` leaves out what the fins and the stack are over. */
function spiral(seen) {
  const p = new Path2D();
  let pen = false;
  for (let k = 0; k <= 180; k++) {
    const b = (k / 60) * TAU, r = 6.5 + k * 0.066, round = (b + TAU / 4) / (TAU / 5);
    if (seen && (r < 8.6 || (r > 10.6 && Math.abs(round - Math.round(round)) * r < 3.4))) pen = false;
    else {
      if (pen) p.lineTo(Math.cos(b) * r, Math.sin(b) * r);
      else p.moveTo(Math.cos(b) * r, Math.sin(b) * r);
      pen = true;
    }
  }
  return p;
}
const SPIRAL = spiral(false), SPIRAL_SEEN = spiral(true);

let slots = null;
/** The curved slots in the Geothermal Tap's dome. */
function emberSlots() {
  if (slots) return slots;
  slots = new Path2D();
  for (let k = 0; k < 3; k++) {
    const b = (k / 3) * TAU - 1.2, e = b + 1.5, piece = new Path2D();
    piece.arc(0, 4, 16.6, b, e);
    piece.arc(0, 4, 11.4, e, b, true);
    piece.closePath();
    slots.addPath(piece);
  }
  return slots;
}

/** A square roof with a keyhole in it: the well, and the way out to the south. */
const HALL_ROOF = (() => {
  const r = 33, half = 27, y = -8 + Math.sqrt(r * r - half * half), a = Math.atan2(y + 8, half);
  const p = new Path2D();
  p.moveTo(-50, -61);
  p.lineTo(50, -61);
  p.lineTo(61, -50);
  p.lineTo(61, 61);
  p.lineTo(half, 61);
  p.lineTo(half, y);
  p.arc(0, -8, r, a, Math.PI - a, true);
  p.lineTo(-half, 61);
  p.lineTo(-61, 61);
  p.lineTo(-61, -50);
  p.closePath();
  return p;
})();

/** Two halls joined at the back, open between them down to the south. */
const HEAVY_ROOF = poly(-66, -61, 66, -61, 77, -50, 77, 61, 34, 61, 34, -47, -34, -47, -34, 61, -77, 61, -77, -50);

/** The Advanced Bot Yard's: a horseshoe with its shoulders cut away. */
const ADVANCED_ROOF = poly(-55, -45, 55, -45, 77, -25, 77, 44, 33, 44, 33, -15, 26, -22, -26, -22, -33, -15, -33, 44, -77, 44, -77, -25);

/** One of the Isotope Tap's claws, pointing along +x. */
const CLAW = poly(45, -13, 45, 13, 31, 14, 19, 8.5, 12, 8.5, 12, -8.5, 19, -8.5, 31, -14);
/** The Synthesizer's housing: two round ends and a waist. */
const SYNTH_HULL = (() => {
  const p = new Path2D();
  p.moveTo(-6, -29);
  p.arc(-20, 0, 25.5, -1.05, 1.05, true);
  p.lineTo(-6, 29);
  p.lineTo(6, 29);
  p.arc(20, 0, 25.5, Math.PI - 1.05, Math.PI + 1.05, true);
  p.lineTo(6, -29);
  p.closePath();
  return p;
})();
/** The Crucible's roof, and where its arms are bolted on, either side of the bay. */
const CRUCIBLE_ROOF = poly(-80, -77, 80, -77, 93, -64, 93, 77, 42, 77, 42, -32, 28, -46, -28, -46, -42, -32, -42, 77, -93, 77, -93, -64);
const CRUCIBLE_ARMS = [[-45, -8], [45, -8], [-45, 34], [45, 34]];

const YARD_ROOF = poly(-52, -45, 52, -45, 61, -36, 61, 44, 26, 44, 26, -13, -26, -13, -26, 44, -61, 44, -61, -36);

// --- sprites ---
//
// Bodies are baked at a few scales, half an octave apart, and drawn from the next
// one up, so they stay sharp at any zoom without being redrawn for each.

const cache = new Map();
let shade = null; // scratch canvas for shadows

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

/** Shadows are swept away from the light in solid black, then laid down once, so overlaps don't darken. */
function bakeShadow(g, shape, c, scale) {
  shade ??= makeCanvas(1, 1);
  shade.width = c.width;
  shade.height = c.height;
  const s = shade.getContext('2d');
  shape.shadow((path, height) => {
    for (let k = 0; k <= height; k += 0.75) {
      s.setTransform(scale, 0, 0, scale, c.width / 2 + k * 0.8 * scale, c.height / 2 + k * scale);
      s.fill(path);
    }
  });
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 0.34;
  g.drawImage(shade, 0, 0);
  g.globalAlpha = 1;
}

/**
 * Turn a burnt-out body into rubble: a scorched patch, the body broken along a
 * jittered grid with pieces missing and the rest knocked askew, and loose plates.
 * `k` picks one of a few versions; `whole` is how much is there, 0 to 1: less was
 * standing, or some has been taken away since. The pieces left don't move.
 */
function rubble(g, p, body, w, h, k, whole) {
  const rnd = (n, m) => hash2i(n, k * 131 + m, 9173) / 4294967296;
  const area = (w * h) / (TILE * TILE);
  for (let i = 0; i < 5 + area * 3; i++) { // soot, spilling a little past the footprint
    const x = (rnd(i, 1) - 0.5) * w * 0.86, y = (rnd(i, 2) - 0.5) * h * 0.86, r = 9 + 11 * rnd(i, 3);
    const grad = g.createRadialGradient(x, y, r * 0.2, x, y, r);
    grad.addColorStop(0, 'rgba(20,18,17,0.62)');
    grad.addColorStop(1, 'rgba(20,18,17,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // The grid the body breaks along. Corners wander, so no two pieces match.
  const nx = Math.max(2, Math.round(w / 15)), ny = Math.max(2, Math.round(h / 15));
  const corner = (i, j) => {
    const n = j * 40 + i, free = 0.62;
    const jx = i === 0 || i === nx ? 0 : (rnd(n, 4) - 0.5) * free, jy = j === 0 || j === ny ? 0 : (rnd(n, 5) - 0.5) * free;
    return [((i + jx) / nx - 0.5) * w, ((j + jy) / ny - 0.5) * h];
  };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const n = j * 40 + i;
      const rim = i === 0 || j === 0 || i === nx - 1 || j === ny - 1;
      if (rnd(n, 6) > whole * (rim ? 0.66 : 0.8)) continue;
      const pts = [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)];
      const cx = (pts[0][0] + pts[2][0]) / 2, cy = (pts[0][1] + pts[2][1]) / 2;
      const piece = poly(...pts.flatMap(([x, y]) => [(x - cx) * 0.95, (y - cy) * 0.95]));
      g.save();
      g.translate(cx * 0.95 + (rnd(n, 7) - 0.5) * 6, cy * 0.95 + (rnd(n, 8) - 0.5) * 6);
      g.rotate((rnd(n, 9) - 0.5) * 0.75);
      g.save();
      g.translate(1.3, 1.7);
      g.fillStyle = 'rgba(0,0,0,0.42)';
      g.fill(piece);
      g.restore();
      g.clip(piece);
      g.drawImage(body, -w / 2 - cx, -h / 2 - cy, w, h);
      g.strokeStyle = 'rgba(210,205,198,0.35)'; // torn edges catch the light
      g.lineWidth = 1.2;
      g.stroke(piece);
      g.restore();
    }
  }
  const loose = Math.round((3 + area * 1.3) * (0.4 + 0.6 * whole)), greys = [p.steel, p.steelDark, p.base, p.padEdge, p.light];
  for (let i = 0; i < loose; i++) {
    const x = (rnd(i, 21) - 0.5) * w * 0.95, y = (rnd(i, 22) - 0.5) * h * 0.95, a = rnd(i, 23) * TAU, s = 2 + 3.6 * rnd(i, 24);
    const pts = [];
    for (let n = 0; n < 4; n++) {
      const b = a + (n / 4) * TAU + (rnd(i * 5 + n, 25) - 0.5) * 0.9, d = s * (0.6 + 0.6 * rnd(i * 5 + n, 26)) * (n % 2 ? 0.6 : 1);
      pts.push(x + Math.cos(b) * d, y + Math.sin(b) * d);
    }
    solid(g, poly(...pts), greys[i % greys.length], { edge: 0.5, line: 0.6, lit: 0.16 });
  }
}

/** The moving parts, stopped. A gun points up and to the right, as units do in the panel. */
function atRest(g, shape, p) {
  shape.live(g, p, { t: 0, fill: 0, work: false, turn: 0.35, charge: 0, progress: 0 });
  if (!shape.top) return;
  g.save();
  g.rotate(-0.65);
  shape.top(g, p, AT_REST);
  g.restore();
}

/**
 * A baked building: { canvas, w, h }, w and h in world units, to be drawn
 * centred. `look` is 'body', 'whole' for one with its moving parts on and still (for
 * sites, plans and the ghost), or for rubble 'rubble0:100' to 'rubble2:100', the
 * number being how much of it there is, in percent. z is device pixels per world
 * unit where it'll be drawn. The palette's `base` colour tells teams apart.
 */
export function sprite(type, p, w, h, z, look = 'body') {
  const step = Math.max(-2, Math.min(4, Math.ceil(2 * Math.log2(z) - 0.02)));
  const key = `${type}|${p.base}|${look}|${step}`;
  let s = cache.get(key);
  if (s) return s;
  const scale = 2 ** (step / 2), shape = BUILDING_SHAPES[type];
  const c = makeCanvas((w + PAD * 2) * scale, (h + PAD * 2) * scale), g = c.getContext('2d');
  if (look === 'body' || look === 'whole') {
    bakeShadow(g, shape, c, scale);
    g.setTransform(scale, 0, 0, scale, c.width / 2, c.height / 2);
    shape.body(g, p);
    if (look === 'whole') atRest(g, shape, p);
  } else {
    const whole = makeCanvas(w * scale, h * scale), b = whole.getContext('2d');
    b.setTransform(scale, 0, 0, scale, whole.width / 2, whole.height / 2);
    shape.body(b, p);
    if (shape.top) atRest(b, shape, p);
    g.setTransform(scale, 0, 0, scale, c.width / 2, c.height / 2);
    rubble(g, p, whole, w, h, Number(look[6]), Number(look.slice(8)) / 100);
  }
  s = { canvas: c, w: c.width / scale, h: c.height / scale };
  cache.set(key, s);
  return s;
}

/** A picture of a building for the panel, filling a canvas `px` device pixels square. */
export function buildingPicture(type, p, w, h, px) {
  const c = makeCanvas(px, px), g = c.getContext('2d');
  const scale = (px * 0.92) / Math.max(w, h, TILE * 1.45); // a Battery stays smaller than the rest
  g.setTransform(scale, 0, 0, scale, px / 2, px / 2);
  const shape = BUILDING_SHAPES[type];
  shape.body(g, p);
  shape.live(g, p, { t: 0, fill: 0.7, work: type !== 'geo', turn: 0.35, charge: 1, domed: true, stock: 2, progress: 0 });
  if (shape.top) {
    g.rotate(-0.65);
    shape.top(g, p, AT_REST);
  }
  return c;
}

/**
 * Zoomed far out: the footprint in the team colour with one bold mark in it. It
 * keeps to the footprint's real size until that would be too small to read.
 * s is one CSS pixel in world units.
 */
export function drawBuildingIcon(g, type, x, y, w, h, s, p) {
  const least = { battery: 6, barricade: 4.5, botYard: 10, motorYard: 11, geo: 9.5, pulseTower: 10.5, spinnerPost: 10.5,
    deepExtractor: 9.5, fusionPlant: 11.5, heavyYard: 12.5, limelight: 12.5, turnstile: 12.5, longreach: 16, downpour: 16,
    radarMast: 9.5, longRadar: 12.5, jammerTower: 11, advancedYard: 11, isotopeTap: 11.5, synthesizer: 11.5, vault: 11.5, crucible: 15,
    bellJar: 12.5, skybreaker: 20, skywheel: 20, sunfallSilo: 17, parasol: 12.5 }[type] ?? 8.5;
  const grow = Math.max(1, (least * s) / h);
  const W = w * grow, H = h * grow, L = x - W / 2, T = y - H / 2;
  const dot = (r, colour, dy = 0) => {
    g.fillStyle = colour;
    g.beginPath();
    g.arc(x, y + dy, r, 0, TAU);
    g.fill();
  };
  const dish = (r, off) => {
    g.strokeStyle = '#ffffff';
    g.lineWidth = Math.max(1.4 * s, W * 0.12);
    g.lineCap = 'butt';
    g.beginPath();
    g.arc(x + off, y - off, r, TAU * 0.125, TAU * 0.625);
    g.stroke();
  };
  g.fillStyle = p.base;
  g.strokeStyle = OUTLINE;
  g.lineWidth = 1.3 * s;
  g.beginPath();
  if (type === 'silo' || type === 'wind' || type === 'isotopeTap' || type === 'bellJar' || type === 'parasol') g.arc(x, y, W / 2, 0, TAU);
  else if (BUILDING_DEFS[type].weapon) { // guns are diamonds
    g.moveTo(x, T);
    g.lineTo(L + W, y);
    g.lineTo(x, T + H);
    g.lineTo(L, y);
    g.closePath();
  } else if (type === 'botYard') {
    g.moveTo(L, T);
    g.lineTo(L + W, T);
    g.lineTo(L + W, T + H);
    g.lineTo(x + W * 0.2, T + H);
    g.lineTo(x + W * 0.2, y - H * 0.08);
    g.lineTo(x - W * 0.2, y - H * 0.08);
    g.lineTo(x - W * 0.2, T + H);
    g.lineTo(L, T + H);
    g.closePath();
  } else if (type === 'advancedYard') { // the Bot Yard's, with its shoulders cut
    g.moveTo(L + W * 0.16, T);
    g.lineTo(L + W * 0.84, T);
    g.lineTo(L + W, T + H * 0.3);
    g.lineTo(L + W, T + H);
    g.lineTo(x + W * 0.17, T + H);
    g.lineTo(x + W * 0.17, y + H * 0.08);
    g.lineTo(x - W * 0.17, y + H * 0.08);
    g.lineTo(x - W * 0.17, T + H);
    g.lineTo(L, T + H);
    g.lineTo(L, T + H * 0.3);
    g.closePath();
  } else g.rect(L, T, W, H);
  g.fill();
  g.stroke();
  switch (type) {
    case 'extractor':
      dot(W * 0.3, '#10141a');
      dot(W * 0.14, '#eef4fa');
      break;
    case 'solar':
      g.fillStyle = '#161a3c';
      g.fillRect(L + W * 0.12, T + H * 0.12, W * 0.3, H * 0.76);
      g.fillRect(L + W * 0.58, T + H * 0.12, W * 0.3, H * 0.76);
      break;
    case 'silo':
      dot(W * 0.27, '#dbe5ee');
      break;
    case 'battery':
      g.fillStyle = POWER_COLOR;
      g.fillRect(L + W * 0.24, T + H * 0.24, W * 0.52, H * 0.52);
      break;
    case 'motorYard':
      dot(W * 0.27, '#10141a', -H * 0.06);
      g.fillRect(x - W * 0.17, y, W * 0.34, H * 0.5);
      break;
    case 'wind':
      g.strokeStyle = '#eef4fa';
      g.lineWidth = Math.max(1.4 * s, W * 0.13);
      g.lineCap = 'butt';
      g.beginPath();
      for (const b of LEGS) {
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(b) * W * 0.42, y + Math.sin(b) * W * 0.42);
      }
      g.stroke();
      break;
    case 'geo':
      dot(W * 0.34, '#10141a');
      dot(W * 0.22, '#ff8a3d');
      break;
    case 'pulseTower':
      dot(W * 0.17, '#ffffff');
      break;
    case 'spinnerPost': // as with units, a dark middle for the rotary one
      dot(W * 0.2, '#10141a');
      break;
    case 'deepExtractor':
      dot(W * 0.38, '#10141a');
      dot(W * 0.27, '#eef4fa');
      dot(W * 0.13, '#10141a');
      break;
    case 'fusionPlant':
      dot(W * 0.38, '#10141a');
      dot(W * 0.28, POWER_COLOR);
      dot(W * 0.13, '#ffffff');
      break;
    case 'heavyYard':
      g.fillStyle = '#10141a';
      g.fillRect(x - W * 0.2, T + H * 0.2, W * 0.4, H * 0.8);
      break;
    case 'limelight':
      dot(W * 0.24, '#10141a');
      dot(W * 0.15, '#fff3b0');
      break;
    case 'turnstile':
      dot(W * 0.26, '#10141a');
      break;
    case 'longreach': // the big ones have a ring round their middles
    case 'downpour':
      dot(W * 0.27, '#ffffff');
      dot(W * 0.19, type === 'downpour' ? '#10141a' : p.base);
      break;
    case 'skybreaker': // and the biggest have violet in there as well
    case 'skywheel':
      dot(W * 0.3, '#ffffff');
      dot(W * 0.235, type === 'skywheel' ? '#10141a' : p.base);
      dot(W * 0.12, ISOTOPE_COLOR);
      break;
    case 'bellJar': // a ring of light
      dot(W * 0.36, '#10141a');
      dot(W * 0.29, '#a8ecff');
      dot(W * 0.17, '#10141a');
      break;
    case 'sunfallSilo': // a sun
      dot(W * 0.4, '#10141a');
      g.strokeStyle = '#ffb347';
      g.lineWidth = Math.max(1.1 * s, W * 0.075);
      g.lineCap = 'butt';
      g.beginPath();
      for (let k = 0; k < 8; k++) {
        const b = (k / 8) * TAU;
        g.moveTo(x + Math.cos(b) * W * 0.23, y + Math.sin(b) * W * 0.23);
        g.lineTo(x + Math.cos(b) * W * 0.36, y + Math.sin(b) * W * 0.36);
      }
      g.stroke();
      dot(W * 0.17, '#ffb347');
      break;
    case 'parasol': // an umbrella's panels
      g.fillStyle = '#ffffff';
      g.beginPath();
      for (let k = 0; k < 4; k++) {
        const b = (k / 4) * TAU + TAU / 16;
        g.moveTo(x, y);
        g.arc(x, y, W * 0.4, b, b + TAU / 8);
        g.closePath();
      }
      g.fill();
      dot(W * 0.12, '#10141a');
      break;
    case 'radarMast': // a dish, looking up and to the right
      dish(W * 0.35, W * 0.06);
      dot(W * 0.1, '#ffffff');
      break;
    case 'longRadar': // two, one inside the other
      dish(W * 0.4, W * 0.08);
      dish(W * 0.22, W * 0.08);
      break;
    case 'jammerTower': // copper in the middle, and a broken ring
      dot(W * 0.4, '#10141a');
      dot(W * 0.15, p.coil);
      g.strokeStyle = '#ffffff';
      g.lineWidth = Math.max(1.2 * s, W * 0.09);
      g.lineCap = 'butt';
      g.beginPath();
      for (let k = 0; k < 3; k++) {
        const b = -TAU / 4 + (k / 3) * TAU;
        g.moveTo(x + Math.cos(b) * W * 0.29, y + Math.sin(b) * W * 0.29);
        g.arc(x, y, W * 0.29, b, b + 1.3);
      }
      g.stroke();
      break;
    case 'advancedYard':
      g.fillStyle = '#ffffff';
      g.fillRect(x - W * 0.24, T + H * 0.17, W * 0.48, H * 0.17);
      break;
    case 'isotopeTap': // violet for what's about Isotope
      dot(W * 0.36, '#10141a');
      dot(W * 0.27, ISOTOPE_COLOR);
      dot(W * 0.11, '#ffffff');
      break;
    case 'synthesizer': // Power in, Isotope out
      g.fillStyle = POWER_COLOR;
      g.fillRect(L + W * 0.14, T + H * 0.26, W * 0.33, H * 0.48);
      g.fillStyle = ISOTOPE_COLOR;
      g.fillRect(L + W * 0.53, T + H * 0.26, W * 0.33, H * 0.48);
      break;
    case 'vault': // a store, with something of each in it
      [ALLOY_COLOR, POWER_COLOR, ISOTOPE_COLOR].forEach((colour, k) => {
        g.fillStyle = colour;
        g.fillRect(L + W * 0.18, T + H * (0.18 + 0.24 * k), W * 0.64, H * 0.17);
      });
      break;
    case 'crucible':
      g.fillStyle = '#10141a';
      g.fillRect(x - W * 0.2, y - H * 0.1, W * 0.4, H * 0.6);
      dot(W * 0.15, ISOTOPE_COLOR, -H * 0.2);
      break;
  }
}
