// The panel on the right: what the selected builder is doing and can build, what
// the selected factory can make and has queued, what a selected building is
// doing and who is helping it, or how fighting units and their guns are. Units that
// can take wrecks apart get a button for that. Rows are built once per kind of selection; after
// that only the text and classes that changed are touched.
//
// Up to five things to choose from get a row each, with a line on what they're for.
// More than that go two abreast, and that line shows at the bottom for whichever the
// pointer is on. An Advanced Builder's buildings come in three lots, with a tab each: the two
// tech levels, and all that's about Isotope.

import { TICK_RATE, TILE } from '../sim/constants.js';
import { BUILDING_DEFS, MADE, MISSILE_DEFS, NEIGHBOUR_RULES, SALVAGE, SYNTH_LEAVES, UNIT_DEFS, makesOf } from '../sim/defs.js';
import { held, loaded, reclaimPace, ruleText } from '../render/bases.js';
import { comingUp, fireAtOf, offIn, queueOf, quietIn } from './coming.js';
import { resourceIcon, typePicture } from './icons.js';
import { TopBar, rate, setText, whole } from './topbar.js';
import { plannedBuilds } from './placing.js';
import { sweepers, wreckName } from './sweep.js';

const EVERY_MS = 125;
const LINES = 8;              // most facts shown about a building
const ONE_COLUMN = 5;         // rows, before they go two abreast
const KINDS = ['alloy', 'power', 'isotope'];
const TABS = { 1: 'Tech level 1', 2: 'Tech level 2', 3: 'Isotope' };
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'B', 'T'];
/** What to call each gun, by its key in defs.js. */
const GUNS = {
  rifle: 'Rifle', chainRifle: 'Rotary rifle', cannon: 'Cannon', chainCannon: 'Rotary cannon', howitzer: 'Long-range artillery',
  chainMortar: 'Rotary mortar', rockets: 'Rockets', autogun: 'Light gun', primeRifle: 'Heavy rifle', pulse: 'Pulse gun', spinner: 'Rotary gun',
  heavyCannon: 'Heavy cannon', heavyChain: 'Heavy rotary cannon', lance: 'Beam gun', heavySpinner: 'Heavy rotary gun', siegeGun: 'Siege gun', chainSiege: 'Rotary siege gun',
  needleBeam: 'Long-range beam', salvo: 'Eight missiles at once', twinCannon: 'A huge cannon on each arm', twinChain: 'A huge rotary cannon on each arm',
  crawlerGun: 'A siege gun on tracks', skyGun: 'Reaches most of the map', chainSky: 'Seven barrels that reach most of the map',
};
/** Names too long for a row. */
const SHORT = { advancedBot: 'Adv. Builder', advancedRover: 'Adv. Builder', longRadar: 'Long Radar' };

/** The tools for wrecks: name, key, and the tooltip. */
const TOOLS = {
  reclaim: ['Reclaim', 'R', 'Takes the Alloy out of wrecks and rubble, for your store. Click a wreck, or drag a circle round some'],
  salvage: ['Salvage', 'V', `Strips a wreck to better a unit's own gun: ${Math.round(SALVAGE.damage * 100)}% more damage each time, up to ${SALVAGE.marks} times. The wreck must have had a gun, and be big enough. Click one, or drag a circle round some`],
};

const nameOf = (type) => (BUILDING_DEFS[type] ?? MADE[type]).name;
const plural = (n, name) => (n === 1 ? name : /[^aeiou]y$/.test(name) ? `${name.slice(0, -1)}ies` : `${name}s`);

function el(tag, className, parent, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  if (parent) parent.append(e);
  return e;
}

const list = (names, or = 'and') => (names.length > 1 ? `${names.slice(0, -1).join(', ')} ${or} ${names[names.length - 1]}` : names[0]);

/** Power a second a gun draws while it's at it: a rotary at full spin, any other while it loads. */
const drawOf = (w, bonus = 0) => w.powerT * TICK_RATE * (1 - bonus);

/** Power a second a dome draws while it's being filled up. */
const fillOf = (s) => s.fill * s.power;

/** How far a gun reaches: "300", or "500 to 2,200" if it can't shoot at what's near. */
const reach = (w) => (w.minRange ? `${whole(w.minRange)} to ${whole(w.range)}` : whole(w.range));

/** 34,000 as 34k, where there's little room: prices this big are whole hundreds. */
const inThousands = (n) => (n >= 1000 ? `${rate(n / 1000)}k` : whole(n));

/** "3,600 Alloy, 34,000 Power and 900 Isotope". */
const priceOf = ({ cost }) => list(KINDS.filter((k) => cost[k]).map((k) => `${whole(cost[k])} ${k[0].toUpperCase()}${k.slice(1)}`));

/** One line on what a thing is for. pace: how fast whoever makes it works, for units. */
function blurb(type, world, pace = 1) {
  const b = BUILDING_DEFS[type], m = MISSILE_DEFS[type];
  if (m) return `${Math.round(m.work / pace)} s to make. ${m.splash ? `Flattens all within ${whole(m.splash)} of where it lands` : 'Stops one Sunfall'}`;
  if (!b) {
    const u = UNIT_DEFS[type], what = u.weapon ? `${GUNS[u.weapon.key] ?? 'Gun'}${u.weapon.power ? ', uses Power' : ''}` : u.jams ? watches(u) : 'Builds and repairs';
    return `${Math.round(u.work / pace)} s to make. ${what}`; // the time first: in a low window the rest may be cut short
  }
  switch (b.role) {
    case 'extractor': return `${rate(b.makes.alloy)} Alloy/s, on a deposit${b.replaces ? ` or in place of an ${nameOf(b.replaces)}` : ''}`;
    case 'generator': {
      const { min, max } = world.map.wind;
      const makes = b.wind ? `${rate(b.wind * min)} to ${rate(b.wind * max)}` : rate(b.makes.power);
      return `${makes} Power/s${b.wind ? ' in the wind here' : b.on === 'vent' ? ', on a vent' : ''}${b.blast ? ' · explodes' : ''}`;
    }
    case 'silo': return b.stores.isotope ? `Stores ${stored(b)}` : `Stores ${whole(b.stores.alloy)} Alloy`;
    case 'tap': return `${rate(b.makes.isotope)} Isotope/s, on a Rift vent, while you hold it`;
    case 'synthesizer': return `Turns ${rate(b.turns.power)} Power/s you have over into ${rate(b.turns.isotope)} Isotope/s`;
    case 'battery': return `Stores ${whole(b.stores.power)} Power${b.blast ? ' · explodes' : ''}`;
    case 'gun': return `${GUNS[b.weapon.key]}, range ${reach(b.weapon)}, draws up to ${rate(drawOf(b.weapon))} Power/s`;
    case 'shield': return `A dome over all within ${whole(b.shield.radius)}: it stops enemy shots from outside. Draws up to ${rate(fillOf(b.shield))} Power/s`;
    case 'launcher': return `Makes Sunfalls and keeps up to ${b.loads.room}: missiles that land anywhere on the map and flatten all within ${whole(MISSILE_DEFS.sunfall.splash)}. Explodes`;
    case 'parasol': return `Shoots down enemy Sunfalls coming down within ${whole(b.loads.covers)}. Holds ${b.loads.room} interceptors, one for each`;
    case 'wall': return 'Blocks the way and stops enemy shots. Drag to draw a line';
    case 'radar': case 'jammer': return `${watches(b)}. Uses ${rate(b.upkeep)} Power/s`;
    default: return `Makes ${list(b.builds.map((t) => UNIT_DEFS[t].name))}`;
  }
}

