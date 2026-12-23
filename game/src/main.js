// Boot: build the world, bake the terrain, run the loop.
// The simulation steps at a fixed TICK_RATE; drawing happens every animation
// frame and interpolates between the last two ticks.

import { World } from './sim/world.js';
import { BUILDING_DEFS, SCRAP_SHARE, UNIT_DEFS } from './sim/defs.js';
import { MAP_SIZES, TICK_MS, TICK_RATE, HEIGHT_SCALE, SEA_LEVEL } from './sim/constants.js';
import { hashString } from './sim/rng.js';
import { heightAt, tileIndexAt } from './sim/map.js';
import { tableFingerprint } from './sim/fmath.js';
import { Camera } from './render/camera.js';
import { Renderer, TEAM_COLORS } from './render/renderer.js';
import { reclaimPace, soundness } from './render/bases.js';
import { Minimap } from './render/minimap.js';
import { bakeTerrain } from './render/terrain.js';
import { DRAG_PX, Input, shield } from './ui/input.js';
import { Panel, surgeText } from './ui/panel.js';
import { Placing, plannedBuilds } from './ui/placing.js';
import { Selection, PLAYER_TEAM } from './ui/selection.js';
import { Sound } from './ui/sound.js';
import { Sweep, armedUnit, salvageOf, sweepers, tellWreck } from './ui/sweep.js';
import { TopBar } from './ui/topbar.js';

const $ = (id) => document.getElementById(id);
const canvas = $('view');
const debugEl = $('debug');
const modeEl = $('mode');

const camera = new Camera();
const renderer = new Renderer(canvas);
const minimap = new Minimap($('minimap'));
const selection = new Selection();
const sound = new Sound();
const placing = new Placing();
const sweep = new Sweep();
const SHORT = {
  alloy: "Short of Alloy: everything you're making slows down",
  power: "Short of Power: everything you're making slows down",
  guns: 'Your guns are short of Power: Pulse Towers, gatlings and the Surge Shot slow down',
};
const topbar = new TopBar($('econ'), (what) => {
  sound.cue(what === 'guns' ? 'falter' : 'warn');
  say(SHORT[what], 3500);
});
const panel = new Panel($('panel'), { color: TEAM_COLORS[PLAYER_TEAM], onBuild: armBuild, onMake: make, onScrap: askScrap, onSweep: armSweep });
for (const id of ['econ', 'panel']) shield($(id));
const markers = [];        // where recent orders landed: { x, y, r, t, queue, kind, id }
const stats = { fps: 60, simMs: 0, drawMs: 0, genMs: 0, bakeMs: 0 };

let world = null;
let ready = false;
let hold = false;          // test harness: freeze the loop and drive it by hand
let armed = null;          // 'attackMove', 'surge', 'build' (see `placing`), 'reclaim' or 'salvage' (see `sweep`): waiting for a click to place it
let notice = { text: '', until: 0 };
let scrapping = null;      // { ids, at }: buildings the player has asked once to scrap, and when
let showDebug = true;
let acc = 0;
let last = performance.now();
let lastDebug = 0;

const params = new URLSearchParams(location.search);
const sizeName = MAP_SIZES[params.get('size')] ? params.get('size') : 'medium';

function parseSeed(v) {
  if (v == null || v === '') return null;
  return /^\d+$/.test(v) ? Number(v) >>> 0 : hashString(v);
}
const randomSeed = () => Math.floor(Math.random() * 1e9) + 1; // UI-side choice, not sim

// Wait for a paint, but don't hang if the tab is hidden (no animation frames).
const nextPaint = () => new Promise((resolve) => {
  requestAnimationFrame(() => resolve());
  setTimeout(resolve, 100);
});

/** Back to your own base, at a playable zoom. */
function home() {
  const s = world.map.starts[0];
  if (camera.zoom < 0.5) camera.zoom = 0.55;
  camera.centreOn(s.x, s.y);
}

