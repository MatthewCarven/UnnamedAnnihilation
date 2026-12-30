// Boot, the loop, and the player's orders. Either the start page is up (ui/menu.js, with
// ui/demo.js behind it) or a game is on: build the world, bake the terrain, run it.
// The simulation steps at a fixed TICK_RATE, times the speed the player has picked; drawing
// happens every animation frame and interpolates between the last two ticks. The opponent
// thinks once before every step. Pages over the game (ui/pages.js) mostly stop it.

import { Opponent } from './ai/opponent.js';
import { World } from './sim/world.js';
import { gameOf, replayOf, saveOf } from './save/game.js';
import * as shelf from './save/shelf.js';
import { STAMP } from './save/stamp.js';
import { BUILDING_DEFS, MISSILE_DEFS, SCRAP_SHARE, UNIT_DEFS } from './sim/defs.js';
import { edgeDist2 } from './sim/common.js';
import { MAP_SIZES, TICK_MS, TICK_RATE, HEIGHT_SCALE, SEA_LEVEL } from './sim/constants.js';
import { heightAt, tileIndexAt } from './sim/map.js';
import { tableFingerprint } from './sim/fmath.js';
import { Camera } from './render/camera.js';
import { Renderer, TEAM_COLORS } from './render/renderer.js';
import { secondsLeft } from './render/missiles.js';
import { COVER_COLOR, DOME_COLOR, JAM_COLOR, RADAR_COLOR, reclaimPace, soundness } from './render/bases.js';
import { Minimap } from './render/minimap.js';
import { bakeTerrain } from './render/terrain.js';
import { Alerts, SHOW_MS } from './ui/alerts.js';
import { comingUp, fireAtOf, offIn, queueOf, quietIn } from './ui/coming.js';
import { controlsPage } from './ui/controls.js';
import { Demo } from './ui/demo.js';
import { Ending } from './ui/ending.js';
import { Finder, lookAt } from './ui/finding.js';
import { clockText, gameMenu, resultPage } from './ui/gamePages.js';
import { Hud, primeOf, SPEEDS, speedText } from './ui/hud.js';
import { DRAG_PX, Input, shield } from './ui/input.js';
import { StartPage, fitTitle, titleBlock } from './ui/menu.js';
import { TITLE, addressOf, choices, helpAgainst, randomSeed, readAddress } from './ui/options.js';
import { Pages, calm } from './ui/pages.js';
import { Panel, surgeText } from './ui/panel.js';
import { Placing, plannedBuilds } from './ui/placing.js';
import { SavesPage, linesOf } from './ui/savesPage.js';
import { Selection, PLAYER_TEAM } from './ui/selection.js';
import { Sound } from './ui/sound.js';
import { Sweep, armedUnit, salvageOf, sweepers, tellWreck } from './ui/sweep.js';
import { Tips } from './ui/tips.js';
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
  watch: 'No Power for your radars and jammers: they have gone off',
  isotope: "No Isotope for what you're making: hold a Rift vent, or build a Synthesizer",
};
const topbar = new TopBar($('econ'), (what) => {
  sound.cue(what === 'guns' || what === 'watch' ? 'falter' : 'warn');
  say(what === 'isotope' && synths().some((b) => b.off) ? "No Isotope for what you're making, and your Synthesizers are switched off" : SHORT[what], 3500);
});
const panel = new Panel($('panel'), { color: TEAM_COLORS[PLAYER_TEAM], onBuild: armBuild, onMake: make, onScrap: askScrap, onSweep: armSweep, onStop: issueStop, onHoldFire: toggleHoldFire, onSwitch: toggleSynths, onLaunch: armLaunch });
const hud = new Hud({ bar: $('bar'), finders: $('finders'), notices: $('notices') }, TEAM_COLORS[PLAYER_TEAM], {
  menu: openMenu, pause: togglePause, speed: nextSpeed,
  prime: () => find('prime'), idle: () => find('idle'), army: () => find('army'), goThere: () => find('trouble'), toLanding: () => lookAt(camera, threat().m.to),
});
const tips = new Tips($('tip'));
for (const id of ['econ', 'panel', 'bar', 'finders', 'notices', 'tip']) shield($(id));
const pages = new Pages($('pages'), [canvas, $('game')], () => {
  if (pages.top) input.letGo();
});
const demo = new Demo(renderer);
const startPage = new StartPage({ onStart: startGame, onLoad: openSaves, onControls: openControls, sound });
const alerts = new Alerts((w) => {
  sound.cue(w.prime ? 'mayday' : 'alarm');
  pings.push({ x: w.x, y: w.y, prime: w.prime, at: w.at });
});
const finder = new Finder({ camera, selection, alerts, say, disarm });
const ending = new Ending({
  camera, banner: $('verdict'),
  onEnd: () => {
    speed = 1;
    disarm();
    selection.clear(); // for the winner too: nothing in front of what there is to see
    notice.until = 0;
  },
  onResult: (how) => {
    sound.cue({ win: 'victory', loss: 'defeat', draw: 'standoff' }[how]);
    openResult(true);
  },
});
const pings = [];          // where the minimap shows trouble: { x, y, prime, at }
const markers = [];        // where recent orders landed: { x, y, r, t, queue, kind, id }
const stats = { fps: 60, simMs: 0, drawMs: 0, genMs: 0, bakeMs: 0 };

let world = null;
let game = null;           // what's being played: { seed, size, foe, start, fog } (ui/options.js), or null on the start page
let foe = null;            // the computer's side, or null if nobody plays it
let ready = false;         // there's a game, and it can be drawn
let loads = 0;             // games begun: an older one still loading gives way to a newer
let hold = false;          // test harness: freeze the loop and drive it by hand
let armed = null;          // 'attackMove', 'surge', 'launch', 'build' (see `placing`), 'reclaim' or 'salvage' (see `sweep`): waiting for a click to place it
let notice = { text: '', until: 0 };
let scrapping = null;      // { ids, at }: buildings the player has asked once to scrap, and when
let showDebug = false;
let paused = false;        // by the player. A page over the game can stop it as well: see `still`
let speed = 1;
let wasStill = false;
let saved = null;          // { world, tick } as last saved
let saving = false;        // a quick save is on its way
let savesPage = null;      // the page of saved games, as last opened
let clock = 0;             // ms of play so far, as the player lived it: it stops when the game does
let acc = 0;
let last = performance.now();
let lastDebug = 0;

