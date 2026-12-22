// Boot: build the world, bake the terrain, run the loop.
// The simulation steps at a fixed TICK_RATE; drawing happens every animation
// frame and interpolates between the last two ticks.

import { World } from './sim/world.js';
import { UNIT_DEFS } from './sim/defs.js';
import { MAP_SIZES, TICK_MS, TICK_RATE, HEIGHT_SCALE, SEA_LEVEL } from './sim/constants.js';
import { hashString } from './sim/rng.js';
import { heightAt, tileIndexAt } from './sim/map.js';
import { tableFingerprint } from './sim/fmath.js';
import { Camera } from './render/camera.js';
import { Renderer } from './render/renderer.js';
import { Minimap } from './render/minimap.js';
import { bakeTerrain } from './render/terrain.js';
import { Input } from './ui/input.js';
import { Selection, PLAYER_TEAM } from './ui/selection.js';
import { Sound } from './ui/sound.js';

const $ = (id) => document.getElementById(id);
const canvas = $('view');
const debugEl = $('debug');
const modeEl = $('mode');

const camera = new Camera();
const renderer = new Renderer(canvas);
const minimap = new Minimap($('minimap'));
const selection = new Selection();
const sound = new Sound();
const markers = [];        // where recent orders landed: { x, y, t, queue, kind, id }
const stats = { fps: 60, simMs: 0, drawMs: 0, genMs: 0, bakeMs: 0 };

let world = null;
let ready = false;
let hold = false;          // test harness: freeze the loop and drive it by hand
let armed = null;          // 'attackMove' or 'overcharge': waiting for a click to place it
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
  world = new World({ seed, size: MAP_SIZES[sizeName] });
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
  armed = null;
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
    if (armed) armed = null;
    else selection.clear();
  } else if (e.code === 'KeyF') armAttackMove();
  else if (e.code === 'KeyX') issueStop();
  else if (e.code === 'KeyC') armOvercharge();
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

/** Submit a command for these units (the selection, if not given) and show where it landed. */
function issue(type, queue, extra, ids = selection.sortedIds()) {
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

/** Right click: attack the enemy there, or move. */
function onOrder(p, queue, at) {
  if (!ready) return;
  const foe = foeAt(at);
  if (foe) issue('attack', queue, { target: foe.id });
  else issueMove(p.x, p.y, queue);
}

function armAttackMove() {
  if (!selection.ids.size) say('Attack-move: select some units first');
  else armed = armed === 'attackMove' ? null : 'attackMove';
}

/** The units an Overcharge order goes to: the selected Primes, or the player's own if none is selected. */
function overchargers() {
  const mine = world.entities.filter((u) => u.team === PLAYER_TEAM && UNIT_DEFS[u.type].special);
  const picked = mine.filter((u) => selection.ids.has(u.id));
  return picked.length ? picked : mine;
}

function armOvercharge() {
  const primes = overchargers();
  if (armed === 'overcharge') armed = null;
  else if (!primes.length) say('Overcharge: your Prime is gone');
  else if (primes.every((u) => u.charge > 0) && !input.keys.has('ShiftLeft') && !input.keys.has('ShiftRight')) {
    say(`Overcharge ready in ${Math.ceil(Math.min(...primes.map((u) => u.charge)) / TICK_RATE)} s (Shift+C to queue it)`);
  } else {
    if (!selection.ids.size) selection.ids = new Set(primes.map((u) => u.id));
    armed = 'overcharge';
  }
}

/** Left click while an order is armed. Shift queues it and leaves it armed for more. */
function onPlace(p, queue, at) {
  if (!ready || !armed) return;
  const foe = foeAt(at);
  if (armed === 'overcharge') issue('overcharge', queue, { x: p.x, y: p.y, target: foe ? foe.id : 0 }, overchargers().map((u) => u.id));
  else if (foe) issue('attack', queue, { target: foe.id });
  else issue('attackMove', queue, { x: p.x, y: p.y });
  if (!queue) armed = null;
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
  onDisarm: () => { armed = null; },
  onGesture: () => sound.unlock(),
  minimap,
});

function onResize() {
  renderer.resize(innerWidth, innerHeight);
  camera.setView(innerWidth, innerHeight);
  minimap.resize(Math.round(Math.min(220, Math.max(140, Math.min(innerWidth, innerHeight) * 0.24))));
}

const PROMPTS = {
  attackMove: 'ATTACK-MOVE: click where to (Shift: queue, right-click or Esc: cancel)',
  overcharge: 'OVERCHARGE: click a target (Shift: queue, right-click or Esc: cancel)',
};

function drawAll(alpha, now) {
  while (markers.length && now - markers[0].t > 1000) markers.shift();
  const pointing = input.mouse.inside && !input.box && (armed || selection.ids.size);
  const foe = pointing ? foeAt(input.mouse) : null;
  renderer.draw(world, camera, alpha, now, { selected: selection.ids, markers, box: input.box, hover: foe ? foe.id : 0, armed });
  minimap.draw(world, camera, selection.ids);
  const text = armed ? PROMPTS[armed] : now < notice.until ? notice.text : '';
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
    `units ${world.entities.length}   selected ${selection.ids.size}   flow fields ${world.fields.built}`,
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
  get armed() { return armed; },
  hold(on) { hold = on; last = performance.now(); if (on) sound.hold(); },
  step(n = 1) { for (let i = 0; i < n; i++) stepWorld(true); },
  draw(alpha = 0) {
    lastDebug = 0;
    updateDebug(performance.now());
    drawAll(alpha, performance.now());
  },
  /** Select the player's units by id (UI state, as a click would). */
  select(ids) { selection.ids = new Set(ids.filter((id) => world.byId.get(id)?.team === PLAYER_TEAM)); },
  /** Order the selection to a world point, as a right-click would. */
  order(x, y, queue = false) { return issueMove(x, y, queue); },
  /** Send the enemy squad at the player's base, as the K key does. */
  enemyAttack,
  /** Where a unit is on screen, in CSS pixels. */
  screenOf(id) { const u = world.byId.get(id); return u ? camera.worldToScreen(u.x, u.y) : null; },
  fmathFingerprint: tableFingerprint,
};

newGame(parseSeed(params.get('seed')) ?? randomSeed());
requestAnimationFrame(frame);