/** The longer version, for the tooltip: time, health, price and which neighbours it likes. */
function details(type, pace = 1) {
  const b = BUILDING_DEFS[type], m = MISSILE_DEFS[type];
  if (m) return [`${m.name}: ${Math.round(m.work / pace)} s to make`, `Costs ${priceOf(m)}`, ...(m.splash ? [`${whole(m.damage)} damage in the middle, friends or not`, 'Domes don\'t stop it. A Parasol does'] : [])].join('\n');
  if (!b) {
    const u = UNIT_DEFS[type], w = u.weapon, lines = [`${u.name}: ${Math.round(u.work / pace)} s to make, health ${whole(u.hp)}`, `Costs ${priceOf(u)}`];
    if (w) lines.push(`Range ${reach(w)}${w.power ? `, draws ${rate(drawOf(w))} Power a second at full speed` : ''}`);
    if (u.jams) lines.push(`No gun. ${watches(u)}. Uses ${rate(u.upkeep)} Power a second`);
    else lines.push(`Sees ${whole(u.sight)} far`);
    if (u.builds) lines.push(`No gun. Builds at ${rate(u.workRate * 100)}% of a Prime's pace`);
    return lines.join('\n');
  }
  const by = (role) => list(Object.values(BUILDING_DEFS).filter((d) => d.role === role).map((d) => d.name), 'or');
  const lines = [`${b.name}: ${b.work} s to build, health ${whole(b.hp)}`, `Costs ${priceOf(b)}`];
  for (const r of NEIGHBOUR_RULES) {
    if (r.giver === b.role) lines.push(`Beside a ${by(r.taker)}: gives it ${ruleText(r.key)}`);
    if (r.taker === b.role) lines.push(`Beside a ${by(r.giver)}: gets ${ruleText(r.key)}`);
  }
  return lines.join('\n');
}

/** What a Vault holds. */
const stored = ({ stores }) => `${whole(stores.alloy)} Alloy, ${whole(stores.power)} Power, ${whole(stores.isotope)} Isotope`;

const defOf = (x) => BUILDING_DEFS[x.type] ?? UNIT_DEFS[x.type];
/** Is there any point to it without fog? */
const forFog = (type) => {
  const { radar, jams } = BUILDING_DEFS[type] ?? UNIT_DEFS[type];
  return !!(radar || jams);
};
/** What a radar or a jammer does, in a line. */
const watches = ({ radar, jams }) => (radar ? `Marks whoever is within ${whole(radar)}, hills or not` : `Your own don't show on their radar within ${whole(jams)}`);
const percent = (k) => `${Math.floor(k * 100 + 1e-6)}%`;

/** How a Prime's Surge Shot is coming along: it recharges on Power, as fast as the guns' share of it allows. */
export function surgeText(u, econ) {
  const { special } = UNIT_DEFS[u.type];
  if (u.charge <= 0) return 'ready';
  const done = percent(1 - u.charge / special.cooldownT), share = econ.gunShare ?? 1;
  if (share < 0.01) return `${done} charged, and stopped: it needs Power`;
  const left = Math.ceil(u.charge / TICK_RATE / share);
  return `${done} charged, ${left > 599 ? 'a long time' : `${left} s`} to go, drawing ${rate(drawOf(special) * share)} Power/s`;
}

/** What marks have done for a gun: "2 marks: 20% more damage". */
const marksText = (n) => `${n} ${plural(n, 'mark')}: ${Math.round(n * SALVAGE.damage * 100)}% more damage`;
/** A gun's damage with a unit's marks in it. */
const hits = (w, marks = 0) => rate(w.damage * (1 + marks * SALVAGE.damage));

