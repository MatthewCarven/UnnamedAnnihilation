// The panel on the right: what the selected builder can build, what the selected
// factory can make and has queued, or what a selected building is doing and who
// is helping it. Rows are built once per kind of selection; after that only the
// text and classes that changed are touched.

import { BUILDING_DEFS, NEIGHBOUR_RULES, UNIT_DEFS } from '../sim/defs.js';
import { ruleText } from '../render/bases.js';
import { resourceIcon, typePicture } from './icons.js';
import { TopBar, rate, setText, whole } from './topbar.js';
import { plannedBuilds } from './placing.js';

const EVERY_MS = 125;
const LINES = 6;              // most facts shown about a building

const nameOf = (type) => (BUILDING_DEFS[type] ?? UNIT_DEFS[type]).name;
const plural = (n, name) => (n === 1 ? name : /[^aeiou]y$/.test(name) ? `${name.slice(0, -1)}ies` : `${name}s`);

function el(tag, className, parent, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  if (parent) parent.append(e);
  return e;
}

/** One line on what a thing is for. */
function blurb(type) {
  const b = BUILDING_DEFS[type];
  if (!b) {
    const u = UNIT_DEFS[type];
    return `${u.weapon.rotary ? 'Rotary gun' : 'Rifle'}, ${u.work} s to make`;
  }
  switch (b.role) {
    case 'extractor': return `${rate(b.makes.alloy)} Alloy/s, on a deposit`;
    case 'generator': return `${rate(b.makes.power)} Power/s · explodes`;
    case 'silo': return `Stores ${whole(b.stores.alloy)} Alloy`;
    case 'battery': return `Stores ${whole(b.stores.power)} · explodes`;
    default: return `Makes ${b.builds.map((t) => `${UNIT_DEFS[t].name}s`).join(', ')}`;
  }
}

/** The longer version, for the tooltip: time, health and which neighbours it likes. */
function details(type) {
  const b = BUILDING_DEFS[type];
  if (!b) return `${nameOf(type)}: health ${UNIT_DEFS[type].hp}, range ${UNIT_DEFS[type].weapon.range}`;
  const by = (role) => Object.values(BUILDING_DEFS).filter((d) => d.role === role).map((d) => d.name).join(' or ');
  const lines = [`${b.name}: ${b.work} s to build, health ${whole(b.hp)}`];
  for (const r of NEIGHBOUR_RULES) {
    if (r.giver === b.role && by(r.taker)) lines.push(`Beside a ${by(r.taker)}: gives it ${ruleText(r.key)}`);
    if (r.taker === b.role && by(r.giver)) lines.push(`Beside a ${by(r.giver)}: gets ${ruleText(r.key)}`);
  }
  return lines.join('\n');
}

export class Panel {
  /** onBuild(type): pick a building to place. onMake(type, count): add to a factory's queue, or take off. */
  constructor(root, { color, onBuild, onMake }) {
    this.root = root;
    this.color = color;
    this.onBuild = onBuild;
    this.onMake = onMake;
    this.shape = '';         // what the rows were built for
    this.rows = [];          // [{ type, button, ... }], in number-key order
    this.mode = null;        // 'build', 'make', 'info' or null
    this.next = 0;
    this.pictures = new Map();

    const head = el('div', 'head', root);
    this.title = el('span', 'title', head);
    this.health = el('span', 'health', head);
    this.state = el('div', 'state', root);
    this.meter = el('div', 'meter', root);
    this.fill = el('div', '', this.meter);
    this.facts = Array.from({ length: LINES }, () => el('div', 'fact', root));
    this.list = el('div', 'list', root);
    this.queue = el('div', 'queue', root);
    this.hint = el('div', 'hint', root);
  }

  /** What number key n (from 1) stands for just now, or null. */
  typeFor(n) {
    const r = this.rows[n - 1];
    return r && !r.button.classList.contains('off') ? r.type : null;
  }

  /** Something the player just did changed what's shown: don't wait for the next refresh. */
  refresh() {
    this.next = 0;
  }