async function newGame(seed) {
  ready = false;
  $('loading').hidden = false;
  $('loading-fill').style.width = '0%';
  $('loading-text').textContent = 'Generating terrain…';
  await nextPaint();

  const t0 = performance.now();
  world = new World({ seed, size: MAP_SIZES[sizeName], bases: [1 - PLAYER_TEAM] });
  const t1 = performance.now();
  $('loading-text').textContent = 'Painting terrain…';
  const terrain = await bakeTerrain(world.map, (p) => {
    $('loading-fill').style.width = `${Math.round(p * 100)}%`;
  });
  stats.genMs = t1 - t0;
  stats.bakeMs = performance.now() - t1;

  renderer.setTerrain(terrain, world.map);
  minimap.setTerrain(terrain, world.map);
  selection.clear();
  sound.hold();
  topbar.reset();
  scrapping = null;
  disarm();
  markers.length = 0;
  camera.setWorld(world.map.worldW, world.map.worldH);
  camera.zoom = 0.55;
  home();
  history.replaceState(null, '', `?seed=${seed}&size=${sizeName}`);
  $('loading').hidden = true;
  acc = 0;
  last = performance.now();
  ready = true;
}

function onKey(e) {
  if (!ready) return;
  if (e.code === 'KeyH') home();
  else if (e.code === 'KeyN') newGame(randomSeed());
  else if (e.code === 'KeyG') renderer.showGrid = !renderer.showGrid;
  else if (e.code === 'Escape') {
    if (input.dropDrawing()) return; // the line or the circle, not the tool
    if (armed) disarm();
    else selection.clear();
  } else if (/^(Digit|Numpad)\d$/.test(e.code)) pressNumber(Number(e.code.at(-1)) || 10, e.shiftKey);
  else if (e.code === 'KeyB') pressNumber(11, e.shiftKey);
  else if (e.code === 'Delete') askScrap();
  else if (e.code === 'KeyF') armAttackMove();
  else if (e.code === 'KeyX') issueStop();
  else if (e.code === 'KeyC') armSurge();
  else if (e.code === 'KeyR') armSweep('reclaim');
  else if (e.code === 'KeyV') armSweep('salvage');
  else if (e.code === 'KeyM') say(sound.toggleMute() ? 'Sound off' : 'Sound on');
  else if (e.code === 'KeyK') enemyAttack();
  else if (e.code === 'F3' || e.code === 'Backquote') {
    showDebug = !showDebug;
    debugEl.hidden = !showDebug;
  }
}

/** A short message above the help bar. */
function say(text, ms = 1600) {
  notice = { text, until: performance.now() + ms };
}

// Orders. All of them go out as commands; the world applies them at the next tick.

const idsOf = (list) => list.map((x) => x.id);

/**
 * Submit a command for these units (the selected ones, if not given) and show where it landed, marked
 * as `look`. wreck: the one it's about. Its id is no unit's, so it says itself where it is.
 */
function issue(type, queue, { look = type, wreck = null, ...extra }, ids = idsOf(selection.units(world))) {
  if (!ready || !ids.length) return false;
  if (wreck) extra.target = wreck.id;
  const ok = world.submit({ type, team: PLAYER_TEAM, ids, queue: !!queue, ...extra });
  if (ok && type !== 'stop') {
    const on = wreck ?? world.byId.get(extra.target);
    markers.push({ x: on ? on.x : extra.x, y: on ? on.y : extra.y, r: extra.r, t: performance.now(), queue: !!queue, kind: look, id: on && !wreck ? on.id : 0 });
  }
  return ok;
}
const issueMove = (x, y, queue) => issue('move', queue, { x, y });
function issueStop() {
  if (issue('stop', false, {})) say('Stopped, and holding here until their next order');
}

/** The enemy under a screen point, if any of the selected units has a gun to shoot it with. */
function foeAt(at) {
  if (!at || (armed !== 'surge' && !selection.units(world).some((u) => UNIT_DEFS[u.type].weapon))) return null;
  return selection.pick(world, camera, at.x, at.y, true);
}

/**
 * What the selected builders could do under a screen point: { id, kind }, with kind
 * 'build', 'repair' or 'assist', or null. Nobody repairs itself, so a lone builder
 * under the pointer doesn't count.
 */