export class Panel {
  /**
   * onBuild(type): pick a building to place. onMake(type, count): add to a factory's
   * queue, or take off. onScrap(): the Scrap button, pressed once. onSweep(kind): the
   * Reclaim or Salvage button. onStop(), onHoldFire(): the two for turrets. onSwitch(): the one for Synthesizers. onLaunch(): the one for silos.
   */
  constructor(root, { color, onBuild, onMake, onScrap, onSweep, onStop, onHoldFire, onSwitch, onLaunch }) {
    this.root = root;
    this.color = color;
    this.onBuild = onBuild;
    this.onMake = onMake;
    this.shape = '';         // what the rows were built for
    this.rows = [];          // [{ type, button, ... }], in number-key order
    this.mode = null;        // 'build', 'make', 'info', 'fight' (units, none of them builders) or null
    this.tier = 0;           // the tab the player last picked, 1 to 3 (TABS): 0 is the highest tech level there is
    this.tiers = [];         // the ones there are tabs for just now, if any
    this.next = 0;
    this.over = null;        // the row the pointer is on: a type, or null
    this.pictures = new Map();

    const head = el('div', 'head', root);
    this.title = el('span', 'title', head);
    this.health = el('span', 'health', head);
    this.state = el('div', 'state', root);
    this.meter = el('div', 'meter', root);
    this.fill = el('div', '', this.meter);
    this.facts = Array.from({ length: LINES }, () => el('div', 'fact', root));
    this.toolRow = el('div', 'tools', root);
    this.tools = Object.entries(TOOLS).map(([kind, [name, key, title]]) => {
      const button = el('button', `tool ${kind}`, this.toolRow);
      button.type = 'button';
      button.tabIndex = -1;
      button.title = title;
      el('span', 'name', button, name);
      const who = el('span', 'who', button);
      el('kbd', '', button, key);
      button.addEventListener('pointerdown', (e) => { if (e.button === 0 && !button.classList.contains('off')) onSweep(kind); });
      return { kind, button, who };
    });
    this.gunRow = el('div', 'tools for-turrets', root);
    const [stop, quiet] = [['stop', 'Stop shelling', 'X', onStop], ['quiet', 'Hold fire', 'Y', onHoldFire]].map(([kind, name, key, does]) => {
      const button = el('button', `tool ${kind}`, this.gunRow);
      button.type = 'button';
      button.tabIndex = -1;
      const says = el('span', 'name', button, name);
      el('kbd', '', button, key);
      button.addEventListener('pointerdown', (e) => { if (e.button === 0 && !button.classList.contains('off')) does(); });
      return { button, says };
    });
    stop.button.title = 'Drops the target or the spot you gave it';
    quiet.button.title = 'Shoots nothing by itself, only what you right-click';
    this.gunTools = { stop, quiet };
    this.synthRow = el('div', 'tools for-synths', root);
    this.switch = el('button', 'tool switch', this.synthRow);
    this.switch.type = 'button';
    this.switch.tabIndex = -1;
    this.switchName = el('span', 'name', this.switch, 'Switch off');
    this.switchSays = el('span', 'who', this.switch);
    this.switchKey = el('kbd', '', this.switch, 'Y');
    this.switch.addEventListener('pointerdown', (e) => { if (e.button === 0) onSwitch(); });
    this.siloRow = el('div', 'tools for-silos', root);
    this.launch = el('button', 'tool launch', this.siloRow);
    this.launch.type = 'button';
    this.launch.tabIndex = -1;
    this.launch.title = 'Then click where it is to come down, on the map or on the minimap';
    el('span', 'name', this.launch, 'Launch a Sunfall');
    this.launchSays = el('span', 'who', this.launch);
    el('kbd', '', this.launch, 'L');
    this.launch.addEventListener('pointerdown', (e) => { if (e.button === 0 && !this.launch.classList.contains('off')) onLaunch(); });
    this.tabRow = el('div', 'tabs', root);
    this.tabs = [1, 2, 3].map((tier) => {
      const button = el('button', 'tab', this.tabRow);
      button.type = 'button';
      button.tabIndex = -1;
      el('span', 'name', button, TABS[tier]);
      el('kbd', '', button, 'Tab');
      button.addEventListener('pointerdown', (e) => { if (e.button === 0) this.pickTier(tier); });
      return { tier, button };
    });
    this.list = el('div', 'list', root);
    this.about = el('div', 'about', root);
    this.aboutName = el('b', '', this.about);
    this.aboutText = el('span', '', this.about);
    this.queue = el('div', 'queue', root);
    this.helpers = el('div', 'fact good', root);
    this.hint = el('div', 'hint', root);
    this.scrap = el('button', 'scrap', root);
    this.scrap.type = 'button';
    this.scrap.tabIndex = -1;
    this.scrap.title = 'Takes it down for some of its Alloy (Delete). Asks twice';
    this.scrapFuse = el('span', 'fuse', this.scrap);
    this.scrapText = el('span', 'say', this.scrap);
    this.scrap.addEventListener('pointerdown', (e) => { if (e.button === 0) onScrap(); });
  }

  /** What number key n (from 1) stands for just now, or null. */
  typeFor(n) {
    const r = this.rows[n - 1];
    return r && !r.button.classList.contains('off') ? r.type : null;
  }

  pickTier(tier) {
    this.tier = tier;
    this.refresh();
  }

  /** The next tab along, if there are any: the Tab key. */
  nextTier() {
    const { tiers } = this;
    if (tiers.length < 2) return false;
    this.pickTier(tiers[(tiers.indexOf(this.shown) + 1) % tiers.length]);
    return true;
  }

  /** Where it is, for whatever has to keep clear of it: { left, bottom } in CSS pixels, or null. */
  get corner() {
    const { root } = this;
    return root.hidden ? null : { left: root.offsetLeft, bottom: root.offsetTop + root.offsetHeight };
  }

  /** Something the player just did changed what's shown: don't wait for the next refresh. */
  refresh() {
    this.next = 0;
  }