// Wait for a paint, but don't hang if the tab is hidden (no animation frames).
const nextPaint = () => new Promise((resolve) => {
  requestAnimationFrame(() => resolve());
  setTimeout(resolve, 100);
});

const STEP_BUDGET_MS = 30; // a frame stops stepping after this long: a slow machine runs slow, it doesn't choke

/** The world as the player's side knows it: what's drawn, heard and clicked on. Orders go to the world itself. */
const known = () => world.known(PLAYER_TEAM);
/** Is time standing still? */
const still = () => paused || pages.stops;
/** Can the player still order anybody about? */
const inCharge = () => ready && !world.over?.beaten.includes(PLAYER_TEAM);
/** Would leaving now throw a game away? Not if it has just been saved. */
const atStake = () => ready && game.foe !== 'none' && !world.over && !(saved?.world === world && saved.tick === world.tick);

/** Back to your own base, at a playable zoom. */
const home = () => lookAt(camera, world.map.starts[PLAYER_TEAM]);

/** Begin a game: { seed, size, foe, start, fog }. */
function startGame(want) {
  return putOn(want, want.foe === 'none' ? 'Making the map' : 'Destroy their Prime. Lose yours, and you have lost.', () => {
    const against = want.foe !== 'none', extras = [];
    extras[PLAYER_TEAM] = helpAgainst(want.foe);
    const world = new World({
      seed: want.seed, size: MAP_SIZES[want.size], startingForces: want.start, bases: want.start === 'army' ? [0, 1] : [], extras, victory: against ? 'prime' : null,
      fog: want.fog !== 'off',
    });
    return { world, foe: against ? new Opponent(world, 1 - PLAYER_TEAM, want.foe) : null, screen: null };
  });
}

/** Go on with a saved game (save/shelf.js). Throws, and leaves everything as it is, if that can't be done. */
async function loadGame(entry) {
  const bytes = await shelf.take(entry);
  if (!bytes) throw new Error('That save is gone');
  let kept;
  try {
    kept = gameOf(bytes, entry.stamp);
  } catch (e) {
    console.error('A save that can\'t be loaded:', e);
    throw new Error(entry.stamp === STAMP ? "That save is damaged, and can't be loaded" : "That save is from another version of the game, and can't be loaded in this one");
  }
  await putOn(entry.game, `Back to ${clockText(entry.tick)}`, () => kept);
}

/** Put a game on the screen: what's being played, what to say meanwhile, and make(), which returns { world, foe, screen: how it was left, or null }. */
async function putOn(want, saying, make) {
  const mine = ++loads, fromStart = pages.has(startPage.el);
  demo.hide();
  pages.clear();
  ready = false;
  sound.hold();
  $('game').hidden = true;
  $('loading').hidden = false;
  fitTitle(loadingTitle, 64);
  $('loading-fill').style.width = '0%';
  $('loading-text').textContent = saying;
  await nextPaint();
  if (mine !== loads) return;

  const t0 = performance.now(), next = make(), t1 = performance.now();
  const terrain = await bakeTerrain(next.world.map, (p) => {
    if (mine === loads) $('loading-fill').style.width = `${Math.round(p * 100)}%`;
  });
  if (mine !== loads) return;
  stats.genMs = t1 - t0;
  stats.bakeMs = performance.now() - t1;

  ({ world, foe } = next);
  game = { ...want };
  renderer.setTerrain(terrain, world.map);
  minimap.setTerrain(terrain, world.map);
  // From the start page a game is a step forward, so that the browser's Back comes back to it.
  if (location.search !== addressOf(game)) history[fromStart ? 'pushState' : 'replaceState'](null, '', addressOf(game));
  $('game').hidden = false;
  begin();
  if (next.screen) asItWas(next.screen);
  $('loading').hidden = true;
}

/** Everything on screen as it is at the start of a game. */
function begin() {
  paused = false;
  speed = 1;
  clock = 0;
  scrapping = null;
  notice.until = 0;
  markers.length = pings.length = 0;
  disarm();
  topbar.reset();
  alerts.reset();
  tips.reset();
  hud.reset();
  ending.reset();
  onResize();
  camera.setWorld(world.map.worldW, world.map.worldH);
  camera.zoom = 0.55;
  home();
  const prime = primeOf(world);
  selection.ids = new Set(prime ? [prime.id] : []); // so what it can build is there to be seen
  acc = 0;
  last = performance.now();
  ready = true;
  if (foe) say(`Destroy their Prime to win. Keep yours alive${helpAgainst(game.foe).length ? '. You have two extra builders, and ten minutes before they attack' : ''}`, 6000);
}

/** The screen as a saved game left it, but standing still: whoever comes back wants to look round first. */
function asItWas(screen) {
  paused = true;
  ({ clock } = screen);
  if (SPEEDS.includes(screen.speed)) ({ speed } = screen);
  camera.zoom = screen.zoom;
  camera.centreOn(screen.x, screen.y);
  selection.ids = new Set(screen.selected);
  selection.prune(world);
  saved = { world, tick: world.tick };
  say(`Back at ${clockText(world.tick)}, and paused. P to go on`, 8000);
}

/** The start page, with whatever was chosen last. */
function toStart() {
  loads++;
  ready = false;
  world = game = foe = null;
  sound.hold();
  pages.clear();
  $('game').hidden = true;
  $('loading').hidden = true;
  history.replaceState(null, '', location.pathname);
  pages.open(startPage.el, { stops: true, onEsc: null, focus: startPage.go });
  startPage.show();
  startPage.el.classList.remove('ready');
  demo.show().then((there) => { if (there) startPage.el.classList.add('ready'); });
}