function helpAt(at) {
  const builders = at ? selection.builders(world) : [];
  if (!builders.length) return null;
  const wants = (o) => builders.some((u) => u.id !== o.id) && !!world.needsHelp(PLAYER_TEAM, o.id);
  const o = selection.pickUnit(world, camera, at.x, at.y, false, wants) ?? selection.pickBuilding(world, camera, at.x, at.y);
  return o && wants(o) ? { id: o.id, kind: world.needsHelp(PLAYER_TEAM, o.id) } : null;
}

/** The wreck under a screen point that the selected builders would reclaim, as { id, kind, wreck }, or null. */
function reclaimAt(at) {
  const k = at && selection.builders(world).length ? selection.pickWreck(world, camera, at.x, at.y) : null;
  return k && { id: k.id, kind: 'reclaim', wreck: k };
}

/**
 * What a right-click at a screen point would do to what's there: { id, kind }, or null for a
 * plain move. An enemy comes first, then a friend who needs help, then a wreck (`wreck` is
 * it, and `id` its id among wrecks).
 */
function underPointer(at) {
  const foe = foeAt(at);
  return foe ? { id: foe.id, kind: 'attack' } : armed ? null : helpAt(at) ?? reclaimAt(at);
}

/** Right click: attack the enemy there, help with what's there, reclaim a wreck, or move. With factories selected, set the rally point. */
function onOrder(p, queue, at) {
  if (!ready) return;
  if (!selection.units(world).length) {
    issue('rally', false, { x: p.x, y: p.y }, idsOf(selection.factories(world)));
    return;
  }
  const on = underPointer(at);
  if (on?.kind === 'attack') issue('attack', queue, { target: on.id });
  else if (on) {
    const builders = idsOf(selection.builders(world));
    if (on.wreck) issue('reclaim', queue, { wreck: on.wreck }, builders);
    else issue('help', queue, { target: on.id, look: on.kind }, builders.filter((id) => id !== on.id));
    const others = idsOf(selection.units(world)).filter((id) => !builders.includes(id));
    issue('move', queue, { x: p.x, y: p.y }, others);
  } else issueMove(p.x, p.y, queue);
}

function disarm() {
  armed = null;
  placing.stop();
  sweep.stop();
}

function armAttackMove() {
  const was = armed;
  disarm();
  if (!selection.units(world).length) say('Attack-move: select some units first');
  else if (was !== 'attackMove') armed = 'attackMove';
}

/** A number key (0 is the tenth, B the eleventh): whatever that button on the panel does. */
function pressNumber(n, shift) {
  updatePanel(); // the selection may have changed since the last frame
  const type = panel.typeFor(n);
  if (!panel.rows.length || !panel.mode) say('Select a builder to put up buildings, or a factory to make units');
  else if (!type) return;
  else if (panel.mode === 'build') armBuild(type);
  else make(type, shift ? 5 : 1);
}

function updatePanel(now = performance.now()) {
  if (scrapping && (now - scrapping.at > SCRAP_MS || scrapping.ids !== scrapIds())) scrapping = null; // too late, or something else is selected
  panel.update(world, selection, PLAYER_TEAM, { placing: placing.type, tool: sweep.kind, asked: scrapping ? 1 - (now - scrapping.at) / SCRAP_MS : 0, refund: refundFor(selection.buildings(world)) }, now);
}

const SCRAP_MS = 3000;     // how long the question stands
const SCRAP_GAP_MS = 220;  // a double-click is one press, not two

const scrapIds = () => idsOf(selection.buildings(world)).join();

/** Alloy that scrapping these would give back. */
const refundFor = (list) => list.reduce((n, b) => n + SCRAP_SHARE * BUILDING_DEFS[b.type].cost.alloy * b.built * soundness(b), 0);

/** The Scrap button or the Delete key: the first press asks, a second soon after does it. */
function askScrap() {
  if (!ready) return;
  const now = performance.now(), ids = scrapIds();
  if (!ids) {
    say('Select one of your own buildings to scrap it');
    return;
  }
  if (scrapping && scrapping.ids === ids && now - scrapping.at <= SCRAP_MS) {
    if (now - scrapping.at < SCRAP_GAP_MS) return;
    scrapping = null;
    world.submit({ type: 'scrap', team: PLAYER_TEAM, ids: idsOf(selection.buildings(world)) });
    sound.cue('settle');
  } else {
    scrapping = { ids, at: now };
    sound.cue('tick');
  }
  panel.refresh();
}