  /**
   * placing: the type waiting for a place, or null. tool: 'reclaim' or 'salvage' if that's in hand, or null. asked: how much is left, 1 to 0,
   * of the time to press Scrap again, or 0. refund: Alloy scrapping would give back. launch: { ready, armed }, how many Sunfalls
   * could go from here, and whether one waits for its click.
   */
  update(world, selection, team, { placing, tool, asked, refund, launch }, now) {
    if (asked && !this.root.hidden) this.scrapFuse.style.width = `${Math.round(asked * 1000) / 10}%`; // every frame, or it jerks
    const key = `${[...selection.ids].join()}|${placing}|${tool}|${asked > 0}|${this.over}|${this.tier}|${launch.ready}|${launch.armed}`;
    if (now < this.next && key === this.key) return;
    this.next = now + EVERY_MS;
    this.key = key;

    const builders = selection.builders(world), buildings = selection.buildings(world), silos = selection.silos(world), makers = buildings.filter((b) => makesOf(b.type));
    const units = selection.units(world);
    const mode = builders.length ? 'build' : units.length ? 'fight' : makers.length && makers.length === buildings.length ? 'make' : buildings.length ? 'info' : null;
    this.mode = mode;
    this.root.hidden = !mode;
    if (!mode) return;

    const group = mode === 'build' ? builders : mode === 'fight' ? units : buildings;
    const all = mode === 'info' || mode === 'fight' ? [] : [...new Set(group.flatMap((x) => (x.kind === 'building' ? makesOf(x.type) : defOf(x).builds)))].filter((t) => world.sight.fog || !forFog(t));
    const tiers = mode === 'build' ? [...new Set(all.map((t) => BUILDING_DEFS[t].lot))].sort() : [];
    this.tiers = tiers.length > 1 ? tiers : [];
    this.shown = tiers.includes(this.tier) ? this.tier : tiers.findLast((t) => t < 3);
    const types = this.tiers.length ? all.filter((t) => BUILDING_DEFS[t].lot === this.shown) : all;
    const pace = mode === 'make' ? defOf(group[0]).workRate : 1;
    const shape = `${mode}:${types}:${pace}`;
    if (shape !== this.shape) this.makeRows(types, shape, mode, world, pace);
    this.tabRow.hidden = !this.tiers.length;
    for (const { tier, button } of this.tabs) {
      button.hidden = !tiers.includes(tier);
      button.classList.toggle('on', tier === this.shown);
      button.classList.toggle('next', this.tiers.length > 1 && tier === tiers[(tiers.indexOf(this.shown) + 1) % tiers.length]);
    }

    const first = group[0], same = group.every((x) => x.type === first.type);
    const lone = group.length === 1;
    setText(this.title, lone ? nameOf(first.type) : same ? `${group.length} ${plural(group.length, nameOf(first.type))}` : `${group.length} ${mode === 'fight' ? 'units' : mode === 'build' ? 'builders' : 'buildings'}`);
    const hpMax = group.reduce((n, x) => n + defOf(x).hp, 0);
    const hp = group.reduce((n, x) => n + x.hp, 0);
    setText(this.health, `${whole(Math.ceil(hp))} / ${whole(hpMax)}`);

    const econ = world.econ[team];
    if (mode === 'build') this.showBuilders(world, builders, team, placing, econ);
    else if (mode === 'fight') this.showFighters(world, units, econ);
    else this.showBuildings(world, buildings, makers, econ, mode);
    this.showTools(units, tool);
    this.showGunTools(world, mode === 'info' ? buildings.filter((b) => BUILDING_DEFS[b.type].weapon) : []);
    this.showSwitch(world, mode === 'info' ? buildings.filter((b) => BUILDING_DEFS[b.type].turns) : [], buildings);
    this.siloRow.hidden = !silos.length;
    setText(this.launchSays, launch.ready ? `${launch.ready} ready` : 'none ready');
    this.launch.classList.toggle('off', !launch.ready);
    this.launch.classList.toggle('on', launch.armed);
    this.showScrap(buildings.length, asked, refund);
    this.about.hidden = !this.wide;
    this.hint.hidden = false;
    if (this.wide) this.describe(this.over ?? placing, mode, world);
    for (const r of this.rows) {
      for (const k of KINDS) r[k].classList.toggle('short', TopBar.stalled(econ, k) && r[`${k}Text`].textContent !== '0');
    }
  }

  /** What the row under the pointer is, or the building being placed, where rows are too small to say. Else the hint, if there is one: there's no room for both. */
  describe(type, mode, world) {
    setText(this.aboutName, type ? nameOf(type) : '');
    setText(this.aboutText, type ? blurb(type, world, this.pace) : this.hint.textContent || `Point at a ${mode === 'build' ? 'building' : 'unit'} to see what it does`);
    this.hint.hidden = true;
  }

  /** Nothing to scrap: no button. Asked once: it says what a second press will do, and for how long. */
  showScrap(n, asked, refund) {
    this.scrap.hidden = !n;
    if (!n) return;
    const back = `+${whole(Math.round(refund))} Alloy`;
    setText(this.scrapText, asked ? `Press again to scrap (${back})` : `Scrap${n > 1 ? ` all ${n}` : ''} (${back})`);
    this.scrap.classList.toggle('asked', asked > 0);
    if (!asked) this.scrapFuse.style.width = '0';
  }

  /** A button for each thing the selected units can do with wrecks, saying how many of them if it isn't all. */
  showTools(units, tool) {
    this.toolRow.hidden = !units.length;
    for (const { kind, button, who } of this.tools) {
      const n = sweepers(kind, units).length, could = kind === 'reclaim' ? n : units.filter((u) => UNIT_DEFS[u.type].weapon).length;
      button.hidden = !could;
      setText(who, n && n < units.length ? `${n} of ${units.length}` : n ? '' : 'full marks');
      button.classList.toggle('off', !n);
      button.classList.toggle('on', tool === kind);
    }
  }

  /** For turrets: a button to drop what they were told to shoot, and one to have them shoot nothing else. */
  showGunTools(world, guns) {
    this.gunRow.hidden = !guns.length;
    if (!guns.length) return;
    const coming = comingUp(world, guns[0].team), { stop, quiet } = this.gunTools;
    const told = guns.map((b) => fireAtOf(coming, b)).filter(Boolean), held = guns.filter((b) => quietIn(coming, b)).length;
    setText(stop.says, told.some((o) => o.target) ? 'Drop target' : guns.some((b) => BUILDING_DEFS[b.type].weapon.arc) ? 'Stop shelling' : 'Drop target');
    stop.button.classList.toggle('off', !told.length);
    quiet.button.classList.toggle('on', held === guns.length);
  }

  /** For Synthesizers: a button to switch them off, or on again once they all are. Y is for the turrets, if there are any among them. */
  showSwitch(world, synths, all) {
    this.synthRow.hidden = !synths.length;
    if (!synths.length) return;
    const coming = comingUp(world, synths[0].team), n = synths.length, off = synths.filter((b) => offIn(coming, b)).length;
    setText(this.switchName, `Switch ${off === n ? 'on' : 'off'}${n > 1 ? ` all ${n}` : ''}`);
    setText(this.switchSays, off && off < n ? `${off} off now` : '');
    this.switch.classList.toggle('on', off === n);
    this.switch.title = off === n ? 'Makes Isotope again, of the Power you have over' : 'Takes no Power, and makes no Isotope, until you switch it on again';
    this.switchKey.hidden = all.some((b) => BUILDING_DEFS[b.type].weapon);
  }