const newMap = (more = {}) => startGame({ ...game, seed: randomSeed(), ...more });
const startOver = () => startGame(game);

/** Do something that throws the game away, but ask first if there's anything to lose. */
function leaving(title, yes, does) {
  if (!atStake()) does();
  else pages.ask({ title, text: saved?.world === world ? `You saved this game at ${clockText(saved.tick)}. What has happened since will be lost.` : 'This game will be lost.', yes, no: 'Carry on with this one', onYes: does });
}
/** The browser's Back or Forward: the address has changed, and the page follows, but not out of a game without asking. */
function onHistory() {
  const want = readAddress(location.search);
  if (want) startGame(want);
  else if (pages.has(startPage.el)) return;
  else if (!atStake()) toStart();
  else {
    history.pushState(null, '', addressOf(game));
    if (!document.querySelector('.card.ask')) leaving('Leave this game?', 'Leave', toStart);
  }
}
addEventListener('popstate', onHistory);

const askNewMap = () => leaving('Leave for a new map?', 'New map', newMap);

function openControls() {
  const { el, back } = controlsPage(() => pages.close(el));
  if (!document.querySelector('.card.controls')) pages.open(el, { focus: back });
}

/** Is there a game that can be saved? Once it's over there's nothing to go on with. */
const canSave = () => ready && !world.over;

/** Save the game as it is, in a place of its own or, with an id, in that one's. Returns what to say about it. */
async function saveGame(id = `game ${Date.now()}`) {
  const { tick } = world, of = world, picture = document.createElement('canvas');
  const bytes = saveOf({ world, foe, screen: { clock, speed, x: camera.x, y: camera.y, zoom: camera.zoom, selected: [...selection.ids] } });
  picture.width = picture.height = 120;
  picture.getContext('2d').drawImage($('minimap'), 0, 0, 120, 120);
  try {
    await shelf.keep({ id, at: Date.now(), tick, game: { ...game }, stamp: STAMP, picture: picture.toDataURL('image/jpeg', 0.8) }, bytes);
  } catch (e) {
    console.error('The game wasn\'t saved:', e);
    throw new Error(e?.name === 'QuotaExceededError' ? 'No room for another save: delete one first' : "This browser won't let the game keep saves");
  }
  saved = { world: of, tick };
  return `Saved at ${clockText(tick)}`;
}

/** Ctrl+S. held: the key is still down. Returns whether there was a game to save: if not, the key is the browser's. */
function quickSave(held = false) {
  if (!canSave()) return false;
  if (held || saving) return true;
  if (savesPage && pages.top?.el === savesPage.el) {
    savesPage.busy('Saving', () => saveGame(shelf.QUICK));
    return true;
  }
  saving = true;
  saveGame(shelf.QUICK).then((text) => {
    sound.cue('settle');
    say(text, 2500);
  }, (e) => {
    sound.cue('deny');
    say(e.message, 5000);
  }).finally(() => { saving = false; });
  return true;
}

/** The saved games: from the start page, the menu or the result. */
function openSaves() {
  const page = savesPage = new SavesPage({
    save: canSave() ? () => saveGame() : null,
    all: shelf.all,
    load: (entry) => leaving('Load that game?', 'Load', () => page.busy('Loading', () => loadGame(entry))),
    drop: (entry) => pages.ask({ title: 'Delete this save?', text: linesOf(entry)[0], yes: 'Delete', no: 'Keep it', onYes: () => page.busy('Deleting', () => shelf.drop(entry)) }),
    replay: ready && foe ? downloadReplay : null,
    back: () => pages.close(page.el),
  });
  pages.open(page.el, { focus: page.first });
  page.show();
}

