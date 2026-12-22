// Boot: build the world, bake the terrain, run the loop.
// The simulation steps at a fixed TICK_RATE; drawing happens every animation
// frame and interpolates between the last two ticks.

import { World } from './sim/world.js';
import { BUILDING_DEFS, UNIT_DEFS } from './sim/defs.js';
import { MAP_SIZES, TICK_MS, TICK_RATE, HEIGHT_SCALE, SEA_LEVEL } from './sim/constants.js';
import { hashString } from './sim/rng.js';
import { heightAt, tileIndexAt } from './sim/map.js';
import { tableFingerprint } from './sim/fmath.js';
import { Camera } from './render/camera.js';
import { Renderer, TEAM_COLORS } from './render/renderer.js';
import { Minimap } from './render/minimap.js';
import { bakeTerrain } from './render/terrain.js';
import { Input, shield } from './ui/input.js';
import { Panel } from './ui/panel.js';
import { Placing, plannedBuilds } from './ui/placing.js';
import { Selection, PLAYER_TEAM } from './ui/selection.js';
import { Sound } from './ui/sound.js';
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
const topbar = new TopBar($('econ'), (key) => {
  sound.cue('warn');
  say(`Short of ${key === 'alloy' ? 'Alloy' : 'Power'}: everything you're making slows down`, 3500);
});
const panel = new Panel($('panel'), { color: TEAM_COLORS[PLAYER_TEAM], onBuild: armBuild, onMake: make });
for (const id of ['econ', 'panel']) shield($(id));
const markers = [];        // where recent orders landed: { x, y, t, queue, kind, id }
const stats = { fps: 60, simMs: 0, drawMs: 0, genMs: 0, bakeMs: 0 };

let world = null;
let ready = false;
let hold = false;          // test harness: freeze the loop and drive it by hand
let armed = null;          // 'attackMove', 'surge' or 'build' (see `placing`): waiting for a click to place it
let notice = { text: '', until: 0 };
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
    if (armed) disarm();
    else selection.clear();
  } else if (/^(Digit|Numpad)[1-9]$/.test(e.code)) pressNumber(Number(e.code.at(-1)), e.shiftKey);
  else if (e.code === 'KeyF') armAttackMove();
  else if (e.code === 'KeyX') issueStop();
  else if (e.code === 'KeyC') armSurge();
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

/** Submit a command for these units (the selected ones, if not given) and show where it landed. */
function issue(type, queue, extra, ids = idsOf(selection.units(world))) {
  if (!ready || !ids.length) return false;
  const ok = world.submit({ type, team: PLAYER_TEAM, ids, queue: !!queue, ...extra });
  if (ok && type !== 'stop') {
    const on = world.byId.get(extra.target);
    markers.push({ x: on ? on.x : extra.x, y: on ? on.y : extra.y, t: performance.now(), queue: !!queue, kind: type, id: on ? on.id : 0 });
  }
  return ok;
}
const issueMove = (x, y, queue) => issue('move', queue, { x, y });
const issueStop = () => issue('stop', false, {});

/** The enemy under a screen point, if any. */
const foeAt = (at) => (at ? selection.pick(world, camera, at.x, at.y, true) : null);

/** The player's own unfinished building under a screen point, if a builder is selected to work on it. */
function siteAt(at) {
  if (!at || !selection.builders(world).length || selection.pickUnit(world, camera, at.x, at.y)) return null;
  const b = selection.pickBuilding(world, camera, at.x, at.y);
  return b && b.built < 1 ? b : null;
}

/** Right click: attack the enemy there, help with the building there, or move. With factories selected, set the rally point. */
function onOrder(p, queue, at) {
  if (!ready) return;
  if (!selection.units(world).length) {
    issue('rally', false, { x: p.x, y: p.y }, idsOf(selection.factories(world)));
    return;
  }
  const foe = foeAt(at), site = foe ? null : siteAt(at);
  if (foe) issue('attack', queue, { target: foe.id });
  else if (site) {
    const builders = idsOf(selection.builders(world));
    issue('help', queue, { target: site.id }, builders);
    const others = idsOf(selection.units(world)).filter((id) => !builders.includes(id));
    issue('move', queue, { x: p.x, y: p.y }, others);
  } else issueMove(p.x, p.y, queue);
}

function disarm() {
  armed = null;
  placing.stop();
}

function armAttackMove() {
  const was = armed;
  disarm();
  if (!selection.units(world).length) say('Attack-move: select some units first');
  else if (was !== 'attackMove') armed = 'attackMove';
}

/** A number key: whatever that button on the panel does. */
function pressNumber(n, shift) {
  updatePanel(); // the selection may have changed since the last frame
  const type = panel.typeFor(n);
  if (!panel.mode || panel.mode === 'info') say('Select your Prime to build, or a Bot Yard to make bots');
  else if (!type) return;
  else if (panel.mode === 'build') armBuild(type);
  else make(type, shift ? 5 : 1);
}

const updatePanel = (now = performance.now()) => panel.update(world, selection, PLAYER_TEAM, placing.type, now);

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

/** Add bots to the selected factories' queues, one at a time to whichever has least to do; or take the last ones off. */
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
    say(`Surge Shot ready in ${Math.ceil(Math.min(...primes.map((u) => u.charge)) / TICK_RATE)} s (Shift+C to queue it)`);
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
};
const prompt = () => (armed === 'build'
  ? `${BUILDING_DEFS[placing.type].name.toUpperCase()}: click a place for it (Shift: place several, right-click or Esc: cancel)`
  : PROMPTS[armed]);

function drawAll(alpha, now) {
  while (markers.length && now - markers[0].t > 1000) markers.shift();
  if (armed === 'build' && !placers().length) disarm(); // the builder died
  if (armed === 'build') {
    if (input.mouse.inside) aim(camera.screenToWorld(input.mouse.x, input.mouse.y), input.shift);
    else placing.lose();
  }
  const pointing = input.mouse.inside && !input.box && armed !== 'build' && (armed || selection.units(world).length);
  const under = pointing ? foeAt(input.mouse) ?? (armed ? null : siteAt(input.mouse)) : null;
  const plans = armed === 'build' || selection.builders(world).length ? plannedBuilds(world, PLAYER_TEAM) : [];
  renderer.draw(world, camera, alpha, now, {
    selected: selection.ids, markers, box: input.box, hover: under ? under.id : 0, armed, ghost: placing.ghost, plans, team: PLAYER_TEAM,
  });
  minimap.draw(world, camera, selection.ids);
  topbar.update(world.econ[PLAYER_TEAM], now);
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
    `zoom ${camera.zoom.toFixed(2)}   wind ${m.wind.min}–${m.wind.max}   water ${(m.waterFraction * 100).toFixed(0)}%`,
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
  /** Send the enemy squad at the player's base, as the K key does. */
  enemyAttack,
  /** Where a unit is on screen, in CSS pixels. */
  screenOf(id) { const u = world.byId.get(id); return u ? camera.worldToScreen(u.x, u.y) : null; },
  fmathFingerprint: tableFingerprint,
};

newGame(parseSeed(params.get('seed')) ?? randomSeed());
requestAnimationFrame(frame);