/** Start placing a building; the same one again puts it away. */
function armBuild(type) {
  if (!ready) return;
  const same = armed === 'build' && placing.type === type;
  disarm();
  if (same) return;
  armed = 'build';
  placing.start(type);
  sound.cue('tick');
  panel.refresh();
}

/** Selected units that can put up what's being placed. */
const placers = () => selection.builders(world).filter((u) => UNIT_DEFS[u.type].builds.includes(placing.type));

/** Aim the ghost at a point on the map, in world units. */
const aim = (p, queue) => placing.aim(world, PLAYER_TEAM, p.x, p.y, queue);

/** Left click with a building to place. */
function placeBuilding(p, queue) {
  const g = aim(p, queue);
  if (!g.ok) {
    say(`Can't build there: ${g.why[0].toLowerCase()}${g.why.slice(1)}`);
    sound.cue('deny');
    return;
  }
  issue('build', queue, { building: g.type, tx: g.tx, ty: g.ty, ...placing.centre }, idsOf(placers()));
  sound.cue('settle');
  panel.refresh();
  if (!queue) disarm();
}

/** Reclaim (R) or Salvage (V): wait for a click on a wreck, or a circle dragged round some; the same again puts it away. */
function armSweep(kind) {
  if (!ready) return;
  const was = armed, units = selection.units(world);
  disarm();
  if (was === kind) return;
  if (!sweepers(kind, units).length) {
    say(kind === 'reclaim' ? 'Reclaim: select a builder first'
      : units.some(armedUnit) ? `Salvage: ${units.length > 1 ? 'these guns have every mark they' : 'this gun has every mark it'} can take` : 'Salvage: select units with a gun first', 2500);
    sound.cue('deny');
    return;
  }
  armed = kind;
  sweep.start(kind);
  sound.cue('tick');
  panel.refresh();
}

/** The circle, from where the button went down to here; or null if that's still a click. */
const aimSweep = (p) => sweep.aim(world, selection.units(world), p, DRAG_PX / camera.zoom);

/** The wreck the tool means at a screen point, and what it is to the selected units; or null. One of use wins over one that isn't. */
function sweepAt(at) {
  const units = selection.units(world), guns = units.filter(armedUnit);
  const wanted = sweep.kind === 'salvage' ? (k) => salvageOf(world, guns, k).n > 0 : null;
  const k = selection.pickWreck(world, camera, at.x, at.y, 6, wanted);
  return k && sweep.point(world, units, k);
}

/** The button is up: order the circle, or for a click the one wreck there. */
function endSweep(p, queue, at) {
  if (!ready || !sweep.from) return;
  const circle = aimSweep(p), one = circle || !at ? null : sweepAt(at), on = circle ?? one;
  sweep.drop();
  if (!on?.users.length) {
    say(on ? circle ? circle.text : one.lines[0] : 'No wreck there: click one, or drag a circle round some', 2500);
    sound.cue('deny');
    return;
  }
  issue(sweep.kind, queue, circle ? circle.area : { wreck: one.k }, on.users);
  sound.cue('settle');
  panel.refresh();
  if (!queue) disarm();
}

/** A line of Barricades is done: order the tiles that are free, from the end it was begun at. */
function endLine(p, queue) {
  if (!ready || !placing.from) return;
  const line = placing.aimLine(world, PLAYER_TEAM, p.x, p.y, queue);
  placing.dropLine();
  if (!line.good) {
    say(`Can't build there: ${line.why[0].toLowerCase()}${line.why.slice(1)}`);
    sound.cue('deny');
    return;
  }
  const ids = idsOf(placers());
  let first = true;
  for (const t of line.tiles) {
    if (!t.ok) continue;
    world.submit({ type: 'build', team: PLAYER_TEAM, ids, building: line.type, tx: t.tx, ty: t.ty, queue: queue || !first });
    first = false;
  }
  sound.cue('settle');
  panel.refresh();
  if (!queue) disarm();
}