  makeRows(types, shape, mode, world, pace) {
    this.shape = shape;
    this.pace = pace;
    this.over = null;
    this.wide = types.length > ONE_COLUMN || this.tiers.length > 0; // the same width whichever tab is up
    this.root.classList.toggle('wide', this.wide);
    this.list.replaceChildren();
    const size = this.wide ? 34 : 42;
    this.rows = types.map((type, i) => {
      const button = el('button', 'row', this.list);
      button.type = 'button';
      button.tabIndex = -1; // or Enter would press it again after a click
      button.title = details(type, pace);
      const picture = `${type} ${size}`;
      if (!this.pictures.has(picture)) this.pictures.set(picture, typePicture(type, this.color, size));
      el('span', 'pic', button).append(this.pictures.get(picture));
      const text = el('span', 'text', button);
      el('span', 'name', text, SHORT[type] ?? nameOf(type));
      const costs = el('span', 'cost', text), cost = {};
      for (const k of KINDS) {
        cost[k] = el('span', k, costs);
        cost[k].append(resourceIcon(k, 11));
        cost[`${k}Text`] = el('span', '', cost[k]);
      }
      const says = this.wide ? '' : blurb(type, world, pace);
      const what = el('span', 'blurb', text, says);
      if (KEYS[i]) el('kbd', '', button, KEYS[i]);
      const count = el('span', 'count', button);
      button.addEventListener('pointerdown', (e) => {
        if (button.classList.contains('off')) return;
        if (mode === 'build') {
          if (e.button === 0) this.onBuild(type);
        } else if (e.button === 0) this.onMake(type, e.shiftKey ? 5 : 1);
        else if (e.button === 2) this.onMake(type, e.shiftKey ? -5 : -1);
      });
      button.addEventListener('pointerenter', () => { this.over = type; });
      button.addEventListener('pointerleave', () => { if (this.over === type) this.over = null; });
      return { type, button, count, what, says, ...cost };
    });
  }

  setRow(r, { alloy, power, isotope = 0, count = 0, off = '', on = false, cheaper = false }) {
    const price = this.wide && isotope ? inThousands : whole; // three in half the width
    setText(r.alloyText, price(alloy));
    setText(r.powerText, price(power));
    setText(r.isotopeText, price(isotope));
    r.isotope.hidden = !isotope;
    r.button.classList.toggle('triple', isotope > 0);
    setText(r.count, count ? `×${count}` : '');
    setText(r.what, off || r.says);
    r.button.classList.toggle('off', !!off);
    r.button.classList.toggle('on', on);
    r.button.classList.toggle('cheaper', cheaper);
  }

  showBuilders(world, builders, team, placing, econ) {
    const lone = builders.length === 1 ? builders[0] : null;
    const pace = reclaimPace(world, team), waiting = builders.some((u) => held(u, pace));
    if (lone) this.showWork(world, lone, team, waiting);
    else {
      const count = (task) => builders.filter((u) => u.task === task).length;
      const parts = [['build', 'building'], ['repair', 'repairing'], ['assist', 'helping'], ['reclaim', 'reclaiming'], ['salvage', 'salvaging']].map(([task, word]) => [count(task), word]).filter(([n]) => n);
      const rest = builders.length - parts.reduce((n, [k]) => n + k, 0);
      setText(this.state, parts.length ? [...parts, ...(rest ? [[rest, 'not at work']] : [])].map(([n, word]) => `${n} ${word}`).join(' · ') : 'Pick a building, then a place for it');
      this.setMeter(-1);
    }
    const prime = builders.find((u) => UNIT_DEFS[u.type].special);
    this.setFacts(prime ? [
      `${prime.charge > 0 && TopBar.gunsShort(econ) ? '! ' : prime.charge > 0 ? '' : '+ '}Surge Shot (C) ${surgeText(prime, econ)}`,
      ...(prime.marks ? [`+ ${marksText(prime.marks)}, now ${hits(UNIT_DEFS[prime.type].weapon, prime.marks)}`] : []),
    ] : []);
    const plans = plannedBuilds(world, team);
    const free = {
      deposit: world.map.deposits.some((d) => !world.plots.at(d.tx, d.ty)),
      vent: world.map.vents.some((v) => !world.plots.at(v.tx, v.ty)),
      rift: world.rifts.list.some((r) => r.holder === team && !world.rifts.tapOn(r)),
    };
    const makesWay = (type) => !!type && world.buildings.some((b) => b.team === team && b.type === type && b.built >= 1);
    for (const r of this.rows) {
      const def = BUILDING_DEFS[r.type];
      this.setRow(r, {
        ...def.cost, on: placing === r.type, count: plans.filter((p) => p.building === r.type).length,
        off: def.on && !free[def.on] && !makesWay(def.replaces) ? (def.on === 'rift' ? 'Take a Rift vent first' : `No free ${def.on}`) : '',
      });
    }
    this.queue.hidden = this.helpers.hidden = true;
    setText(this.hint, waiting ? 'Your Alloy store is full: reclaiming waits for room' : TopBar.gunsShort(econ) ? 'Guns take Power first: building that needs it waits'
      : econ.alloy < 1 || econ.power < 1 ? 'Building carries on at the pace of your income' : '');
  }

  /** What fighting units are at, and what their guns do. */
  showFighters(world, units, econ) {
    const u = units[0], lone = units.length === 1;
    if (lone) {
      const strip = this.stripping(world, u);
      setText(this.state, strip?.state ?? doing(world, u));
      this.setMeter(strip?.done ?? -1);
    } else {
      const n = units.filter((x) => x.task === 'salvage').length, off = units.filter((x) => x.orders[0]?.kind === 'salvage').length - n;
      const busy = units.filter((x) => x.orders.length).length;
      setText(this.state, n + off ? [n && `${n} stripping wrecks`, off && `${off} on the way`].filter(Boolean).join(' · ')
        : busy ? `${busy === units.length ? 'All' : busy} under orders` : 'Standing by');
      this.setMeter(-1);
    }
    const { weapon: w, sight, upkeep } = UNIT_DEFS[u.type], marked = units.filter((x) => x.marks);
    const facts = [], alike = units.every((x) => x.type === u.type);
    if (alike && !w) {
      facts.push(watches(UNIT_DEFS[u.type]), `Uses ${rate(upkeep * units.length)} Power a second`);
      if (econ.blackout > 0) facts.push('! No Power for it: it does nothing');
    } else if (alike) {
      const least = Math.min(...units.map((x) => x.marks ?? 0)), most = Math.max(...units.map((x) => x.marks ?? 0));
      const each = least < most ? `${hits(w, least)} to ${hits(w, most)}` : hits(w, least);
      facts.push(w.rotary ? `${each} damage a shot, ${rate(1 / w.reload)} shots a second at full spin` : `${w.burst > 1 ? `${w.burst} × ` : ''}${each} damage, every ${rate(w.reload)} s`);
      facts.push(`Range ${reach(w)}${w.power ? `, draws up to ${rate(drawOf(w))} Power/s` : ''}`);
      if (world.sight.fog && w.range > sight) facts.push(`Sees only ${whole(sight)}: others must see for it`);
      if (w.power && TopBar.gunsShort(econ)) facts.push('! Short of Power');
    }
    if (lone && u.marks) facts.push(`+ ${marksText(u.marks)}`);
    else if (marked.length) facts.push(`+ ${marked.length} of ${units.length} with marks, ${marked.reduce((n, x) => n + x.marks, 0)} in all`);
    this.setFacts(facts);
    this.queue.hidden = this.helpers.hidden = true;
    setText(this.hint, '');
  }