  update(world, selection, team, placing, now) {
    const key = `${[...selection.ids].join()}|${placing}`;
    if (now < this.next && key === this.key) return;
    this.next = now + EVERY_MS;
    this.key = key;

    const builders = selection.builders(world), buildings = selection.buildings(world), makers = selection.factories(world);
    const mode = builders.length ? 'build' : makers.length && makers.length === buildings.length ? 'make' : buildings.length ? 'info' : null;
    this.mode = mode;
    this.root.hidden = !mode;
    if (!mode) return;

    const group = mode === 'build' ? builders : buildings;
    const types = mode === 'info' ? [] : [...new Set(group.flatMap((x) => (BUILDING_DEFS[x.type] ?? UNIT_DEFS[x.type]).builds))];
    const shape = `${mode}:${types}`;
    if (shape !== this.shape) this.makeRows(types, shape, mode);

    const first = group[0], same = group.every((x) => x.type === first.type);
    const lone = group.length === 1;
    setText(this.title, lone ? nameOf(first.type) : same ? `${group.length} ${plural(group.length, nameOf(first.type))}` : `${group.length} buildings`);
    const hpMax = group.reduce((n, x) => n + (BUILDING_DEFS[x.type] ?? UNIT_DEFS[x.type]).hp, 0);
    const hp = group.reduce((n, x) => n + x.hp, 0);
    setText(this.health, `${whole(Math.ceil(hp))} / ${whole(hpMax)}`);

    const econ = world.econ[team];
    if (mode === 'build') this.showBuilder(world, builders, team, placing, econ);
    else this.showBuildings(world, buildings, makers, econ, mode);
    for (const r of this.rows) {
      for (const k of ['alloy', 'power']) r[k].classList.toggle('short', TopBar.stalled(econ, k) && r[`${k}Text`].textContent !== '0');
    }
  }

  makeRows(types, shape, mode) {
    this.shape = shape;
    this.list.replaceChildren();
    this.rows = types.map((type, i) => {
      const button = el('button', 'row', this.list);
      button.type = 'button';
      button.tabIndex = -1; // or Enter would press it again after a click
      button.title = details(type);
      if (!this.pictures.has(type)) this.pictures.set(type, typePicture(type, this.color, 42));
      el('span', 'pic', button).append(this.pictures.get(type));
      const text = el('span', 'text', button);
      el('span', 'name', text, nameOf(type));
      const costs = el('span', 'cost', text), cost = {};
      for (const k of ['alloy', 'power']) {
        cost[k] = el('span', k, costs);
        cost[k].append(resourceIcon(k, 11));
        cost[`${k}Text`] = el('span', '', cost[k]);
      }
      const what = el('span', 'blurb', text, blurb(type));
      el('kbd', '', button, String(i + 1));
      const count = el('span', 'count', button);
      button.addEventListener('pointerdown', (e) => {
        if (button.classList.contains('off')) return;
        if (mode === 'build') {
          if (e.button === 0) this.onBuild(type);
        } else if (e.button === 0) this.onMake(type, e.shiftKey ? 5 : 1);
        else if (e.button === 2) this.onMake(type, e.shiftKey ? -5 : -1);
      });
      return { type, button, count, what, ...cost };
    });
  }

  setRow(r, { alloy, power, count = 0, off = '', on = false, cheaper = false }) {
    setText(r.alloyText, whole(alloy));
    setText(r.powerText, whole(power));
    setText(r.count, count ? `×${count}` : '');
    setText(r.what, off || blurb(r.type));
    r.button.classList.toggle('off', !!off);
    r.button.classList.toggle('on', on);
    r.button.classList.toggle('cheaper', cheaper);
  }