/** Add units to the selected factories' queues, one at a time to whichever has least to do; or take the last ones off. */
function make(type, count) {
  if (!ready) return;
  const yards = selection.factories(world).filter((b) => b.built >= 1 && BUILDING_DEFS[b.type].builds.includes(type))
    .map((b) => ({ id: b.id, has: b.queue.filter((t) => t === type).length, length: b.queue.length, add: 0 }));
  if (!yards.length) return;
  for (let k = 0; k < Math.abs(count); k++) {
    if (count > 0) {
      const y = yards.reduce((a, b) => (b.length < a.length ? b : a));
      y.length++;
      y.add++;
    } else {
      const y = yards.filter((b) => b.has > 0).reduce((a, b) => (!a || b.length > a.length ? b : a), null);
      if (!y) break;
      y.length--;
      y.has--;
      y.add--;
    }
  }
  for (const y of yards) if (y.add) world.submit({ type: 'produce', team: PLAYER_TEAM, ids: [y.id], unit: type, count: y.add });
  sound.cue(yards.some((y) => y.add) ? 'tick' : 'deny');
  panel.refresh();
}

/** The units a Surge Shot order goes to: the selected Primes, or the player's own if none is selected. */
function surgers() {
  const mine = world.entities.filter((u) => u.team === PLAYER_TEAM && UNIT_DEFS[u.type].special);
  const picked = mine.filter((u) => selection.ids.has(u.id));
  return picked.length ? picked : mine;
}

function armSurge() {
  const primes = surgers(), was = armed;
  disarm();
  if (was === 'surge') return;
  if (!primes.length) say('Surge Shot: your Prime is gone');
  else if (primes.every((u) => u.charge > 0) && !input.shift) {
    const u = primes.reduce((a, b) => (b.charge < a.charge ? b : a));
    say(`Surge Shot ${surgeText(u, world.econ[PLAYER_TEAM])} (Shift+C to queue it)`, 3000);
  } else {
    if (!selection.units(world).length) selection.ids = new Set(primes.map((u) => u.id));
    armed = 'surge';
  }
}

/** Left click while an order is armed. Shift queues it and leaves it armed for more. */
function onPlace(p, queue, at) {
  if (!ready || !armed) return;
  if (armed === 'build') {
    if (at) placeBuilding(p, queue);
    else say('Place buildings on the map itself');
    return;
  }
  if (sweep.kind) { // from the minimap, where a wreck is too small to mean one
    say('Pick wrecks on the map itself');
    return;
  }
  const foe = foeAt(at);
  if (armed === 'surge') issue('surge', queue, { x: p.x, y: p.y, target: foe ? foe.id : 0 }, surgers().map((u) => u.id));
  else if (foe) issue('attack', queue, { target: foe.id });
  else issue('attackMove', queue, { x: p.x, y: p.y });
  if (!queue) disarm();
}

/** Until there's an AI (M4): send everything the enemy has at the player's base. */
function enemyAttack() {
  const s = world.map.starts[PLAYER_TEAM], team = 1 - PLAYER_TEAM;
  const ids = world.entities.filter((u) => u.team === team).map((u) => u.id);
  if (world.submit({ type: 'attackMove', team, ids, x: s.x, y: s.y })) say('Enemy squad sent at your base');
}

const input = new Input(canvas, camera, {
  onKey,
  onSelect: (sx, sy, shift, double) => ready && selection.click(world, camera, sx, sy, shift, double),
  onSelectBox: (box, shift) => ready && selection.box(world, camera, box, shift),
  onOrder,
  armed: () => armed !== null,
  onPlace,
  onDisarm: disarm,
  onGesture: () => sound.unlock(),
  minimap,
  drawn: () => ready && (sweep.kind !== null || (armed === 'build' && placing.drawn)),
  onDrawStart: (p) => {
    notice.until = 0; // it's in the way of what the drag would do
    if (sweep.kind) sweep.begin(p);
    else placing.startLine(world, p.x, p.y);
  },
  onDrawEnd: (p, queue, at) => (sweep.kind ? endSweep(p, queue, at) : endLine(p, queue)),
  onDrawCancel: () => {
    placing.dropLine();
    sweep.drop();
  },
});

