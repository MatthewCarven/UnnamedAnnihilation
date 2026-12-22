// Formation slots for a group move. Slots sit on a loose grid around the goal,
// rows across the direction of travel, so a group arrives side by side rather
// than piling onto one point. Units keep their places: whoever is in front
// and on the left takes a front slot on the left, so paths don't cross.

const SLOT_GAP = 12; // world units of air between the biggest units in the group

/**
 * @param members  [{ unit, radius, sx, sy }] sorted by unit id; (sx, sy) is where
 *                 the unit starts this leg (its position, or its last queued stop).
 * @param gx, gy   the formation centre; the caller makes sure every member can reach it.
 * @param valid    (x, y) => boolean: can a slot go here?
 * @returns        [{ x, y }] in the same order as `members`.
 */
export function planFormation(members, gx, gy, valid) {
  const n = members.length;
  if (n === 1) return [{ x: gx, y: gy }];

  // Direction of travel: from the group's centre to the goal.
  let cx = 0, cy = 0, maxR = 0;
  for (const m of members) {
    cx += m.sx;
    cy += m.sy;
    if (m.radius > maxR) maxR = m.radius;
  }
  cx /= n;
  cy /= n;
  let fx = gx - cx, fy = gy - cy;
  const len = Math.sqrt(fx * fx + fy * fy);
  if (len < 1) {
    fx = 1;
    fy = 0;
  } else {
    fx /= len;
    fy /= len;
  }
  const rx = -fy, ry = fx; // to the right of the direction of travel

  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  const spacing = maxR * 2 + SLOT_GAP;
  const ox = cols % 2 === 0 ? 0.5 : 0, oy = rows % 2 === 0 ? 0.5 : 0;

  // Candidate grid points, best first: an ellipse cols wide and rows deep, so
  // when every point is usable the chosen ones make a cols-by-rows block.
  const C = cols + 3, R = rows + 3;
  const cand = [];
  for (let r = -R; r <= R; r++) {
    for (let c = -C; c <= C; c++) {
      const lat = c + ox, dep = r + oy;
      const score = (lat / cols) * (lat / cols) + (dep / rows) * (dep / rows);
      cand.push({ score, k: cand.length, lat: lat * spacing, dep: dep * spacing });
    }
  }
  cand.sort((a, b) => a.score - b.score || a.k - b.k);

  const slots = [];
  for (const p of cand) {
    if (slots.length === n) break;
    const x = gx + rx * p.lat + fx * p.dep, y = gy + ry * p.lat + fy * p.dep;
    if (valid(x, y)) slots.push({ x, y, lat: p.lat, dep: p.dep, k: p.k });
  }
  if (slots.length === 0) slots.push({ x: gx, y: gy, lat: 0, dep: 0, k: 0 });
  // Cramped goal (narrow valley, small plateau): share the slots we found.
  for (let i = 0; slots.length < n; i++) slots.push({ ...slots[i], k: slots[i].k + 1e6 * (i + 1) });

  // Match units to slots row by row, front to back, then left to right.
  const unitsOrdered = members.map((m, i) => ({
    i,
    id: m.unit.id,
    dep: (m.sx - cx) * fx + (m.sy - cy) * fy,
    lat: (m.sx - cx) * rx + (m.sy - cy) * ry,
  }));
  const rowsOf = (list, tie) => {
    list.sort((a, b) => b.dep - a.dep || tie(a, b));
    const out = [];
    for (let s = 0; s < list.length; s += cols) {
      out.push(...list.slice(s, s + cols).sort((a, b) => a.lat - b.lat || tie(a, b)));
    }
    return out;
  };
  const u = rowsOf(unitsOrdered, (a, b) => a.id - b.id);
  const s = rowsOf(slots, (a, b) => a.k - b.k);
  const result = new Array(n);
  for (let k = 0; k < n; k++) result[u[k].i] = { x: s[k].x, y: s[k].y };
  return result;
}
