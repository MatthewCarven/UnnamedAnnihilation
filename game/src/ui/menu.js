// The start page: which map, against whom, starting with what. It's a real form, so Enter
// starts the game from anywhere in it, and the arrows go through the choices. The picture of
// the map follows what's chosen. What lies behind it is demo.js.

import { MAP_SIZES } from '../sim/constants.js';
import { MapPicture } from '../render/mapPicture.js';
import { FOES, FOGS, SIZES, STARTS, TITLE, choices, parseSeed, randomSeed, recall, remember } from './options.js';
import { button, el } from './pages.js';

/** The title, the last word of it big. It's sized to the page once there's a page to measure. */
export function titleBlock(parent) {
  const words = TITLE.split(' '), last = words.pop();
  const h = el('h1', 'gameTitle', parent);
  if (words.length) el('span', 'small', h, words.join(' '));
  if (words.length) h.append(' ');
  el('span', 'big', h, last);
  return h;
}

/** Make the big word as wide as its page allows, whatever the game ends up being called. */
export function fitTitle(h, most) {
  const big = h.querySelector('.big');
  big.style.fontSize = '100px';
  const wide = big.getBoundingClientRect().width;
  if (wide) big.style.fontSize = `${Math.min(most, Math.floor((h.clientWidth / wide) * 1000) / 10)}px`;
}

/** Radio buttons in a row, with a line under them on whichever is chosen. */
function picks(parent, name, legend, list, onPick) {
  const set = el('fieldset', 'picks', parent);
  el('legend', '', set, legend);
  const row = el('div', 'row', set), about = el('p', 'about', set);
  about.id = `about-${name}`;
  const inputs = list.map((o) => {
    const label = el('label', 'pick', row), input = el('input', '', label);
    Object.assign(input, { type: 'radio', name, value: o.key });
    input.setAttribute('aria-describedby', about.id);
    el('span', '', label, o.name);
    input.addEventListener('change', () => {
      about.textContent = o.about;
      onPick(o.key);
    });
    return input;
  });
  return {
    set,
    choose(key) {
      inputs.forEach((i, k) => {
        i.checked = i.value === key;
        if (i.checked) about.textContent = list[k].about;
      });
    },
  };
}

export class StartPage {
  /** onStart({ seed, size, foe, start, fog }), onLoad(), onControls(), sound: to switch it on and off, and for the clicks. */
  constructor({ onStart, onLoad, onControls, sound }) {
    this.sound = sound;
    this.want = choices();
    this.typed = '';         // the seed as the player typed it; '' if the map is just any map
    this.seed = 0;

    const page = this.el = el('section', 'page start');
    page.setAttribute('aria-label', TITLE);
    const form = this.form = el('form', 'sheet', page);
    form.noValidate = true;
    form.autocomplete = 'off';
    this.title = titleBlock(form);
    el('p', 'pitch', form, 'You are your Prime. Dig for Alloy, build an army, and destroy their Prime before they destroy yours.');

    const map = el('fieldset', 'mapChoice', form);
    el('legend', '', map, 'Map');
    this.canvas = el('canvas', 'stale', map);
    this.canvas.setAttribute('role', 'img');
    const side = el('div', 'side', map);
    this.size = picks(side, 'size', 'Size', SIZES, (key) => this.pick({ size: key }));
    const row = el('div', 'seed', side);
    const label = el('label', '', row, 'Map number, or any word');
    const line = el('div', 'line', row);
    this.input = el('input', '', line);
    Object.assign(this.input, { type: 'text', id: 'seed', name: 'seed', maxLength: 40, spellcheck: false, autocomplete: 'off' });
    label.htmlFor = 'seed';
    this.input.addEventListener('input', () => this.type());
    this.input.addEventListener('blur', () => { if (!this.input.value.trim()) this.another(); }); // left empty: any map will do
    button(line, '', 'Another', () => {
      this.sound.cue('tick');
      this.another();
    }, 'Any other map');
    this.facts = el('p', 'facts', side);
    this.picture = new MapPicture(this.canvas, (m) => this.tell(m));

    this.foe = picks(form, 'foe', 'Against', FOES, (key) => this.pick({ foe: key }));
    this.start = picks(form, 'start', 'Starting with', STARTS, (key) => this.pick({ start: key }));
    this.fog = picks(form, 'fog', 'Fog of war', FOGS, (key) => this.pick({ fog: key }));

    const go = el('div', 'go', form);
    this.go = el('button', 'main', go, 'Start');
    this.go.type = 'submit';
    button(go, '', 'Load', onLoad, 'Go on with a saved game');
    button(go, '', 'Controls', onControls);
    this.mute = button(go, 'mute', '', () => {
      this.sound.toggleMute();
      this.sound.cue('tick');
      this.showSound();
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!this.input.value.trim()) this.another();
      this.keep();
      this.sound.cue('settle');
      onStart({ seed: this.seed, ...this.want });
    });
  }

  /** Put the last choices in, and a new map unless the player had typed one. Call it once the page is open: it's measured. */
  show() {
    const was = recall();
    this.want = choices(was);
    this.size.choose(this.want.size);
    this.foe.choose(this.want.foe);
    this.start.choose(this.want.start);
    this.fog.choose(this.want.fog);
    this.typed = typeof was.seed === 'string' ? was.seed.trim().slice(0, this.input.maxLength) : '';
    this.seed = parseSeed(this.typed) ?? randomSeed();
    this.input.value = this.typed || String(this.seed);
    this.showSound();
    this.resize();
  }

  resize() {
    fitTitle(this.title, 74);
    this.see();
  }

  showSound() {
    this.mute.textContent = this.sound.muted ? 'Sound: off' : 'Sound: on';
    this.mute.setAttribute('aria-pressed', String(!this.sound.muted));
  }

  pick(more) {
    Object.assign(this.want, more);
    this.sound.cue('tick');
    this.keep();
    if (more.size) this.see();
  }

  /** The seed box has changed. An empty one is somebody about to type: leave the picture as it is. */
  type() {
    const seed = parseSeed(this.input.value);
    if (seed === null) return;
    this.typed = this.input.value.trim();
    this.seed = seed;
    this.see(true);
  }

  another() {
    this.typed = '';
    this.seed = randomSeed();
    this.input.value = String(this.seed);
    this.keep();
    this.see();
  }

  keep() {
    remember({ ...this.want, seed: this.typed });
  }

  see(soon = false) {
    if (this.el.isConnected) this.picture.show(this.seed, MAP_SIZES[this.want.size], soon);
  }

  /** What there is on the map, for the line beside its picture, and for anyone who can't see it. */
  tell({ wind, deposits, water }) {
    const blows = (wind.min + wind.max) / 2;
    const text = `${deposits.length} Alloy deposits. ${blows > 14 ? 'Strong' : blows > 9 ? 'Fair' : 'Light'} wind, ${wind.min} to ${wind.max}`;
    this.facts.textContent = text;
    this.canvas.setAttribute('aria-label', `The map from above. You start at the top left, they start at the bottom right. ${text}. ${Math.round(water * 100)}% water`);
  }
}