function onResize() {
  renderer.resize(innerWidth, innerHeight);
  camera.setView(innerWidth, innerHeight);
  minimap.resize(Math.round(Math.min(220, Math.max(140, Math.min(innerWidth, innerHeight) * 0.24))));
  modeEl.style.bottom = `${$('help').offsetHeight + 18}px`;
}

const PROMPTS = {
  attackMove: 'ATTACK-MOVE: click where to (Shift: queue, right-click or Esc: cancel)',
  surge: 'SURGE SHOT: click a target (Shift: queue, right-click or Esc: cancel)',
  reclaim: 'RECLAIM: click a wreck, or drag a circle round some (Shift: queue, right-click or Esc: cancel)',
  salvage: 'SALVAGE: click a wreck, or drag a circle round some (Shift: queue, right-click or Esc: cancel)',
};
function prompt() {
  if (sweep.circle) return `${sweep.circle.text}. ${sweep.circle.users.length ? 'Let go to order it (right' : '(Right'}-click or Esc: call it off)`;
  if (armed !== 'build') return PROMPTS[armed];
  const name = BUILDING_DEFS[placing.type].name.toUpperCase();
  if (placing.line) return `${placing.line.text}. Let go to order ${placing.line.good > 1 ? 'them' : 'it'} (right-click or Esc: call it off)`;
  if (placing.drawn) return `${name}: click for one, or drag to draw a line (Shift: keep going, right-click or Esc: cancel)`;
  const on = BUILDING_DEFS[placing.type].on; // 'deposit' or 'vent': the only places it will go
  return `${name}: click a ${on ?? 'place'} for it (Shift: place several, right-click or Esc: cancel)`;
}

/** The wind, once the player has a turbine for it to turn. */
function windNow() {
  const has = world.buildings.some((b) => b.team === PLAYER_TEAM && b.built >= 1 && BUILDING_DEFS[b.type].wind);
  return has ? { now: world.wind, ...world.map.wind } : null;
}

/** What to say about a wreck under the pointer: with a tool what it would do there, else what the wreck is. Null when there's something else there. */
function wreckUnder(at, under) {
  if (sweep.kind) return sweepAt(at);
  if (armed || (under && !under.wreck)) return null;
  const units = selection.units(world);
  if (!under && selection.pick(world, camera, at.x, at.y)) return null; // a click would pick that
  const k = under?.wreck ?? selection.pickWreck(world, camera, at.x, at.y);
  return k && tellWreck(world, units, k);
}

function drawAll(alpha, now) {
  while (markers.length && now - markers[0].t > 1000) markers.shift();
  if (armed === 'build' && !placers().length) disarm(); // the builder died
  if (sweep.kind && !sweepers(sweep.kind, selection.units(world)).length) disarm(); // or there's nobody left with any use for a wreck
  if (sweep.from) aimSweep(camera.screenToWorld(input.mouse.x, input.mouse.y));
  if (armed === 'build') {
    const p = camera.screenToWorld(input.mouse.x, input.mouse.y);
    if (placing.from) placing.aimLine(world, PLAYER_TEAM, p.x, p.y, input.shift);
    else if (input.mouse.inside) aim(p, input.shift);
    else placing.lose();
  }
  const pointing = input.mouse.inside && !input.box && armed !== 'build' && (armed || selection.units(world).length);
  const under = pointing ? underPointer(input.mouse) : null;
  const wreck = pointing && !sweep.circle ? wreckUnder(input.mouse, under) : null;
  const plans = armed === 'build' || selection.builders(world).length ? plannedBuilds(world, PLAYER_TEAM) : [];
  renderer.draw(world, camera, alpha, now, {
    selected: selection.ids, markers, box: input.box, hover: under?.wreck ? null : under, armed, ghost: placing.ghost, line: placing.line, plans, team: PLAYER_TEAM,
    wreck, circle: sweep.circle, panel: panel.corner,
  });
  minimap.draw(world, camera, selection.ids);
  topbar.update(world.econ[PLAYER_TEAM], windNow(), now, reclaimPace(world, PLAYER_TEAM));
  updatePanel(now);
  // A place it can't go says so there and then; that matters more than how to cancel.
  const text = now < notice.until ? notice.text : armed ? prompt() : '';
  if (modeEl.textContent !== text) modeEl.textContent = text;
  modeEl.hidden = !text;
}