  /** A unit salvaging, or off to: { state, done }, or null. */
  stripping(world, u) {
    const o = u.orders[0], k = u.task === 'salvage' ? world.wreck(u.wreck) : null;
    if (k) return { state: `Stripping: ${wreckName(k)}, ${percent(u.strip)}`, done: u.strip };
    if (o?.kind !== 'salvage') return null;
    const to = o.target ? world.wreck(o.target) : null;
    return { state: to ? `Off to salvage: ${wreckName(to)}` : 'Off to salvage', done: -1 };
  }

  /** What one builder is at, and how far along that is. waiting: it's by a wreck, but the store is full. */
  showWork(world, u, team, waiting) {
    const on = u.building ? world.byId.get(u.building) : null, o = u.orders[0];
    const k = u.task === 'reclaim' ? world.wreck(u.wreck) : null, strip = this.stripping(world, u);
    let state = 'Pick a building, then a place for it', done = -1;
    if (strip) ({ state, done } = strip);
    else if (k) {
      done = 1 - k.alloy / k.full;
      state = `${o?.kind === 'build' ? 'Clearing the site' : waiting ? 'Waiting by' : 'Reclaiming'}: ${wreckName(k)}, ${whole(k.alloy)} Alloy left`;
    } else if (o?.kind === 'reclaim') {
      const to = o.target ? world.wreck(o.target) : null;
      state = to ? `Off to reclaim: ${wreckName(to)}` : 'Off to reclaim';
    } else if (on && u.task === 'repair') {
      done = on.hp / defOf(on).hp;
      state = `Repairing: ${nameOf(on.type)}, ${percent(done)}`;
    } else if (on && u.task === 'assist') {
      const making = on.queue[0];
      done = making ? on.progress : -1;
      state = `Helping: ${nameOf(on.type)}, ${making ? `${nameOf(making)} ${percent(done)}` : 'nothing to make'}`;
    } else if (on) {
      done = on.built;
      state = `Building: ${nameOf(on.type)}, ${percent(done)}`;
    } else if (o?.kind === 'build') state = `Off to build: ${nameOf(o.building)}`;
    else if (o?.kind === 'help') {
      const to = world.byId.get(o.target), task = to ? world.needsHelp(team, to.id) : '';
      state = to ? `Off to ${{ build: 'build', repair: 'repair', assist: 'help' }[task] ?? 'help'}: ${nameOf(to.type)}` : 'Off to help';
    }
    setText(this.state, state);
    this.setMeter(done);
  }

  showBuildings(world, buildings, makers, econ, mode) {
    const lone = buildings.length === 1 ? buildings[0] : null;
    const unfinished = buildings.filter((b) => b.built < 1).length, coming = comingUp(world, buildings[0].team); // what's been clicked counts at once, paused or not
    const guns = buildings.filter((b) => BUILDING_DEFS[b.type].weapon), told = guns.filter((b) => fireAtOf(coming, b)).length, held = guns.filter((b) => quietIn(coming, b)).length;
    const off = buildings.filter((b) => offIn(coming, b)).length;
    if (lone && unfinished) {
      setText(this.state, `Under construction, ${Math.floor(lone.built * 100)}%`);
      this.setMeter(lone.built);
    } else if (mode === 'make') {
      this.showMaking(lone, makers);
    } else if (lone && BUILDING_DEFS[lone.type].weapon) {
      this.showGun(world, lone, fireAtOf(coming, lone), held > 0);
    } else if (lone && BUILDING_DEFS[lone.type].loads) { // a Parasol
      const { room } = BUILDING_DEFS[lone.type].loads, making = lone.queue.length > 0;
      setText(this.state, `${lone.stock} of ${room} ready${making ? `, the next at ${percent(lone.progress)}` : ''}`);
      this.setMeter(making ? lone.progress : -1);
    } else if (lone && BUILDING_DEFS[lone.type].shield) {
      const { strength, back } = BUILDING_DEFS[lone.type].shield, k = lone.shield / strength, wait = econ.gunShare < 0.01 ? ', and no Power for it' : '';
      setText(this.state, !lone.domed ? `No dome yet: ${percent(k / back)} of the way${wait}` : k >= 1 ? 'Dome up, at full strength' : `Dome up, at ${percent(k)}${wait}`);
      this.setMeter(k);
    } else if (lone && BUILDING_DEFS[lone.type].upkeep) {
      const off = econ.blackout > 0;
      setText(this.state, off ? 'Off: no Power for it' : BUILDING_DEFS[lone.type].role === 'jammer' ? 'Jamming' : `Sweeping: ${world.blips?.length ? `${world.blips.length} ${plural(world.blips.length, 'mark')} on your radar` : 'nobody out there'}`);
      this.setMeter(-1);
    } else if (lone && (BUILDING_DEFS[lone.type].role === 'tap' || BUILDING_DEFS[lone.type].turns)) {
      setText(this.state, isotopeState(world, lone, econ, off > 0));
      this.setMeter(-1);
    } else {
      setText(this.state, unfinished ? `${unfinished} not finished` : told ? `${told} following your orders` : held ? `${held === guns.length ? 'All' : held} holding fire` : off ? `${off === buildings.length ? 'All' : off} switched off` : lone ? (BUILDING_DEFS[lone.type].role === 'wall' ? 'Standing' : 'Working') : '');
      this.setMeter(-1);
    }
    this.setFacts(lone && !unfinished ? this.factsAbout(world, lone, econ) : []);

    const ready = makers.filter((b) => b.built >= 1);
    for (const r of this.rows) {
      const { cost } = MADE[r.type], bonus = lone?.bonus ?? {};
      this.setRow(r, {
        alloy: Math.round(cost.alloy * (1 - (bonus.factoryAlloy ?? 0))),
        power: Math.round(cost.power * (1 - (bonus.factoryPower ?? 0))),
        isotope: cost.isotope,
        cheaper: !!(bonus.factoryAlloy || bonus.factoryPower),
        count: makers.reduce((n, b) => n + queueOf(coming, b).filter((t) => t === r.type).length, 0),
        off: ready.length ? '' : 'Not finished yet',
      });
    }
    this.showQueue(mode === 'make' && lone && !unfinished && BUILDING_DEFS[lone.type].builds ? queueOf(coming, lone) : []);
    this.showHelpers(world, makers);
    let hint = '';
    if (lone && unfinished) hint = 'With a builder selected, right-click it to carry on';
    else if (lone?.queue.length && econ.isotope < 1 && MADE[lone.queue[0]].cost.isotope) hint = econ.isotopeIn ? 'It goes at the pace your Isotope comes in' : world.buildings.some((b) => b.team === lone.team && b.off) ? 'No Isotope: your Synthesizers are switched off' : 'No Isotope: hold a Rift vent, or build a Synthesizer';
    else if (mode === 'make' && !makers.some((b) => BUILDING_DEFS[b.type].builds)) hint = 'Click: one more. Right-click: one less. It keeps them until you launch them';
    else if (mode === 'make') hint = 'Click: one more. Shift: five. Right-click: one less. Right-click the map: rally point';
    else if (guns.length === buildings.length) {
      hint = guns.some((b) => BUILDING_DEFS[b.type].weapon.arc) ? 'Right-click an enemy, or anywhere in range, to shell it' : 'Right-click an enemy to have it shot first';
    }
    setText(this.hint, hint);
    this.hint.classList.toggle('how', mode === 'make'); // the first thing to go in a short window
  }