  showBuilder(world, builders, team, placing, econ) {
    const o = builders[0].orders[0];
    const site = builders[0].building ? world.byId.get(builders[0].building) : null;
    let state = 'Pick a building, then a place for it';
    if (site) state = `Building: ${nameOf(site.type)}, ${Math.floor(site.built * 100)}%`;
    else if (o?.kind === 'build') state = `Off to build: ${nameOf(o.building)}`;
    else if (o?.kind === 'help') state = 'Off to help build';
    setText(this.state, state);
    this.setMeter(site ? site.built : -1);
    this.setFacts([]);
    const plans = plannedBuilds(world, team);
    const freeDeposit = world.map.deposits.some((d) => !world.buildings.some((b) => d.tx >= b.tx && d.ty >= b.ty && d.tx < b.tx + b.w && d.ty < b.ty + b.h));
    for (const r of this.rows) {
      const def = BUILDING_DEFS[r.type];
      this.setRow(r, {
        ...def.cost, on: placing === r.type, count: plans.filter((p) => p.building === r.type).length,
        off: def.role === 'extractor' && !freeDeposit ? 'Every deposit is taken' : '',
      });
    }
    this.queue.hidden = true;
    setText(this.hint, econ.alloy < 1 || econ.power < 1 ? 'Building carries on at the pace of your income' : '');
  }

  showBuildings(world, buildings, makers, econ, mode) {
    const lone = buildings.length === 1 ? buildings[0] : null;
    const unfinished = buildings.filter((b) => b.built < 1).length;
    if (lone && unfinished) {
      setText(this.state, `Under construction, ${Math.floor(lone.built * 100)}%`);
      this.setMeter(lone.built);
    } else if (mode === 'make') {
      this.showMaking(lone, makers);
    } else {
      setText(this.state, unfinished ? `${unfinished} not finished` : lone ? 'Working' : '');
      this.setMeter(-1);
    }
    this.setFacts(lone && !unfinished ? this.factsAbout(world, lone, econ) : []);

    const ready = makers.filter((b) => b.built >= 1);
    for (const r of this.rows) {
      const { cost } = UNIT_DEFS[r.type], bonus = lone?.bonus ?? {};
      this.setRow(r, {
        alloy: Math.round(cost.alloy * (1 - (bonus.factoryAlloy ?? 0))),
        power: Math.round(cost.power * (1 - (bonus.factoryPower ?? 0))),
        cheaper: !!(bonus.factoryAlloy || bonus.factoryPower),
        count: makers.reduce((n, b) => n + b.queue.filter((t) => t === r.type).length, 0),
        off: ready.length ? '' : 'Not finished yet',
      });
    }
    this.showQueue(mode === 'make' && lone && !unfinished ? lone.queue : []);
    let hint = '';
    if (lone && unfinished) hint = 'With your Prime selected, right-click it to carry on';
    else if (mode === 'make') hint = 'Click: one more. Shift: five. Right-click: one less. Right-click the map: rally point';
    setText(this.hint, hint);
  }

  showMaking(lone, makers) {
    const busy = makers.filter((b) => b.queue.length);
    if (!lone) {
      const n = makers.reduce((k, b) => k + b.queue.length, 0);
      setText(this.state, n ? `${busy.length} busy, ${n} queued` : 'Idle');
      this.setMeter(-1);
      return;
    }
    const what = lone.queue[0];
    if (!what) setText(this.state, 'Idle');
    else if (lone.progress >= 1) setText(this.state, `${nameOf(what)} ready: waiting for room outside`);
    else setText(this.state, `Making: ${nameOf(what)}, ${Math.floor(lone.progress * 100)}%`);
    this.setMeter(what ? lone.progress : -1);
  }

  /** What one finished building does, and what its neighbours are worth. */
  factsAbout(world, b, econ) {
    const def = BUILDING_DEFS[b.type], facts = [];
    if (def.makes.alloy) facts.push(`Digs ${rate(def.makes.alloy * (b.richness ?? 1) * (1 + (b.bonus.extractorAlloy ?? 0)))} Alloy a second`);
    if (def.makes.power) facts.push(`Makes ${rate(def.makes.power * (1 + (b.bonus.generatorPower ?? 0)))} Power a second`);
    if (def.stores.alloy) facts.push(`Room for ${whole(def.stores.alloy)} Alloy (${share(econ.alloy, econ.alloyMax)} of your store is full)`);
    if (def.stores.power) facts.push(`Room for ${whole(def.stores.power)} Power (${share(econ.power, econ.powerMax)} of your store is full)`);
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
    this.meter.hidden = k < 0 && this.mode === 'info';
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

const share = (have, room) => `${Math.round((room > 0 ? have / room : 0) * 100)}%`;
