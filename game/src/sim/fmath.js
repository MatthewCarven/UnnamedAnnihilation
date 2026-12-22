// Deterministic trigonometry for the simulation.
//
// Angles are integers, 65536 to a full turn ("binary angles"): 0 points along
// +x (east), 16384 along +y (south, since screen y runs down). Wrapping is a
// bit mask, so there is no drift and no float modulo.
//
// sin and cos read a quarter-wave table built once at load by a Taylor series,
// and atan2 is a short series after range reduction. Both use only + - * / and
// Math.sqrt, which IEEE 754 defines exactly, so every engine gets the same bits.
// Math.sin/cos/atan2 are not defined that tightly and may differ between
// browsers, which would split a lockstep game.

export const TURN = 65536;
export const HALF_TURN = 32768;
export const QUARTER_TURN = 16384;
export const ANGLE_MASK = 0xffff;

/** Radians per angle unit. For the renderer; the sim never needs radians. */
export const RAD_PER_ANGLE = (2 * Math.PI) / TURN;

const Q = QUARTER_TURN;
const HALF_PI = Math.PI / 2;

// sin(x) for 0 <= x <= pi/2, Horner form in x^2, through the x^25 term.
// The truncation error there is below 1e-17, under the rounding of the sum.
const SIN_COEF = (() => {
  const c = [];
  let fact = 1;
  for (let n = 1; n <= 25; n += 2) {
    if (n > 1) fact *= (n - 1) * n;
    c.push((((n - 1) / 2) % 2 ? -1 : 1) / fact);
  }
  return c; // 1, -1/3!, 1/5!, ...
})();

function sinSeries(x) {
  const x2 = x * x;
  let s = SIN_COEF[SIN_COEF.length - 1];
  for (let k = SIN_COEF.length - 2; k >= 0; k--) s = SIN_COEF[k] + x2 * s;
  return x * s;
}

const SIN_TABLE = new Float64Array(Q + 1);
for (let i = 0; i <= Q; i++) SIN_TABLE[i] = sinSeries((i / Q) * HALF_PI);
SIN_TABLE[0] = 0;
SIN_TABLE[Q] = 1;

/** Sine of an integer angle. */
export function sin(a) {
  a &= ANGLE_MASK;
  const i = a & (Q - 1);
  switch (a >> 14) {
    case 0: return SIN_TABLE[i];
    case 1: return SIN_TABLE[Q - i];
    case 2: return -SIN_TABLE[i];
    default: return -SIN_TABLE[Q - i];
  }
}

/** Cosine of an integer angle. */
export function cos(a) {
  return sin(a + QUARTER_TURN);
}

const SQRT3 = Math.sqrt(3);
const TAN_15 = 2 - SQRT3;
const PI_6 = Math.PI / 6;

// atan(t) in radians for 0 <= t <= 1. Above tan(15 deg), shift by 30 deg:
// atan(t) = pi/6 + atan((t*sqrt3 - 1) / (t + sqrt3)), which leaves |u| <= tan(15 deg),
// where the series through u^19 is good to about 1e-13.
function atanUnit(t) {
  let off = 0;
  if (t > TAN_15) {
    t = (t * SQRT3 - 1) / (t + SQRT3);
    off = PI_6;
  }
  const t2 = t * t;
  return off + t * (1 + t2 * (-1 / 3 + t2 * (1 / 5 + t2 * (-1 / 7 + t2 * (1 / 9 + t2 * (-1 / 11 +
    t2 * (1 / 13 + t2 * (-1 / 15 + t2 * (1 / 17 + t2 * (-1 / 19))))))))));
}

const ANGLE_PER_RAD = TURN / (2 * Math.PI);

/** Angle of the vector (x, y), as an integer angle in [0, 65536). atan2(0, 0) is 0. */
export function atan2(y, x) {
  if (x === 0 && y === 0) return 0;
  const ax = Math.abs(x), ay = Math.abs(y);
  let r = ay > ax ? HALF_PI - atanUnit(ax / ay) : atanUnit(ay / ax);
  if (x < 0) r = Math.PI - r;
  if (y < 0) r = -r;
  return Math.round(r * ANGLE_PER_RAD) & ANGLE_MASK;
}

/** Signed shortest turn from angle a to angle b, in [-32768, 32767]. */
export function angleDiff(a, b) {
  return ((b - a + HALF_TURN) & ANGLE_MASK) - HALF_TURN;
}

/** Degrees to an integer angle (for unit definitions). */
export function degrees(d) {
  return Math.round((d * TURN) / 360);
}

/** Fingerprint of the sine table, so engines can be compared. */
export function tableFingerprint() {
  const u = new Uint32Array(SIN_TABLE.buffer);
  let h = 2166136261;
  for (let i = 0; i < u.length; i++) h = Math.imul(h ^ u[i], 16777619);
  return h >>> 0;
}