/** One tick of the game, and everything that follows from it on screen. */
function stepWorld(quiet = false) {
  world.step();
  renderer.effects.consume(world);
  selection.prune(world);
  if (!quiet) sound.play(world, camera);
}
addEventListener('resize', onResize);
onResize();

function updateDebug(now) {
  if (!showDebug || now - lastDebug < 200) return;
  lastDebug = now;
  const m = world.map;
  const lines = [
    `${stats.fps.toFixed(0)} fps   sim ${stats.simMs.toFixed(2)} ms   draw ${stats.drawMs.toFixed(2)} ms`,
    `tick ${world.tick} (${TICK_RATE}/s)   checksum ${world.checksum().toString(16)}`,
    `seed ${world.seed}   ${sizeName} ${m.W}×${m.H}   gen ${stats.genMs.toFixed(0)} ms   bake ${stats.bakeMs.toFixed(0)} ms`,
    `zoom ${camera.zoom.toFixed(2)}   wind ${(world.wind ?? 0).toFixed(1)} (${m.wind.min}–${m.wind.max})   water ${(m.waterFraction * 100).toFixed(0)}%`,
    `units ${world.entities.length}   buildings ${world.buildings.length}   selected ${selection.ids.size}   flow fields ${world.fields.built}`,
    `shots ${world.shots.length}   wrecks ${world.wrecks.length}   effects ${renderer.effects.bits.length}   sound ${sound.muted ? 'off' : sound.ctx ? 'on' : 'waiting for a click'}`,
  ];
  if (input.mouse.inside) {
    const p = camera.screenToWorld(input.mouse.x, input.mouse.y);
    const ti = tileIndexAt(m, p.x, p.y);
    if (ti >= 0) {
      const h = heightAt(m, p.x, p.y);
      lines.push(
        `cursor ${p.x.toFixed(0)}, ${p.y.toFixed(0)}   tile ${ti % m.W}, ${(ti / m.W) | 0}`,
        `height ${h.toFixed(3)} (${(h * HEIGHT_SCALE).toFixed(0)} u)   slope ${m.slope[ti].toFixed(2)}${h < SEA_LEVEL ? '   water' : ''}`,
      );
    }
  }
  debugEl.textContent = lines.join('\n');
}

function runFrame(now) {
  let dt = now - last;
  last = now;
  if (dt > 250) dt = 250; // after a stall, don't try to catch up for seconds
  if (!ready) return;

  input.update(dt / 1000);
  const s0 = performance.now();
  acc += dt;
  let steps = 0;
  while (acc >= TICK_MS && steps < 5) {
    stepWorld();
    acc -= TICK_MS;
    steps++;
  }
  if (acc >= TICK_MS) acc = 0;
  const s1 = performance.now();
  renderer.hoverTile = -1;
  if (showDebug && input.mouse.inside) {
    const p = camera.screenToWorld(input.mouse.x, input.mouse.y);
    renderer.hoverTile = tileIndexAt(world.map, p.x, p.y);
  }
  updateDebug(now);
  drawAll(acc / TICK_MS, now);
  sound.whine(world, camera);
  const s2 = performance.now();

  if (dt > 0) stats.fps += (1000 / dt - stats.fps) * 0.05;
  stats.simMs += (s1 - s0 - stats.simMs) * 0.05;
  stats.drawMs += (s2 - s1 - stats.drawMs) * 0.05;
}

function frame(now) {
  requestAnimationFrame(frame);
  if (!hold) runFrame(now);
}