  /** Builders speeding a factory up. Below the buttons, so they don't shift when somebody joins in. */
  showHelpers(world, makers) {
    const helpers = world.entities.filter((u) => u.task === 'assist' && makers.some((b) => b.id === u.building));
    this.helpers.hidden = !helpers.length;
    if (!helpers.length) return;
    let text = `${helpers.length} ${plural(helpers.length, 'builder')} helping`;
    if (makers.length === 1) {
      const own = BUILDING_DEFS[makers[0].type].workRate;
      text += `: ${rate(helpers.reduce((n, u) => n + UNIT_DEFS[u.type].workRate, own) / own)} times as fast`;
    }
    setText(this.helpers, text);
  }

  showMaking(lone, makers) {
    const busy = makers.filter((b) => b.queue.length);
    if (!lone) {
      const n = makers.reduce((k, b) => k + b.queue.length, 0);
      const ready = makers.reduce((k, b) => k + (b.stock ?? 0), 0);
      setText(this.state, `${ready ? `${ready} ready · ` : ''}${n ? `${busy.length} busy, ${n} queued` : 'Idle'}`);
      this.setMeter(-1);
      return;
    }
    const what = lone.queue[0], { loads } = BUILDING_DEFS[lone.type];
    if (loads) {
      const full = lone.stock >= loads.room, ready = `${lone.stock} of ${loads.room} ready`;
      setText(this.state, !what ? ready : full ? `${ready}: no room for another` : `${ready}, the next at ${percent(lone.progress)}`);
      this.setMeter(what && !full ? lone.progress : -1);
      return;
    }
    if (!what) setText(this.state, 'Idle');
    else if (lone.progress >= 1) setText(this.state, `${nameOf(what)} ready: waiting for room outside`);
    else setText(this.state, `Making: ${nameOf(what)}, ${Math.floor(lone.progress * 100)}%`);
    this.setMeter(what ? lone.progress : -1);
  }

  /** What a turret is up to. The bar is how nearly it's loaded, or for a rotary how hot. */
  showGun(world, b, order, quiet) {
    const w = BUILDING_DEFS[b.type].weapon, foe = b.target ? world.byId.get(b.target) : null;
    const full = loaded(b, w), wanted = order?.target ? world.byId.get(order.target) : null;
    let state = foe ? `Shooting at: ${nameOf(foe.type)}` : full < 1 ? `Loading, ${percent(full)}` : 'Watching';
    if (!foe && b.target) state = 'Shooting at a mark on the radar';
    if (quiet && !order) state = full < 1 && !w.rotary ? `Holding fire. Loading, ${percent(full)}` : 'Holding fire';
    if (wanted) state = foe === wanted ? `${state}, as told` : `Waiting to shoot: ${nameOf(wanted.type)}`;
    else if (order && !order.target) state = 'Shelling the spot you picked';
    if (b.vent > 0) state = 'Too hot: letting it cool';
    setText(this.state, state);
    this.setMeter(w.rotary ? b.heat : full);
  }