/** Every order of both sides, as a file: tools/story.mjs plays it over again. */
function downloadReplay() {
  const a = document.createElement('a'), url = URL.createObjectURL(new Blob([replayOf({ world, foe, game })], { type: 'application/json' }));
  a.href = url;
  a.download = `${TITLE.toLowerCase().replace(/\W+/g, '-')}-${game.seed}-${clockText(world.tick).replaceAll(':', '-')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** The game menu; after the end, the result. */
function openMenu() {
  if (!ready) return;
  if (ending.shown) {
    openResult(false);
    return;
  }
  const { el, first } = gameMenu(game, {
    carryOn: () => {
      pages.clear();
      paused = false;
    },
    saves: openSaves,
    controls: openControls,
    sound: (b, just) => {
      if (!just) {
        sound.toggleMute();
        sound.cue('tick');
      }
      b.textContent = sound.muted ? 'Sound: off' : 'Sound: on';
    },
    giveUp: atStake() ? () => pages.ask({ title: 'Give up?', text: 'Your Prime goes up, and the game is lost.', yes: 'Give up', no: 'Fight on', onYes: giveUp }) : null,
    startOver: () => leaving('Start this map over?', 'Start over', startOver),
    newMap: askNewMap,
    leave: () => leaving('Leave this game?', 'Leave', toStart),
  });
  pages.open(el, { focus: first });
}

function giveUp() {
  pages.clear();
  paused = false; // or it would never happen
  world.submit({ type: 'resign', team: PLAYER_TEAM });
}

function openResult(sudden) {
  const page = resultPage(world, game, {
    again: startOver, newMap: () => newMap(), versus: (key) => newMap({ foe: key }), saves: openSaves, leave: toStart, look: () => pages.close(page),
    replay: foe ? downloadReplay : null,
  });
  pages.open(page, { stops: false, sudden });
}

function togglePause() {
  if (ready) paused = !paused;
}

/** The button goes through all the speeds, and round again. */
function nextSpeed() {
  if (ready) speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
}

/** One speed slower (-1) or faster (1). */
function changeSpeed(by) {
  const to = SPEEDS[SPEEDS.indexOf(speed) + by];
  if (to) speed = to;
  say(to ? `Time at ${speedText(to)}` : by < 0 ? 'As slow as it goes. P stops it altogether' : 'As fast as it goes');
}

/** Find 'prime', 'idle', 'army' or 'trouble' (ui/finding.js). There's still trouble to look at once it's lost. */
function find(what) {
  if (what === 'trouble' ? ready : inCharge()) finder[what](world);
}

function onKey(e) {
  if (e.code === 'F1') {
    e.preventDefault();
    if ($('loading').hidden) openControls();
    return;
  }
  if (pages.top) {
    pages.key(e);
    return;
  }
  if (!ready) return;
  if (e.code === 'KeyH') home();
  else if (e.code === 'KeyN') askNewMap();
  else if (e.code === 'KeyP') togglePause();
  else if (e.code === 'BracketLeft') changeSpeed(-1);
  else if (e.code === 'BracketRight') changeSpeed(1);
  else if (e.code === 'KeyQ') find('prime');
  else if (e.code === 'KeyE') find('idle');
  else if (e.code === 'KeyZ') find('army');
  else if (e.code === 'Space') find('trouble');
  else if (e.code === 'KeyG') renderer.showGrid = !renderer.showGrid;
  else if (e.code === 'Escape') {
    if (input.dropDrawing()) return; // the line or the circle, not the tool
    if (armed) disarm();
    else if (selection.ids.size) selection.clear();
    else openMenu();
  } else if (/^(Digit|Numpad)\d$/.test(e.code)) pressNumber(Number(e.code.at(-1)) || 10, e.shiftKey);
  else if (e.code === 'KeyB') pressNumber(11, e.shiftKey);
  else if (e.code === 'KeyT') pressNumber(12, e.shiftKey);
  else if (e.code === 'Tab') {
    updatePanel();
    if (panel.nextTier()) sound.cue('tick');
  } else if (e.code === 'Delete') askScrap();
  else if (e.code === 'KeyF') armAttackMove();
  else if (e.code === 'KeyX') issueStop();
  else if (e.code === 'KeyY') {
    if (turrets().length || !synths().length) toggleHoldFire();
    else toggleSynths();
  }
  else if (e.code === 'KeyC') armSurge();
  else if (e.code === 'KeyL') armLaunch();
  else if (e.code === 'KeyR') armSweep('reclaim');
  else if (e.code === 'KeyV') armSweep('salvage');
  else if (e.code === 'KeyM') say(sound.toggleMute() ? 'Sound off' : 'Sound on');
  else if (e.code === 'KeyK' && !foe) enemyAttack(); // against somebody, that's for them to decide
  else if (e.code === 'F3' || e.code === 'Backquote') {
    showDebug = !showDebug;
    debugEl.hidden = !showDebug;
  }
}

/** A short message at the bottom of the view. */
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
  if (!inCharge() || !ids.length) return false;
  if (wreck) extra.target = wreck.id;
  const ok = world.submit({ type, team: PLAYER_TEAM, ids, queue: !!queue, ...extra });
  if (ok && type !== 'stop' && type !== 'holdFire' && type !== 'switch') {
    const on = wreck ?? foundAs(extra.target);
    tips.note(type);
    markers.push({ x: on ? on.x : extra.x, y: on ? on.y : extra.y, r: extra.r, t: performance.now(), queue: !!queue, kind: look, id: on && !wreck ? on.id : 0 });
  }
  return ok;
}
/** Whoever an order is about, as far as the player knows: in sight, remembered, or a mark on the radar. */
const foundAs = (id) => (id ? known().byId.get(id) ?? known().blips?.find((b) => b.id === id) : null);
const issueMove = (x, y, queue) => issue('move', queue, { x, y });
function issueStop() {
  if (issue('stop', false, {})) say('Stopped, and holding here until their next order');
  else if (issue('stop', false, {}, idsOf(turrets()))) {
    const coming = comingUp(world, PLAYER_TEAM);
    say(turrets().every((b) => quietIn(coming, b)) ? 'Holding fire' : 'Picking targets for themselves');
    panel.refresh();
  }
}

/** The selected turrets shoot nothing by themselves from now on; or, if none of them do as it is, they go back to it. */
function toggleHoldFire() {
  const guns = turrets(), coming = comingUp(world, PLAYER_TEAM);
  if (!guns.length) {
    say('Select a turret or a big gun to have it hold its fire', 2500);
    return;
  }
  const on = !guns.every((b) => quietIn(coming, b));
  if (!issue('holdFire', false, { on }, idsOf(guns))) return;
  say(on ? 'Holding fire. Right-click to have something shot' : 'Picking targets for themselves', 2500);
  panel.refresh();
}

/** The selected Synthesizers go off; or on again, if they all are off. With none selected it's all there are, so that it's one key in a fight. */
function toggleSynths() {
  const all = synths(), some = selection.buildings(world).filter((b) => BUILDING_DEFS[b.type].turns), list = some.length ? some : all, coming = comingUp(world, PLAYER_TEAM);
  const on = list.every((b) => offIn(coming, b)), n = list.length;
  if (!issue('switch', false, { on }, idsOf(list))) return;
  const which = n === 1 ? 'Synthesizer' : n === all.length ? `All ${n} Synthesizers` : `${n} Synthesizers`;
  say(on ? `${which} on again` : `${which} off: no Power goes into Isotope`, 2500);
  panel.refresh();
}

/** All the player's Synthesizers. */
const synths = () => world?.buildings.filter((b) => b.team === PLAYER_TEAM && BUILDING_DEFS[b.type].turns) ?? [];

/** The selected buildings with a gun. */
const turrets = () => selection.buildings(world).filter((b) => BUILDING_DEFS[b.type].weapon);

/** The enemy under a screen point, or the mark of one on the radar, if anything selected has a gun to shoot it with. */
function foeAt(at) {
  if (!at || (armed !== 'surge' && !selection.units(world).some((u) => UNIT_DEFS[u.type].weapon) && !turrets().length)) return null;
  return selection.pick(known(), camera, at.x, at.y, true) ?? selection.pickBlip(known(), camera, at.x, at.y);
}

/** Tell the selected turrets to shoot the enemy at a screen point; or, if they're artillery, to go on shelling that spot. */
function orderGuns(guns, p, at) {
  const foe = foeAt(at), able = foe ? guns : guns.filter((b) => BUILDING_DEFS[b.type].weapon.arc);
  if (!able.length) {
    say('Right-click an enemy to have it shot first', 2500);
    return;
  }
  const reach = able.filter((b) => world.inReach(b, foe?.id ?? 0, p.x, p.y));
  if (!reach.length) {
    const near = able.every((b) => BUILDING_DEFS[b.type].weapon.minRange > Math.hypot(p.x - b.x, p.y - b.y));
    say(near ? 'Too near for artillery' : 'Out of range', 2000);
    sound.cue('deny');
  } else {
    issue(foe ? 'attack' : 'bombard', false, foe ? { target: foe.id } : { x: p.x, y: p.y }, idsOf(reach));
    panel.refresh();
  }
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
  const k = at && selection.builders(world).length ? selection.pickWreck(known(), camera, at.x, at.y) : null;
  return k && { id: k.id, kind: 'reclaim', wreck: k };
}

/**
 * What a right-click at a screen point would do to what's there: { id, kind }, or null for a
 * plain move. ('far': nothing, as it's out of the selected turrets' reach.) An enemy comes first, then a friend who needs help, then a wreck (`wreck` is
 * it, and `id` its id among wrecks).
 */
function underPointer(at) {
  const foe = foeAt(at);
  if (foe && !armed && !selection.units(world).length && !turrets().some((b) => world.inReach(b, foe.id))) return { id: foe.id, kind: 'far' };
  return foe ? { id: foe.id, kind: 'attack' } : armed ? null : helpAt(at) ?? reclaimAt(at);
}

/** Right click: attack the enemy there, help with what's there, reclaim a wreck, or move. With factories selected, set the rally point; with turrets, pick what they shoot. */
function onOrder(p, queue, at) {
  if (!inCharge()) return;
  if (!selection.units(world).length) {
    const guns = turrets();
    issue('rally', false, { x: p.x, y: p.y }, idsOf(selection.factories(world)));
    if (guns.length) orderGuns(guns, p, at);
    else if (selection.silos(world).length && !selection.factories(world).length) say('Press L, then click where a Sunfall is to land', 2500); // too dear for a slip of the finger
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
  if (!inCharge()) return;
  const was = armed;
  disarm();
  if (!selection.units(world).length) say('Attack-move: select some units first');
  else if (was !== 'attackMove') armed = 'attackMove';
}

/** A number key (0 is the tenth, B the eleventh, T the twelfth): whatever that button on the panel does. */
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
  panel.update(known(), selection, PLAYER_TEAM, { placing: placing.type, tool: sweep.kind, asked: scrapping ? 1 - (now - scrapping.at) / SCRAP_MS : 0, refund: refundFor(selection.buildings(world)), launch: { ready: readyToGo(), armed: armed === 'launch' } }, now);
}

const SCRAP_MS = 3000;     // how long the question stands
const SCRAP_GAP_MS = 220;  // a double-click is one press, not two

const scrapIds = () => idsOf(selection.buildings(world)).join();

/** Alloy that scrapping these would give back. */
const refundFor = (list) => list.reduce((n, b) => n + SCRAP_SHARE * BUILDING_DEFS[b.type].cost.alloy * b.built * soundness(b), 0);

/** The Scrap button or the Delete key: the first press asks, a second soon after does it. */
function askScrap() {
  if (!inCharge()) return;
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
  if (!inCharge()) return;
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
const aim = (p, queue) => placing.aim(known(), PLAYER_TEAM, p.x, p.y, queue);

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
  if (!inCharge()) return;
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
const aimSweep = (p) => sweep.aim(known(), selection.units(world), p, DRAG_PX / camera.zoom);

/** The wreck the tool means at a screen point, and what it is to the selected units; or null. One of use wins over one that isn't. */
function sweepAt(at) {
  const units = selection.units(world), guns = units.filter(armedUnit);
  const wanted = sweep.kind === 'salvage' ? (k) => salvageOf(world, guns, k).n > 0 : null;
  const k = selection.pickWreck(known(), camera, at.x, at.y, 6, wanted);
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
  const line = placing.aimLine(known(), PLAYER_TEAM, p.x, p.y, queue);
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
  if (!inCharge()) return;
  const coming = comingUp(world, PLAYER_TEAM);
  const yards = selection.factories(world).filter((b) => b.built >= 1 && BUILDING_DEFS[b.type].builds.includes(type))
    .map((b) => ({ id: b.id, queue: queueOf(coming, b) }))
    .map(({ id, queue }) => ({ id, has: queue.filter((t) => t === type).length, length: queue.length, add: 0 }));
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
  if (!inCharge()) return;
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

/** The silos a Sunfall would go from: the selected ones, or else all there are. */
function launchers() {
  const picked = selection.silos(world);
  return picked.length ? picked : world.buildings.filter((b) => b.team === PLAYER_TEAM && BUILDING_DEFS[b.type].loads?.launches);
}

/** Launches ordered that go with the next tick: while the game is paused, that can be a while. */
const sentOff = () => world.pending.filter(({ cmd }) => cmd.type === 'launch' && cmd.team === PLAYER_TEAM).map(({ cmd }) => cmd);
/** How many Sunfalls could go from there now, without those. */
const readyToGo = () => launchers().reduce((n, b) => n + (b.built >= 1 ? b.stock : 0), 0) - sentOff().length;

function armLaunch() {
  if (!inCharge()) return;
  const was = armed;
  disarm();
  if (was === 'launch') return;
  if (readyToGo() > 0) {
    armed = 'launch';
    sound.cue('tick');
  } else {
    const silos = launchers(), done = silos.some((b) => b.built >= 1), making = silos.some((b) => b.queue.length);
    say(making ? 'No Sunfall ready yet' : done ? 'No Sunfall ready: select the silo to have one made' : 'A Sunfall needs a Sunfall Silo, and an Advanced Builder to build that', 3000);
    sound.cue('deny');
  }
  panel.refresh();
}

/** Where a Sunfall would go from and how long it'd take, for a point on the map: see drawLaunchAim. */
function aimLaunch({ x, y }) {
  const silos = launchers().filter((b) => b.stock), b = world.missiles.siloFor(silos, x, y);
  return { x, y, ok: !!b, why: 'Too near the silo', secs: b ? world.missiles.flight(b.x, b.y, x, y) : 0, silos, least: MISSILE_DEFS.sunfall.minRange };
}

function launchAt(p, more) {
  const at = aimLaunch(p);
  if (!at.ok) {
    say(at.why, 2000);
    sound.cue('deny');
    return;
  }
  issue('launch', false, { x: p.x, y: p.y }, idsOf(launchers()));
  panel.refresh();
  if (!more || readyToGo() <= 0) disarm();
}

/** The enemy's Sunfalls that will hurt something of the player's, the first to land first. */
const threats = () => world.missiles.list.filter((m) => m.team !== PLAYER_TEAM && [...world.entities, ...world.buildings].some((o) => o.team === PLAYER_TEAM && edgeDist2(o, m.to.x, m.to.y) < MISSILE_DEFS.sunfall.splash ** 2)).sort((a, b) => a.lands - b.lands);

/** What to say about them, and which one it's about: { text, safe, m }, or null. */
function threat() {
  const coming = inCharge() && !world.over && world.missiles.list.length ? threats() : [];
  if (!coming.length) return null;
  const held = world.missiles.held(PLAYER_TEAM), open = coming.filter((m) => !held.has(m.id)), m = open[0] ?? coming[0], secs = `${secondsLeft(world, m)} s`;
  if (!open.length) return { m, safe: true, text: coming.length > 1 ? `${coming.length} Sunfalls coming, the first in ${secs}: your Parasols have them` : `Sunfall in ${secs}: your Parasol has it` };
  const prime = primeOf(world), under = prime && open.some((o) => edgeDist2(prime, o.to.x, o.to.y) < MISSILE_DEFS.sunfall.splash ** 2);
  return { m, safe: false, text: `${open.length > 1 ? `${open.length} Sunfalls land, the first` : 'A Sunfall lands'} in ${secs}${under ? ': get your Prime out of there' : ''}` };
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
  if (armed === 'launch') {
    launchAt(p, queue);
    return;
  }
  const foe = foeAt(at);
  if (armed === 'surge') issue('surge', queue, { x: p.x, y: p.y, target: foe ? foe.id : 0 }, surgers().map((u) => u.id));
  else if (foe) issue('attack', queue, { target: foe.id });
  else issue('attackMove', queue, { x: p.x, y: p.y });
  if (!queue) disarm();
}

/** With nobody on the other side, for trying things out: send everything they have at the player's base. */
function enemyAttack() {
  const s = world.map.starts[PLAYER_TEAM], team = 1 - PLAYER_TEAM;
  const ids = world.entities.filter((u) => u.team === team).map((u) => u.id);
  if (world.submit({ type: 'attackMove', team, ids, x: s.x, y: s.y })) say('The other side is on its way to your base', 2500);
}

const input = new Input(canvas, camera, {
  onKey,
  onSave: quickSave,
  onSelect: (sx, sy, shift, double) => inCharge() && selection.click(world, camera, sx, sy, shift, double),
  onSelectBox: (box, shift) => inCharge() && selection.box(world, camera, box, shift),
  onOrder,
  armed: () => armed !== null,
  away: () => pages.top !== null,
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

const loadingTitle = titleBlock($('loading-title'));
function onResize() {
  renderer.resize(innerWidth, innerHeight);
  camera.setView(innerWidth, innerHeight);
  minimap.resize(Math.round(Math.min(220, Math.max(140, Math.min(innerWidth, innerHeight) * 0.24))));
  if (pages.has(startPage.el)) startPage.resize();
}

const PROMPTS = {
  attackMove: 'ATTACK-MOVE: click where to (Shift: queue, right-click or Esc: cancel)',
  surge: 'SURGE SHOT: click a target (Shift: queue, right-click or Esc: cancel)',
  launch: 'SUNFALL: click where it is to land, here or on the minimap (Shift: keep going, right-click or Esc: cancel)',
  reclaim: 'RECLAIM: click a wreck, or drag a circle round some (Shift: queue, right-click or Esc: cancel)',
  salvage: 'SALVAGE: click a wreck, or drag a circle round some (Shift: queue, right-click or Esc: cancel)',
};
function prompt() {
  if (sweep.circle) return `${sweep.circle.text}. ${sweep.circle.users.length ? 'Let go to order it (right' : '(Right'}-click or Esc: call it off)`;
  if (armed !== 'build') return PROMPTS[armed];
  const name = BUILDING_DEFS[placing.type].name.toUpperCase();
  if (placing.line) return `${placing.line.text}. Let go to order ${placing.line.good > 1 ? 'them' : 'it'} (right-click or Esc: call it off)`;
  if (placing.drawn) return `${name}: click for one, or drag to draw a line (Shift: keep going, right-click or Esc: cancel)`;
  const { on, replaces } = BUILDING_DEFS[placing.type]; // 'deposit', 'vent' or 'rift': the only places it will go
  return `${name}: click a ${on === 'rift' ? 'Rift vent you hold' : on ?? 'place'}${replaces ? `, or one of your ${BUILDING_DEFS[replaces].name}s,` : ''} for it (Shift: place several, right-click or Esc: cancel)`;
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
  const k = under?.wreck ?? selection.pickWreck(known(), camera, at.x, at.y);
  return k && tellWreck(world, units, k);
}

/**
 * How far selected siege guns, radars, jammers, domes and Parasols reach, and the one being placed: that's further than there is screen,
 * so the minimap shows it. [{ x, y, range, minRange, colour }]
 */
function farReach() {
  const list = [...selection.buildings(world), ...selection.units(world)].map((o) => ({ x: o.x, y: o.y, def: BUILDING_DEFS[o.type] ?? UNIT_DEFS[o.type] }));
  if (placing.ghost) list.push({ ...placing.centre, def: BUILDING_DEFS[placing.type] });
  return list.flatMap(({ x, y, def: { weapon: wp, radar, jams, shield, loads } }) => [
    ...(wp?.siege ? [{ x, y, range: wp.range, minRange: wp.minRange }] : []),
    ...(radar ? [{ x, y, range: radar, colour: RADAR_COLOR }] : []), ...(jams ? [{ x, y, range: jams, colour: JAM_COLOR }] : []),
    ...(shield ? [{ x, y, range: shield.radius, colour: DOME_COLOR }] : []), ...(loads?.covers ? [{ x, y, range: loads.covers, colour: COVER_COLOR }] : []),
  ]);
}

function drawAll(alpha, now) {
  while (markers.length && now - markers[0].t > 1000) markers.shift();
  if (armed === 'build' && !placers().length) disarm(); // the builder died
  if (armed === 'launch' && readyToGo() <= 0) disarm();
  if (sweep.kind && !sweepers(sweep.kind, selection.units(world)).length) disarm(); // or there's nobody left with any use for a wreck
  if (sweep.from) aimSweep(camera.screenToWorld(input.mouse.x, input.mouse.y));
  if (armed === 'build') {
    const p = camera.screenToWorld(input.mouse.x, input.mouse.y);
    if (placing.from) placing.aimLine(known(), PLAYER_TEAM, p.x, p.y, input.shift);
    else if (input.mouse.inside) aim(p, input.shift);
    else placing.lose();
  }
  const pointing = input.mouse.inside && !input.box && armed !== 'build' && armed !== 'launch' && (armed || selection.units(world).length || turrets().length);
  const under = pointing ? underPointer(input.mouse) : null;
  const wreck = pointing && !sweep.circle ? wreckUnder(input.mouse, under) : null;
  const plans = armed === 'build' || selection.builders(world).length ? plannedBuilds(world, PLAYER_TEAM) : [];
  const lived = clock + acc / speed; // between ticks as well, or what goes by it would jerk
  while (pings.length && lived - pings[0].at > SHOW_MS) pings.shift();
  const view = known(), coming = comingUp(view, PLAYER_TEAM), held = world.missiles.list.length ? world.missiles.held(PLAYER_TEAM) : null;
  renderer.draw(view, camera, alpha, now, {
    selected: selection.ids, markers, box: input.box, hover: under?.wreck ? null : under, armed, ghost: placing.ghost, line: placing.line, plans, team: PLAYER_TEAM,
    wreck, circle: sweep.circle, panel: panel.corner, coming: coming?.orders, guns: (b) => fireAtOf(coming, b),
    held, sent: paused ? sentOff() : null, launch: armed === 'launch' && input.mouse.inside ? aimLaunch(camera.screenToWorld(input.mouse.x, input.mouse.y)) : null,
  });
  minimap.draw(view, camera, selection.ids, { fog: renderer.fog, team: PLAYER_TEAM, pings: pings.map((p) => ({ ...p, age: lived - p.at })), calm: calm(), reach: farReach(), held });
  topbar.update(world.econ[PLAYER_TEAM], windNow(), lived, reclaimPace(world, PLAYER_TEAM));
  updatePanel(now);
  const { last: warned } = alerts;
  $('hint').hidden = !inCharge();
  hud.update(world, {
    paused, speed, over: world.over, beaten: !inCharge(), underFire: alerts.primeUnderFire(clock), incoming: threat(),
    warning: warned && !warned.seen && !world.over && lived - warned.at < SHOW_MS ? warned : null,
  });
  // A place it can't go says so there and then; that matters more than how to cancel.
  const text = now < notice.until ? notice.text : armed ? prompt() : '';
  if (modeEl.textContent !== text) modeEl.textContent = text;
  modeEl.hidden = !text;
}

/** One tick of the game, and everything that follows from it on screen. */
function stepWorld(quiet = false) {
  if (foe && !world.over?.beaten.includes(foe.team)) think();
  world.step();
  clock += TICK_MS / speed;
  const view = known();
  renderer.effects.consume(view);
  selection.prune(world);
  alerts.look(view, camera, clock);
  tips.step(view, selection, clock);
  for (const e of view.events) if (e.type === 'taken') ventTaken(e);
  if (!world.over) for (const e of view.events) aboutSunfalls(e);
  if (!quiet) sound.play(view, camera, renderer.effects.footfalls);
  ending.step(world);
}

/** A Rift vent changes hands: everybody hears of that. Losing one is for the warnings (ui/alerts.js) to say. */
function ventTaken(e) {
  sound.cue(e.team === PLAYER_TEAM ? 'claimed' : 'bereft');
  if (e.team === PLAYER_TEAM) say('The Rift vent is yours: it pays you Isotope as long as you hold it', 4000);
  else if (e.from !== PLAYER_TEAM) say('The other side has taken a Rift vent', 4000);
}

/** Sunfalls are news wherever they go up and come down. One that will hurt has its own banner as well: `threat`. */
function aboutSunfalls(e) {
  const ours = e.team === PLAYER_TEAM;
  if (e.type === 'launch') {
    const m = world.missiles.list.find((o) => o.id === e.missile);
    if (ours) say(`Sunfall away: it lands in ${secondsLeft(world, m)} s`, 3500);
    else if (threats().includes(m)) {
      sound.cue('siren');
      alerts.mind(m.to, clock);
    } else say('The other side has launched a Sunfall, but not at you', 4000);
  } else if (e.type === 'loaded' && ours && BUILDING_DEFS[e.building].loads.launches) say('A Sunfall is ready. L to launch it', 4000);
  else if (e.type === 'intercepted') say(ours ? 'Your Parasol has shot a Sunfall down' : 'Their Parasol has shot your Sunfall down', 4000);
}

/** The opponent's turn. If it trips up, say so for whoever is looking, and go on: a frozen game is worse than a slow-witted foe. */
function think() {
  try {
    foe.think();
  } catch (e) {
    const what = String(e?.message ?? e);
    if (!tripped.has(what)) console.error('The opponent tripped up:', e);
    tripped.add(what);
  }
}
const tripped = new Set();

addEventListener('resize', onResize);
onResize();

function updateDebug(now) {
  if (!showDebug || now - lastDebug < 200) return;
  lastDebug = now;
  const m = world.map;
  const lines = [
    `${stats.fps.toFixed(0)} fps   sim ${stats.simMs.toFixed(2)} ms   draw ${stats.drawMs.toFixed(2)} ms`,
    `tick ${world.tick} (${TICK_RATE}/s)   checksum ${world.checksum().toString(16)}`,
    `seed ${world.seed}   ${game.size} ${m.W}×${m.H}   gen ${stats.genMs.toFixed(0)} ms   bake ${stats.bakeMs.toFixed(0)} ms`,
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
  if (demo.on) demo.frame(dt, now, innerWidth, innerHeight, startPage.form.getBoundingClientRect().right);
  if (!ready) return;

  if (!pages.top) input.update(dt / 1000);
  const s0 = performance.now(), stop = still();
  if (stop !== wasStill) {
    wasStill = stop;
    if (stop) sound.hold();
    document.body.classList.toggle('still', stop);
  }
  if (!stop) {
    acc += dt * speed;
    let steps = 0;
    while (acc >= TICK_MS && (!steps || performance.now() - s0 < STEP_BUDGET_MS)) {
      stepWorld();
      acc -= TICK_MS;
      steps++;
    }
    if (acc >= TICK_MS) acc %= TICK_MS; // it can't keep up: let the time go
    ending.frame(dt);
  }
  const s1 = performance.now();
  renderer.hoverTile = -1;
  if (showDebug && input.mouse.inside) {
    const p = camera.screenToWorld(input.mouse.x, input.mouse.y);
    renderer.hoverTile = tileIndexAt(world.map, p.x, p.y);
  }
  updateDebug(now);
  drawAll(acc / TICK_MS, now);
  if (!stop) sound.whine(known(), camera);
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
  /** The world as the player's side knows it. */
  get known() { return known(); },
  get ready() { return ready; },
  camera,
  renderer,
  minimap,
  selection,
  input,
  stats,
  sound,
  /** Begin a game: { seed (a number), size, foe, start, fog }, as in the address. What's left out is as usual. Resolves once it's on. */
  start: (want = {}) => startGame({ seed: want.seed ?? randomSeed(), ...choices(want) }),
  /** The same game on another map. */
  newGame: (seed) => newMap({ seed }),
  /** Save it, with an id in that one's place; what there is; go on with one of those; Ctrl+S; and what a replay's file would hold. */
  save: saveGame,
  saves: shelf.all,
  load: loadGame,
  quickSave,
  replay: () => replayOf({ world, foe, game }),
  /** The start page. */
  toStart,
  /** What's being played, { seed, size, foe, start, fog }, or null. */
  get game() { return game; },
  /** The computer's side, or null. */
  get foe() { return foe; },
  /** Stop time, or let it go on; without an argument, say which. */
  pause(on) { if (on !== undefined) paused = on; return paused; },
  /** Set the speed, one of 0.25, 0.5, 1, 2 and 3; without an argument, say which. */
  speed(n) { if (SPEEDS.includes(n)) speed = n; return speed; },
  /** ms of play so far, as the player lived it. */
  get clock() { return clock; },
  alerts,
  tips,
  pages,
  demo,
  startPage,
  placing,
  sweep,
  topbar,
  panel,
  get armed() { return armed; },
  hold(on) { hold = on; last = performance.now(); if (on) sound.hold(); },
  /** One frame of the real loop, dt ms after the last: input, steps, drawing. */
  frame(dt = 16) {
    last = performance.now() - dt;
    runFrame(last + dt);
  },
  /** Steps whatever is on, the opponent's thinking included; paused or not. On the start page, what's behind it. */
  step(n = 1) {
    for (let i = 0; i < n; i++) {
      if (ready) stepWorld(true);
      else if (demo.world) demo.step();
    }
  },
  draw(alpha = 0) {
    if (!ready) {
      demo.frame(0, performance.now(), innerWidth, innerHeight, startPage.form.getBoundingClientRect().right);
      return;
    }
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
  /** The Launch button or L; and then a click at a world point. */
  armLaunch,
  launch(x, y, more = false) { if (armed === 'launch') launchAt({ x, y }, more); return armed; },
  /** Add to (or with a negative count, take off) the selected factories' queues, as the panel's buttons would. */
  make,
  /** What a right-click at a world point would do. */
  rightClick(x, y, queue = false) { onOrder({ x, y }, queue, camera.worldToScreen(x, y)); },
  /** Show the other tech level's buildings, as Tab does. */
  tab() { panel.refresh(); updatePanel(); return panel.nextTier(); },
  /** What a right-click at a world point would do to what's there: { id, kind, wreck }, or null for a move. */
  under(x, y) { return underPointer(camera.worldToScreen(x, y)); },
  /** Draw a line of what's armed (Barricades) between two world points, as a drag would, and return it. */
  drawLine(x0, y0, x1, y1, queue = false) {
    if (armed !== 'build' || !placing.drawn) return null;
    placing.startLine(world, x0, y0);
    const line = placing.aimLine(known(), PLAYER_TEAM, x1, y1, queue);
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

document.title = TITLE;
const asked = readAddress(location.search);
if (asked) startGame(asked);
else toStart();
requestAnimationFrame(frame);