// Test harness for scripted checks (the browser pane barely runs animation
// frames while hidden): freeze with UA.hold(true), then step and draw by hand.
window.UA = {
  get world() { return world; },
  get ready() { return ready; },
  camera,
  renderer,
  minimap,
  selection,
  input,
  stats,
  sound,
  newGame,
  placing,
  sweep,
  topbar,
  panel,
  get armed() { return armed; },
  hold(on) { hold = on; last = performance.now(); if (on) sound.hold(); },
  step(n = 1) { for (let i = 0; i < n; i++) stepWorld(true); },
  draw(alpha = 0) {
    lastDebug = 0;
    topbar.next = 0;
    panel.refresh();
    updateDebug(performance.now());
    drawAll(alpha, performance.now());
  },
  /** Select the player's units or buildings by id (UI state, as a click would; one kind or the other). */
  select(ids) { selection.ids = new Set(ids.filter((id) => world.byId.get(id)?.team === PLAYER_TEAM)); },
  /** Order the selection to a world point, as a right-click would. */
  order(x, y, queue = false) { return issueMove(x, y, queue); },
  /** Arm a building type, as its button on the panel would. */
  armBuild,
  /** Aim the ghost at a world point and return it: { type, tx, ty, ok, why, tiles, strip, links }. */
  aim(x, y, queue = false) { return armed === 'build' ? aim({ x, y }, queue) : null; },
  /** Place what's armed at a world point, as a click there would. */
  place(x, y, queue = false) { if (armed === 'build') placeBuilding({ x, y }, queue); return armed; },
  /** Add to (or with a negative count, take off) the selected factories' queues, as the panel's buttons would. */
  make,
  /** What a right-click at a world point would do. */
  rightClick(x, y, queue = false) { onOrder({ x, y }, queue, camera.worldToScreen(x, y)); },
  /** What a right-click at a world point would do to what's there: { id, kind, wreck }, or null for a move. */
  under(x, y) { return underPointer(camera.worldToScreen(x, y)); },
  /** Draw a line of what's armed (Barricades) between two world points, as a drag would, and return it. */
  drawLine(x0, y0, x1, y1, queue = false) {
    if (armed !== 'build' || !placing.drawn) return null;
    placing.startLine(world, x0, y0);
    const line = placing.aimLine(world, PLAYER_TEAM, x1, y1, queue);
    endLine({ x: x1, y: y1 }, queue);
    return line;
  },
  /** Pick up the tool for wrecks, 'reclaim' or 'salvage', as R, V and the panel's buttons do; the same again puts it away. */
  armSweep,
  /** Click a world point with that tool. Returns what's armed after: the tool stays if nothing came of it. */
  clickWreck(x, y, queue = false) {
    if (!sweep.kind) return armed;
    sweep.begin({ x, y });
    endSweep({ x, y }, queue, camera.worldToScreen(x, y));
    return armed;
  },
  /** Drag a circle with it from the middle (x0, y0) to (x1, y1), and return what it caught: { area, good, users, text }. */
  dragCircle(x0, y0, x1, y1, queue = false) {
    if (!sweep.kind) return null;
    sweep.begin({ x: x0, y: y0 });
    const circle = aimSweep({ x: x1, y: y1 });
    endSweep({ x: x1, y: y1 }, queue, camera.worldToScreen(x1, y1));
    return circle;
  },
  /** What pointing at the wreck at a world point would say: { k, kind, lines }, or null. */
  tellAt(x, y) {
    const at = camera.worldToScreen(x, y);
    return wreckUnder(at, underPointer(at));
  },
  /** One press of the Scrap button, or the Delete key: the first asks, the second (0.22 to 3 s later) does it. */
  scrap: askScrap,
  /** The question standing about scrapping, { ids, at }, or null. */
  get scrapping() { return scrapping; },
  /** Send the enemy squad at the player's base, as the K key does. */
  enemyAttack,
  /** Where a unit is on screen, in CSS pixels. */
  screenOf(id) { const u = world.byId.get(id); return u ? camera.worldToScreen(u.x, u.y) : null; },
  fmathFingerprint: tableFingerprint,
};

newGame(parseSeed(params.get('seed')) ?? randomSeed());
requestAnimationFrame(frame);