  /** What one finished building does, and what its neighbours are worth. */
  factsAbout(world, b, econ) {
    const def = BUILDING_DEFS[b.type], facts = [];
    if (def.makes.alloy) facts.push(`Digs ${rate(def.makes.alloy * (b.richness ?? 1) * (1 + (b.bonus.extractorAlloy ?? 0)))} Alloy a second`);
    if (def.role === 'generator') facts.push(`Makes ${rate(world.powerOf(b))} Power a second${def.wind ? ' now' : ''}`);
    if (def.wind) {
      const { min, max } = world.map.wind, k = def.wind * (1 + (b.bonus.generatorPower ?? 0));
      facts.push(`From ${rate(min * k)} to ${rate(max * k)} in the winds here`);
    }
    if (def.weapon) {
      const w = def.weapon, short = w.power && TopBar.gunsShort(econ), draw = rate(drawOf(w, b.bonus.gunPower));
      facts.push(w.rotary ? `${rate(1 / w.reload)} shots a second at full spin, ${rate(w.damage)} damage each` : `${rate(w.damage)} damage, every ${rate(w.reload)} s`, w.arc ? `Range ${reach(w)}, over hills` : `Range ${reach(w)}, more from high ground`);
      if (w.power) facts.push(`Draws ${draw} Power a second ${w.rotary ? 'at full spin' : 'while it loads'}`);
      if (short) facts.push(`! Short of Power: ${w.rotary ? 'firing' : 'loading'} at ${percent(w.rotary ? w.rotary.minRate + (1 - w.rotary.minRate) * econ.gunShare : econ.gunShare)} speed`);
    }
    if (def.role === 'tap') facts.push(`Brings up ${rate(def.makes.isotope)} Isotope a second`, 'Only while you hold the vent, and nobody else is there');
    if (def.turns) {
      facts.push(`Turns ${rate(def.turns.power)} Power into ${rate(def.turns.isotope)} Isotope a second`, `Takes only what's left over, down to ${percent(SYNTH_LEAVES)} of your store`);
      if (!b.off && econ.synthOut > 0 && econ.synthOut < econ.synthMost * 0.99) facts.push(`! Not enough Power left over: at ${percent(econ.synthOut / econ.synthMost)} speed`);
    }
    if (def.stores.isotope) facts.push(`Room for ${stored(def)}`);
    if (def.shield) {
      const s = def.shield;
      facts.push(`Stops enemy shots that come in from outside, up to ${whole(s.radius)} away`, `Takes ${whole(s.strength)} damage, and gets ${rate(s.fill)} a second back`,
        `That draws ${rate(fillOf(s))} Power a second`, 'Nothing stops who walks in, or shoots inside it');
      if (TopBar.gunsShort(econ) && b.shield < s.strength) facts.push(`! Short of Power: filling at ${percent(econ.gunShare)} speed`);
    }
    if (def.loads?.launches) {
      const { splash, minRange } = MISSILE_DEFS.sunfall;
      facts.push(`Flattens all within ${whole(splash)} of where it lands, friends too`, `Lands anywhere but within ${whole(minRange)} of here`, 'Domes don\'t stop it, a Parasol does', 'Everybody sees it go up, and where it will land');
    }
    if (def.loads?.covers) {
      facts.push(`Shoots down any enemy Sunfall coming down within ${whole(def.loads.covers)}`, 'One interceptor for each: more at once get through', `Makes them by itself, for ${priceOf(MISSILE_DEFS[def.loads.type])} each`);
    }
    if (def.role === 'wall') facts.push('Blocks the way and stops enemy shots');
    if (def.upkeep) {
      facts.push(watches(def), `Uses ${rate(def.upkeep)} Power a second`);
      if (econ.blackout > 0) facts.push('! Radars and jammers go off when there is no Power');
    }
    for (const rule in b.bonus) {
      const givers = b.links.filter((l) => l.rule === rule).map((l) => world.byId.get(l.id)?.type).filter(Boolean);
      const kinds = [...new Set(givers)].map((t) => {
        const n = givers.filter((g) => g === t).length;
        return `${n} ${plural(n, nameOf(t))}`;
      });
      facts.push(`+ ${ruleText(rule, b.bonus[rule])}, from ${kinds.join(' and ')}`);
    }
    const helped = world.buildings.filter((o) => o.links.some((l) => l.id === b.id)).length;
    if (helped) facts.push(`+ Helps ${helped} ${plural(helped, 'neighbour')}`);
    if (def.blast) facts.push('! Explodes when destroyed');
    return facts;
  }

  setFacts(facts) {
    this.facts.forEach((line, i) => {
      const f = facts[i] ?? '', mark = f[0] === '+' || f[0] === '!' ? f[0] : '';
      setText(line, mark ? f.slice(2) : f);
      line.hidden = !f;
      line.classList.toggle('good', mark === '+');
      line.classList.toggle('bad', mark === '!');
    });
  }

  /** Below 0: nothing under way. With buttons below it the empty bar stays, or they'd jump about under the pointer. */
  setMeter(k) {
    this.meter.hidden = k < 0 && (this.mode === 'info' || this.mode === 'fight');
    const width = `${Math.round(Math.max(0, Math.min(1, k)) * 1000) / 10}%`;
    if (this.fill.style.width !== width) this.fill.style.width = width;
  }

  /** The queue in order, runs of the same type together. */
  showQueue(queue) {
    const runs = [];
    for (const t of queue) {
      if (runs.length && runs[runs.length - 1].t === t) runs[runs.length - 1].n++;
      else runs.push({ t, n: 1 });
    }
    const text = runs.map((r) => (r.n > 1 ? `${r.n} × ${nameOf(r.t)}` : nameOf(r.t))).join('  ›  ');
    this.queue.hidden = !text;
    setText(this.queue, text);
  }
}

/** What an Isotope Tap or a Synthesizer is up to. */
function isotopeState(world, b, econ, off) {
  if (BUILDING_DEFS[b.type].turns) {
    if (off) return 'Switched off';
    if (econ.synthOut > 0) return 'Working';
    return econ.isotope >= econ.isotopeMax - 0.5 ? 'Waiting: no room for more Isotope' : 'Waiting for Power to spare';
  }
  const r = world.rifts.list.find((v) => world.plots.at(Math.floor(v.x / TILE), Math.floor(v.y / TILE)) === b.id);
  return r?.holder !== b.team ? 'Idle: the vent is no longer yours' : r.quiet ? 'Working' : 'Stopped: the enemy is at the vent';
}

/** What a unit with no builder's job is about, in a word or two. */
function doing(world, u) {
  const o = u.orders[0];
  if (!o) return u.hold ? 'Holding here' : u.target ? 'Shooting' : 'Standing by';
  const foe = o.target ? world.byId.get(o.target) : null;
  switch (o.kind) {
    case 'attack': return foe ? `Attacking: ${nameOf(foe.type)}` : 'Attacking';
    case 'attackMove': return 'Attack-moving';
    case 'answer': return 'Going after whoever shot';
    case 'return': return 'Going back to its post';
    default: return 'On the move';
  }
}

const share = (have, room) => `${Math.round((room > 0 ? have / room : 0) * 100)}%`;
